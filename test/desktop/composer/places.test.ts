/**
 * The store's side of the windows of a place and of the file picker (P7 plan 5.5): the stub's flag in `composer:draft` and
 * `composer:changed` follows whether the place's window is open, a send closes that window at the call and no other call does, and a
 * pick fills the place's draft file by file with a refusal for each one that fails. The store is the real one; the windows are a
 * fake that says which places have one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS, type Outgoing } from "../../../app/composer-rules.ts";
import type { Events, PlaceRef, Sent } from "../../../app/host-interface.ts";
import { createDrafts, type Offered } from "../../../app/main/composer-drafts.ts";
import type { Sender } from "../../../app/main/router.ts";
import { MAX_CONTENT } from "../../../app/message-content.ts";
import { SEAL_OVERHEAD } from "../../../src/protocol/files.ts";

const ID = "ab".repeat(32);
const BOT = "cd".repeat(32);
const CHANNEL = { channel: ID };
const THREAD = { channel: ID, thread: `${BOT}${"01".repeat(16)}` };
const MAIN: Sender = { id: 1, kind: "main", binding: null };
const SECOND_MAIN: Sender = { id: 3, kind: "main", binding: null };
const WINDOW: Sender = { id: 2, kind: "composer", binding: null };

function rig(replies: Sent[] = []) {
  const open = new Set<string>();
  const closed: PlaceRef[] = [];
  const told: { id: number; changed: Events["composer:changed"] }[] = [];
  const sent: Outgoing[] = [];
  const drafts = createDrafts({
    router: {
      deliverTo: (id, _event, changed) =>
        void told.push({ id, changed: changed as Events["composer:changed"] }),
    },
    send: async (_from, message) => {
      sent.push(message);
      return replies.shift() ?? { is: "queued", name: "n1" };
    },
    windowOpen: (place) => open.has(JSON.stringify([place.channel, place.thread ?? null])),
    closeWindow: (place) => void closed.push(place),
  });
  return {
    drafts,
    open,
    closed,
    told,
    sent,
    opens: (place: { channel: string; thread?: string }) =>
      open.add(JSON.stringify([place.channel, place.thread ?? null])),
  };
}

/** A pick as a page asks it: its window has made the place with `composer:draft` before it opens the panel. */
const picking = (
  r: ReturnType<typeof rig>,
  arg: Parameters<ReturnType<typeof rig>["drafts"]["pick"]>[1],
) => {
  r.drafts.draft(MAIN, { place: arg.place });
  return r.drafts.pick(MAIN, arg);
};
const PLACE_GONE = "This composer is gone. Open it again to add the file.";
const text = (body: string) => ({ is: "text" as const, channel: ID, text: body });
const prompt = (body: string) => ({ is: "prompt" as const, channel: ID, bot: BOT, text: body });
/** `size` bytes that are not allocated past 1 MiB: a fake whose `byteLength` says the size, so a test can count what the store sums. */
const sized = (size: number) => {
  const bytes = new Uint8Array(Math.min(size, 1 << 20));
  return Object.defineProperty(bytes, "byteLength", { value: size });
};
/** A file the picker offered: its size by `stat`, and a read that counts itself in `reads` and gives `size` bytes. */
const reads: string[] = [];
const read = (name: string, size: number, type = "text/plain"): Offered => ({
  is: "offered",
  name,
  type,
  size,
  read: async () => {
    reads.push(name);
    return { is: "read", name, type, bytes: sized(size) };
  },
});

test("a place's state says whether its window is open: to a page that asks, and to the pages already showing it when it opens", () => {
  const r = rig();
  assert.equal(r.drafts.draft(MAIN, { place: CHANNEL }).window, false);
  r.opens(CHANNEL);
  assert.equal(
    r.drafts.draft(SECOND_MAIN, { place: CHANNEL }).window,
    true,
    "a main window opened later",
  );
  assert.equal(
    r.drafts.draft(MAIN, { place: THREAD }).window,
    false,
    "another place's window is not this one's",
  );
  r.told.length = 0;
  r.drafts.refresh(CHANNEL);
  assert.deepEqual(
    r.told.map((t) => [t.id, t.changed.place, t.changed.state.window]),
    [
      [1, CHANNEL, true],
      [3, CHANNEL, true],
    ],
  );
  r.open.clear();
  r.told.length = 0;
  r.drafts.refresh(CHANNEL);
  assert.deepEqual(
    r.told.map((t) => t.changed.state.window),
    [false, false],
    "the stub ends when the window does",
  );
});

test("a refresh of a place nobody asked for tells no one and makes no place", () => {
  const r = rig();
  r.drafts.refresh(THREAD);
  assert.deepEqual(r.told, []);
  assert.equal(r.drafts.stats().places, 0);
});

test("a send closes the place's window at the call, once the message is accepted", async () => {
  const r = rig();
  r.opens(CHANNEL);
  const { generation } = r.drafts.draft(WINDOW, { place: CHANNEL });
  assert.equal(
    r.drafts.send(WINDOW, { place: CHANNEL, generation, message: text("hi"), files: [] }).is,
    "sent",
  );
  assert.deepEqual(r.closed, [CHANNEL], "closed at the call, before any answer of the link");
  await new Promise((resolve) => setImmediate(resolve));
});

test("a stale send, a refused one and a control prompt close no window", () => {
  const r = rig();
  r.opens(CHANNEL);
  const { generation } = r.drafts.draft(WINDOW, { place: CHANNEL });
  assert.equal(
    r.drafts.send(WINDOW, {
      place: CHANNEL,
      generation: generation + 1,
      message: text("hi"),
      files: [],
    }).is,
    "stale",
  );
  assert.equal(
    r.drafts.send(WINDOW, { place: CHANNEL, generation, message: text(""), files: ["nope"] }).is,
    "refused",
  );
  assert.throws(() =>
    r.drafts.send(WINDOW, {
      place: CHANNEL,
      generation,
      message: { ...prompt("/stop"), control: true },
      files: [],
    }),
  );
  assert.deepEqual(r.closed, []);
});

test("the first set-up's held send closes the place's window, as a send does", () => {
  const r = rig();
  const { generation } = r.drafts.draft(MAIN, { place: CHANNEL });
  r.drafts.set(MAIN, { place: CHANNEL, generation, text: "hi", label: BOT });
  r.drafts.hold(CHANNEL, BOT);
  assert.deepEqual(r.closed, [], "the message is only held");
  r.drafts.sendHeld(MAIN, CHANNEL);
  assert.deepEqual(r.closed, [CHANNEL]);
});

test("a held message that a thread's start takes past the frame goes back to the draft, and nothing is sent", () => {
  const r = rig();
  const { generation } = r.drafts.draft(MAIN, { place: CHANNEL });
  // With `beside` alone it fits to the byte: the start is what passes the limit.
  const longest = "x".repeat(MAX_CONTENT - `{"beside":true,"text":""}`.length);
  r.drafts.set(MAIN, { place: CHANNEL, generation, text: longest, label: BOT });
  assert.equal(r.drafts.hold(CHANNEL, BOT), true);
  const start = { model: "opus", effort: "high", mode: "normal" } as const;
  assert.equal(r.drafts.sendHeld(MAIN, CHANNEL, { start }), false);
  assert.deepEqual(r.closed, []);
  assert.equal(r.drafts.draft(MAIN, { place: CHANNEL }).text, longest);
});

test("a held send leaves the place's window open where its field holds the next message", async () => {
  for (const next of [{ text: "and this" }, { text: "", file: true }]) {
    const r = rig();
    const set = (text: string, label?: string) => {
      const { generation } = r.drafts.draft(MAIN, { place: CHANNEL });
      r.drafts.set(MAIN, { place: CHANNEL, generation, text, ...(label && { label }) });
    };
    set("hi", BOT);
    r.drafts.hold(CHANNEL, BOT);
    if (next.file) await picking(r, { place: CHANNEL, files: [read("next.txt", 3)] });
    else set(next.text);
    r.drafts.sendHeld(MAIN, CHANNEL);
    assert.deepEqual(r.closed, [], next.file ? "a file waits" : "a text waits");
  }
});

test("a send names only its own place's window to close", () => {
  const r = rig();
  r.opens(CHANNEL);
  const { generation } = r.drafts.draft(MAIN, { place: THREAD });
  r.drafts.send(MAIN, {
    place: THREAD,
    generation,
    message: { ...text("in the thread"), thread: { device: BOT, name: "01".repeat(16) } },
    files: [],
  });
  assert.deepEqual(
    r.closed,
    [THREAD],
    "the host closes that place's window if it has one, and no other",
  );
});

test("a pick stores each file that fits as a chip, and says the others' names with the reason", async () => {
  const r = rig();
  const answer = await picking(r, {
    place: CHANNEL,
    files: [
      read("a.txt", 3),
      { is: "refused", name: "folder", line: "Pardner could not read “folder”." },
      read("b.txt", 4),
    ],
  });
  assert.deepEqual(
    answer.map((one) =>
      one.is === "attached" ? [one.is, one.file.name, one.file.size] : [one.is, one.name],
    ),
    [
      ["attached", "a.txt", 3],
      ["refused", "folder"],
      ["attached", "b.txt", 4],
    ],
  );
  assert.deepEqual(
    r.drafts.draft(MAIN, { place: CHANNEL }).files.map((file) => file.name),
    ["a.txt", "b.txt"],
  );
  assert.equal(r.drafts.stats().bytes, 7);
});

test("a picked picture is answered with its bytes once and is not stored: the page makes its chip and attaches it", async () => {
  const r = rig();
  const [one] = await picking(r, {
    place: CHANNEL,
    files: [read("shot.png", 10, "image/png")],
  });
  assert.deepEqual(one && { ...one, bytes: undefined }, {
    is: "picture",
    name: "shot.png",
    type: "image/png",
    bytes: undefined,
  });
  assert.equal(one?.is === "picture" && one.bytes.byteLength, 10);
  assert.equal(r.drafts.stats().bytes, 0);
  assert.deepEqual(r.drafts.draft(MAIN, { place: CHANNEL }).files, []);
});

test("a picked picture of any image type goes to the page as a picture, which decides: the type is the file's, as a dropped one's", async () => {
  const r = rig();
  const answer = await picking(r, {
    place: CHANNEL,
    files: [
      read("scan.bmp", 4, "image/bmp"),
      read("scan.tiff", 4, "image/tiff"),
      read("IMG_1.heic", 4, "image/heic"),
      read("notes.txt", 4),
    ],
  });
  assert.deepEqual(
    answer.map((one) => one.is),
    ["picture", "picture", "picture", "attached"],
  );
  assert.deepEqual(
    r.drafts.draft(MAIN, { place: CHANNEL }).files.map((file) => file.name),
    ["notes.txt"],
  );
});

test("a pick is judged by the limits of a message, file by file and counting what the pick itself added", async () => {
  const r = rig();
  const big = LIMITS.file - 16 + 1; // sealed, one byte over a file's limit
  const pictures = Array.from({ length: 12 }, (_, n) => read(`p${n}.png`, 10, "image/png"));
  const answer = await picking(r, {
    place: CHANNEL,
    files: [read("big.bin", big), ...pictures, read("ok.txt", 1)],
  });
  assert.equal(answer[0]?.is, "refused");
  assert.match((answer[0] as { line: string }).line, /“big.bin” is over 100 MiB/);
  assert.deepEqual(
    answer.slice(1, 11).map((one) => one.is),
    new Array(10).fill("picture"),
  );
  assert.deepEqual(answer.slice(11, 13), [
    { is: "refused", name: "p10.png", line: "A message can hold 10 images at most." },
    { is: "refused", name: "p11.png", line: "A message can hold 10 images at most." },
  ]);
  assert.equal(
    answer[13]?.is,
    "attached",
    "a file is no image: the count of images does not stop it",
  );
});

test("a pick counts the files the draft already holds, and no more than 256 files are taken", async () => {
  const r = rig();
  const many = Array.from({ length: 258 }, (_, n) => read(`f${n}.txt`, 0));
  const answer = await picking(r, { place: CHANNEL, files: many });
  assert.equal(answer.filter((one) => one.is === "attached").length, 256);
  assert.deepEqual(
    answer.slice(256).map((one) => one.is),
    ["refused", "refused"],
  );
  assert.equal(r.drafts.draft(MAIN, { place: CHANNEL }).files.length, 256);
  assert.deepEqual(
    (await picking(r, { place: CHANNEL, files: [read("one more.txt", 0)] })).map((one) => one.is),
    ["refused"],
  );
});

test("an empty pick answers nothing and holds nothing", async () => {
  const r = rig();
  assert.deepEqual(await picking(r, { place: THREAD, files: [] }), []);
  assert.equal(r.drafts.stats().bytes, 0);
});

const MIB = 1024 * 1024;

test("a picture goes to the page whatever its size under a file's limit: the page re-encodes it, and attach judges the copy it sends back", async () => {
  const r = rig();
  const answer = await picking(r, {
    place: CHANNEL,
    files: [read("shot.png", 20 * MIB, "image/png")],
  });
  assert.deepEqual(
    answer.map((one) => one.is),
    ["picture"],
    "a 20 MiB PNG is over the images' 15 MiB as it is, and Swift writes it again before counting it",
  );
  assert.equal(answer[0]?.is === "picture" && answer[0].bytes.byteLength, 20 * MIB);
  const two = await picking(r, {
    place: CHANNEL,
    files: [read("a.png", 9 * MIB, "image/png"), read("b.png", 9 * MIB, "image/png")],
  });
  assert.deepEqual(
    two.map((one) => one.is),
    ["picture", "picture"],
    "two 9 MiB pictures together are over 15 MiB raw",
  );
  // The pictures' byte limits are applied to what the page attaches.
  const attach = (name: string, bytes: number) =>
    r.drafts.attach(MAIN, {
      place: CHANNEL,
      name,
      type: "image/jpeg",
      bytes: new Uint8Array(bytes),
    });
  assert.equal(attach("a.jpg", 8 * MIB).is, "attached");
  assert.deepEqual(attach("b.jpg", 8 * MIB), {
    is: "refused",
    line: "The images of a message can add up to 15 MiB at most.",
  });
});

test("a picture over a file's limit is refused by its name and read no further; the count of images and of files still holds", async () => {
  const r = rig();
  reads.length = 0;
  const answer = await picking(r, {
    place: CHANNEL,
    files: [read("huge.png", LIMITS.file, "image/png"), read("ok.png", 1, "image/png")],
  });
  assert.deepEqual(answer[0], {
    is: "refused",
    name: "huge.png",
    line: "\u201Chuge.png\u201D is over 100 MiB, the most one file can be.",
  });
  assert.equal(answer[1]?.is, "picture");
  assert.deepEqual(reads, ["ok.png"], "the file past the limit was not read");
  // Eleven pictures in one pick: the tenth is the last.
  const eleven = await picking(r, {
    place: THREAD,
    files: Array.from({ length: 11 }, (_, n) => read(`p${n}.png`, 20 * MIB, "image/png")),
  });
  assert.equal(eleven.filter((one) => one.is === "picture").length, 10);
  assert.deepEqual(eleven[10], {
    is: "refused",
    name: "p10.png",
    line: "A message can hold 10 images at most.",
  });
});

const TOTAL_LINE = "The files of a message can add up to 256 MiB at most.";

test("the pictures of a pick share the message's 256 MiB: the one that crosses is refused unread, and no more files are read", async () => {
  const r = rig();
  reads.length = 0;
  const answer = await picking(r, {
    place: CHANNEL,
    files: Array.from({ length: 5 }, (_, n) => read(`p${n}.png`, 90 * MIB, "image/png")),
  });
  assert.deepEqual(
    answer.map((one) => one.is),
    ["picture", "picture", "refused", "refused", "refused"],
  );
  assert.equal((answer[2] as { line: string }).line, TOTAL_LINE);
  assert.deepEqual(reads, ["p0.png", "p1.png"], "the pictures past the total were not read");
  // Each picture counts as its bytes and the seal's tag: 100 MiB + 100 MiB + 56 MiB fill the total to the byte, and one more tag does not fit.
  const edge = await picking(r, {
    place: THREAD,
    files: [
      read("a.png", 100 * MIB - 16, "image/png"),
      read("b.png", 100 * MIB - 16, "image/png"),
      read("c.png", 56 * MIB - 16, "image/png"),
      read("d.png", 0, "image/png"),
    ],
  });
  assert.deepEqual(
    edge.map((one) => one.is),
    ["picture", "picture", "picture", "refused"],
    "the total is full to the byte; one more seal tag does not fit",
  );
});

test("a picture counts the files the draft already holds against the 256 MiB, and what it reads decides when its offered size was small", async () => {
  const r = rig();
  reads.length = 0;
  await picking(r, {
    place: CHANNEL,
    files: [read("a.bin", 90 * MIB), read("b.bin", 90 * MIB)],
  });
  const [first] = await picking(r, {
    place: CHANNEL,
    files: [read("big.png", 80 * MIB, "image/png")],
  });
  // Not a deep comparison: on a failure it would print the picture's bytes, whose fake length is 80 MiB.
  assert.equal(first?.is, "refused");
  assert.equal(first?.is === "refused" && first.line, TOTAL_LINE);
  assert.deepEqual(reads, ["a.bin", "b.bin"], "refused by its offered size before it was read");
  // The offered size says 1 byte and the read gives 90 MiB: the bytes read are judged again.
  const grown = (name: string): Offered => ({
    is: "offered",
    name,
    type: "image/png",
    size: 1,
    read: async () => {
      reads.push(name);
      return { is: "read", name, type: "image/png", bytes: sized(90 * MIB) };
    },
  });
  const other = rig();
  const answer = await picking(other, {
    place: CHANNEL,
    files: [
      read("p0.png", 90 * MIB, "image/png"),
      read("p1.png", 90 * MIB, "image/png"),
      grown("g.png"),
    ],
  });
  assert.deepEqual(
    answer.map((one) => one.is),
    ["picture", "picture", "refused"],
  );
  assert.equal((answer[2] as { line: string }).line, TOTAL_LINE);
  assert.equal(reads.at(-1), "g.png", "it was read, and refused on its bytes");
});

test("the files of a pick are read one at a time and the totals stop the reads: twelve files of 90 MiB read only as many as 256 MiB sealed allows", async () => {
  const r = rig();
  reads.length = 0;
  const answer = await picking(r, {
    place: CHANNEL,
    files: Array.from({ length: 12 }, (_, n) => read(`f${n}.bin`, 90 * MIB)),
  });
  assert.deepEqual(
    reads,
    ["f0.bin", "f1.bin"],
    "the third would pass 256 MiB: it and the rest are refused unread",
  );
  assert.deepEqual(
    answer.map((one) => one.is),
    ["attached", "attached", ...new Array(10).fill("refused")],
  );
  assert.equal(
    (answer[2] as { line: string }).line,
    "The files of a message can add up to 256 MiB at most.",
  );
  assert.equal(r.drafts.stats().bytes, 180 * MIB);
});

test("a file over a file's limit by its size is refused unread, and 256 files stop the reads at the cap", async () => {
  const r = rig();
  reads.length = 0;
  const [big] = await picking(r, {
    place: CHANNEL,
    files: [read("big.bin", LIMITS.file - 16 + 1)],
  });
  assert.equal(big?.is, "refused");
  assert.deepEqual(reads, []);
  await picking(r, {
    place: CHANNEL,
    files: Array.from({ length: 258 }, (_, n) => read(`f${n}.txt`, 0)),
  });
  assert.equal(reads.length, 256, "the two past the cap were not read");
});

test("a place dropped while a file is read takes no more files and holds no bytes", async () => {
  const r = rig();
  const slow = (name: string): Offered => ({
    is: "offered",
    name,
    type: "text/plain",
    size: 3,
    read: async () => {
      r.drafts.forget(CHANNEL);
      return { is: "read", name, type: "text/plain", bytes: new Uint8Array(3) };
    },
  });
  const answer = await picking(r, {
    place: CHANNEL,
    files: [slow("a.txt"), read("b.txt", 1)],
  });
  assert.deepEqual(
    answer,
    [
      { is: "refused", name: "a.txt", line: PLACE_GONE },
      { is: "refused", name: "b.txt", line: PLACE_GONE },
    ],
    "the first file went with its place, and the second was not read: both are answered",
  );
  assert.equal(r.drafts.stats().bytes, 0);
  assert.equal(r.drafts.stats().places, 0);
});

test("a file counts the pictures already answered against the 256 MiB, as a picture counts the files: both orders refuse at the same point", async () => {
  const kinds = (answer: Awaited<ReturnType<ReturnType<typeof rig>["drafts"]["pick"]>>) =>
    answer.map((one) => one.is);
  const pictureFirst = rig();
  const a = await picking(pictureFirst, {
    place: CHANNEL,
    files: [
      read("p0.png", 90 * MIB, "image/png"),
      read("p1.png", 90 * MIB, "image/png"),
      read("f.bin", 90 * MIB),
    ],
  });
  const fileFirst = rig();
  const b = await picking(fileFirst, {
    place: CHANNEL,
    files: [
      read("f.bin", 90 * MIB),
      read("p0.png", 90 * MIB, "image/png"),
      read("p1.png", 90 * MIB, "image/png"),
    ],
  });
  assert.deepEqual(kinds(a), ["picture", "picture", "refused"]);
  assert.deepEqual(kinds(b), ["attached", "picture", "refused"]);
  assert.equal((a[2] as { line: string }).line, TOTAL_LINE);
  // The same check on what the read gave when the offered size was small.
  const grown = (name: string): Offered => ({
    is: "offered",
    name,
    type: "text/plain",
    size: 1,
    read: async () => ({ is: "read", name, type: "text/plain", bytes: sized(90 * MIB) }),
  });
  const grownLast = rig();
  const c = await picking(grownLast, {
    place: CHANNEL,
    files: [
      read("p0.png", 90 * MIB, "image/png"),
      read("p1.png", 90 * MIB, "image/png"),
      grown("g.bin"),
    ],
  });
  assert.deepEqual(kinds(c), ["picture", "picture", "refused"]);
  assert.equal((c[2] as { line: string }).line, TOTAL_LINE);
  assert.equal(grownLast.drafts.stats().bytes, 0, "the file was not stored");
});

const GONE = "The message changed while this file was read. Add it again.";

test("a send between two reads of a pick: no file is said attached that the draft no longer holds, and the rest is refused unread", async () => {
  const r = rig();
  reads.length = 0;
  const { generation } = r.drafts.draft(MAIN, { place: CHANNEL });
  const sending = (name: string): Offered => ({
    is: "offered",
    name,
    type: "text/plain",
    size: 3,
    read: async () => {
      // The page sends the draft while the pick reads this file.
      assert.equal(
        r.drafts.send(MAIN, { place: CHANNEL, generation, message: text("hi"), files: [] }).is,
        "sent",
      );
      reads.push(name);
      return { is: "read", name, type: "text/plain", bytes: new Uint8Array(3) };
    },
  });
  const answer = await picking(r, {
    place: CHANNEL,
    files: [read("a.txt", 3), sending("b.txt"), read("c.txt", 3)],
  });
  assert.deepEqual(answer, [
    { is: "refused", name: "a.txt", line: GONE },
    { is: "refused", name: "b.txt", line: GONE },
    { is: "refused", name: "c.txt", line: GONE },
  ]);
  assert.deepEqual(reads, ["a.txt", "b.txt"], "the third was not read");
  assert.deepEqual(r.drafts.draft(MAIN, { place: CHANNEL }).files, []);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual((r.sent[0] as { files?: unknown[] }).files, [], "the sent message holds none");
  assert.equal(r.drafts.stats().bytes, 0);
});

test("a first mention held between two reads of a pick: no picked file goes out inside the held message", async () => {
  const r = rig();
  const { generation } = r.drafts.draft(MAIN, { place: CHANNEL });
  r.drafts.set(MAIN, { place: CHANNEL, generation, text: "hi", label: BOT });
  const holding = (name: string): Offered => ({
    is: "offered",
    name,
    type: "text/plain",
    size: 3,
    read: async () => {
      r.drafts.hold(CHANNEL, BOT);
      return { is: "read", name, type: "text/plain", bytes: new Uint8Array(3) };
    },
  });
  const answer = await picking(r, {
    place: CHANNEL,
    files: [read("a.txt", 3), holding("b.txt"), read("c.txt", 3)],
  });
  assert.deepEqual(
    answer.map((one) => [one.is, one.is === "refused" ? one.name : undefined]),
    [
      ["refused", "a.txt"],
      ["refused", "b.txt"],
      ["refused", "c.txt"],
    ],
  );
  assert.equal(r.drafts.draft(MAIN, { place: CHANNEL }).held, true);
  r.drafts.sendHeld(MAIN, CHANNEL);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((r.sent[0] as { text: string }).text, "hi");
  assert.deepEqual((r.sent[0] as { files?: unknown[] }).files, [], "a.txt did not go out with it");
  assert.equal(r.drafts.stats().bytes, 0);
});

/** A file whose read waits until the test lets it go: `started` settles when the pick has begun to read it. */
const gated = (name: string, size = 3, type = "text/plain") => {
  let release = () => {};
  let started = () => {};
  const begun = new Promise<void>((resolve) => {
    started = resolve;
  });
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  const file: Offered = {
    is: "offered",
    name,
    type,
    size,
    read: async () => {
      started();
      await open;
      return { is: "read", name, type, bytes: sized(size) };
    },
  };
  return { file, begun, release };
};

/** The names of the files the place's draft holds. */
const inDraft = (r: ReturnType<typeof rig>) =>
  r.drafts.draft(MAIN, { place: CHANNEL }).files.map((file) => file.name);

for (const ending of ["sendHeld", "putBack"] as const)
  test(`a set-up's hold and its ${ending} inside one read of a pick: no picked file goes out or comes back, the answer says where each is, and adding again makes no copy`, async () => {
    const r = rig();
    const { generation } = r.drafts.draft(MAIN, { place: CHANNEL });
    r.drafts.set(MAIN, { place: CHANNEL, generation, text: "hi", label: BOT });
    const late = gated("b.txt");
    const picked = picking(r, { place: CHANNEL, files: [read("a.txt", 3), late.file] });
    await late.begun;
    r.drafts.hold(CHANNEL, BOT);
    assert.equal(r.drafts.draft(MAIN, { place: CHANNEL }).held, true);
    if (ending === "sendHeld") r.drafts.sendHeld(MAIN, CHANNEL);
    else r.drafts.putBack(CHANNEL);
    late.release();
    const answer = await picked;
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(
      r.sent.flatMap((message) => ("files" in message ? message.files : []).map((f) => f.name)),
      [],
      "no picked file went out inside the held message",
    );
    const names = inDraft(r);
    for (const one of answer)
      if (one.is === "attached")
        assert.ok(
          names.includes(one.file.name),
          `${one.file.name} is said attached and is in the draft`,
        );
      else if (one.is === "refused")
        assert.ok(!names.includes(one.name), `${one.name} is refused and is not in the draft`);
    assert.deepEqual(answer, [
      { is: "refused", name: "a.txt", line: GONE },
      { is: "refused", name: "b.txt", line: GONE },
    ]);
    // The owner adds the refused files again: each is in the draft once.
    const again = await r.drafts.pick(MAIN, {
      place: CHANNEL,
      files: [read("a.txt", 3), read("b.txt", 3)],
    });
    assert.deepEqual(
      again.map((one) => one.is),
      ["attached", "attached"],
    );
    assert.deepEqual(inDraft(r).sort(), ["a.txt", "b.txt"]);
  });

test("a message held before a pick and given back during its read: the draft the pick began in gained the held files, so the pick stores none", async () => {
  const r = rig();
  const { generation } = r.drafts.draft(MAIN, { place: CHANNEL });
  r.drafts.attach(MAIN, { place: CHANNEL, name: "x.txt", type: "text/plain", bytes: sized(3) });
  r.drafts.set(MAIN, { place: CHANNEL, generation, text: "hi", label: BOT });
  r.drafts.hold(CHANNEL, BOT);
  const late = gated("b.txt");
  const picked = picking(r, { place: CHANNEL, files: [read("a.txt", 3), late.file] });
  await late.begun;
  // The draft object stays the same: the held message joins it in place.
  r.drafts.putBack(CHANNEL);
  late.release();
  assert.deepEqual(await picked, [
    { is: "refused", name: "a.txt", line: GONE },
    { is: "refused", name: "b.txt", line: GONE },
  ]);
  assert.deepEqual(inDraft(r), ["x.txt"]);
});

test("a pick that nothing interrupts answers each file in the order offered, and stores the files only after the last read", async () => {
  const r = rig();
  r.drafts.draft(MAIN, { place: CHANNEL });
  const late = gated("c.txt");
  const picked = picking(r, {
    place: CHANNEL,
    files: [
      read("a.txt", 3),
      read("p.png", 3, "image/png"),
      { is: "refused", name: "folder", line: "no" },
      late.file,
    ],
  });
  await late.begun;
  assert.deepEqual(inDraft(r), [], "no picked file sits in the draft while a read waits");
  late.release();
  const answer = await picked;
  assert.deepEqual(
    answer.map((one) => [one.is, one.is === "attached" ? one.file.name : one.name]),
    [
      ["attached", "a.txt"],
      ["picture", "p.png"],
      ["refused", "folder"],
      ["attached", "c.txt"],
    ],
  );
  assert.deepEqual(inDraft(r), ["a.txt", "c.txt"]);
});

test("a file the page attaches during a pick's last read is counted when the pick stores its files: the 256 MiB total still holds", async () => {
  const r = rig();
  r.drafts.draft(MAIN, { place: CHANNEL });
  const attach = (name: string, size: number) =>
    r.drafts.attach(MAIN, { place: CHANNEL, name, type: "application/zip", bytes: sized(size) });
  assert.equal(attach("x.zip", 90 * MIB).is, "attached");
  assert.equal(attach("y.zip", 90 * MIB).is, "attached");
  const late = gated("b.bin", 10 * MIB, "application/zip");
  const picked = picking(r, {
    place: CHANNEL,
    files: [read("a.bin", 30 * MIB, "application/zip"), late.file],
  });
  await late.begun;
  // The page attaches a file while the pick reads its last one: with the draft's two it is 250 MiB, and the pick's first is 30 more.
  const z = attach("z.zip", 70 * MIB);
  late.release();
  const answer = await picked;
  const { files } = r.drafts.draft(MAIN, { place: CHANNEL });
  assert.ok(
    files.reduce((sum, file) => sum + file.size + SEAL_OVERHEAD, 0) <= LIMITS.message,
    `the draft holds ${files.map((file) => `${file.name} ${file.size / MIB} MiB`).join(", ")}`,
  );
  assert.equal(z.is, "attached");
  assert.deepEqual(answer, [
    { is: "refused", name: "a.bin", line: TOTAL_LINE },
    { is: "refused", name: "b.bin", line: TOTAL_LINE },
  ]);
  assert.deepEqual(inDraft(r), ["x.zip", "y.zip", "z.zip"]);
});

test("a file the page attaches during a pick's last read is counted with the pictures the pick answered before the file it stores", async () => {
  const r = rig();
  r.drafts.draft(MAIN, { place: CHANNEL });
  const attach = (name: string, size: number) =>
    r.drafts.attach(MAIN, { place: CHANNEL, name, type: "application/zip", bytes: sized(size) });
  assert.equal(attach("x.zip", 90 * MIB).is, "attached");
  const late = gated("b.bin", 10 * MIB, "application/zip");
  const picked = picking(r, {
    place: CHANNEL,
    files: [
      read("p.png", 60 * MIB, "image/png"),
      read("a.bin", 30 * MIB, "application/zip"),
      late.file,
    ],
  });
  await late.begun;
  // `attach` sees the draft alone, 170 MiB; with the picture answered and the pick's first file it would be 260.
  assert.equal(attach("z.zip", 80 * MIB).is, "attached");
  late.release();
  const answer = await picked;
  assert.deepEqual(
    answer.map((one) => [one.is, one.is === "refused" ? one.line : undefined]),
    [
      ["picture", undefined],
      ["refused", TOTAL_LINE],
      ["refused", TOTAL_LINE],
    ],
  );
  assert.deepEqual(inDraft(r), ["x.zip", "z.zip"]);
});

test("a place dropped while a pick reads: no file is said attached and none is left unanswered", async () => {
  const r = rig();
  reads.length = 0;
  const dropping = (name: string): Offered => ({
    is: "offered",
    name,
    type: "text/plain",
    size: 3,
    read: async () => {
      r.drafts.phase({ is: "removed" });
      reads.push(name);
      return { is: "read", name, type: "text/plain", bytes: new Uint8Array(3) };
    },
  });
  const answer = await picking(r, {
    place: CHANNEL,
    files: [
      read("a.txt", 3),
      dropping("b.txt"),
      read("c.txt", 3),
      { is: "refused", name: "folder", line: "no" },
    ],
  });
  assert.deepEqual(answer, [
    { is: "refused", name: "a.txt", line: PLACE_GONE },
    { is: "refused", name: "b.txt", line: PLACE_GONE },
    { is: "refused", name: "c.txt", line: PLACE_GONE },
    { is: "refused", name: "folder", line: "no" },
  ]);
  assert.deepEqual(reads, ["a.txt", "b.txt"], "the third was not read");
  assert.deepEqual(r.drafts.stats(), { bytes: 0, files: 0, entries: 0, places: 0 });
});

test("a pick of a place forgotten while the system panel was open is refused and makes no place", async () => {
  const r = rig();
  r.drafts.draft(MAIN, { place: CHANNEL });
  r.drafts.forgetChannel(ID);
  const answer = await r.drafts.pick(MAIN, {
    place: CHANNEL,
    files: [read("a.txt", 3), { is: "refused", name: "folder", line: "no" }],
  });
  assert.deepEqual(
    answer.map((one) => one.is),
    ["refused", "refused"],
  );
  assert.equal((answer[0] as { name: string }).name, "a.txt");
  assert.deepEqual(r.drafts.stats(), { bytes: 0, files: 0, entries: 0, places: 0 });
});
