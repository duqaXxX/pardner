/**
 * The copy a device keeps (local copy design 4 and 5): the sealed box of its key and of each file (`copy-box.ts`), and the
 * bytes of `state` and of a thread's file (`copy-format.ts`). The sealed file of copy.json is written apart from the
 * package, by a generator on node:crypto.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { RECEIVE } from "../../src/protocol/app-link-types.ts";
import {
  ascii,
  concat,
  fromHex,
  HYBRID_ENC,
  noBytes,
  toHex,
  uint,
} from "../../src/protocol/bytes.ts";
import {
  COPY_KEY,
  newCopyKey,
  openCopy,
  openCopyKey,
  openState,
  sealCopy,
  sealState,
} from "../../src/protocol/copy-box.ts";
import {
  COPY_FORM,
  type CopyEntry,
  type CopyState,
  decodeState,
  decodeThread,
  encodeState,
  encodeThread,
} from "../../src/protocol/copy-format.ts";
import { idKey } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { head } from "../../src/protocol/items.ts";
import { ITEM } from "../../src/protocol/kinds.ts";
import { labelBytes } from "../../src/protocol/labels.ts";
import type { MessageHeader, Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { Point } from "../../src/protocol/reading.ts";
import { TABLE } from "../../src/protocol/table.ts";
import { runVectors } from "../../src/protocol/vectors.ts";
import { fill } from "../relay/world.ts";

const platform = createNodePlatform();
const flipped = (bytes: Bytes, at: number): Bytes => bytes.map((b, i) => (i === at ? b ^ 1 : b));

const device = fill(0xd1);
const relay = fill(0xe1);
const receiving = (() => {
  const made = platform.makeKeyPair(RECEIVE, "receive");
  assert.ok(made.ok);
  return made.value;
})();

test("the copy's key is 32 random bytes sealed to the device's own key, under its device and its relay", () => {
  const { key, file } = newCopyKey(platform, receiving, device, relay);
  assert.equal(key.length, 32);
  assert.equal(file.length, HYBRID_ENC + 32 + 16);
  assert.deepEqual(openCopyKey(platform, file, device, relay), { ok: true, value: key });
  assert.notDeepEqual(newCopyKey(platform, receiving, device, relay).key, key);
  assert.equal(COPY_KEY, "key");
  // A receiving key that takes no seal is a fault of the caller, which holds its own.
  assert.throws(() => newCopyKey(platform, fill(1, 10), device, relay), RangeError);
  const info = concat([labelBytes("copy-key"), device, relay]);
  const [enc, sealed] = [file.subarray(0, HYBRID_ENC), file.subarray(HYBRID_ENC)];
  assert.deepEqual(platform.hpkeOpen(RECEIVE, enc, info, noBytes(), sealed), {
    ok: true,
    value: key,
  });
});

test("a key file does not open for another device or relay, nor changed, cut, empty or holding other than 32 bytes", () => {
  const { file } = newCopyKey(platform, receiving, device, relay);
  const refused = (bytes: Bytes, of = device, at = relay) =>
    assert.equal(openCopyKey(platform, bytes, of, at).ok, false);
  refused(file, fill(0xd2));
  refused(file, device, fill(0xe2));
  for (const at of [0, HYBRID_ENC - 1, HYBRID_ENC, file.length - 1]) refused(flipped(file, at));
  for (const length of [0, 1, HYBRID_ENC - 1, HYBRID_ENC, file.length - 1])
    refused(file.subarray(0, length));
  refused(concat([file, fill(0, 1)]));
  const info = concat([labelBytes("copy-key"), device, relay]);
  for (const length of [0, 31, 33]) {
    const sealed = platform.hpkeSeal(receiving, info, noBytes(), fill(7, length));
    assert.ok(sealed.ok);
    refused(concat([sealed.value.enc, sealed.value.sealed]));
  }
});

test("a key store that cannot answer throws, which is no file that does not open", () => {
  const { file } = newCopyKey(platform, receiving, device, relay);
  // `no-such-key`: none is held, or the disk under the store did not answer.
  assert.throws(() => openCopyKey(createNodePlatform(), file, device, relay), /receiving key/);
  const locked = {
    ...platform,
    hpkeOpen: () => {
      throw new Error("the enclave is locked");
    },
  };
  assert.throws(() => openCopyKey(locked, file, device, relay), /locked/);
});

test("a file opens with the copy's key under its own 32 random bytes alone: one put in another's place does not", () => {
  const key = platform.random(32);
  const one = sealCopy(platform, key, fill(1, 100));
  const two = sealCopy(platform, key, fill(2, 100));
  assert.equal(one.salt.length, 32);
  assert.notDeepEqual(one.salt, two.salt);
  assert.deepEqual(openCopy(platform, key, one.salt, one.box), { ok: true, value: fill(1, 100) });
  const empty = sealCopy(platform, key, noBytes());
  assert.deepEqual(openCopy(platform, key, empty.salt, empty.box), { ok: true, value: noBytes() });
  const refused = (k: Bytes, salt: Bytes, box: Bytes) =>
    assert.deepEqual(openCopy(platform, k, salt, box), { ok: false, error: "open-failed" });
  refused(key, two.salt, one.box);
  refused(key, one.salt, two.box);
  refused(platform.random(32), one.salt, one.box);
  refused(key, flipped(one.salt, 0), one.box);
  for (const at of [0, one.box.length - 1]) refused(key, one.salt, flipped(one.box, at));
  // A `state` cut short gives a salt and a box of any length.
  for (const length of [0, 31]) refused(key, one.salt.subarray(0, length), one.box);
  for (const length of [0, 15, one.box.length - 1])
    refused(key, one.salt, one.box.subarray(0, length));
});

test("`state` is one file with the salt of its box at its head, and one cut short does not open", () => {
  const key = platform.random(32);
  const file = sealState(platform, key, fill(1, 100));
  const byHand = openCopy(platform, key, file.subarray(0, 32), file.subarray(32));
  assert.deepEqual(byHand, { ok: true, value: fill(1, 100) });
  assert.deepEqual(openState(platform, key, file), byHand);
  for (const length of [0, 31, 32, file.length - 1])
    assert.equal(openState(platform, key, file.subarray(0, length)).ok, false);
});

test("the sealed file of copy.json, written apart from the package, opens and is written again as it was", () => {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, "vectors", "copy.json"), "utf8"));
  assert.deepEqual(runVectors(platform, file), []);
  assert.ok(file.cases.some((c: { fails?: string }) => c.fails === undefined));
  assert.ok(file.cases.some((c: { fails?: string }) => c.fails !== undefined));
  const changed = structuredClone(file);
  changed.cases[0].output = "00";
  assert.deepEqual(runVectors(platform, changed), [changed.cases[0].name]);
});

const ref = (n: number, name: number): Reference => ({ device: fill(n), name: fill(name, 16) });
const header = (over: Partial<MessageHeader> = {}): MessageHeader => ({
  channel: fill(1),
  counter: 1,
  epoch: fill(2),
  sender: fill(3),
  run: fill(4, 16),
  incarnation: fill(5, 16),
  time: 1_790_000_000_000,
  ...head("closing"),
  to: undefined,
  re: undefined,
  thread: undefined,
  blobs: [],
  name: fill(6, 16),
  ...over,
});
const entry = (position: number, over: Partial<MessageHeader> = {}, body?: Bytes): CopyEntry => ({
  position,
  id: fill(position % 251),
  h: header({ counter: position + 1, name: fill(position % 251, 16), ...over }),
  ...(body && { body }),
});

/** Two turns of two threads and a prompt, interleaved as a relay places them. */
const THREAD: CopyEntry[] = [
  entry(3, { ...head("prompt"), to: fill(8), blobs: [fill(1), fill(2)] }, fill(9, 70)),
  entry(4, { ...head("line"), re: ref(8, 20), thread: ref(3, 10) }, noBytes()),
  entry(5, { ...head("closing"), re: ref(8, 20), thread: ref(3, 10) }),
  entry(6, { ...head("line"), re: ref(8, 20), thread: ref(3, 10), time: 0 }, fill(1, 1)),
  entry(70_000, { ...head("change", true), channel: fill(0xfe), thread: ref(3, 10) }),
];

const occurrences = (bytes: Bytes, part: Bytes): number =>
  toHex(bytes).split(toHex(part)).length - 1;

test("a thread's file gives its messages back in the order of their positions", () => {
  const bytes = encodeThread(THREAD);
  assert.deepEqual(decodeThread(bytes), { ok: true, value: THREAD });
  assert.deepEqual(encodeThread([...THREAD].reverse()), bytes, "one set of messages, one file");
  assert.deepEqual(decodeThread(encodeThread([])), { ok: true, value: [] });
});

test("the fields a turn's messages share are written once", () => {
  const run = fill(0xab, 16);
  const part = (position: number) => entry(position, { ...head("line"), re: ref(8, 20), run });
  const bytes = encodeThread([part(1), part(2), part(3)]);
  assert.equal(occurrences(bytes, run), 1);
  // Each of the others takes its position, id, counter, time, name, its count of blobs and the byte of no body.
  assert.equal(bytes.length - encodeThread([part(1), part(2)]).length, 8 + 32 + 4 + 8 + 16 + 4 + 1);
});

// A thread's file taken apart: the form, the kind and the count of turns, then each turn as its shared part, its count of rows
// and its rows. A row with no blob and no body takes `ROW` bytes.
const ROW = 8 + 32 + 4 + 8 + 16 + 4 + 1;
const parts = (position: number, over: Partial<MessageHeader> = {}) => {
  const turn = encodeThread([entry(position, over)]).subarray(6);
  return { shared: turn.subarray(0, turn.length - 4 - ROW), row: turn.subarray(turn.length - ROW) };
};
const turnOf = (shared: Bytes, ...rows: Bytes[]) => concat([shared, uint(rows.length, 4), ...rows]);
const fileOf = (...turns: Bytes[]) =>
  concat([Uint8Array.of(COPY_FORM, 2), uint(turns.length, 4), ...turns]);

test("one set of messages has one byte string: a turn of none, twice or out of order, and a position twice, are refused", () => {
  const [three, five] = [parts(3), parts(5)];
  const [four, other] = [parts(4, head("line")), parts(5, head("line"))];
  assert.deepEqual(three.shared, five.shared, "one turn");
  const interleaved = fileOf(
    turnOf(three.shared, three.row, five.row),
    turnOf(four.shared, four.row),
  );
  const read = decodeThread(interleaved);
  assert.ok(read.ok);
  assert.deepEqual(encodeThread(read.value), interleaved);
  const refused = [
    ["a turn of none", fileOf(turnOf(three.shared))],
    ["rows that descend", fileOf(turnOf(three.shared, five.row, three.row))],
    ["a row twice", fileOf(turnOf(three.shared, three.row, three.row))],
    ["a turn twice", fileOf(turnOf(three.shared, three.row), turnOf(five.shared, five.row))],
    [
      "turns that descend",
      fileOf(turnOf(other.shared, other.row), turnOf(three.shared, three.row)),
    ],
    [
      "a position in two turns",
      fileOf(turnOf(three.shared, three.row, five.row), turnOf(other.shared, other.row)),
    ],
  ] as const;
  for (const [what, bytes] of refused) assert.equal(decodeThread(bytes).ok, false, what);
  for (const twice of [
    [entry(3), entry(3)],
    [entry(3), entry(5), entry(5, head("line"))],
  ]) {
    assert.throws(() => encodeThread(twice), RangeError);
    assert.throws(() => encodeState({ ...NOTHING, newest: twice }), RangeError);
  }
  assert.throws(() => encodeThread([entry(3, { counter: 0 })]), RangeError);
});

const POINT: Point = {
  position: 90_000,
  chain: fill(0x11),
  logs: [{ position: 0, kind: ITEM.device, signed: fill(1, 200), sig: fill(2, 3309) }],
  tombstones: [
    {
      position: 7,
      tombstone: { id: fill(3), kind: ITEM.epoch, channel: fill(1), header: undefined },
    },
    {
      position: 8,
      tombstone: {
        id: fill(4),
        kind: ITEM.message,
        channel: fill(1),
        header: { sender: fill(3), name: fill(9, 16), re: ref(0, 0x80), thread: undefined },
      },
    },
  ],
  stubs: [{ position: 12, id: fill(5), h: header({ re: ref(3, 4) }) }],
  newest: [
    [`${idKey(fill(0xff))} channel-name ${idKey(fill(0))}`, [2, 12]],
    [`${idKey(fill(1))} title ${idKey(fill(3))}`, [89_999]],
  ],
  toFetch: [0, 1, 129, 20_000, 2 ** 40],
  toFetchWhole: [idKey(fill(1)) + refKey(ref(0, 255))],
  unfiled: [idKey(fill(1)) + refKey(ref(0, 255))],
  records: [
    {
      channel: fill(1),
      thread: refKey(ref(3, 10)),
      bot: fill(8),
      positions: [3, 4, 5, 6, 70_000],
      fields: [4, 70_000],
      hash: fill(0x22),
      last: 1_790_000_000_000,
      stepped: 0,
      latest: 1_790_000_000_005,
      open: [refKey(ref(8, 0)), refKey(ref(3, 255))],
      prompts: [
        [refKey(ref(8, 0)), [refKey(ref(3, 20)), refKey(ref(3, 21))]],
        [refKey(ref(8, 1)), []],
      ],
      state: 70_000,
      talk: true,
      left: false,
      withBot: true,
    },
    {
      channel: fill(0xfe),
      thread: refKey(ref(3, 11)),
      positions: [],
      fields: [],
      hash: fill(0),
      last: 0,
      stepped: Number.MAX_SAFE_INTEGER,
      latest: Number.MAX_SAFE_INTEGER,
      open: [],
      prompts: [],
      state: 0,
      talk: false,
      left: true,
      withBot: false,
    },
  ],
};
const STATE: CopyState = {
  point: POINT,
  threads: [
    [idKey(fill(1)) + refKey(ref(3, 10)), fill(0x77), [6, true]],
    [idKey(fill(0xfe)) + refKey(ref(3, 11)), undefined, undefined],
    ["", fill(0), [0, false]],
  ],
  newest: [entry(2, head("channel-name"), fill(1, 20)), entry(12, head("title"))],
};
const NOTHING: CopyState = {
  point: {
    position: 0,
    chain: fill(0),
    logs: [],
    tombstones: [],
    stubs: [],
    newest: [],
    toFetch: [],
    toFetchWhole: [],
    unfiled: [],
    records: [],
  },
  threads: [],
  newest: [],
};

test("the state comes back from its bytes, every part of it, and an empty one too", () => {
  for (const state of [STATE, NOTHING]) {
    const bytes = encodeState(state);
    const read = decodeState(bytes);
    assert.deepEqual(read, { ok: true, value: state });
    assert.deepEqual(encodeState(read.ok ? read.value : NOTHING), bytes);
  }
});

test("a log entry's signature has a signature's length, as a frame's", () => {
  const short = {
    ...POINT,
    logs: [{ position: 0, kind: ITEM.device, signed: fill(1), sig: fill(2, 5) }],
  };
  assert.throws(() => encodeState({ ...NOTHING, point: short }), RangeError);
  const bytes = encodeState(STATE);
  const at = toHex(bytes).indexOf(toHex(concat([uint(3309, 4), fill(2, 3309)]))) / 2;
  assert.ok(at > 0);
  const other = concat([bytes.subarray(0, at), uint(5, 4), fill(2, 5), bytes.subarray(at + 3313)]);
  assert.equal(decodeState(other).ok, false);
});

test("a thread's position takes one byte beside the one before and two further on", () => {
  const of = (positions: number[]) =>
    encodeState({ ...STATE, point: { ...POINT, toFetch: positions } }).length;
  assert.equal(of([9, 10]) - of([9]), 1);
  assert.equal(of([9, 137]) - of([9]), 1, "a gap of 127 others");
  assert.equal(of([9, 138]) - of([9]), 2);
  for (const positions of [[1, 1], [2, 1], [-1], [1.5]])
    assert.throws(() => of(positions), RangeError, String(positions));
});

test("a position written in more bytes than it takes is refused", () => {
  const bytes = encodeState(NOTHING);
  const at = 2 + 8 + 32 + 4 * 4; // `toFetch`, after the form, the kind, the position, the hash and four empty lists
  const withPositions = (...list: number[]) =>
    concat([bytes.subarray(0, at), Uint8Array.of(0, 0, 0, 1, ...list), bytes.subarray(at + 4)]);
  assert.equal(decodeState(withPositions(0)).ok, true);
  assert.equal(decodeState(withPositions(0x80, 0x00)).ok, false);
  assert.equal(decodeState(withPositions(...Array(8).fill(0xff), 0x7f)).ok, false, "past 2^53");
});

// Of the values of the `state` of copy.json: no two fields of a kind are alike, so that two that change places are seen.
const name = (n: number) => fill(n, 16);
const VECTOR_HEADER: MessageHeader = {
  channel: fill(0x21),
  counter: 7,
  epoch: fill(0x22),
  sender: fill(0x23),
  run: name(0x24),
  incarnation: name(0x25),
  time: 1_790_000_000_009,
  type: 1,
  topic: 2,
  closes: true,
  to: fill(0x26),
  re: ref(0x27, 0x28),
  thread: ref(0x29, 0x2a),
  blobs: [fill(0x2b), fill(0x2c)],
  name: name(0x2d),
};
const VECTOR_STATE: CopyState = {
  point: {
    position: 210,
    chain: fill(0x11),
    logs: [{ position: 0, kind: ITEM.device, signed: fill(0x12, 5), sig: fill(0x13, 64) }],
    tombstones: [
      {
        position: 2,
        tombstone: { id: fill(0x14), kind: ITEM.epoch, channel: fill(0x15), header: undefined },
      },
      {
        position: 3,
        tombstone: {
          id: fill(0x16),
          kind: ITEM.message,
          channel: fill(0x17),
          header: {
            sender: fill(0x18),
            name: name(0x19),
            re: ref(0x1a, 0x1b),
            thread: ref(0x1c, 0x1d),
          },
        },
      },
    ],
    stubs: [{ position: 4, id: fill(0x1e), h: VECTOR_HEADER }],
    newest: [["a row of a channel", [5, 6]]],
    toFetch: [4, 200],
    toFetchWhole: ["a thread to fetch"],
    unfiled: ["a thread with no file"],
    records: [
      {
        channel: fill(0x30),
        thread: "a thread",
        bot: fill(0x31),
        positions: [7, 8],
        fields: [8],
        hash: fill(0x32),
        last: 1_790_000_000_001,
        stepped: 1_790_000_000_002,
        latest: 1_790_000_000_004,
        open: ["one open", "another"],
        prompts: [
          ["one open", ["its turn", "its second"]],
          ["over", []],
        ],
        state: 8,
        talk: true,
        left: false,
        withBot: true,
      },
      {
        channel: fill(0x33),
        thread: "a thread that left",
        positions: [],
        fields: [],
        hash: fill(0x34),
        last: 1_790_000_000_003,
        stepped: 0,
        latest: 1_790_000_000_005,
        open: [],
        prompts: [],
        state: 0,
        talk: false,
        left: true,
        withBot: true,
      },
    ],
  },
  threads: [
    ["a thread", fill(0x40), [8, false]],
    ["a thread that left", undefined, undefined],
    ["a third", fill(0x41), [9, true]],
  ],
  newest: [
    { position: 5, id: fill(0x50), h: VECTOR_HEADER, body: ascii("a name") },
    { position: 6, id: fill(0x51), h: { ...VECTOR_HEADER, counter: 8, name: name(0x52) } },
  ],
};

test("the state of copy.json, written apart from the package, is read as the values it was written from", () => {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, "vectors", "copy.json"), "utf8"));
  const state = file.cases.find((c: { op: string }) => c.op === "copy-state");
  assert.ok(state, "a state case");
  assert.deepEqual(decodeState(fromHex(state.output)), { ok: true, value: VECTOR_STATE });
});

test("bytes left over, cut bytes, another form and the other kind of file are refused", () => {
  const files = [
    [encodeState(STATE), decodeState, decodeThread],
    [encodeThread(THREAD), decodeThread, decodeState],
  ] as const;
  for (const [bytes, own, other] of files) {
    assert.equal(bytes[0], COPY_FORM);
    assert.equal(own(concat([bytes, fill(0, 1)])).ok, false, "a byte left over");
    for (const length of [0, 1, 2, 10, bytes.length - 1])
      assert.equal(own(bytes.subarray(0, length)).ok, false, `cut at ${length}`);
    assert.equal(own(concat([Uint8Array.of(COPY_FORM + 1), bytes.subarray(1)])).ok, false);
    assert.equal(other(bytes).ok, false);
  }
});

// Design 5: a copy is never repaired, and the number of its form rises also when a topic gains or changes its mark. A row
// added to the table, or a mark changed, fails here: raise COPY_FORM, then say the marks of the new form.
test("COPY_FORM is pinned to the marks of the table", () => {
  const marked = (mark: string) =>
    Object.entries(TABLE)
      .filter(([, row]) => row.mark === mark)
      .map(([name]) => name)
      .sort()
      .join(" ");
  assert.deepEqual(
    { form: COPY_FORM, copy: marked("copy"), relay: marked("relay"), newest: marked("newest") },
    {
      form: 1,
      copy: "change closing decision ended next not-run note outcome prompt request settings started state text title work work-done",
      relay: "control control-answer line line-change piece",
      newest: "channel channel-name device person profile sidebar usage",
    },
  );
});
