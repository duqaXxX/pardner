/**
 * The frames of the relay's connection (design 6.7): each type's bytes by hand from the table, the
 * length and its limits, and what is refused. The model carries no frames, so these tests hold the
 * design's text (design 9).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { encodeDeviceEntry } from "../../src/protocol/device-log.ts";
import type { HistorySeal } from "../../src/protocol/epochs.ts";
import {
  decodeFrame,
  encodeFrame,
  type Frame,
  frameLength,
  GET_MAX,
  namesOf,
  RING_CODE,
} from "../../src/protocol/frames.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { PUSH_ENVELOPE_MAX } from "../../src/protocol/push.ts";
import { runVectors } from "../../src/protocol/vectors.ts";
import { BUFFERS_NOT_COUNTED, skipOnElectronNode } from "../support/electron-node.ts";

/** The frames that cross before a proof; the handshake ones never cross after it. */
const BEFORE = ["hello", "refused", "prove-active", "prove-recovery", "prove-upload", "enrol"];
const HANDSHAKE = BEFORE.filter((n) => n !== "refused");
/** Decodes as the side that reads this type: the relay reads a device's types, a device the relay's. */
const readFrame = (bytes: Bytes, proven: boolean, side?: "device" | "relay") =>
  decodeFrame(bytes, proven, side ?? ((bytes[4] ?? 0) >= 0x40 ? "device" : "relay"));
const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);
const cat = (...parts: Bytes[]): Bytes => new Uint8Array(Buffer.concat(parts));
const u = (value: number, size: number): Bytes => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(value));
  return new Uint8Array(b.subarray(8 - size));
};
const ascii = (text: string): Bytes => new Uint8Array(Buffer.from(text, "latin1"));
const pk = Uint8Array.of(4, ...fill(9, 64));
const session = { relay: fill(1), deviceNonce: fill(2), relayNonce: fill(3), binding: fill(4) };
const device = { kind: "app" as const, signing: pk, receiving: pk };
const seal: HistorySeal = {
  channel: fill(5),
  epoch: fill(6),
  recipient: fill(7),
  enc: pk,
  sealed: fill(8, 48),
  maker: fill(9),
};
const sealBytes = (): Bytes => {
  const label = Buffer.from("blind-relay/1 history-seal");
  return cat(
    Uint8Array.of(label.length),
    label,
    fill(5),
    fill(6),
    fill(7),
    pk,
    fill(8, 48),
    fill(9),
  );
};
const head = { relay: fill(1), n: 3, chain: fill(7) };
const sig = (n: number): Bytes => fill(n, 64);
const label = (text: string): Bytes => {
  const t = Buffer.from(`blind-relay/1 ${text}`);
  return cat(Uint8Array.of(t.length), t);
};
const D = cat(Uint8Array.of(1), pk, pk);
const common = cat(fill(1), fill(2), fill(3), fill(4));
const headBytes = cat(label("relay-head"), fill(1), u(3, 8), fill(7));

/** Every type with its code and the bytes after the code that the design's table gives. */
const TYPES: [string, number, Frame, Bytes][] = [
  ["hello", 0x40, { type: "hello", relayNonce: fill(3) }, fill(3)],
  [
    "prove-active",
    0x01,
    {
      type: "prove-active",
      proof: { ...session, kind: "active", person: fill(5), device: fill(6) },
      sig: sig(1),
    },
    cat(label("proof-active"), common, fill(5), fill(6), sig(1)),
  ],
  [
    "prove-recovery",
    0x02,
    {
      type: "prove-recovery",
      proof: {
        ...session,
        kind: "recovery",
        person: fill(5),
        recovery: fill(8),
        newDevice: device,
      },
      recoverySig: sig(1),
      deviceSig: sig(2),
    },
    cat(label("proof-recovery"), common, fill(5), fill(8), D, sig(1), sig(2)),
  ],
  [
    "prove-upload",
    0x0a,
    {
      type: "prove-upload",
      proof: { ...session, kind: "upload", device, head },
      deviceSig: sig(1),
      relaySig: sig(2),
    },
    cat(label("proof-upload"), common, D, headBytes, sig(1), sig(2)),
  ],
  ["refused", 0x48, { type: "refused", reason: 6 }, Uint8Array.of(6)],
  ["served", 0x41, { type: "served", incarnation: fill(5, 16) }, fill(5, 16)],
  ["read", 0x03, { type: "read", from: 7 }, u(7, 8)],
  [
    "position",
    0x42,
    { type: "position", from: 7, incarnation: fill(5, 16) },
    cat(u(7, 8), fill(5, 16)),
  ],
  [
    "head",
    0x49,
    { type: "head", n: 3, chain: fill(7), sig: sig(1) },
    cat(u(3, 8), fill(7), sig(1)),
  ],
  [
    "item",
    0x43,
    { type: "item", position: 2, kind: 4, signed: fill(5, 10), sig: sig(1) },
    cat(u(2, 8), Uint8Array.of(4), u(10, 4), fill(5, 10), sig(1)),
  ],
  ["read-light", 0x0e, { type: "read-light", from: 7 }, u(7, 8)],
  [
    "stub",
    0x4a,
    { type: "stub", position: 2, id: fill(5), header: fill(6, 40) },
    cat(u(2, 8), fill(5), u(40, 4), fill(6, 40)),
  ],
  [
    "get",
    0x0f,
    { type: "get", request: 9, positions: [{ position: 3 }, { position: 8 }] },
    cat(u(9, 4), u(2, 4), u(3, 8), u(8, 8)),
  ],
  [
    "got",
    0x4b,
    { type: "got", request: 9, position: 2, kind: 4, signed: fill(5, 10), sig: sig(1) },
    cat(u(9, 4), u(2, 8), Uint8Array.of(4), u(10, 4), fill(5, 10), sig(1)),
  ],
  [
    "submit",
    0x04,
    { type: "submit", request: 9, kind: 1, signed: fill(5, 10), sig: sig(1) },
    cat(u(9, 4), Uint8Array.of(1), u(10, 4), fill(5, 10), sig(1)),
  ],
  ["result", 0x44, { type: "result", request: 9, code: 11 }, cat(u(9, 4), Uint8Array.of(11))],
  [
    "give-seal",
    0x05,
    { type: "give-seal", request: 9, seal, sig: sig(1) },
    cat(u(9, 4), sealBytes(), sig(1)),
  ],
  [
    "seals",
    0x45,
    {
      type: "seals",
      items: [
        { seal, sig: sig(1) },
        { seal, sig: sig(2) },
      ],
    },
    cat(u(2, 4), sealBytes(), sig(1), sealBytes(), sig(2)),
  ],
  [
    "put-blob",
    0x06,
    { type: "put-blob", request: 9, blob: fill(5), size: 100, offset: 40, chunk: fill(6, 3) },
    cat(u(9, 4), fill(5), u(100, 8), u(40, 8), u(3, 4), fill(6, 3)),
  ],
  [
    "get-blob",
    0x07,
    { type: "get-blob", request: 9, blob: fill(5), offset: 40 },
    cat(u(9, 4), fill(5), u(40, 8)),
  ],
  [
    "blob",
    0x46,
    { type: "blob", request: 9, size: 100, offset: 40, chunk: fill(6, 3) },
    cat(u(9, 4), u(100, 8), u(40, 8), u(3, 4), fill(6, 3)),
  ],
  ["recovery-log", 0x08, { type: "recovery-log", request: 9 }, u(9, 4)],
  [
    "log",
    0x47,
    {
      type: "log",
      request: 9,
      entries: [
        { signed: fill(5, 4), sig: sig(1) },
        { signed: fill(6, 2), sig: sig(2) },
      ],
    },
    cat(u(9, 4), u(2, 4), u(4, 4), fill(5, 4), sig(1), u(2, 4), fill(6, 2), sig(2)),
  ],
  [
    "upload-done",
    0x0c,
    { type: "upload-done", request: 9, head, sig: sig(1) },
    cat(u(9, 4), headBytes, sig(1)),
  ],
  ["watch", 0x10, { type: "watch" }, new Uint8Array()],
  ["present", 0x4c, { type: "present", bots: [fill(3), fill(5)] }, cat(u(2, 4), fill(3), fill(5))],
  [
    "ring",
    0x13,
    {
      type: "ring",
      request: 9,
      token: fill(0xab),
      environment: "production",
      topic: "com.example.phone",
      collapse: fill(5),
      expiry: 1_800_000_000_000,
      envelope: fill(6, 40),
    },
    cat(
      u(9, 4),
      u(32, 4),
      fill(0xab),
      Uint8Array.of(2),
      u(17, 4),
      ascii("com.example.phone"),
      fill(5),
      u(1_800_000_000_000, 8),
      u(40, 4),
      fill(6, 40),
    ),
  ],
  ["about", 0x11, { type: "about" }, new Uint8Array()],
  ["about-is", 0x4d, { type: "about-is", version: "0.17.0" }, cat(u(6, 4), ascii("0.17.0"))],
  ["min-app-is", 0x4e, { type: "min-app-is", version: "0.23.0" }, cat(u(6, 4), ascii("0.23.0"))],
  [
    "enrol",
    0x0d,
    { type: "enrol", secret: fill(5), signed: fill(6, 4), sig: sig(1) },
    cat(fill(5), u(4, 4), fill(6, 4), sig(1)),
  ],
];

for (const [name, code, frame, body] of TYPES) {
  test(`a ${name} frame is its length, ${code.toString(16)}, then its fields (6.7)`, () => {
    const bytes = cat(u(body.length + 1, 4), Uint8Array.of(code), body);
    const proven = !BEFORE.includes(name);
    assert.deepEqual(encodeFrame(frame, proven), bytes);
    assert.deepEqual(readFrame(bytes, proven), { ok: true, value: frame });
  });
}

const framed = (code: number, body: Bytes): Bytes =>
  cat(u(body.length + 1, 4), Uint8Array.of(code), body);

test("a got of item-kind 5 holds a tombstone in place of the signed bytes and the signature, as an item does (6.7)", () => {
  const tombstone = {
    id: fill(1),
    kind: 4,
    channel: fill(2),
    header: { sender: fill(3), name: fill(4, 16) },
  };
  const frame: Frame = { type: "got", request: 9, position: 2, kind: 5, tombstone };
  const body = cat(
    u(9, 4),
    u(2, 8),
    Uint8Array.of(5),
    fill(1),
    Uint8Array.of(4),
    fill(2),
    Uint8Array.of(1),
    fill(3),
    fill(4, 16),
    Uint8Array.of(0, 0),
  );
  assert.deepEqual(encodeFrame(frame, true), framed(0x4b, body));
  assert.deepEqual(readFrame(framed(0x4b, body), true), {
    ok: true,
    value: {
      ...frame,
      tombstone: {
        ...tombstone,
        header: { ...tombstone.header, re: undefined, thread: undefined },
      },
    },
  });
  const withSigned = cat(u(9, 4), u(2, 8), Uint8Array.of(5), u(10, 4), fill(5, 10), sig(1));
  assert.equal(
    readFrame(framed(0x4b, withSigned), true).ok,
    false,
    "signed bytes after item-kind 5",
  );
});

test("a get names its positions as a list and the frame carries them as they come; the relay's answer to a bad list is a result (6.7)", () => {
  for (const positions of [[], [5, 3], [4, 4]]) {
    const frame: Frame = {
      type: "get",
      request: 1,
      positions: positions.map((position) => ({ position })),
    };
    assert.deepEqual(readFrame(encodeFrame(frame, true), true), { ok: true, value: frame });
  }
  assert.equal(GET_MAX, 256);
  assert.equal(
    readFrame(framed(0x0f, cat(u(1, 4), u(0xffffff, 4))), true).ok,
    false,
    "a count past the bytes",
  );
});

test("a present is a set of device ids: ascending as unsigned bytes, none twice, none short, nothing left over, and it encodes as it decodes (6.7, crypto 3)", () => {
  const [low, mid, high] = [fill(0), Uint8Array.of(...fill(0, 31), 1), fill(255)];
  const frame = (...bots: Bytes[]): Bytes => framed(0x4c, cat(u(bots.length, 4), ...bots));
  for (const bots of [[], [mid], [low, mid, high]]) {
    const bytes = frame(...bots);
    assert.deepEqual(encodeFrame({ type: "present", bots }, true), bytes);
    assert.deepEqual(readFrame(bytes, true), { ok: true, value: { type: "present", bots } });
  }
  for (const [what, bytes] of [
    ["out of order", frame(mid, low)],
    ["the last one first", frame(low, high, mid)],
    ["an id twice", frame(mid, mid)],
    ["a count past the bytes", framed(0x4c, u(0xffffff, 4))],
    ["a count of 2 over one id", framed(0x4c, cat(u(2, 4), low))],
    ["an id of 31 bytes", framed(0x4c, cat(u(1, 4), low.subarray(1)))],
    ["a byte left over", framed(0x4c, cat(u(1, 4), low, Uint8Array.of(0)))],
    ["no count", framed(0x4c, new Uint8Array())],
  ] as const)
    assert.equal(readFrame(bytes, true).ok, false, what);
  assert.throws(() => encodeFrame({ type: "present", bots: [mid, mid] }, true), RangeError);
  assert.deepEqual(
    encodeFrame({ type: "present", bots: [high, low] }, true),
    frame(low, high),
    "the writer sorts, as the package's every set does",
  );
});

test("a watch has no field: a byte after its type is refused (6.7)", () => {
  assert.equal(readFrame(framed(0x10, Uint8Array.of(0)), true).ok, false);
  assert.deepEqual(encodeFrame({ type: "watch" }, true), framed(0x10, new Uint8Array()));
});

test("an about has no field: a byte after its type is refused, and the encoder writes the bare type (6.7)", () => {
  assert.equal(readFrame(framed(0x11, Uint8Array.of(0)), true).ok, false);
  assert.deepEqual(encodeFrame({ type: "about" }, true), framed(0x11, new Uint8Array()));
  assert.deepEqual(readFrame(framed(0x11, new Uint8Array()), true), {
    ok: true,
    value: { type: "about" },
  });
});

/** An `about-is` as bytes: the version's length, then `text`; `declared` says another length. */
const isFrame = (text: Bytes | string, declared?: number): Bytes => {
  const body = typeof text === "string" ? ascii(text) : text;
  return framed(0x4d, cat(u(declared ?? body.length, 4), body));
};

test("an about-is holds the relay's version as ASCII, 1 to 64 bytes in the grammar of readableVersion, and the encoder writes what the decoder reads (6.7, crypto 3)", () => {
  const long = `1.0.0-${"a".repeat(58)}`; // 64 bytes
  for (const version of ["0.17.0", "1.0.0-rc.1", "10.20.30", "0.0.0", "1.0.0-0A-b.9", long]) {
    const bytes = isFrame(version);
    assert.deepEqual(encodeFrame({ type: "about-is", version }, true), bytes, version);
    assert.deepEqual(readFrame(bytes, true), { ok: true, value: { type: "about-is", version } });
  }
  assert.equal(long.length, 64);
});

const REFUSED_VERSIONS: [string, Bytes][] = [
  ["a byte left over", framed(0x4d, cat(u(6, 4), ascii("0.17.0"), Uint8Array.of(0)))],
  ["a length past the end", isFrame("0.17.0", 7)],
  ["a length of 2^32 - 1", isFrame("0.17.0", 0xffffffff)],
  ["no length", framed(0x4d, new Uint8Array())],
  ["an empty string", isFrame("")],
  ["65 bytes", isFrame(`1.0.0-${"a".repeat(59)}`)],
  ["200,000 bytes", isFrame(`1.0.0-${"a".repeat(200_000)}`)],
  ["a byte past 0x7f", isFrame(Uint8Array.of(...ascii("1.0.0-"), 0x80))],
  ["a letter with an accent (UTF-8)", isFrame(new Uint8Array(Buffer.from("1.0.0-é")))],
  ["only two numbers", isFrame("1.2")],
  ["a leading zero", isFrame("01.2.3")],
  ["build metadata", isFrame("1.2.3+b")],
  ["a space", isFrame("1.2.3 ")],
  ["a space inside", isFrame("1.2. 3")],
  ["a line feed", isFrame("1.2.3\n")],
  ["a zero byte", isFrame(Uint8Array.of(...ascii("1.2.3"), 0))],
  ["a v in front", isFrame("v1.2.3")],
  ["an empty pre-release", isFrame("1.2.3-")],
  ["a pre-release with a leading zero number", isFrame("1.2.3-01")],
];

test("an about-is the grammar or the length does not read is refused: bytes left over, a length past the end, empty, over 64, a byte past 0x7f, any text readableVersion refuses (6.7)", () => {
  for (const [what, bytes] of REFUSED_VERSIONS)
    assert.equal(readFrame(bytes, true).ok, false, what);
});

test("the encoder of an about-is throws on what the decoder refuses (6.7)", () => {
  for (const version of [
    "",
    `1.0.0-${"a".repeat(59)}`,
    "1.0.0-é",
    "1.2",
    "01.2.3",
    "1.2.3+b",
    "1.2.3 ",
    "1.2.3\n",
    "v1.2.3",
  ])
    assert.throws(() => encodeFrame({ type: "about-is", version }, true), RangeError, version);
  assert.throws(
    () => encodeFrame({ type: "about-is", version: 1 } as unknown as Frame, true),
    RangeError,
  );
  assert.throws(
    () => encodeFrame({ type: "about-is", version: ascii("0.17.0") } as unknown as Frame, true),
    RangeError,
  );
});

test("neither frame crosses before a proof, and each is read by one side alone (6.7, crypto 3)", () => {
  const about = framed(0x11, new Uint8Array());
  const aboutIs = isFrame("0.17.0");
  assert.equal(readFrame(about, false).ok, false, "an about before a proof");
  assert.equal(readFrame(aboutIs, false).ok, false, "an about-is before a proof");
  assert.equal(decodeFrame(about, true, "device").ok, false, "an about read by a device");
  assert.equal(decodeFrame(aboutIs, true, "relay").ok, false, "an about-is read by the relay");
  assert.throws(() => encodeFrame({ type: "about" }, false), RangeError);
  assert.throws(() => encodeFrame({ type: "about-is", version: "0.17.0" }, false), RangeError);
});

test("a min-app-is holds the oldest app as an about-is holds the relay's version, under its own code: the same texts read and refused, after a proof alone, by a device alone (#705, 6.7)", () => {
  const asMinimum = (bytes: Bytes): Bytes => Uint8Array.from(bytes, (b, i) => (i === 4 ? 0x4e : b));
  for (const version of ["0.0.0", "1.0.0-rc.1", `1.0.0-${"a".repeat(58)}`]) {
    const bytes = asMinimum(isFrame(version));
    assert.deepEqual(encodeFrame({ type: "min-app-is", version }, true), bytes, version);
    assert.deepEqual(readFrame(bytes, true), {
      ok: true,
      value: { type: "min-app-is", version },
    });
  }
  for (const [what, bytes] of REFUSED_VERSIONS)
    assert.equal(readFrame(asMinimum(bytes), true).ok, false, what);
  for (const version of ["", "1.2", "v1.2.3", `1.0.0-${"a".repeat(59)}`])
    assert.throws(() => encodeFrame({ type: "min-app-is", version }, true), RangeError, version);
  const bytes = asMinimum(isFrame("0.23.0"));
  assert.equal(readFrame(bytes, false).ok, false, "before a proof");
  assert.equal(decodeFrame(bytes, true, "relay").ok, false, "read by the relay");
  assert.throws(() => encodeFrame({ type: "min-app-is", version: "0.23.0" }, false), RangeError);
});

const ring = {
  type: "ring",
  request: 9,
  token: fill(0xab),
  environment: "sandbox",
  topic: "com.example.phone",
  collapse: fill(5),
  expiry: 7,
  envelope: fill(6, 40),
} as const;

test("a ring's token, topic and envelope are held to their bounds, and its environment is one of two (push design 5, crypto 3)", () => {
  const body = (
    over: { token?: Bytes; environment?: number; topic?: string; envelope?: Bytes } = {},
  ) => {
    const { token = fill(1), environment = 1, topic = "a.b", envelope = fill(6, 4) } = over;
    return framed(
      0x13,
      cat(
        u(9, 4),
        u(token.length, 4),
        token,
        Uint8Array.of(environment),
        u(topic.length, 4),
        ascii(topic),
        fill(5),
        u(7, 8),
        u(envelope.length, 4),
        envelope,
      ),
    );
  };
  const read = (bytes: Bytes) => decodeFrame(bytes, true, "relay").ok;
  for (const [what, over] of [
    ["the smallest of each", { token: fill(1, 1), topic: "a", envelope: fill(1, 1) }],
    [
      "the largest of each",
      { token: fill(1, 256), topic: "a".repeat(255), envelope: fill(1, PUSH_ENVELOPE_MAX) },
    ],
  ] as const)
    assert.equal(read(body(over)), true, what);
  for (const [what, over] of [
    ["an empty token", { token: new Uint8Array() }],
    ["a token of 257 bytes", { token: fill(1, 257) }],
    ["environment 0", { environment: 0 }],
    ["environment 3", { environment: 3 }],
    ["an empty topic", { topic: "" }],
    ["a topic of 256 bytes", { topic: "a".repeat(256) }],
    ["a topic with a slash", { topic: "a/b" }],
    ["a topic with a byte past 0x7f", { topic: "a\u00e9" }],
    ["an empty envelope", { envelope: new Uint8Array() }],
    ["an envelope past the largest", { envelope: fill(1, PUSH_ENVELOPE_MAX + 1) }],
  ] as const)
    assert.equal(read(body(over)), false, what);
  for (const [what, over] of [
    ["an empty token", { token: new Uint8Array() }],
    ["a token of 257 bytes", { token: fill(1, 257) }],
    ["no such environment", { environment: "test" }],
    ["a topic with a space", { topic: "a b" }],
    ["an envelope past the largest", { envelope: fill(1, PUSH_ENVELOPE_MAX + 1) }],
    ["a collapse id of 16 bytes", { collapse: fill(5, 16) }],
  ] as const)
    assert.throws(
      () => encodeFrame({ ...ring, ...over } as unknown as Frame, true),
      RangeError,
      what,
    );
  assert.equal(decodeFrame(encodeFrame(ring, true), true, "device").ok, false, "read by a device");
  assert.throws(() => encodeFrame(ring, false), RangeError);
});

test("a result says dead, failed or off to a ring (push design 5)", () => {
  assert.deepEqual(RING_CODE, { dead: 13, failed: 14, off: 15 });
  for (const code of Object.values(RING_CODE)) {
    const bytes = framed(0x44, cat(u(9, 4), Uint8Array.of(code)));
    assert.deepEqual(encodeFrame({ type: "result", request: 9, code }, true), bytes);
    assert.equal(readFrame(bytes, true).ok, true, String(code));
  }
});

test("the type 0x0b stays unused and 0x09 retired", () => {
  for (const code of [0x0b, 0x09])
    assert.equal(readFrame(framed(code, fill(1, 8)), true, "relay").ok, false);
});

test("before a proof a frame is at most 4,096 bytes, after it 1 MiB; one past its limit is refused", () => {
  assert.deepEqual(frameLength(u(4096, 4), false), { ok: true, value: 4096 });
  assert.equal(frameLength(u(4097, 4), false).ok, false);
  assert.deepEqual(frameLength(u(1_048_576, 4), true), { ok: true, value: 1_048_576 });
  assert.equal(frameLength(u(1_048_577, 4), true).ok, false);
  assert.equal(frameLength(u(0, 4), true).ok, false, "no type byte");
  assert.equal(frameLength(u(5, 3), true).ok, false, "a length of three bytes");
  const rest = 1_048_576 - (1 + 4 + 1 + 4 + 64); // the type, request, kind, length and signature
  const biggest: Frame = {
    type: "submit",
    request: 1,
    kind: 1,
    signed: fill(1, rest),
    sig: sig(1),
  };
  assert.equal(encodeFrame(biggest, true).length, 4 + 1_048_576);
  assert.equal(readFrame(encodeFrame(biggest, true), true).ok, true);
  assert.throws(() => encodeFrame({ ...biggest, signed: fill(1, rest + 1) }, true), RangeError);
  assert.equal(
    readFrame(
      framed(0x04, cat(u(1, 4), Uint8Array.of(1), u(rest + 1, 4), fill(1, rest + 1), sig(1))),
      true,
    ).ok,
    false,
  );
  const proof = TYPES[1] as (typeof TYPES)[number];
  assert.equal(readFrame(encodeFrame(proof[2], false), false).ok, true, "a proof fits before one");
  assert.equal(readFrame(cat(u(4097, 4), Uint8Array.of(0x40), fill(1, 4096)), false).ok, false);
});

test("before a proof only the proofs, hello, refused and enrol are taken; after it hello, the proofs and enrol are not", () => {
  for (const [name, , frame] of TYPES) {
    const state = !BEFORE.includes(name);
    const bytes = encodeFrame(frame, state);
    assert.equal(readFrame(bytes, false).ok, BEFORE.includes(name), `${name} before a proof`);
    assert.equal(readFrame(bytes, true).ok, !HANDSHAKE.includes(name), `${name} after a proof`);
    // encode follows the same rule as decode (7b-CR4)
    if (state) assert.throws(() => encodeFrame(frame, false), RangeError, name);
    if (HANDSHAKE.includes(name)) assert.throws(() => encodeFrame(frame, true), RangeError, name);
  }
});

test("each side decodes only the other's types: below 0x40 from a device, from 0x40 on from the relay", () => {
  for (const [name, code, frame] of TYPES) {
    const bytes = encodeFrame(frame, !BEFORE.includes(name));
    const [reader, other] =
      code >= 0x40 ? (["device", "relay"] as const) : (["relay", "device"] as const);
    assert.equal(
      decodeFrame(bytes, !BEFORE.includes(name), reader).ok,
      true,
      `${name} read by the ${reader}`,
    );
    assert.equal(
      decodeFrame(bytes, !BEFORE.includes(name), other).ok,
      false,
      `${name} read by the ${other}`,
    );
  }
});

test("a retired or unknown code is refused: refused 4, results 6 and 10, and types no table names", () => {
  assert.equal(
    readFrame(framed(0x48, Uint8Array.of(4)), true).ok,
    false,
    "4 (restoring) is retired",
  );
  for (const reason of [0, 7, 255])
    assert.equal(readFrame(framed(0x48, Uint8Array.of(reason)), true).ok, false);
  for (const reason of [1, 2, 3, 5, 6])
    assert.equal(readFrame(framed(0x48, Uint8Array.of(reason)), true).ok, true);
  for (const code of [6, 10, 16, 255])
    assert.equal(
      readFrame(framed(0x44, cat(u(1, 4), Uint8Array.of(code))), true).ok,
      false,
      `result ${code}`,
    );
  for (const code of [0, 1, 2, 3, 4, 5, 7, 8, 9, 11, 12, 13, 14, 15])
    assert.equal(
      readFrame(framed(0x44, cat(u(1, 4), Uint8Array.of(code))), true).ok,
      true,
      `result ${code}`,
    );
  // @ts-expect-error a retired code is no value of the field's type
  assert.throws(() => encodeFrame({ type: "refused", reason: 4 }, true), RangeError);
  // @ts-expect-error a retired code is no value of the field's type
  assert.throws(() => encodeFrame({ type: "result", request: 1, code: 6 }, true), RangeError);
  // @ts-expect-error a retired code is no value of the field's type
  assert.throws(() => encodeFrame({ type: "result", request: 1, code: 10 }, true), RangeError);
  for (const type of [0x00, 0x09, 0x0b, 0x3f, 0x4a, 0x7f, 0xff])
    assert.equal(readFrame(framed(type, fill(1, 8)), true).ok, false, `type ${type}`);
  assert.throws(() => encodeFrame({ type: "nothing" } as unknown as Frame, true), RangeError);
  assert.throws(
    () => encodeFrame({ type: "upload-items", request: 9, items: [] } as unknown as Frame, true),
    RangeError,
  );
});

test("a list too large for one frame spans several frames, each of which encodes and decodes (6.7)", () => {
  const rows = Array.from({ length: 3200 }, () => ({ seal, sig: sig(1) }));
  assert.throws(() => encodeFrame({ type: "seals", items: rows }, true), RangeError);
  const parts: Frame[] = [];
  for (let at = 0; at < rows.length; at += 1600)
    parts.push({ type: "seals", items: rows.slice(at, at + 1600) });
  const back = parts.flatMap((part) => {
    const read = readFrame(encodeFrame(part, true), true);
    assert.ok(read.ok && read.value.type === "seals");
    return read.ok && read.value.type === "seals" ? read.value.items : [];
  });
  assert.deepEqual(back, rows);
});

test("a SPEC entry that reuses a retired code throws when the names are built", () => {
  assert.throws(() => namesOf({ again: [0x09, ""] }, new Set([0x09])), RangeError);
});

test("a frame whose bytes do not fit its length or its fields is refused", () => {
  const good = encodeFrame({ type: "read", from: 7 }, true);
  assert.equal(readFrame(cat(good, Uint8Array.of(0)), true).ok, false, "a byte past the length");
  assert.equal(readFrame(good.slice(0, -1), true).ok, false, "a byte short");
  assert.equal(
    readFrame(framed(0x03, cat(u(7, 8), Uint8Array.of(0))), true).ok,
    false,
    "a byte left in the body",
  );
  assert.equal(readFrame(framed(0x03, u(7, 7)), true).ok, false, "a field cut");
  assert.equal(readFrame(framed(0x03, fill(0xff, 8)), true).ok, false, "a u64 past 2^53 - 1");
  assert.equal(
    readFrame(framed(0x43, cat(u(1, 8), Uint8Array.of(5), u(0, 4), sig(1))), true).ok,
    false,
    "item kind 5",
  );
  assert.equal(
    readFrame(framed(0x43, cat(u(1, 8), Uint8Array.of(0), u(0, 4), sig(1))), true).ok,
    false,
    "item kind 0",
  );
  assert.equal(
    readFrame(framed(0x47, cat(u(1, 4), u(0xffffff, 4))), true).ok,
    false,
    "a count past the bytes",
  );
  assert.equal(readFrame(framed(0x40, fill(3, 33)), false).ok, false);
  assert.equal(readFrame(new Uint8Array(3), true).ok, false);
  assert.equal(readFrame("a" as unknown as Bytes, true).ok, false);
});

test("a proof frame carries the proof of its own kind, and a signature that is not 64 bytes does not encode", () => {
  const body = cat(label("proof-active"), common, fill(5), fill(6), sig(1), sig(2));
  assert.equal(
    readFrame(framed(0x02, body), false).ok,
    false,
    "an active proof in a recovery frame",
  );
  const [, , active] = TYPES[1] as (typeof TYPES)[number];
  const proof = (active as Extract<Frame, { type: "prove-active" }>).proof;
  const wrong = { type: "prove-recovery", proof, recoverySig: sig(1), deviceSig: sig(2) };
  assert.throws(() => encodeFrame(wrong as unknown as Frame, false), RangeError);
  const short = { ...(active as Extract<Frame, { type: "prove-active" }>), sig: fill(1, 63) };
  assert.throws(() => encodeFrame(short, false), RangeError);
});

test("the vectors of frames.json pass, and a changed expectation is named", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "frames.json"), "utf8"),
  );
  const platform = createNodePlatform();
  assert.deepEqual(runVectors(platform, file), []);
  assert.ok(file.cases.length >= 28);
  const changed = structuredClone(file);
  changed.cases[0].output = "00";
  assert.deepEqual(runVectors(platform, changed), [changed.cases[0].name]);
});

test("an enrol frame carrying a real genesis entry fits the 4,096 bytes before a proof, and has no request id (6.7)", () => {
  const signed = encodeDeviceEntry({
    seq: 0,
    kind: "genesis",
    device,
    recovery: device,
    signer: fill(1),
  });
  const frame: Frame = { type: "enrol", secret: fill(5), signed, sig: sig(1) };
  const bytes = encodeFrame(frame, false);
  assert.ok(bytes.length < 1024, `${bytes.length} bytes`);
  assert.deepEqual(readFrame(bytes, false), { ok: true, value: frame });
  assert.equal(readFrame(bytes, true).ok, false, "refused after a proof");
  assert.equal(decodeFrame(bytes, false, "device").ok, false, "a device never reads it");
});

const tombstone = {
  id: fill(1),
  kind: 4,
  channel: fill(2),
  header: { sender: fill(3), name: fill(4, 16), re: undefined, thread: undefined },
};
const tombstoneBytes = cat(
  fill(1),
  Uint8Array.of(4),
  fill(2),
  Uint8Array.of(1),
  fill(3),
  fill(4, 16),
  Uint8Array.of(0, 0),
);

test("deletion design 4: an item of kind 5 is position, 5 and a tombstone, with no signature", () => {
  const frame: Frame = { type: "item", position: 7, kind: 5, tombstone };
  const bytes = framed(0x43, cat(u(7, 8), Uint8Array.of(5), tombstoneBytes));
  assert.deepEqual(encodeFrame(frame, true), bytes);
  assert.deepEqual(readFrame(bytes, true), { ok: true, value: frame });
  assert.equal(decodeFrame(bytes, true, "relay").ok, false, "a relay never reads an item");
  assert.equal(readFrame(cat(bytes, Uint8Array.of(0)), true).ok, false);
  assert.equal(
    readFrame(framed(0x43, cat(u(7, 8), Uint8Array.of(5), tombstoneBytes, sig(1))), true).ok,
    false,
    "a signature after it",
  );
  assert.equal(
    readFrame(framed(0x43, cat(u(7, 8), Uint8Array.of(5), tombstoneBytes.slice(0, -2))), true).ok,
    false,
  );
});

test("deletion design 12.3: an item of kind 5 carries the tombstone's thread, which a device reads from the frame", () => {
  const thread = { device: fill(7), name: fill(8, 16) };
  const withThread: Frame = {
    type: "item",
    position: 7,
    kind: 5,
    tombstone: { ...tombstone, header: { ...tombstone.header, thread } },
  };
  const bytes = framed(
    0x43,
    cat(
      u(7, 8),
      Uint8Array.of(5),
      tombstoneBytes.slice(0, -1),
      Uint8Array.of(1),
      fill(7),
      fill(8, 16),
    ),
  );
  assert.deepEqual(encodeFrame(withThread, true), bytes);
  assert.deepEqual(readFrame(bytes, true), { ok: true, value: withThread });
});

test("deletion design 4: an item and a submit of kind 6 are a deletion as var(signed) and a signature", () => {
  const item: Frame = { type: "item", position: 2, kind: 6, signed: fill(5, 10), sig: sig(1) };
  const bytes = framed(0x43, cat(u(2, 8), Uint8Array.of(6), u(10, 4), fill(5, 10), sig(1)));
  assert.deepEqual(encodeFrame(item, true), bytes);
  assert.deepEqual(readFrame(bytes, true), { ok: true, value: item });
  const submit: Frame = { type: "submit", request: 9, kind: 6, signed: fill(5, 10), sig: sig(1) };
  const sent = framed(0x04, cat(u(9, 4), Uint8Array.of(6), u(10, 4), fill(5, 10), sig(1)));
  assert.deepEqual(encodeFrame(submit, true), sent);
  assert.deepEqual(readFrame(sent, true), { ok: true, value: submit });
});

test("deletion design 4: a submit of kind 5 is refused, both ways", () => {
  const sent = framed(0x04, cat(u(9, 4), Uint8Array.of(5), tombstoneBytes));
  assert.equal(readFrame(sent, true).ok, false);
  const asSigned = framed(0x04, cat(u(9, 4), Uint8Array.of(5), u(10, 4), fill(5, 10), sig(1)));
  assert.equal(readFrame(asSigned, true).ok, false);
  const submit = { type: "submit", request: 9, kind: 5, signed: fill(5, 10), sig: sig(1) };
  assert.throws(() => encodeFrame(submit as unknown as Frame, true), RangeError);
});

test("deletion design 4: a result of code 12 is deleted", () => {
  const frame: Frame = { type: "result", request: 9, code: 12 };
  const bytes = framed(0x44, cat(u(9, 4), Uint8Array.of(12)));
  assert.deepEqual(encodeFrame(frame, true), bytes);
  assert.deepEqual(readFrame(bytes, true), { ok: true, value: frame });
  assert.equal(readFrame(framed(0x44, cat(u(9, 4), Uint8Array.of(16))), true).ok, false);
});

// Every piece of a file goes through these two, and each copy more is memory that waits for a collection (#735).
test("a piece of a file is copied twice to write its frame, and once out of a frame that is whole", {
  skip: skipOnElectronNode(BUFFERS_NOT_COUNTED),
}, () => {
  const size = 512 * 1024;
  /** What `run` allocates in array buffers, in pieces; a collection in between can only make it less. */
  const pieces = <T>(run: () => T): [number, T] => {
    const before = process.memoryUsage().arrayBuffers;
    const out = run();
    return [(process.memoryUsage().arrayBuffers - before) / size, out];
  };
  const chunk = fill(7, size);
  const put = { type: "put-blob", request: 1, blob: fill(1), size, offset: 0, chunk } as const;
  const [written, frame] = pieces(() => encodeFrame(put, true));
  assert.ok(written < 2.5, `${written} pieces to write a frame`);
  const [read, got] = pieces(() => readFrame(frame, true));
  assert.ok(read < 1.5, `${read} pieces to read a frame`);
  assert.deepEqual(got, { ok: true, value: put });
});
