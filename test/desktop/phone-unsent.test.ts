/**
 * The text of a message with files is kept until the relay holds it, and the notice of the files that
 * were lost (iPhone composer tools design, section 5), over the stand-in shell: the link's answers and
 * publications are what the test says, and a second shell over the same disk is the app started again.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type DraftState, MAX_FILES, type Phase } from "../../app/host-interface.ts";
import { createDrafts, type Drafts } from "../../app/main/composer-drafts.ts";
import { type ComposerHost, createController } from "../../app/pages/composer/view/controller.ts";
import { emptyReading } from "../../app/pages/shared/reading/reading.ts";
import { DATA, MemoryDisk, phoneShell, typeDraft } from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";
import { devices } from "./composer/rig.ts";
import { ID, OTHER } from "./good-arguments.ts";

const FILE = `${DATA}/drafts.json`;
const PLACE = { channel: ID };
/** A thread's key: the sender of its first message and its name. */
const REF = { device: OTHER, name: "01".repeat(16) };
const THREAD = { channel: ID, thread: `${REF.device}${REF.name}` };
/** The name the stand-in link gives a queued message. */
const NAME = "cd".repeat(16);
type Phone = ReturnType<typeof phoneShell>;

const started = (disk?: MemoryDisk) => {
  const phone = phoneShell(disk);
  phone.open();
  phone.phase({ is: "starting" } satisfies Phase);
  phone.phase({ is: "paired" } satisfies Phase);
  return phone;
};
const onDisk = (disk: MemoryDisk): unknown => {
  const bytes = disk.files.get(FILE);
  return bytes === undefined ? undefined : JSON.parse(new TextDecoder().decode(bytes));
};
const stored = (...drafts: object[]) => {
  const disk = new MemoryDisk();
  disk.files.set(FILE, new TextEncoder().encode(JSON.stringify(drafts)));
  return disk;
};

async function ask<T>(phone: Phone, channel: string, argument: object): Promise<T> {
  const answer = await phone.request(channel, argument);
  assert.ok(answer.is === "ok", JSON.stringify(answer));
  return answer.value as T;
}
const stateOf = (phone: Phone, place: object) =>
  ask<DraftState>(phone, "composer:draft", { place });
/** What the composer shows of a place: its text, its mention, its notice and its rows. */
async function shown(phone: Phone, place: object) {
  const { text, label, unsent, entries } = await stateOf(phone, place);
  return {
    text,
    ...(label !== undefined && { label }),
    ...(unsent && { unsent }),
    rows: entries.map((entry) => entry.text),
  };
}
async function attach(phone: Phone, place: object, name = "report.pdf") {
  const answer = await ask<{ is: string; file: { id: string } }>(phone, "composer:attach", {
    place,
    name,
    type: "application/pdf",
    bytes: new Uint8Array([1, 2, 3]),
  });
  assert.equal(answer.is, "attached");
  return answer.file.id;
}
/** Sends the draft as the page does, with `files`; the link has not answered yet when this returns. */
async function send(
  phone: Phone,
  place: { channel: string; thread?: string },
  files: string[],
  bot?: string,
) {
  const { text, generation } = await stateOf(phone, place);
  const message = {
    channel: ID,
    text,
    ...(place.thread !== undefined && { thread: REF }),
    ...(bot === undefined ? { is: "text" } : { is: "prompt", bot }),
  };
  const answer = await ask<{ is: string; entry: string }>(phone, "composer:send", {
    place,
    generation,
    message,
    files,
  });
  assert.equal(answer.is, "sent");
  return answer.entry;
}
/** A message of `text` with one file, sent from `place`. */
async function launched(phone: Phone, place: typeof PLACE, text: string, bot?: string) {
  await typeDraft(phone, place, text, bot);
  return send(phone, place, [await attach(phone, place)], bot);
}

const outbox = (phone: Phone, ...items: { name: string; state: string }[]) =>
  phone.say({
    is: "event",
    event: "link:channels",
    payload: {
      outboxes: items.length > 0 ? { [ID]: items } : {},
      faulted: [],
      unreadable: [],
      undelivered: {},
    },
  });
const delivered = (phone: Phone, name: string) =>
  phone.say({
    is: "event",
    event: "link:reading",
    payload: {
      is: "delivered",
      views: [
        { do: "deletion", covered: [] },
        { do: "message", name: new Uint8Array(Buffer.from(name, "hex")) },
      ],
    },
  });
const light = (phone: Phone, payload: string) =>
  phone.say({ is: "event", event: "link:light", payload });
/** The relay refused the queued message: the link holds it aside until it is acknowledged. */
const refusal = (phone: Phone) =>
  phone.say({
    is: "event",
    event: "link:channels",
    payload: {
      outboxes: {},
      faulted: [],
      unreadable: [],
      undelivered: { [ID]: [{ name: NAME, state: "refused" }] },
    },
  });

/**
 * The page's composer of `PLACE` over the shell's main half: the test runs its frames, hands it what main told, and holds its
 * requests as the phone's page does while a file is handed over.
 */
async function page(phone: Phone) {
  const frames = new Set<() => void>();
  let gate = Promise.resolve();
  const call = async <T>(channel: string, argument: object) => {
    await gate;
    return ask<T>(phone, channel, argument);
  };
  const host = {
    draft: (argument: object) => call("composer:draft", argument),
    setDraft: (argument: object) => call("composer:set", argument),
    sendDraft: (argument: object) => call("composer:send", argument),
    settled: async () => undefined,
  } as unknown as ComposerHost;
  const controller = createController({
    place: PLACE,
    host,
    world: () => ({ reading: emptyReading(), devices: devices(), channels: undefined }),
    changes: () => () => {},
    frame: (run) => {
      frames.add(run);
      return () => void frames.delete(run);
    },
  });
  await controller.load();
  let told = phone.heard("composer:changed").length;
  const hear = () => {
    const events = phone.heard("composer:changed") as { state: DraftState }[];
    for (const { state } of events.slice(told)) controller.changed(state);
    told = events.length;
  };
  const frame = () => {
    for (const run of [...frames]) {
      frames.delete(run);
      run();
    }
  };
  return {
    controller,
    hear,
    frame,
    types: (text: string) =>
      controller.edit({ read: () => ({ text, first: undefined, caret: null }) } as never),
    hold() {
      let release = () => {};
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
    /** Lets every call and frame end. */
    async settle() {
      for (let n = 0; n < 6; n++) {
        hear();
        frame();
        await tick();
      }
    },
  };
}

const RECORD = { place: PLACE, text: "look", label: OTHER, unsent: true };

test("a message with files is on the disk, with its mention, until the relay holds it", async () => {
  const phone = started();
  await launched(phone, PLACE, "look", OTHER);
  assert.deepEqual(onDisk(phone.disk), [RECORD]);
  await tick();
  assert.deepEqual(onDisk(phone.disk), [RECORD], "queued is not held");
  outbox(phone, { name: NAME, state: "waiting" });
  outbox(phone);
  delivered(phone, "ee".repeat(16));
  assert.deepEqual(onDisk(phone.disk), [RECORD], "nothing is dropped because it is missing");
  outbox(phone, { name: NAME, state: "sent" });
  assert.equal(phone.disk.files.has(FILE), false);
});

test("a message read back goes, and a name told before the send answers is remembered", async () => {
  for (const hold of [
    (phone: Phone) => delivered(phone, NAME),
    (phone: Phone) => outbox(phone, { name: NAME, state: "sent" }),
  ]) {
    // After the answer.
    const after = started();
    await launched(after, PLACE, "look");
    await tick();
    hold(after);
    assert.equal(after.disk.files.has(FILE), false);
    // Before it: the connection performs its effects first.
    const before = started();
    await launched(before, PLACE, "look");
    hold(before);
    outbox(before);
    assert.ok(before.disk.files.has(FILE), "the send has no name yet");
    await tick();
    assert.equal(before.disk.files.has(FILE), false);
  }
});

test("a message of files alone is kept with an empty text", async () => {
  const phone = started();
  await launched(phone, PLACE, "");
  assert.deepEqual(onDisk(phone.disk), [{ place: PLACE, text: "", unsent: true }]);
  const next = started(phone.disk);
  assert.deepEqual(await shown(next, PLACE), { text: "", unsent: true, rows: [] });
});

test("a message without files is the link's to keep: no record", async () => {
  const phone = started();
  await typeDraft(phone, PLACE, "words");
  await send(phone, PLACE, []);
  assert.equal(phone.disk.files.has(FILE), false);
});

test("the app ended mid-send: the text and the mention come back with the notice, and stay", async () => {
  const phone = started();
  await launched(phone, PLACE, "look", OTHER);
  const next = started(phone.disk);
  const back = { text: "look", label: OTHER, unsent: true, rows: [] };
  assert.deepEqual(await shown(next, PLACE), back);
  // Ended again before the notice was closed: it says so again.
  assert.deepEqual(await shown(started(next.disk), PLACE), back);
});

for (const [name, end] of [
  ["the link's light says ended", (phone: Phone) => light(phone, "ended")],
  ["a new fork starts", (phone: Phone) => phone.phase({ is: "starting" })],
] as const) {
  test(`when ${name}, the texts come back in front of what was typed, and their rows go`, async () => {
    const phone = started();
    await launched(phone, PLACE, "first", ID);
    await tick();
    await launched(phone, PLACE, "second", OTHER);
    await launched(phone, THREAD as typeof PLACE, "a reply");
    await typeDraft(phone, PLACE, "typed since");
    end(phone);
    assert.deepEqual(await shown(phone, PLACE), {
      text: "first\n\nsecond\n\ntyped since",
      label: OTHER,
      unsent: true,
      rows: [],
    });
    assert.deepEqual(await shown(phone, THREAD), { text: "a reply", unsent: true, rows: [] });
    // The late answers of the sends change nothing.
    await tick();
    end(phone);
    assert.equal((await shown(phone, PLACE)).text, "first\n\nsecond\n\ntyped since");
    assert.equal((await shown(phone, THREAD)).text, "a reply");
    const told = phone.heard("composer:changed") as { state: DraftState }[];
    assert.ok(told.at(-1)?.state.unsent);
  });
}

for (const [name, text] of [
  ["a message with a text", "look"],
  ["a message of files alone", ""],
] as const) {
  for (const handing of [false, true]) {
    test(`${name} comes back in front of what the page has not set ${handing ? "while a file is handed over" : "in the last frame"}`, async () => {
      const phone = started();
      await launched(phone, PLACE, text, OTHER);
      await tick();
      const composer = await page(phone);
      const release = handing ? composer.hold() : () => {};
      composer.types("a long caption");
      if (handing) composer.frame();
      light(phone, "ended");
      composer.hear();
      release();
      await composer.settle();
      const whole = text === "" ? "a long caption" : `${text}\n\na long caption`;
      const { text: field, label: mention } = composer.controller.get();
      assert.deepEqual([field, mention], [whole, OTHER]);
      const kept = await stateOf(phone, PLACE);
      assert.deepEqual([kept.text, kept.label], [whole, OTHER]);
    });
  }
}

test("what was set before the link ended is not written twice", async () => {
  const phone = started();
  await launched(phone, PLACE, "look");
  await tick();
  const composer = await page(phone);
  composer.types("a long");
  await composer.settle();
  composer.types("a long caption");
  light(phone, "ended");
  await composer.settle();
  assert.equal(composer.controller.get().text, "look\n\na long caption");
  // Heard again, as a read of the draft tells it: nothing is put in front a second time.
  composer.controller.changed(await stateOf(phone, PLACE));
  await composer.settle();
  assert.equal((await stateOf(phone, PLACE)).text, "look\n\na long caption");
});

test("a Send that the link's end overtakes keeps its text, and what was typed since", async () => {
  const phone = started();
  await launched(phone, PLACE, "look");
  await tick();
  await attach(phone, PLACE, "next.pdf");
  const composer = await page(phone);
  const release = composer.hold();
  composer.types("a long caption");
  const sending = composer.controller.send();
  await tick();
  await tick();
  composer.types("and more");
  light(phone, "ended");
  composer.hear();
  release();
  await sending;
  await composer.settle();
  const whole = "look\n\na long caption\n\nand more";
  assert.equal(composer.controller.get().text, whole);
  assert.equal((await stateOf(phone, PLACE)).text, whole);
  assert.equal(composer.controller.get().sending, false);
  assert.equal(composer.controller.get().files.length, 1, "nothing went");
  assert.equal(phone.calls("channels:send").length, 1);
});

test("what came back is told until the page is heard at that draft", async () => {
  const phone = started();
  await launched(phone, PLACE, "look", OTHER);
  light(phone, "ended");
  const [back, ...more] = (await stateOf(phone, PLACE)).cameBack ?? [];
  assert.deepEqual([back?.text, back?.label, more.length], ["look", OTHER, 0]);
  await typeDraft(phone, PLACE, "look, again");
  assert.equal((await stateOf(phone, PLACE)).cameBack, undefined);
});

test("a refused message is kept on the disk until its row is dismissed", async () => {
  const phone = started();
  const entry = await launched(phone, PLACE, "look");
  await tick();
  refusal(phone);
  assert.deepEqual(onDisk(phone.disk), [{ place: PLACE, text: "look", unsent: true }]);
  await ask(phone, "composer:dismiss", { place: PLACE, entry });
  assert.equal(phone.disk.files.has(FILE), false);
});

for (const [name, answered] of [
  ["after the send answered", true],
  ["before the send answers", false],
] as const) {
  test(`a refused message that comes back ${name} leaves no refusal for a row to draw`, async () => {
    const phone = started();
    await launched(phone, PLACE, "look");
    if (answered) await tick();
    refusal(phone);
    light(phone, "ended");
    await tick();
    await tick();
    assert.deepEqual(await shown(phone, PLACE), { text: "look", unsent: true, rows: [] });
    assert.deepEqual(
      phone.calls("channels:acknowledge").map((call) => call.argument),
      [{ channel: ID, names: [NAME] }],
    );
  });
}

test("the draft's own mention wins over the record's", async () => {
  const phone = started();
  await launched(phone, PLACE, "look", OTHER);
  await typeDraft(phone, PLACE, "", ID);
  light(phone, "ended");
  assert.deepEqual(await shown(phone, PLACE), { text: "look", label: ID, unsent: true, rows: [] });
});

test("a fault or a lost connection is not the link's end", async () => {
  const phone = started();
  await launched(phone, PLACE, "look");
  await tick();
  for (const one of ["reconnecting", "unreached", "connected"]) light(phone, one);
  phone.phase({ is: "fault", kind: "failed", advice: "x" } satisfies Phase);
  assert.deepEqual(await shown(phone, PLACE), { text: "", rows: ["look"] });
});

test("a send the link did not queue gives its text back and leaves no record", async () => {
  const phone = started();
  phone.answers.set("channels:send", { is: "ended" });
  await launched(phone, PLACE, "look", OTHER);
  await tick();
  assert.deepEqual(onDisk(phone.disk), [{ place: PLACE, text: "look", label: OTHER }]);
  light(phone, "ended");
  assert.equal((await shown(phone, PLACE)).text, "look");
  assert.equal((await shown(phone, PLACE)).unsent, undefined);
});

/** A message of files that the link does not queue, its text given back, and the generation its send left the page at. */
async function notQueued(phone: Phone) {
  phone.answers.set("channels:send", { is: "ended" });
  await typeDraft(phone, PLACE, "look");
  const files = [await attach(phone, PLACE)];
  const { generation } = await stateOf(phone, PLACE);
  const message = { channel: ID, text: "look", is: "text" };
  const sent = await ask<{ generation: number }>(phone, "composer:send", {
    place: PLACE,
    generation,
    message,
    files,
  });
  await tick();
  return { generation: sent.generation, message };
}

test("a write made before a message with files came back does not take its place", async () => {
  const phone = started();
  const { generation, message } = await notQueued(phone);
  const set = await ask<{ kept: boolean }>(phone, "composer:set", {
    place: PLACE,
    generation,
    text: "next",
  });
  assert.equal(set.kept, false);
  const send = await ask<{ is: string }>(phone, "composer:send", {
    place: PLACE,
    generation,
    message: { ...message, text: "next" },
    files: [],
  });
  assert.equal(send.is, "stale");
  assert.equal(phone.calls("channels:send").length, 1);
  assert.deepEqual(onDisk(phone.disk), [{ place: PLACE, text: "look" }]);
  // No notice: the message's row says that it was not sent.
  assert.deepEqual(await shown(phone, PLACE), { text: "look", rows: ["look"] });
});

test("a message without files that was not queued still gives way to newer typing", async () => {
  const phone = started();
  phone.answers.set("channels:send", { is: "ended" });
  await typeDraft(phone, PLACE, "look");
  const { generation } = await stateOf(phone, PLACE);
  await send(phone, PLACE, []);
  await tick();
  const back = await stateOf(phone, PLACE);
  assert.deepEqual([back.text, back.restored, back.cameBack], ["look", true, undefined]);
  const set = await ask<{ kept: boolean }>(phone, "composer:set", {
    place: PLACE,
    generation: generation + 1,
    text: "next",
  });
  assert.equal(set.kept, true);
});

/** The page's composer as it sends `text` with a file, the link not queueing it; the answer of the send is heard, its end not. */
async function sentByPage(phone: Phone, text: string) {
  const composer = await page(phone);
  composer.types(text);
  await composer.settle();
  const id = await attach(phone, PLACE);
  composer.controller.took({ id, name: "report.pdf", type: "application/pdf", size: 3 });
  phone.answers.set("channels:send", { is: "ended" });
  await composer.controller.send();
  return composer;
}

for (const heard of [true, false]) {
  test(`a message with files that was not queued comes back in front of typing the page has not set, ${heard ? "the restore heard first" : "the set sent first"}`, async () => {
    const phone = started();
    const composer = await sentByPage(phone, "look");
    composer.types("next");
    await tick();
    if (heard) composer.hear();
    composer.frame();
    await composer.settle();
    assert.equal(composer.controller.get().text, "look\n\nnext");
    assert.deepEqual(onDisk(phone.disk), [{ place: PLACE, text: "look\n\nnext" }]);
  });
}

test("a Send pressed before the page heard that a message came back sends nothing and keeps both", async () => {
  const phone = started();
  const composer = await sentByPage(phone, "look");
  await tick();
  composer.types("next");
  await composer.controller.send();
  await composer.settle();
  assert.equal(composer.controller.get().text, "look\n\nnext");
  assert.equal((await stateOf(phone, PLACE)).text, "look\n\nnext");
  assert.equal(phone.calls("channels:send").length, 1);
});

for (const between of [true, false]) {
  test(`a second text that comes back ${between ? "after the page took the first" : "before the page hears of the first"} is written once, in front of it`, async () => {
    const phone = started();
    await launched(phone, PLACE, "first");
    await tick();
    const composer = await sentByPage(phone, "second");
    composer.types("typed");
    await tick();
    // No frame runs: main has not heard what the page holds when the link ends.
    if (between) composer.hear();
    light(phone, "ended");
    composer.hear();
    await composer.settle();
    const whole = "first\n\nsecond\n\ntyped";
    assert.equal(composer.controller.get().text, whole);
    assert.equal((await stateOf(phone, PLACE)).text, whole);
  });
}

test("two texts that come back while a Send is on its way are both kept", async () => {
  const phone = started();
  await launched(phone, PLACE, "first");
  await tick();
  const composer = await page(phone);
  const release = composer.hold();
  composer.types("typed");
  const sending = composer.controller.send();
  await tick();
  phone.answers.set("channels:send", { is: "ended" });
  await launched(phone, PLACE, "second");
  await tick();
  light(phone, "ended");
  composer.hear();
  release();
  await sending;
  await composer.settle();
  const whole = "first\n\nsecond\n\ntyped";
  assert.equal(composer.controller.get().text, whole);
  assert.equal((await stateOf(phone, PLACE)).text, whole);
});

test("a text that could not be given back stays with its row until the row is dismissed", async () => {
  const phone = started();
  phone.answers.set("channels:send", { is: "ended" });
  const entry = await launched(phone, PLACE, "look");
  await typeDraft(phone, PLACE, "typed since");
  await tick();
  assert.deepEqual(onDisk(phone.disk), [
    { place: PLACE, text: "look\n\ntyped since", unsent: true },
  ]);
  await ask(phone, "composer:settled", { place: PLACE, entries: [entry] });
  assert.deepEqual(onDisk(phone.disk), [
    { place: PLACE, text: "look\n\ntyped since", unsent: true },
  ]);
  const other = await launched(phone, THREAD as typeof PLACE, "");
  await tick();
  await ask(phone, "composer:dismiss", { place: THREAD, entry: other });
  assert.deepEqual(onDisk(phone.disk), [
    { place: PLACE, text: "look\n\ntyped since", unsent: true },
  ]);
});

test("a message of files alone that was not queued keeps its record until dismissed", async () => {
  const phone = started();
  phone.answers.set("channels:send", { is: "ended" });
  const entry = await launched(phone, PLACE, "");
  await tick();
  assert.deepEqual(onDisk(phone.disk), [{ place: PLACE, text: "", unsent: true }]);
  await ask(phone, "composer:dismiss", { place: PLACE, entry });
  assert.equal(phone.disk.files.has(FILE), false);
});

test("the pairing ended takes the records with the places", async () => {
  const phone = started();
  await launched(phone, THREAD as typeof PLACE, "a reply");
  phone.phase({ is: "removed" } satisfies Phase);
  await tick();
  assert.equal(phone.disk.files.has(FILE), false);
  light(phone, "ended");
  assert.deepEqual(await shown(phone, THREAD), { text: "", rows: [] });
});

/**
 * The store alone, for what no request of the phone's page reaches: `kept` gives it a drafts file, as the phone does, and the
 * link answers each send `queued`.
 */
function store({ kept = true } = {}) {
  const update = { bot: OTHER, words: "was updated", stands: () => true };
  const drafts = createDrafts({
    router: { deliverTo: () => {} },
    send: async () => ({ is: "queued", name: NAME }),
    update: () => update,
    ...(kept && { changed: () => {} }),
  });
  const from = { id: 1, kind: "phone", binding: null } as const;
  return {
    drafts,
    from,
    async launch(place: { channel: string; thread?: string }, text: string) {
      const state = drafts.draft(from, { place });
      drafts.set(from, { place, generation: state.generation, text, label: OTHER });
      const added = drafts.attach(from, {
        place,
        name: "a",
        type: "text/plain",
        bytes: new Uint8Array([1]),
      });
      assert.ok(added.is === "attached");
      drafts.send(from, {
        place,
        generation: state.generation,
        message: {
          is: "prompt",
          channel: ID,
          bot: OTHER,
          text,
          ...(place.thread !== undefined && { thread: REF }),
        },
        files: [added.file.id],
      });
      await tick();
    },
  };
}

test("a forgotten channel or thread takes its records with it", async () => {
  for (const forget of [
    (drafts: Drafts) => drafts.forget(THREAD),
    (drafts: Drafts) => drafts.forgetThread(ID, THREAD.thread),
    (drafts: Drafts) => drafts.forgetChannel(ID),
  ]) {
    const { drafts, launch } = store();
    await launch(THREAD, "a reply");
    assert.equal(drafts.saved().length, 1);
    forget(drafts);
    drafts.heard("link:light", "ended");
    assert.deepEqual(drafts.saved(), []);
  }
});

test("with no drafts file a message with files is not kept: a link that ends changes nothing", async () => {
  const { drafts, from, launch } = store({ kept: false });
  await launch(PLACE, "look");
  drafts.heard("link:light", "ended");
  drafts.phase({ is: "starting" }, true);
  const { text, unsent, entries } = drafts.draft(from, { place: PLACE });
  assert.deepEqual(
    { text, unsent, rows: entries.length },
    { text: "", unsent: undefined, rows: 1 },
  );
});

test("a close takes the notice of the files first, and then the bot's update", async () => {
  const { drafts, from, launch } = store();
  await launch(THREAD, "one");
  // The update's words are said once a message to the bot is queued; the link then ends before the relay holds it.
  drafts.heard("link:light", "ended");
  const words = () => {
    const { unsent, update } = drafts.draft(from, { place: THREAD });
    return { unsent, update: update?.words };
  };
  assert.deepEqual(words(), { unsent: true, update: "was updated" });
  drafts.closeUpdate(from, { place: THREAD });
  assert.deepEqual(words(), { unsent: undefined, update: "was updated" });
  drafts.closeUpdate(from, { place: THREAD });
  assert.deepEqual(words(), { unsent: undefined, update: undefined });
});

test("a draft that holds files is flagged, and says so at the next start", async () => {
  const phone = started();
  const file = await attach(phone, PLACE);
  assert.deepEqual(onDisk(phone.disk), [{ place: PLACE, text: "", unsent: true }]);
  await ask(phone, "composer:remove", { place: PLACE, file });
  assert.equal(phone.disk.files.has(FILE), false);
  await typeDraft(phone, PLACE, "see this", OTHER);
  await attach(phone, PLACE);
  assert.deepEqual(onDisk(phone.disk), [
    { place: PLACE, text: "see this", label: OTHER, unsent: true },
  ]);
  const next = started(phone.disk);
  assert.deepEqual(await shown(next, PLACE), {
    text: "see this",
    label: OTHER,
    unsent: true,
    rows: [],
  });
});

test("the notice stays through typing, and goes at a close, an attached file or a send", async () => {
  const lost = () => started(stored({ place: PLACE, text: "kept", unsent: true }));
  const typing = lost();
  await typeDraft(typing, PLACE, "kept, and more");
  assert.equal((await stateOf(typing, PLACE)).unsent, true);

  const closed = lost();
  await ask(closed, "composer:close-update", { place: PLACE });
  assert.equal((await stateOf(closed, PLACE)).unsent, undefined);
  assert.deepEqual(onDisk(closed.disk), [{ place: PLACE, text: "kept" }]);
  const told = closed.heard("composer:changed") as { state: DraftState }[];
  assert.equal(told.at(-1)?.state.unsent, undefined);

  const added = lost();
  const file = await attach(added, PLACE);
  assert.equal((await stateOf(added, PLACE)).unsent, undefined);
  // The draft holds a file again, which the file on the disk says, but the notice is gone.
  await ask(added, "composer:remove", { place: PLACE, file });
  assert.deepEqual(onDisk(added.disk), [{ place: PLACE, text: "kept" }]);

  const sent = lost();
  await send(sent, PLACE, []);
  assert.equal((await stateOf(sent, PLACE)).unsent, undefined);
  assert.equal(sent.disk.files.has(FILE), false);
});

test("a picked file closes the notice too", async () => {
  const { drafts, from } = store();
  drafts.load([{ place: PLACE, text: "kept", unsent: true }]);
  const [type, bytes] = ["text/plain", new Uint8Array([1])];
  await drafts.pick(from, {
    place: PLACE,
    files: [
      {
        is: "offered",
        name: "a",
        type,
        size: bytes.length,
        read: async () => ({ is: "read", name: "a", type, bytes }),
      },
    ],
  });
  const { files, unsent } = drafts.draft(from, { place: PLACE });
  assert.deepEqual({ files: files.length, unsent }, { files: 1, unsent: undefined });
});

test("a file that is refused does not close the notice", async () => {
  const phone = started();
  await launched(phone, PLACE, "look");
  // The next message's files, as many as a message takes, while the first is on its way.
  for (let n = 0; n < MAX_FILES; n++) await attach(phone, PLACE, `f${n}`);
  light(phone, "ended");
  assert.equal((await stateOf(phone, PLACE)).unsent, true);
  const answer = await ask<{ is: string }>(phone, "composer:attach", {
    place: PLACE,
    name: "one-more",
    type: "application/pdf",
    bytes: new Uint8Array([1]),
  });
  assert.equal(answer.is, "refused");
  assert.equal((await stateOf(phone, PLACE)).unsent, true);
});

test("a flagged text joins what was typed while the file could not be read", async () => {
  const disk = stored(RECORD);
  disk.locked = true;
  const phone = started(disk);
  await typeDraft(phone, PLACE, "typed meanwhile");
  disk.locked = false;
  phone.readable();
  assert.deepEqual(await shown(phone, PLACE), {
    text: "look\n\ntyped meanwhile",
    label: OTHER,
    unsent: true,
    rows: [],
  });
});

test("the drafts file takes the flag, and an empty text only with it", async () => {
  for (const bad of [
    { place: PLACE, text: "" },
    { place: PLACE, text: "t", unsent: false },
    { place: PLACE, text: "t", unsent: "yes" },
  ]) {
    const disk = stored(bad);
    started(disk);
    assert.equal(disk.files.has(FILE), false, JSON.stringify(bad));
  }
  const disk = stored({ place: PLACE, text: "", label: OTHER, unsent: true });
  const phone = started(disk);
  assert.deepEqual(await shown(phone, PLACE), { text: "", label: OTHER, unsent: true, rows: [] });
  assert.ok(disk.files.has(FILE));
});
