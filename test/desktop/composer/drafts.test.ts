/**
 * The store of drafts (`app/main/composer-drafts.ts`, P7 plan 5.5 and 5.9): one draft for each place with its order of writes, the
 * send that adds the files and answers at the call, the release of every byte at each trigger, the drop rule of
 * a pairing that ends, and the events a place's windows hear. The link, the router and the clock are fakes the test holds; nothing is read from
 * or written to the machine.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { LIMITS, type Outgoing, TOO_LONG } from "../../../app/composer-rules.ts";
import type { ArgOf, DraftState, Events, Phase, Sent } from "../../../app/host-interface.ts";
import {
  createDrafts,
  type Drafts,
  dropsDrafts,
  forgettingRemovals,
} from "../../../app/main/composer-drafts.ts";
import { createRouter, Refusal, type Sender, unbuilt } from "../../../app/main/router.ts";
import { assemble } from "../../../app/pages/composer/model/outgoing.ts";

const ID = "ab".repeat(32);
const BOT = "cd".repeat(32);
const OTHER = "ef".repeat(32);
const REF = { device: BOT, name: "01".repeat(16) };
/** The key of a thread: the sender of its first message and its name. */
const KEY = `${REF.device}${REF.name}`;
const CHANNEL = { channel: ID };
const THREAD = { channel: ID, thread: KEY };
const PANEL = { channel: ID, panel: true };
// The two panel places a draft moves between (`composer:move`).
const NEW_THREAD = { channel: ID, panel: true };
const OF_THREAD = { channel: ID, thread: KEY, panel: true };
const MAIN: Sender = { id: 1, kind: "main", binding: null };
const WINDOW: Sender = { id: 2, kind: "composer", binding: null };

type Told = { id: number; event: string; payload: Events["composer:changed"] };
interface Call {
  from: Sender;
  message: Outgoing;
  answer(value: Sent | Error): void;
}

/** A store over a link whose answers the test gives, and a router that records what it is told. */
function rig() {
  const calls: Call[] = [];
  const told: Told[] = [];
  const drafts = createDrafts({
    router: {
      deliverTo: (id, event, payload) => void told.push({ id, event, payload } as Told),
    },
    send: (from, message) =>
      new Promise<Sent>((resolve, reject) => {
        calls.push({
          from,
          message,
          answer: (value) => (value instanceof Error ? reject(value) : resolve(value)),
        });
      }),
  });
  // A page sends the generation it saw: the store the tests use reads the place's current one unless a test gives its own.
  const sending: Omit<Drafts, "send"> & {
    send(
      from: Sender,
      arg: Omit<ArgOf<"composer:send">, "generation"> & { generation?: number },
    ): ReturnType<Drafts["send"]>;
  } = {
    ...drafts,
    send: (from, arg) =>
      drafts.send(from, {
        ...arg,
        generation: arg.generation ?? drafts.draft(from, { place: arg.place }).generation,
      }),
  };
  return { drafts: sending, raw: drafts, calls, told };
}

/** Lets the answer of a call reach the store. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

const text = (body: string): Extract<Outgoing, { is: "text" }> => ({
  is: "text",
  channel: ID,
  text: body,
  files: [],
});
const prompt = (body: string, more: object = {}) => ({
  is: "prompt" as const,
  channel: ID,
  bot: BOT,
  text: body,
  ...more,
});
/** What a page sends: the message without its files. */
const without = (message: object) => {
  const { files: _, ...rest } = message as { files?: unknown };
  return rest as ArgOf<"composer:send">["message"];
};

type Place = { channel: string; thread?: string; panel?: boolean };
const stateOf = (drafts: Drafts, place: Place, from = MAIN) => drafts.draft(from, { place });
const bytesOf = (n: number, fill = 1) => new Uint8Array(n).fill(fill);

/** Attaches a file the page read and answers its record. */
function attach(
  drafts: Drafts,
  place: Place,
  name: string,
  bytes: Uint8Array,
  more: { type?: string; thumbnail?: Uint8Array } = {},
) {
  const { type = "application/octet-stream", ...rest } = more;
  return drafts.attach(MAIN, { place, name, type, bytes, ...rest });
}
const attached = (answer: ReturnType<Drafts["attach"]>) => {
  assert.equal(answer.is, "attached", JSON.stringify(answer));
  return (answer as Extract<typeof answer, { is: "attached" }>).file;
};

/** A draft with `body` typed, as a page does it. */
function typed(drafts: Drafts, place: Place, body: string, more: { label?: string } = {}) {
  const { generation } = stateOf(drafts, place);
  const answer = drafts.set(MAIN, {
    place,
    generation,
    text: body,
    ...(more.label && { label: more.label }),
  });
  assert.equal(answer.kept, true);
  return generation;
}

/** Every Uint8Array an answer or an event holds, by its path. */
function bufferPaths(value: unknown, path = ""): string[] {
  if (value instanceof Uint8Array) return [path];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => bufferPaths(inner, `${path}.${key}`));
}

test("a place has a draft of its own, empty with a generation, and a window is never open", () => {
  const { drafts } = rig();
  const first = stateOf(drafts, CHANNEL);
  assert.deepEqual(
    { ...first, generation: 0 },
    {
      text: "",
      files: [],
      entries: [],
      window: false,
      generation: 0,
    },
  );
  assert.equal(Number.isSafeInteger(first.generation), true);
  typed(drafts, THREAD, "in the thread", { label: BOT });
  typed(drafts, PANEL, "in the panel");
  assert.equal(stateOf(drafts, CHANNEL).text, "");
  assert.equal(stateOf(drafts, THREAD).text, "in the thread");
  assert.equal(stateOf(drafts, THREAD).label, BOT);
  assert.equal(stateOf(drafts, PANEL).text, "in the panel");
  // A thread key that ends as a panel's place does is not the panel's place.
  typed(drafts, { channel: ID, thread: "x/panel" }, "odd key");
  assert.equal(stateOf(drafts, { channel: ID, thread: "x", panel: true }).text, "");
  // Another channel's place with the same thread key is another draft.
  assert.equal(stateOf(drafts, { channel: OTHER, thread: KEY }).text, "");
});

test("a set is kept with the generation the page has seen, and an older one is dropped and answered with the current", () => {
  const { drafts } = rig();
  const seen = stateOf(drafts, CHANNEL).generation;
  assert.deepEqual(drafts.set(MAIN, { place: CHANNEL, generation: seen, text: "a" }), {
    kept: true,
    generation: seen,
  });
  const stale = drafts.set(MAIN, {
    place: CHANNEL,
    generation: seen - 1,
    text: "stale",
  });
  assert.deepEqual(stale, { kept: false, generation: seen });
  assert.equal(stateOf(drafts, CHANNEL).text, "a");
  // A generation from the future is no page's: it is dropped too.
  assert.equal(
    drafts.set(MAIN, { place: CHANNEL, generation: seen + 1000, text: "x" }).kept,
    false,
  );
  assert.equal(stateOf(drafts, CHANNEL).text, "a");
});

test("a late set that carries the generation of before a send cannot refill the draft the send emptied", async () => {
  const { drafts, calls } = rig();
  const seen = typed(drafts, CHANNEL, "hello");
  const sent = await drafts.send(MAIN, {
    place: CHANNEL,
    message: without(text("hello")),
    files: [],
  });
  assert.equal(sent.is, "sent");
  const late = drafts.set(MAIN, { place: CHANNEL, generation: seen, text: "hello" });
  assert.equal(late.kept, false);
  assert.equal(late.generation, (sent as { generation: number }).generation);
  assert.notEqual(late.generation, seen);
  assert.equal(stateOf(drafts, CHANNEL).text, "");
  assert.equal(calls.length, 1);
});

test("a keystroke typed just after a send survives the failure's restore: it is kept, and the failed text does not overwrite it", async () => {
  const { drafts, calls } = rig();
  typed(drafts, CHANNEL, "first");
  const sent = await drafts.send(MAIN, {
    place: CHANNEL,
    message: without(text("first")),
    files: [],
  });
  assert.equal(sent.is, "sent");
  const generation = (sent as { generation: number }).generation;
  // The page sends the keystroke with the generation the send answered.
  assert.equal(drafts.set(MAIN, { place: CHANNEL, generation, text: "x" }).kept, true);
  calls[0]?.answer({ is: "ended" });
  await turn();
  const state = stateOf(drafts, CHANNEL);
  assert.equal(state.text, "x");
  assert.equal(state.entries[0]?.phase, "failed");
  assert.equal(state.entries[0]?.text, "first");
});

test("an emptied field's set that carries the generation of the send, after the restore, is refused and the restored text stays", async () => {
  const { drafts, calls } = rig();
  typed(drafts, CHANNEL, "first");
  const sent = (await drafts.send(MAIN, {
    place: CHANNEL,
    message: without(text("first")),
    files: [],
  })) as { generation: number };
  calls[0]?.answer({ is: "ended" });
  await turn();
  // The failure restored "first" and raised the generation: an untouched field at the send's generation is the page's old copy.
  const restored = stateOf(drafts, CHANNEL);
  assert.equal(restored.text, "first");
  assert.notEqual(restored.generation, sent.generation);
  assert.deepEqual(drafts.set(MAIN, { place: CHANNEL, generation: sent.generation, text: "" }), {
    kept: false,
    generation: restored.generation,
  });
  assert.equal(stateOf(drafts, CHANNEL).text, "first");
});

test("a send adds the files the page names, tells apart their names, checks the message and forwards it", async () => {
  const { drafts, calls } = rig();
  const a = attached(attach(drafts, CHANNEL, "a.png", bytesOf(3, 1), { type: "image/png" }));
  const b = attached(attach(drafts, CHANNEL, "a.png", bytesOf(4, 2), { type: "image/png" }));
  const c = attached(attach(drafts, CHANNEL, "notes.txt", bytesOf(5, 3), { type: "text/plain" }));
  typed(drafts, CHANNEL, "see");
  const message = without(prompt("see", { images: [{ name: "a.png" }, { name: "a 2.png" }] }));
  const answer = await drafts.send(MAIN, { place: CHANNEL, message, files: [a.id, b.id, c.id] });
  assert.equal(answer.is, "sent");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.from, MAIN);
  const forwarded = calls[0]?.message as Extract<Outgoing, { is: "prompt" }>;
  assert.equal(forwarded.is, "prompt");
  assert.equal(forwarded.text, "see");
  assert.deepEqual(
    forwarded.files.map((f) => [f.name, f.type, [...f.bytes]]),
    [
      ["a.png", "image/png", [1, 1, 1]],
      ["a 2.png", "image/png", [2, 2, 2, 2]],
      ["notes.txt", "text/plain", [3, 3, 3, 3, 3]],
    ],
  );
});

test("a send forwards a list of images with no at, of a prompt and of a text to people, and refuses one that names no file", async () => {
  const { drafts, calls } = rig();
  const hold = () => [
    attached(attach(drafts, CHANNEL, "a.png", bytesOf(3, 1), { type: "image/png" })).id,
    attached(attach(drafts, CHANNEL, "b.png", bytesOf(4, 2), { type: "image/png" })).id,
  ];
  const images = [{ name: "b.png" }, { name: "a.png" }];
  for (const message of [prompt("look", { images }), { ...text("look"), images }]) {
    const answer = await drafts.send(MAIN, {
      place: CHANNEL,
      message: without(message),
      files: hold(),
    });
    assert.equal(answer.is, "sent", message.is);
    assert.deepEqual((calls[calls.length - 1]?.message as { images?: unknown })?.images, images);
  }
  for (const message of [
    prompt("look", { images: [{ name: "other.png" }] }),
    { ...text("look"), images: [{ name: "other.png" }] },
    // The first form's `at` is no longer taken: the app writes the second form alone.
    { ...text("look"), images: [{ at: 0, name: "a.png" }] },
  ]) {
    const before = calls.length;
    const answer = await drafts.send(MAIN, {
      place: CHANNEL,
      message: without(message),
      files: hold(),
    });
    assert.equal(answer.is, "refused", JSON.stringify(message));
    assert.equal(calls.length, before);
  }
});

test("a send refuses what the contract does not take, and changes nothing", async () => {
  const { drafts, calls } = rig();
  const a = attached(attach(drafts, CHANNEL, "a.png", bytesOf(3), { type: "image/png" }));
  const generation = typed(drafts, CHANNEL, "keep me");
  const refused = async (
    message: object,
    files: string[],
    place: Place = CHANNEL,
  ): Promise<void> => {
    const answer = await drafts.send(MAIN, { place, message: message as never, files });
    assert.equal(answer.is, "refused", JSON.stringify(message));
    assert.match((answer as { line: string }).line, /\.$/);
  };
  // A file the draft does not hold, and one named twice.
  await refused(without(text("x")), ["nope"]);
  await refused(without(text("x")), [a.id, a.id]);
  // A text past the contract's frame, a prompt that names an image no file carries.
  await refused(without(text("x".repeat(1_048_577))), []);
  await refused(without(prompt("look", { images: [{ name: "other.png" }] })), [a.id]);
  assert.equal(calls.length, 0);
  const state = stateOf(drafts, CHANNEL);
  assert.equal(state.text, "keep me");
  assert.equal(state.generation, generation);
  assert.equal(state.files.length, 1);
  assert.equal(state.entries.length, 0);
});

test("a control prompt, a reply and another channel's message are not a composer's send", async () => {
  const { drafts, calls } = rig();
  const control = without(prompt("/stop", { control: true }));
  assert.throws(
    () => drafts.send(MAIN, { place: CHANNEL, message: control as never, files: [] }),
    (error) => error instanceof Refusal && /composer:send \(wrong shape\)/.test(error.message),
  );
  assert.throws(
    () =>
      drafts.send(MAIN, {
        place: CHANNEL,
        message: { ...without(text("x")), channel: OTHER } as never,
        files: [],
      }),
    (error) => error instanceof Refusal && /composer:send \(wrong shape\)/.test(error.message),
  );
  assert.equal(calls.length, 0);
});

test("the draft empties at the call: text, label and files go into an entry, the generation rises, and the answer needs no link", async () => {
  const { drafts, calls } = rig();
  const piece = attached(attach(drafts, CHANNEL, "a.png", bytesOf(7), { type: "image/png" }));
  const before = typed(drafts, CHANNEL, "look", { label: BOT });
  const answer = await drafts.send(MAIN, {
    place: CHANNEL,
    message: without(prompt("look", { files: [], images: [{ name: "a.png" }] })),
    files: [piece.id],
  });
  assert.equal(answer.is, "sent");
  assert.equal(calls.length, 1);
  const state = stateOf(drafts, CHANNEL);
  assert.deepEqual(
    { text: state.text, label: state.label, files: state.files },
    { text: "", label: undefined, files: [] },
  );
  assert.notEqual(state.generation, before);
  assert.equal((answer as { generation: number }).generation, state.generation);
  assert.deepEqual(state.entries, [
    {
      id: (answer as { entry: string }).entry,
      text: "look",
      label: BOT,
      phase: "calling",
      files: [{ name: "a.png", type: "image/png" }],
    },
  ]);
  // The entry holds the bytes while the call is open.
  assert.equal(drafts.stats().bytes, 7);
});

test("on queued the files go at once, the entry takes the outbox item's name and keeps its text for its row", async () => {
  const { drafts, calls } = rig();
  const file = attached(attach(drafts, CHANNEL, "a.txt", bytesOf(9)));
  typed(drafts, CHANNEL, "doc");
  await drafts.send(MAIN, { place: CHANNEL, message: without(text("doc")), files: [file.id] });
  assert.equal(drafts.stats().bytes, 9);
  calls[0]?.answer({ is: "queued", name: "ab".repeat(16) });
  await turn();
  assert.equal(drafts.stats().bytes, 0);
  const [entry] = stateOf(drafts, CHANNEL).entries;
  assert.deepEqual(entry && { ...entry, id: "" }, {
    id: "",
    text: "doc",
    phase: "queued",
    name: "ab".repeat(16),
  });
  assert.equal(stateOf(drafts, CHANNEL).text, "");
});

test("a failure releases the files, images included, and gives the text and the label back into an empty draft with no label", async () => {
  const { drafts, calls } = rig();
  const piece = attached(attach(drafts, CHANNEL, "a.png", bytesOf(5), { type: "image/png" }));
  typed(drafts, CHANNEL, "see", { label: BOT });
  const message = without(prompt("see", { files: [], images: [{ name: "a.png" }] }));
  await drafts.send(MAIN, { place: CHANNEL, message, files: [piece.id] });
  const sentAt = stateOf(drafts, CHANNEL).generation;
  calls[0]?.answer({ is: "not-saved" });
  await turn();
  const state = stateOf(drafts, CHANNEL);
  assert.equal(drafts.stats().bytes, 0);
  assert.deepEqual(
    { text: state.text, label: state.label, files: state.files },
    { text: "see", label: BOT, files: [] },
  );
  assert.notEqual(state.generation, sentAt);
  assert.equal(state.entries[0]?.phase, "failed");
  assert.equal(state.entries[0]?.line, "Pardner could not save the message. Try again.");
  assert.equal(state.entries[0]?.files, undefined);
});

test("a failure writes over nothing: a text or a label typed since, a thread's label and a refused call keep the draft as it is", async () => {
  // Text typed since.
  {
    const { drafts, calls } = rig();
    typed(drafts, CHANNEL, "one");
    const sent = (await drafts.send(MAIN, {
      place: CHANNEL,
      message: without(text("one")),
      files: [],
    })) as { generation: number };
    drafts.set(MAIN, { place: CHANNEL, generation: sent.generation, text: "two" });
    calls[0]?.answer({ is: "refused", why: "fault" });
    await turn();
    assert.equal(stateOf(drafts, CHANNEL).text, "two");
    assert.equal(
      stateOf(drafts, CHANNEL).entries[0]?.line,
      "Pardner stopped sending in this channel.",
    );
  }
  // A label chosen since.
  {
    const { drafts, calls } = rig();
    typed(drafts, CHANNEL, "one");
    const sent = (await drafts.send(MAIN, {
      place: CHANNEL,
      message: without(text("one")),
      files: [],
    })) as { generation: number };
    drafts.set(MAIN, {
      place: CHANNEL,
      generation: sent.generation,
      text: "",
      label: OTHER,
    });
    calls[0]?.answer({ is: "ended" });
    await turn();
    assert.deepEqual([stateOf(drafts, CHANNEL).text, stateOf(drafts, CHANNEL).label], ["", OTHER]);
  }
  // A thread's draft takes its text back and never a label.
  {
    const { drafts, calls } = rig();
    typed(drafts, THREAD, "ask");
    await drafts.send(MAIN, {
      place: THREAD,
      message: { ...without(prompt("ask")), thread: REF },
      files: [],
    });
    calls[0]?.answer({ is: "ended" });
    await turn();
    assert.deepEqual(
      [stateOf(drafts, THREAD).text, stateOf(drafts, THREAD).label],
      ["ask", undefined],
    );
  }
});

test("a call that throws fails the entry with the words of an unexpected error and restores like any failure", async () => {
  const { drafts, calls } = rig();
  const file = attached(attach(drafts, CHANNEL, "a.txt", bytesOf(2)));
  typed(drafts, CHANNEL, "boom");
  await drafts.send(MAIN, { place: CHANNEL, message: without(text("boom")), files: [file.id] });
  calls[0]?.answer(new Error(`the disk is full at ${"/Us" + "ers"}/carol/secret`));
  await turn();
  const state = stateOf(drafts, CHANNEL);
  assert.equal(state.text, "boom");
  assert.equal(drafts.stats().bytes, 0);
  assert.equal(
    state.entries[0]?.line,
    "Pardner could not send the message: an unexpected error. Try again.",
  );
  assert.equal(JSON.stringify(state).includes("secret"), false);
});

test("the answers and the events of the store hold no file's bytes, only a thumbnail's", async () => {
  const { drafts, calls, told } = rig();
  const answers: unknown[] = [];
  const file = attached(
    attach(drafts, CHANNEL, "a.png", bytesOf(1000), {
      type: "image/png",
      thumbnail: bytesOf(8, 9),
    }),
  );
  answers.push(file);
  answers.push(stateOf(drafts, CHANNEL));
  const sent = await drafts.send(MAIN, {
    place: CHANNEL,
    message: without(text("x")),
    files: [file.id],
  });
  answers.push(sent, stateOf(drafts, CHANNEL));
  calls[0]?.answer({ is: "ended" });
  await turn();
  answers.push(stateOf(drafts, CHANNEL), ...told.map((one) => one.payload));
  const found = answers.flatMap((answer) => bufferPaths(answer));
  assert.ok(found.length > 0, "the thumbnail is told");
  for (const path of found) assert.match(path, /thumbnail$/);
  for (const answer of answers)
    for (const [, inner] of Object.entries(answer as object))
      assert.equal(inner instanceof Uint8Array && inner.byteLength > 8, false);
});

test("a chip removed releases its bytes, and a chip the draft does not hold is no one's", () => {
  const { drafts } = rig();
  const file = attached(attach(drafts, CHANNEL, "a.txt", bytesOf(11), { thumbnail: bytesOf(2) }));
  assert.equal(drafts.stats().bytes, 13);
  assert.equal(drafts.remove(MAIN, { place: CHANNEL, file: file.id }), true);
  assert.equal(drafts.stats().bytes, 0);
  assert.deepEqual(stateOf(drafts, CHANNEL).files, []);
  assert.equal(drafts.remove(MAIN, { place: CHANNEL, file: file.id }), false);
  assert.equal(drafts.remove(MAIN, { place: THREAD, file: "f1" }), false);
});

/** Attaches `count` pictures of `size` bytes, and answers their ids. */
const pasted = (drafts: Drafts, count: number, size = 10, place: Place = CHANNEL) =>
  Array.from({ length: count }, (_, n) =>
    attached(attach(drafts, place, `s${n}.png`, bytesOf(size), { type: "image/png" })),
  );
const TEN_IMAGES = "A message can hold 10 images at most.";

test("a set that replaces the text drops no image: an image is a held file and the text never names it", () => {
  const { drafts } = rig();
  const piece = attached(attach(drafts, CHANNEL, "a.png", bytesOf(20), { type: "image/png" }));
  attached(attach(drafts, CHANNEL, "b.txt", bytesOf(4)));
  const generation = stateOf(drafts, CHANNEL).generation;
  for (const body of ["a", "", "a\uFFFC", "something else"]) {
    assert.equal(drafts.set(MAIN, { place: CHANNEL, generation, text: body }).kept, true);
    assert.equal(drafts.stats().bytes, 24, body);
  }
  const state = stateOf(drafts, CHANNEL);
  assert.equal(state.files[0]?.id, piece.id);
  assert.equal(state.files.length, 2);
});

test("ten images are the most a message holds, whatever the text says, and Remove frees a place at once", () => {
  const { drafts } = rig();
  const held = pasted(drafts, LIMITS.pictures);
  assert.deepEqual(attach(drafts, CHANNEL, "x.png", bytesOf(1), { type: "image/png" }), {
    is: "refused",
    line: TEN_IMAGES,
  });
  // Typing, emptying or replacing the text changes nothing: the images are held until Remove.
  typed(drafts, CHANNEL, "");
  assert.deepEqual(attach(drafts, CHANNEL, "x.png", bytesOf(1), { type: "image/png" }), {
    is: "refused",
    line: TEN_IMAGES,
  });
  assert.equal(drafts.remove(MAIN, { place: CHANNEL, file: (held[3] as { id: string }).id }), true);
  assert.equal(drafts.stats().bytes, 90);
  attached(attach(drafts, CHANNEL, "x.png", bytesOf(1), { type: "image/png" }));
  assert.equal(drafts.stats().bytes, 91);
});

test("the images of a message add up to 15 MiB, every held image counted once, and Remove gives the room back", () => {
  const { drafts } = rig();
  const MIB = 1024 * 1024;
  const first = attached(
    attach(drafts, CHANNEL, "a.png", new Uint8Array(8 * MIB), { type: "image/png" }),
  );
  attached(attach(drafts, CHANNEL, "b.png", new Uint8Array(7 * MIB), { type: "image/png" }));
  const over = {
    is: "refused",
    line: "The images of a message can add up to 15 MiB at most.",
  };
  assert.deepEqual(attach(drafts, CHANNEL, "c.png", bytesOf(1), { type: "image/png" }), over);
  // A set of the text, a thumbnail or a second look at the state does not count an image again.
  typed(drafts, CHANNEL, "text");
  stateOf(drafts, CHANNEL);
  assert.deepEqual(attach(drafts, CHANNEL, "c.png", bytesOf(1), { type: "image/png" }), over);
  assert.equal(drafts.remove(MAIN, { place: CHANNEL, file: first.id }), true);
  attached(attach(drafts, CHANNEL, "c.png", new Uint8Array(8 * MIB), { type: "image/png" }));
});

test("the 256 files and the 256 MiB sealed count every file held, images included", () => {
  const { drafts } = rig();
  pasted(drafts, 10, 0);
  for (let n = 10; n < 256; n += 1) attached(attach(drafts, CHANNEL, `f${n}`, bytesOf(0)));
  assert.deepEqual(attach(drafts, CHANNEL, "f256", bytesOf(0)), {
    is: "refused",
    line: "A message can hold 256 files at most.",
  });
  // Seventeen files of 15 MiB sealed each: 255 MiB held.
  const other = { channel: OTHER };
  const MIB = 1024 * 1024;
  for (let n = 0; n < 17; n += 1)
    attached(attach(drafts, other, `big${n}`, new Uint8Array(15 * MIB - 16)));
  assert.deepEqual(attach(drafts, other, "c", new Uint8Array(MIB - 15)), {
    is: "refused",
    line: "The files of a message can add up to 256 MiB at most.",
  });
  attached(attach(drafts, other, "c", new Uint8Array(MIB - 16)));
});

test("a failure that gives the text back releases the images with the other files, and one that restores nothing keeps what the draft holds", async () => {
  const { drafts, calls } = rig();
  typed(drafts, CHANNEL, "ask", { label: BOT });
  await drafts.send(MAIN, { place: CHANNEL, message: without(prompt("ask")), files: [] });
  // Into the emptied field: a chip and an image attached while the call was open.
  const chip = attached(attach(drafts, CHANNEL, "c.txt", bytesOf(3)));
  const image = attached(attach(drafts, CHANNEL, "late.png", bytesOf(9), { type: "image/png" }));
  calls[0]?.answer({ is: "ended" });
  await turn();
  const state = stateOf(drafts, CHANNEL);
  assert.equal(state.text, "ask");
  assert.deepEqual(
    state.files.map((file) => file.id),
    [chip.id, image.id],
  );
  assert.equal(drafts.stats().bytes, 12);
});

test("a send takes the whole draft: a file it does not name is released with it, and the ones it carries when the call is queued", async () => {
  const { drafts, calls } = rig();
  const kept = attached(attach(drafts, CHANNEL, "a.txt", bytesOf(6)));
  attached(attach(drafts, CHANNEL, "b.png", bytesOf(10), { type: "image/png" }));
  assert.equal(drafts.stats().bytes, 16);
  await drafts.send(MAIN, { place: CHANNEL, message: without(text("x")), files: [kept.id] });
  assert.equal(drafts.stats().bytes, 6);
  assert.deepEqual(stateOf(drafts, CHANNEL).files, []);
  calls[0]?.answer({ is: "queued", name: "ab".repeat(16) });
  await turn();
  assert.equal(drafts.stats().bytes, 0);
});

test("settled and dismissed free an entry's text, and neither touches a call that is open", async () => {
  const { drafts, calls } = rig();
  const send = async (body: string) => {
    typed(drafts, CHANNEL, body);
    return (await drafts.send(MAIN, {
      place: CHANNEL,
      message: without(text(body)),
      files: [],
    })) as { entry: string };
  };
  const one = await send("one");
  const two = await send("two");
  const three = await send("three");
  calls[0]?.answer({ is: "queued", name: "01".repeat(16) });
  calls[1]?.answer({ is: "ended" });
  await turn();
  assert.equal(drafts.stats().entries, 3);
  // The call of "three" is still open: nothing frees it.
  drafts.settled(MAIN, { place: CHANNEL, entries: [one.entry, three.entry] });
  assert.deepEqual(
    stateOf(drafts, CHANNEL).entries.map((entry) => [entry.text, entry.phase]),
    [
      ["two", "failed"],
      ["three", "calling"],
    ],
  );
  drafts.dismiss(MAIN, { place: CHANNEL, entry: three.entry });
  assert.equal(drafts.stats().entries, 2);
  drafts.dismiss(MAIN, { place: CHANNEL, entry: two.entry });
  assert.deepEqual(
    stateOf(drafts, CHANNEL).entries.map((entry) => entry.text),
    ["three"],
  );
  // The answer of the call that was open still lands.
  calls[2]?.answer({ is: "queued", name: "02".repeat(16) });
  await turn();
  assert.equal(stateOf(drafts, CHANNEL).entries[0]?.phase, "queued");
});

test("the limits of a message are checked at the attach with the shared rules, each at its limit and one past", () => {
  const { drafts } = rig();
  const refused = (answer: ReturnType<Drafts["attach"]>) => {
    assert.equal(answer.is, "refused");
    return (answer as { line: string }).line;
  };
  for (let n = 0; n < LIMITS.pictures; n += 1)
    attached(attach(drafts, CHANNEL, `p${n}.png`, bytesOf(10), { type: "image/png" }));
  assert.equal(
    refused(attach(drafts, CHANNEL, "p.png", bytesOf(10), { type: "image/png" })),
    "A message can hold 10 images at most.",
  );
  // The refused file is not kept.
  assert.equal(stateOf(drafts, CHANNEL).files.length, 10);
  assert.equal(drafts.stats().bytes, 100);
  // Files other than pictures are not counted as pictures.
  attached(attach(drafts, CHANNEL, "f.bin", bytesOf(10)));
  // One file at its limit (sealed 100 MiB) is taken by an empty place, and one past it is refused.
  const alone = { channel: OTHER };
  const biggest = LIMITS.file - 16;
  attached(attach(drafts, alone, "big.bin", new Uint8Array(biggest)));
  assert.equal(
    refused(
      attach(drafts, { channel: OTHER, panel: true }, "big.bin", new Uint8Array(biggest + 1)),
    ),
    "“big.bin” is over 100 MiB, the most one file can be.",
  );
  // The message's total: 256 MiB sealed.
  const third = { channel: ID, thread: KEY, panel: true };
  attached(attach(drafts, third, "a", new Uint8Array(biggest)));
  attached(attach(drafts, third, "b", new Uint8Array(biggest)));
  assert.equal(
    refused(attach(drafts, third, "c", new Uint8Array(LIMITS.message - 2 * LIMITS.file + 1))),
    "The files of a message can add up to 256 MiB at most.",
  );
  // At the limit exactly.
  attached(attach(drafts, third, "c", new Uint8Array(LIMITS.message - 2 * LIMITS.file - 16)));
});

test("a message holds 256 files at most, the contract's own limit, and the 257th is refused", () => {
  const { drafts } = rig();
  for (let n = 0; n < 256; n += 1) attached(attach(drafts, CHANNEL, `f${n}`, bytesOf(0)));
  const answer = attach(drafts, CHANNEL, "f256", bytesOf(0));
  assert.deepEqual(answer, { is: "refused", line: "A message can hold 256 files at most." });
  assert.equal(stateOf(drafts, CHANNEL).files.length, 256);
});

test("a file's size is the bytes the store holds, not a number the page says", () => {
  const { drafts } = rig();
  const file = attached(attach(drafts, CHANNEL, "a.txt", bytesOf(33)));
  assert.equal(file.size, 33);
  assert.deepEqual(Object.keys(file).sort(), ["id", "name", "size", "type"]);
});

test("a place dropped releases every byte it held, in its draft and in the calls that are open", async () => {
  const { drafts, calls } = rig();
  const sent = attached(attach(drafts, CHANNEL, "a.bin", bytesOf(100)));
  typed(drafts, CHANNEL, "x");
  await drafts.send(MAIN, { place: CHANNEL, message: without(text("x")), files: [sent.id] });
  attached(attach(drafts, CHANNEL, "b.bin", bytesOf(50), { thumbnail: bytesOf(5) }));
  attached(attach(drafts, THREAD, "c.bin", bytesOf(7)));
  assert.equal(drafts.stats().bytes, 162);
  drafts.forget({ channel: ID, thread: KEY });
  assert.equal(drafts.stats().bytes, 155);
  drafts.forget({ channel: ID });
  assert.deepEqual(drafts.stats(), { bytes: 0, files: 0, entries: 0, places: 0 });
  // The answer of a call whose place went changes nothing.
  calls[0]?.answer({ is: "queued", name: "01".repeat(16) });
  await turn();
  assert.equal(stateOf(drafts, CHANNEL).entries.length, 0);
});

test("forgetting a channel drops every place of it, the thread's and the panel's too, and no other channel's", () => {
  const { drafts } = rig();
  for (const place of [CHANNEL, THREAD, PANEL, { channel: OTHER }]) typed(drafts, place, "keep?");
  drafts.forgetChannel(ID);
  assert.deepEqual(
    [CHANNEL, THREAD, PANEL, { channel: OTHER }].map((place) => stateOf(drafts, place).text),
    ["", "", "", "keep?"],
  );
});

test("a thread removed drops the places that answer in it, the panel's too", () => {
  const { drafts } = rig();
  const other = { channel: ID, thread: `${OTHER}${REF.name}` };
  for (const place of [CHANNEL, THREAD, { ...THREAD, panel: true }, other])
    typed(drafts, place, "keep?");
  drafts.forgetThread(ID, KEY);
  assert.deepEqual(
    [CHANNEL, THREAD, { ...THREAD, panel: true }, other].map(
      (place) => stateOf(drafts, place).text,
    ),
    ["keep?", "", "", "keep?"],
  );
});

test("the drop rule is the frozen app's: every phase but paired and a failed fault, and a link's restart keeps the drafts", () => {
  const keeps: Phase[] = [{ is: "paired" }, { is: "fault", kind: "failed", advice: "a" }];
  const drops: Phase[] = [
    { is: "starting" },
    { is: "setting-up" },
    { is: "removed" },
    { is: "keys-missing" },
    { is: "unpaired" },
    { is: "unpaired", note: "stale-sheet" },
    { is: "sheet", context: "c" },
    { is: "enrolling", asksSecret: true },
    { is: "joining", pairingString: "p", shortForm: "s", waiting: false, name: "n" },
    { is: "recovering", step: { is: "starting" } },
    { is: "put-back", advice: "a" },
    { is: "link-faulted", advice: "a" },
    ...(
      [
        "malformed-store",
        "newer-store",
        "keys-without-store",
        "join-mismatch",
        "join-unmade",
      ] as const
    ).map((kind) => ({ is: "fault" as const, kind, advice: "a" })),
  ];
  for (const phase of keeps) assert.equal(dropsDrafts(phase), false, JSON.stringify(phase));
  for (const phase of drops) assert.equal(dropsDrafts(phase), true, JSON.stringify(phase));
  // A `starting` that is the link process coming back is not the pairing ending.
  assert.equal(dropsDrafts({ is: "starting" }, true), false);
  assert.equal(dropsDrafts({ is: "unpaired" }, true), true);
});

test("a phase that drops the drafts drops the places, entries and bytes of every channel and tells the windows that showed them", async () => {
  const { drafts, calls, told } = rig();
  const file = attached(attach(drafts, CHANNEL, "a.bin", bytesOf(40)));
  typed(drafts, CHANNEL, "x");
  await drafts.send(MAIN, { place: CHANNEL, message: without(text("x")), files: [file.id] });
  attached(attach(drafts, { channel: OTHER }, "b.bin", bytesOf(60)));
  told.length = 0;
  drafts.phase({ is: "paired" });
  drafts.phase({ is: "fault", kind: "failed", advice: "a" });
  drafts.phase({ is: "starting" }, true);
  assert.equal(drafts.stats().bytes, 100);
  assert.equal(told.length, 0);
  drafts.phase({ is: "unpaired" });
  assert.deepEqual(drafts.stats(), { bytes: 0, files: 0, entries: 0, places: 0 });
  assert.deepEqual(
    told.map((one) => [one.id, one.payload.place.channel, one.payload.state.files.length]),
    [
      [MAIN.id, ID, 0],
      [MAIN.id, OTHER, 0],
    ],
  );
  calls[0]?.answer({ is: "ended" });
  await turn();
  assert.equal(stateOf(drafts, CHANNEL).entries.length, 0);
  assert.equal(stateOf(drafts, CHANNEL).text, "");
});

test("a set that was sent before the drop cannot refill the place that was dropped", () => {
  const { drafts } = rig();
  const generation = typed(drafts, CHANNEL, "old");
  drafts.phase({ is: "unpaired" });
  const fresh = stateOf(drafts, CHANNEL);
  assert.equal(fresh.text, "");
  assert.notEqual(fresh.generation, generation);
  assert.equal(drafts.set(MAIN, { place: CHANNEL, generation, text: "old" }).kept, false);
});

test("the windows of a place hear its changes, and the windows of another place do not", async () => {
  const { drafts, calls, told } = rig();
  stateOf(drafts, CHANNEL, MAIN);
  stateOf(drafts, CHANNEL, WINDOW);
  stateOf(drafts, THREAD, { ...MAIN, id: 3 });
  stateOf(drafts, { channel: OTHER }, { ...MAIN, id: 4 });
  // A text typed is no change to tell.
  typed(drafts, CHANNEL, "x");
  assert.equal(told.length, 0);
  await drafts.send(MAIN, { place: CHANNEL, message: without(text("x")), files: [] });
  assert.deepEqual(
    told.map((one) => [one.id, one.event]),
    [
      [1, "composer:changed"],
      [2, "composer:changed"],
    ],
  );
  assert.deepEqual(told[0]?.payload.place, CHANNEL);
  assert.equal(told[0]?.payload.state.entries[0]?.phase, "calling");
  told.length = 0;
  calls[0]?.answer({ is: "queued", name: "01".repeat(16) });
  await turn();
  assert.deepEqual(
    told.map((one) => [one.id, one.payload.state.entries[0]?.phase]),
    [
      [1, "queued"],
      [2, "queued"],
    ],
  );
  // One window shows the place once, however often it asks: a close of the entry is told to each window once.
  stateOf(drafts, CHANNEL, MAIN);
  const [entry] = stateOf(drafts, CHANNEL).entries;
  told.length = 0;
  drafts.dismiss(MAIN, { place: CHANNEL, entry: entry?.id ?? "" });
  assert.deepEqual(
    told.map((one) => [one.id, one.payload.state.entries.length]),
    [
      [1, 0],
      [2, 0],
    ],
  );
});

test("a draft survives every window of it closing: a window that asks later is told what was typed", () => {
  const { drafts, told } = rig();
  const first: Sender = { ...MAIN, id: 10 };
  typed(drafts, CHANNEL, "unsent");
  stateOf(drafts, CHANNEL, first);
  // The window is gone: the store is told nothing, keeps the draft, and an event for it goes nowhere harmful.
  attached(attach(drafts, CHANNEL, "a.txt", bytesOf(3)));
  const second: Sender = { ...MAIN, id: 11 };
  const state: DraftState = stateOf(drafts, CHANNEL, second);
  assert.equal(state.text, "unsent");
  assert.equal(state.files.length, 1);
  assert.equal(
    told.every((one) => one.id === 10 || one.id === 11),
    true,
  );
});

test("through the real router, the event reaches the windows that asked for the place, never one that closed, and keeps nothing for a window opened late", async () => {
  const router = createRouter({ main: unbuilt("main"), link: unbuilt("link") });
  const heard: [number, string][] = [];
  const closing = new Map<number, () => void>();
  const window = (id: number, kind: "main" | "composer") => {
    router.add(
      {
        id,
        send: (channel) => void heard.push([id, channel]),
        once: (_event, listener) => closing.set(id, listener),
        on: () => {},
      },
      kind,
    );
    return { id, kind, binding: null } satisfies Sender;
  };
  const first = window(1, "main");
  const second = window(2, "composer");
  const other = window(3, "main");
  const calls: Call[] = [];
  const drafts = createDrafts({
    router,
    send: (from, message) =>
      new Promise<Sent>((resolve) => calls.push({ from, message, answer: resolve as never })),
  });
  const generation = typed(drafts, CHANNEL, "unsent");
  drafts.draft(first, { place: CHANNEL });
  drafts.draft(second, { place: CHANNEL });
  drafts.draft(other, { place: THREAD });
  closing.get(1)?.();
  await drafts.send(second, {
    place: CHANNEL,
    generation,
    message: without(text("unsent")),
    files: [],
  });
  assert.deepEqual(heard, [[2, "composer:changed"]]);
  // A window opened afterwards is told nothing at its load, and asks for the draft it wants.
  heard.length = 0;
  const late = window(4, "main");
  assert.equal(drafts.draft(late, { place: CHANNEL }).entries.length, 1);
  assert.deepEqual(heard, []);
});

test("a channel's removal the link queued drops its places, and one it did not queue drops nothing", async () => {
  const { drafts } = rig();
  typed(drafts, CHANNEL, "a");
  typed(drafts, { channel: OTHER }, "b");
  let answer: Sent = { is: "ended" };
  const link = forgettingRemovals(
    {
      deleteChannel: async () => answer,
      deleteMessages: async () => answer,
    },
    drafts,
  );
  assert.deepEqual(await link.deleteChannel(MAIN, { channel: ID }), { is: "ended" });
  assert.equal(stateOf(drafts, CHANNEL).text, "a");
  answer = { is: "queued", name: "01".repeat(16) };
  assert.deepEqual(await link.deleteChannel(MAIN, { channel: ID }), answer);
  assert.equal(stateOf(drafts, CHANNEL).text, "");
  assert.equal(stateOf(drafts, { channel: OTHER }).text, "b");
  // Messages: a thread whose opening message goes drops its place.
  typed(drafts, THREAD, "t");
  typed(drafts, CHANNEL, "c");
  await link.deleteMessages(MAIN, {
    channel: ID,
    targets: [{ device: "99".repeat(32), name: "02".repeat(16) }, REF],
  });
  assert.equal(stateOf(drafts, THREAD).text, "");
  assert.equal(stateOf(drafts, CHANNEL).text, "c");
});

test("two pasted pictures of one name reach the link under two names, each listed image on its own file, as the page's assemble names them", async () => {
  const { drafts, calls } = rig();
  const one = attached(attach(drafts, CHANNEL, "image.png", bytesOf(3, 1), { type: "image/png" }));
  const two = attached(attach(drafts, CHANNEL, "image.png", bytesOf(4, 2), { type: "image/png" }));
  // A file already named as the second picture would be, so the rename has to step over it.
  const chip = attached(
    attach(drafts, CHANNEL, "image 2.png", bytesOf(5, 3), { type: "image/png" }),
  );
  const field = "a b";
  typed(drafts, CHANNEL, field);
  const state = stateOf(drafts, CHANNEL);
  const made = assemble(field, state.files, true);
  assert.equal(made.is, "made");
  if (made.is !== "made") return;
  const sent = await drafts.send(MAIN, {
    place: CHANNEL,
    message: without(prompt(made.text, { images: made.images })),
    files: made.files.map((file) => file.id),
  });
  assert.equal(sent.is, "sent");
  const forwarded = calls[0]?.message as Extract<Outgoing, { is: "prompt" }>;
  assert.equal(forwarded.text, "a b");
  const byName = new Map(forwarded.files.map((file) => [file.name, file.bytes[0]]));
  assert.equal(byName.size, 3, "three names");
  // The list of images is in the order of the row, one name for each file, however alike their names were.
  assert.deepEqual(
    (forwarded.images ?? []).map((image) => byName.get(image.name)),
    [1, 2, 3],
  );
  assert.deepEqual(
    forwarded.files.map((file) => file.name),
    made.files.map((file) => file.name),
  );
  assert.deepEqual(
    [one.id, two.id, chip.id],
    made.files.map((file) => file.id),
  );
});

test("the images reach the link in the order of the row, with a file between them and a list that names each one", async () => {
  const { drafts, calls } = rig();
  const ids = [
    attached(attach(drafts, CHANNEL, "a.png", bytesOf(3, 1), { type: "image/png" })).id,
    attached(attach(drafts, CHANNEL, "n.txt", bytesOf(2, 9))).id,
    attached(attach(drafts, CHANNEL, "b.png", bytesOf(4, 2), { type: "image/png" })).id,
  ];
  const made = assemble("look", stateOf(drafts, CHANNEL).files, true);
  assert.equal(made.is, "made");
  if (made.is !== "made") return;
  assert.deepEqual(made.images, [{ name: "a.png" }, { name: "b.png" }]);
  const sent = await drafts.send(MAIN, {
    place: CHANNEL,
    message: without(prompt(made.text, { images: made.images })),
    files: ids,
  });
  assert.equal(sent.is, "sent");
  const forwarded = calls[0]?.message as Extract<Outgoing, { is: "prompt" }>;
  assert.equal(forwarded.text, "look");
  assert.deepEqual(forwarded.images, [{ name: "a.png" }, { name: "b.png" }]);
  assert.deepEqual(
    forwarded.files.map((file) => file.name),
    ["a.png", "n.txt", "b.png"],
  );
});

test("a failure keeps the images the draft holds: one attached into the emptied field survives the restore", async () => {
  const { drafts, calls } = rig();
  typed(drafts, CHANNEL, "ask", { label: BOT });
  await drafts.send(MAIN, { place: CHANNEL, message: without(prompt("ask")), files: [] });
  // The owner pastes a screenshot into the emptied field before the answer.
  const piece = attached(attach(drafts, CHANNEL, "p.png", bytesOf(9), { type: "image/png" }));
  calls[0]?.answer({ is: "ended" });
  await turn();
  const state = stateOf(drafts, CHANNEL);
  assert.deepEqual([state.text, state.label], ["ask", BOT]);
  assert.deepEqual(
    state.files.map((file) => file.id),
    [piece.id],
  );
  assert.equal(drafts.stats().bytes, 9);
});

test("after a drop the generation the windows were told is the one the next call finds, so the page's first set is kept", () => {
  const { drafts, raw, told } = rig();
  typed(drafts, CHANNEL, "old");
  told.length = 0;
  drafts.phase({ is: "unpaired" });
  const heard = told[0]?.payload.state.generation;
  assert.equal(typeof heard, "number");
  assert.equal(stateOf(drafts, CHANNEL).generation, heard);
  assert.deepEqual(raw.set(MAIN, { place: CHANNEL, generation: heard as number, text: "new" }), {
    kept: true,
    generation: heard,
  });
  // The same after a place's own drop and a thread's.
  for (const drop of [
    () => drafts.forget(THREAD),
    () => drafts.forgetChannel(ID),
    () => drafts.forgetThread(ID, KEY),
  ]) {
    typed(drafts, THREAD, "x");
    told.length = 0;
    drop();
    const generation = told.at(-1)?.payload.state.generation as number;
    assert.equal(drafts.set(MAIN, { place: THREAD, generation, text: "y" }).kept, true);
    assert.equal(stateOf(drafts, THREAD).text, "y");
  }
  // A set that predates the drop is still dropped.
  const old = typed(drafts, CHANNEL, "z");
  drafts.phase({ is: "unpaired" });
  assert.equal(drafts.set(MAIN, { place: CHANNEL, generation: old, text: "z" }).kept, false);
});

test("a send names the thread of its place: another thread's message, a thread's message in a channel and a channel's in a thread are the page's mistake", async () => {
  const { drafts, calls } = rig();
  typed(drafts, CHANNEL, "a");
  typed(drafts, THREAD, "b");
  typed(drafts, PANEL, "c");
  const wrong = (place: Place, thread: { device: string; name: string } | undefined) =>
    assert.throws(
      () =>
        drafts.send(MAIN, {
          place,
          message: { ...without(text("x")), ...(thread && { thread }) },
          files: [],
        }),
      (error) => error instanceof Refusal && /composer:send \(wrong shape\)/.test(error.message),
    );
  wrong(CHANNEL, REF);
  wrong(THREAD, undefined);
  wrong(THREAD, { device: OTHER, name: REF.name });
  wrong(THREAD, { device: REF.device, name: "02".repeat(16) });
  wrong(PANEL, REF);
  wrong({ ...THREAD, panel: true }, undefined);
  assert.equal(calls.length, 0);
  assert.equal(stateOf(drafts, THREAD).text, "b");
  const sent = await drafts.send(MAIN, {
    place: THREAD,
    message: { ...without(text("b")), thread: REF },
    files: [],
  });
  assert.equal(sent.is, "sent");
  assert.equal(calls.length, 1);
});

test("a place is made by a draft, a set or an attach only: any other message on a place no one made does nothing", async () => {
  const { drafts, raw, told } = rig();
  const unknown = { channel: OTHER, thread: "invented" };
  assert.equal(raw.remove(MAIN, { place: unknown, file: "f1" }), false);
  assert.equal(raw.dismiss(MAIN, { place: unknown, entry: "e1" }), undefined);
  assert.equal(raw.settled(MAIN, { place: unknown, entries: ["e1"] }), undefined);
  const message = { ...without(text("x")), channel: OTHER, thread: { device: "ab", name: "cd" } };
  assert.deepEqual(
    await raw.send(MAIN, {
      place: { channel: OTHER, thread: "abcd" },
      generation: 0,
      message,
      files: [],
    }),
    { is: "refused", line: "This message cannot be sent." },
  );
  assert.deepEqual(drafts.stats(), { bytes: 0, files: 0, entries: 0, places: 0 });
  assert.deepEqual(told, []);
  // The three that make one.
  raw.draft(MAIN, { place: { channel: ID } });
  raw.set(MAIN, { place: { channel: OTHER }, generation: 0, text: "" });
  attach(raw, { channel: "99".repeat(32) }, "a", bytesOf(1));
  assert.equal(drafts.stats().places, 3);
});

test("a send carries the generation the page saw: a repeat reaches the link once, and a stale one is answered with the current generation", async () => {
  const { raw, calls } = rig();
  const generation = typed(raw, CHANNEL, "hello");
  const arg = { place: CHANNEL, generation, message: without(text("hello")), files: [] };
  const first = await raw.send(MAIN, arg);
  assert.equal(first.is, "sent");
  const again = await raw.send(MAIN, arg);
  assert.deepEqual(again, {
    is: "stale",
    generation: (first as { generation: number }).generation,
  });
  assert.equal(calls.length, 1);
  assert.equal(stateOf(raw, CHANNEL).entries.length, 1);
  // A generation from the future is no page's, either.
  assert.equal((await raw.send(MAIN, { ...arg, generation: generation + 1000 })).is, "stale");
  // The failure's restore raises the generation. A send of a page that had not heard of it, at the generation the restore
  // replaced, goes: what that page holds is newer than the restored text.
  calls[0]?.answer({ is: "ended" });
  await turn();
  const restored = stateOf(raw, CHANNEL);
  assert.equal(restored.text, "hello");
  assert.equal(calls.length, 1);
  assert.equal(
    (await raw.send(MAIN, { ...arg, generation: (first as { generation: number }).generation })).is,
    "sent",
  );
  assert.equal(calls.length, 2);
  // And one of a page that has heard goes at the current generation.
  calls[1]?.answer({ is: "ended" });
  await turn();
  const { generation: current } = stateOf(raw, CHANNEL);
  assert.equal((await raw.send(MAIN, { ...arg, generation: current })).is, "sent");
  assert.equal(calls.length, 3);
});

test("a late failure after the place was dropped puts nothing into the dropped place and tells no window", async () => {
  const { drafts, calls, told } = rig();
  typed(drafts, CHANNEL, "going");
  await drafts.send(MAIN, { place: CHANNEL, message: without(text("going")), files: [] });
  drafts.phase({ is: "unpaired" });
  told.length = 0;
  calls[0]?.answer({ is: "ended" });
  await turn();
  assert.deepEqual(told, []);
  assert.deepEqual(drafts.stats(), { bytes: 0, files: 0, entries: 0, places: 0 });
  const state = stateOf(drafts, CHANNEL);
  assert.deepEqual([state.text, state.entries], ["", []]);
});

test("a removal the link did not queue keeps the drafts: a delete of messages answered otherwise drops no thread's", async () => {
  const { drafts } = rig();
  typed(drafts, THREAD, "t");
  for (const answer of [
    { is: "ended" },
    { is: "refused", why: "fault" },
    { is: "not-saved" },
  ] as Sent[]) {
    const link = forgettingRemovals(
      { deleteChannel: async () => answer, deleteMessages: async () => answer },
      drafts,
    );
    await link.deleteMessages(MAIN, { channel: ID, targets: [REF] });
    await link.deleteChannel(MAIN, { channel: ID });
    assert.equal(stateOf(drafts, THREAD).text, "t", JSON.stringify(answer));
  }
});

/** A text as a page of `place` sends it, naming the place's thread. */
const said = (place: Place, body: string) => ({
  ...without(text(body)),
  ...(place.thread !== undefined && { thread: REF }),
});

/** "first" leaves `place` for a bot, or as text with no label, and fails: answers the generation the restore replaced. */
async function restored(
  { drafts, calls }: ReturnType<typeof rig>,
  place: Place = CHANNEL,
  label?: string,
): Promise<number> {
  typed(drafts, place, "first", label === undefined ? {} : { label });
  const message =
    label === undefined
      ? said(place, "first")
      : without(prompt("first", { bot: label, files: [] }));
  const sent = await drafts.send(MAIN, { place, message, files: [] });
  assert.equal(sent.is, "sent");
  calls.at(-1)?.answer({ is: "ended" });
  await turn();
  assert.equal(stateOf(drafts, place).text, "first");
  return (sent as { generation: number }).generation;
}

test("a set at the generation a restore replaced is kept and answers the current one, until a set at the current one", async () => {
  const store = rig();
  const { raw } = store;
  const replaced = await restored(store);
  const { generation, restored: told } = stateOf(raw, CHANNEL);
  assert.equal(told, true);
  const set = (at: number, body: string) =>
    raw.set(MAIN, { place: CHANNEL, generation: at, text: body });
  assert.deepEqual(set(replaced, "second"), { kept: true, generation });
  // What the page had already sent behind it is kept too.
  assert.deepEqual(set(replaced, "second, longer"), { kept: true, generation });
  assert.equal(stateOf(raw, CHANNEL).text, "second, longer");
  assert.equal(stateOf(raw, CHANNEL).restored, true);
  assert.deepEqual(set(generation, "third"), { kept: true, generation });
  assert.equal(stateOf(raw, CHANNEL).restored, undefined);
  assert.equal(set(replaced, "late").kept, false);
  assert.equal(stateOf(raw, CHANNEL).text, "third");
});

test("an untouched field does not replace the restored text: no text and no label other than the restored one", async () => {
  const store = rig();
  const { raw } = store;
  const replaced = await restored(store, CHANNEL, BOT);
  const set = (label?: string) =>
    raw.set(MAIN, {
      place: CHANNEL,
      generation: replaced,
      text: "",
      ...(label !== undefined && { label }),
    });
  assert.equal(set().kept, false);
  assert.equal(set(BOT).kept, false);
  assert.equal(stateOf(raw, CHANNEL).text, "first");
  // A bot chosen since the failure is a later choice.
  assert.equal(set(OTHER).kept, true);
  assert.deepEqual([stateOf(raw, CHANNEL).text, stateOf(raw, CHANNEL).label], ["", OTHER]);
  // And stays one for what the page sends behind it: the restored label is the one the restore wrote.
  assert.equal(set(OTHER).kept, true);
});

test("a second restore keeps the first replaced generation, and an emptied field does not replace its text", async () => {
  const store = rig();
  const { raw, calls } = store;
  const goes = (at: number, body: string) =>
    raw.send(MAIN, { place: CHANNEL, generation: at, message: without(text(body)), files: [] }) as {
      is: string;
      generation: number;
    };
  const set = (at: number, body: string) =>
    raw.set(MAIN, { place: CHANNEL, generation: at, text: body });
  typed(raw, CHANNEL, "first");
  const { generation: before } = goes(stateOf(raw, CHANNEL).generation, "first");
  set(before, "second");
  // The page's generation from here: it hears of neither failure.
  const { generation: page } = goes(before, "second");
  calls[0]?.answer({ is: "ended" });
  await turn();
  const { generation: between } = stateOf(raw, CHANNEL);
  assert.equal(stateOf(raw, CHANNEL).text, "first");
  assert.equal(set(page, "typed").kept, true);
  assert.equal(set(page, "").kept, true);
  calls[1]?.answer({ is: "ended" });
  await turn();
  assert.equal(stateOf(raw, CHANNEL).text, "second");
  // The page has not heard of this text either: its emptied field does not take it away.
  assert.equal(set(page, "").kept, false);
  assert.equal(stateOf(raw, CHANNEL).text, "second");
  // A page that heard the first failure alone is as much behind.
  assert.equal(set(between, "third").kept, true);
  assert.equal(goes(page, "third").is, "sent");
});

/** Each later move of the draft's generation, from a place where a restore has replaced one. */
const MOVES: {
  name: string;
  place?: Place;
  label?: string;
  move(store: ReturnType<typeof rig>, replaced: number): void | Promise<void>;
}[] = [
  {
    name: "a send",
    async move({ drafts }) {
      const sent = await drafts.send(MAIN, {
        place: CHANNEL,
        message: without(text("first")),
        files: [],
      });
      assert.equal(sent.is, "sent");
    },
  },
  { name: "a thread's window ending", move: ({ raw }) => raw.rewritten(CHANNEL) },
  {
    name: "a hold",
    label: BOT,
    move: ({ raw }) => assert.equal(raw.hold(CHANNEL, BOT), true),
  },
  {
    name: "the phone's file read",
    // The load writes only into a draft with no text: a bot chosen in the emptied field leaves one.
    move({ raw }, replaced) {
      const chosen = { place: CHANNEL, generation: replaced, text: "", label: OTHER };
      assert.equal(raw.set(MAIN, chosen).kept, true);
      raw.load([{ place: CHANNEL, text: "saved" }]);
      assert.equal(stateOf(raw, CHANNEL).text, "saved");
    },
  },
  { name: "the place dropped", move: ({ raw }) => raw.forget(CHANNEL) },
  {
    name: "a move away from the place",
    place: OF_THREAD,
    move: ({ raw }) => raw.move(MAIN, { from: OF_THREAD, to: NEW_THREAD }),
  },
  {
    name: "a move into the place",
    place: NEW_THREAD,
    move({ raw }) {
      typed(raw, OF_THREAD, "from the thread");
      raw.move(MAIN, { from: OF_THREAD, to: NEW_THREAD });
    },
  },
];

for (const { name, place = CHANNEL, label, move } of MOVES) {
  test(`${name} ends what was accepted against the replaced draft`, async () => {
    const store = rig();
    const { raw } = store;
    const replaced = await restored(store, place, label);
    assert.equal(stateOf(raw, place).restored, true);
    await move(store, replaced);
    assert.equal(stateOf(raw, place).restored, undefined);
    const calls = store.calls.length;
    assert.equal(raw.set(MAIN, { place, generation: replaced, text: "late" }).kept, false);
    const message = said(place, "late");
    assert.equal(raw.send(MAIN, { place, generation: replaced, message, files: [] }).is, "stale");
    assert.equal(store.calls.length, calls);
  });
}

test("a held message given back ends what was accepted against the replaced draft", async () => {
  const store = rig();
  const { raw } = store;
  typed(raw, CHANNEL, "task", { label: BOT });
  assert.equal(raw.hold(CHANNEL, BOT), true);
  // Another message goes and fails while the first is held.
  const replaced = await restored(store);
  raw.putBack(CHANNEL);
  assert.equal(stateOf(raw, CHANNEL).restored, undefined);
  assert.equal(raw.set(MAIN, { place: CHANNEL, generation: replaced, text: "late" }).kept, false);
  assert.equal(stateOf(raw, CHANNEL).text, "task\n\nfirst");
});

test("a failure that restored nothing leaves the generation as it was", async () => {
  const { drafts, calls } = rig();
  typed(drafts, CHANNEL, "one");
  const sent = (await drafts.send(MAIN, {
    place: CHANNEL,
    message: without(text("one")),
    files: [],
  })) as { generation: number };
  drafts.set(MAIN, {
    place: CHANNEL,
    generation: sent.generation,
    text: "typed since",
  });
  calls[0]?.answer({ is: "ended" });
  await turn();
  const state = stateOf(drafts, CHANNEL);
  assert.equal(state.text, "typed since");
  assert.equal(state.generation, sent.generation);
});

test("nothing is written to disk and nothing is printed: the store's module reaches no file system and no console", () => {
  const source = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "app", "main", "composer-drafts.ts"),
    "utf8",
  );
  const code = source
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
    .join("\n");
  assert.doesNotMatch(code, /from "(?:node:)?(?:fs|fs\/promises|os|child_process|net|http|https)"/);
  assert.doesNotMatch(code, /\b(?:writeFile|appendFile|createWriteStream|console)\b/);
  assert.doesNotMatch(code, /\bimport\s*\(/);
});

test("the draft text's bound and the refusal words are the contract's", () => {
  assert.equal(TOO_LONG, "This message is too long to send.");
});

// `composer:move`: the panel's `Send to` moves what a draft holds to another panel place of the channel

/** The two ways round: from the thread's panel draft to the new thread's, as `Send to` moves it. */
const move = (drafts: Drafts, from: Place = OF_THREAD, to: Place = NEW_THREAD) =>
  drafts.move(MAIN, { from, to });
const names = (state: DraftState) => state.files.map((file) => file.name);

test("a move takes the text with its images and the other files into a panel draft that holds none", () => {
  const { drafts } = rig();
  stateOf(drafts, OF_THREAD);
  attached(attach(drafts, OF_THREAD, "p.png", bytesOf(3), { type: "image/png" }));
  attached(attach(drafts, OF_THREAD, "a.txt", bytesOf(4)));
  typed(drafts, OF_THREAD, "look");
  const before = [stateOf(drafts, OF_THREAD), stateOf(drafts, NEW_THREAD)];
  move(drafts);
  const [left, taken] = [stateOf(drafts, OF_THREAD), stateOf(drafts, NEW_THREAD)];
  assert.deepEqual([left.text, names(left)], ["", []]);
  assert.deepEqual([taken.text, names(taken)], ["look", ["p.png", "a.txt"]]);
  // Both generations are raised, so that a late set of either field writes nothing back.
  assert.ok(left.generation > (before[0]?.generation ?? 0));
  assert.ok(taken.generation > (before[1]?.generation ?? 0));
  for (const [place, generation] of [
    [OF_THREAD, before[0]?.generation],
    [NEW_THREAD, before[1]?.generation],
  ] as const) {
    const late = { place, generation: generation ?? 0, text: "late" };
    assert.equal(drafts.set(MAIN, late).kept, false);
  }
  assert.equal(stateOf(drafts, OF_THREAD).text, "");
  assert.equal(stateOf(drafts, NEW_THREAD).text, "look");
  assert.equal(drafts.stats().files, 2);
});

test("a draft with only images moves them, with the empty text, and leaves nothing behind", () => {
  const { drafts } = rig();
  stateOf(drafts, OF_THREAD);
  attached(attach(drafts, OF_THREAD, "p.png", bytesOf(3), { type: "image/png" }));
  attached(attach(drafts, OF_THREAD, "q.png", bytesOf(3), { type: "image/png" }));
  move(drafts);
  assert.deepEqual(names(stateOf(drafts, OF_THREAD)), []);
  assert.deepEqual(names(stateOf(drafts, NEW_THREAD)), ["p.png", "q.png"]);
});

test("a draft that has a text keeps it: the other's text and images stay, its files move all the same", () => {
  const { drafts } = rig();
  stateOf(drafts, OF_THREAD);
  attached(attach(drafts, OF_THREAD, "p.png", bytesOf(3), { type: "image/png" }));
  attached(attach(drafts, OF_THREAD, "a.txt", bytesOf(4)));
  typed(drafts, OF_THREAD, "look");
  typed(drafts, NEW_THREAD, "typed there");
  move(drafts);
  const [left, taken] = [stateOf(drafts, OF_THREAD), stateOf(drafts, NEW_THREAD)];
  assert.deepEqual([left.text, names(left)], ["look", ["p.png"]]);
  assert.deepEqual([taken.text, names(taken)], ["typed there", ["a.txt"]]);
});

test("a draft that holds a file takes no file: the text moves alone, with its images", () => {
  const { drafts } = rig();
  stateOf(drafts, OF_THREAD);
  stateOf(drafts, NEW_THREAD);
  attached(attach(drafts, OF_THREAD, "p.png", bytesOf(3), { type: "image/png" }));
  attached(attach(drafts, OF_THREAD, "a.txt", bytesOf(4)));
  attached(attach(drafts, NEW_THREAD, "b.txt", bytesOf(2)));
  typed(drafts, OF_THREAD, "look");
  move(drafts);
  const [left, taken] = [stateOf(drafts, OF_THREAD), stateOf(drafts, NEW_THREAD)];
  assert.deepEqual([left.text, names(left)], ["", ["a.txt"]]);
  assert.deepEqual([taken.text, names(taken)], ["look", ["b.txt", "p.png"]]);
});

test("a draft that holds an image has a text of its own: nothing of the text or the images moves into it, and an image alone is a text", () => {
  const { drafts } = rig();
  stateOf(drafts, OF_THREAD);
  attached(attach(drafts, OF_THREAD, "p.png", bytesOf(3), { type: "image/png" }));
  attached(attach(drafts, OF_THREAD, "a.txt", bytesOf(4)));
  typed(drafts, OF_THREAD, "look");
  attached(attach(drafts, NEW_THREAD, "mine.png", bytesOf(2), { type: "image/png" }));
  move(drafts);
  const [left, taken] = [stateOf(drafts, OF_THREAD), stateOf(drafts, NEW_THREAD)];
  assert.deepEqual([left.text, names(left)], ["look", ["p.png"]]);
  assert.deepEqual([taken.text, names(taken)], ["", ["mine.png", "a.txt"]]);
});

test("a move with no text and no files raises the generations and changes nothing else; both places are told", () => {
  const { drafts, told } = rig();
  const before = stateOf(drafts, OF_THREAD);
  told.length = 0;
  move(drafts);
  assert.deepEqual(
    told.map((one) => [one.id, one.payload.place, one.payload.state.text]),
    [
      [MAIN.id, { channel: ID, thread: KEY, panel: true }, ""],
      [MAIN.id, { channel: ID, panel: true }, ""],
    ],
  );
  assert.ok(stateOf(drafts, OF_THREAD).generation > before.generation);
  // The same move again does the same, and takes nothing back.
  typed(drafts, NEW_THREAD, "there");
  move(drafts);
  move(drafts);
  assert.equal(stateOf(drafts, NEW_THREAD).text, "there");
});

test("a move from a place that has no draft, or onto itself, does nothing", () => {
  const { drafts, told } = rig();
  move(drafts);
  assert.deepEqual([told.length, drafts.stats().places], [0, 0]);
  typed(drafts, NEW_THREAD, "words");
  const { generation } = stateOf(drafts, NEW_THREAD);
  move(drafts, NEW_THREAD, NEW_THREAD);
  assert.deepEqual(
    [stateOf(drafts, NEW_THREAD).text, stateOf(drafts, NEW_THREAD).generation, told.length],
    ["words", generation, 0],
  );
});

test("a move is between two panel places of one channel", () => {
  const { drafts } = rig();
  typed(drafts, NEW_THREAD, "words");
  for (const [from, to] of [
    [CHANNEL, NEW_THREAD],
    [NEW_THREAD, THREAD],
    [NEW_THREAD, { channel: OTHER, panel: true }],
  ] as const)
    assert.throws(() => drafts.move(MAIN, { from, to }), Refusal, JSON.stringify([from, to]));
  assert.equal(stateOf(drafts, NEW_THREAD).text, "words");
});

test("a pick whose files were moved away while it read them adds none", async () => {
  const { drafts } = rig();
  typed(drafts, OF_THREAD, "words");
  let read: (value: { is: "read"; bytes: Uint8Array }) => void = () => {};
  const picked = drafts.pick(MAIN, {
    place: OF_THREAD,
    files: [
      {
        is: "offered",
        name: "late.txt",
        type: "text/plain",
        size: 3,
        read: () => new Promise((resolve) => (read = resolve as typeof read)),
      } as never,
    ],
  });
  move(drafts);
  read({ is: "read", bytes: bytesOf(3) });
  const [answer] = await picked;
  assert.equal(answer?.is, "refused");
  assert.deepEqual(names(stateOf(drafts, OF_THREAD)), []);
  assert.deepEqual(names(stateOf(drafts, NEW_THREAD)), []);
});

test("a thread's window that ends leaves its place a new generation, so that a page holding the old draft takes the text", () => {
  const { raw, told } = rig();
  const own: Sender = { id: 3, kind: "thread", binding: null };
  typed(raw, THREAD, "hello");
  const { generation } = stateOf(raw, THREAD, own);
  const set = (from: Sender, body: string) =>
    raw.set(from, { place: THREAD, generation, text: body });
  set(own, "hello world");
  assert.equal(told.length, 0, "a set tells nobody");
  raw.rewritten({ ...THREAD, panel: false });
  assert.deepEqual(
    told.map(({ id, event, payload }) => [id, event, payload.state.text]),
    [
      [MAIN.id, "composer:changed", "hello world"],
      [own.id, "composer:changed", "hello world"],
    ],
  );
  assert.ok((told[0]?.payload.state.generation ?? 0) > generation);
  // The old draft's next frame is refused.
  assert.equal(set(MAIN, "hello!").kept, false);
  assert.equal(stateOf(raw, THREAD).text, "hello world");
  told.length = 0;
  raw.rewritten({ channel: OTHER });
  assert.deepEqual(told, [], "a place no page asked for is no one's");
});
