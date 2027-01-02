/** The byte writer and reader of the protocol package, and its vector files on the sources. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { decode, isRecord, type Reader, Writer } from "../../src/protocol/bytes.ts";
import { deviceId, recoveryKeyId, relayKeyId, signedId } from "../../src/protocol/ids.ts";
import { EXPORTER_LABEL, labelBytes } from "../../src/protocol/labels.ts";
import { runVectors } from "../../src/protocol/vectors.ts";
import { isRecord as isRecordOfValues } from "../../src/values.ts";

const platform = createNodePlatform();

for (const name of ["encoding", "labels", "ids", "device-entry"]) {
  test(`every case of ${name}.json passes on the sources`, () => {
    const file = JSON.parse(
      readFileSync(join(import.meta.dirname, "vectors", `${name}.json`), "utf8"),
    );
    assert.ok(file.cases.length > 0);
    assert.deepEqual(runVectors(platform, file), []);
  });
}

test("an exporter label vector holds its own label alone, not the other one's", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "labels.json"), "utf8"),
  );
  const [own, relay] = file.cases.filter((c: { op: string }) => c.op === "exporter-label");
  const swapped = [
    { ...own, text: relay.text, output: relay.output },
    { ...relay, text: own.text, output: own.output },
  ];
  assert.deepEqual(runVectors(platform, { ...file, cases: swapped }), [own.name, relay.name]);
});

test("a refusal case whose schema names an unknown type fails, not passes", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "encoding.json"), "utf8"),
  );
  const refusal = file.cases.find(
    (c: { name: string }) => c.name === "u64 at 2^53 does not encode",
  );
  assert.ok(refusal);
  const typo = { ...file, cases: [{ ...refusal, schema: ["u46"], values: [1] }] };
  assert.deepEqual(runVectors(platform, typo), [refusal.name]);
});

test("the writer refuses a value outside its field", () => {
  assert.throws(() => new Writer().u8(256));
  assert.throws(() => new Writer().u16(-1));
  assert.throws(() => new Writer().u32(1.5));
  assert.throws(() => new Writer().u64(2 ** 53));
  assert.throws(() => new Writer().b16(new Uint8Array(15)));
  assert.throws(() => new Writer().pk(new Uint8Array(65)));
  assert.throws(() => new Writer().raw([1, 2] as unknown as Uint8Array));
  assert.throws(() => new Writer().label("é" as never));
  assert.throws(() => new Writer().label("blind-relay/1 message" as never));
  assert.throws(() => new Writer().raw(new DataView(new ArrayBuffer(4)) as never));
});

test("a set is written sorted by its ids, and an id twice is refused", () => {
  const a = new Uint8Array(16).fill(1);
  const b = new Uint8Array(16).fill(2);
  const id = (x: Uint8Array) => x;
  const write = new Writer().set([b, a], id, (w, x) => w.b16(x)).bytes();
  assert.equal(write[4], 1);
  assert.throws(() => new Writer().set([a, a], id, (w, x) => w.b16(x)));
});

test("a decoder returns a failure for every input of another party and never throws", () => {
  const read = (r: Reader) => r.list((x) => x.u16());
  for (const hex of ["", "00", "00000002000100", "ffffffff", "0000000100010000"]) {
    const bytes = Uint8Array.from(Buffer.from(hex, "hex"));
    assert.deepEqual(decode(bytes, read).ok, false, hex);
  }
  assert.deepEqual(decode(Uint8Array.from([0, 0, 0, 1, 0, 9]), read), { ok: true, value: [9] });
  assert.deepEqual(decode("x" as unknown as Uint8Array, read).ok, false);
});

test("a fault inside a read callback is not turned into a failure", () => {
  assert.throws(
    () =>
      decode(new Uint8Array(1), () => {
        throw new TypeError("bug");
      }),
    TypeError,
  );
});

test("the labels come from one table, and a caller gets a copy", () => {
  assert.equal(labelBytes("device-entry")[0], "blind-relay/1 device-entry".length);
  labelBytes("message")[1] = 0;
  assert.equal(labelBytes("message")[1], "blind-relay/1 message".charCodeAt(0));
  assert.throws(() => labelBytes("nothing" as never));
  assert.equal(EXPORTER_LABEL, "EXPORTER-blind-relay/1 binding");
});

test("ids are hashes of their label and the keys", () => {
  const pk = Uint8Array.from([4, ...new Array<number>(64).fill(7)]);
  const keys = { signing: new Uint8Array(1952).fill(7), receiving: new Uint8Array(1249).fill(8) };
  const message = pk; // a bot's message key
  const label = (name: "device-id" | "recovery-id" | "relay-id") => labelBytes(name);
  const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
  const { signing, receiving } = keys;
  assert.deepEqual(
    deviceId(platform, keys),
    platform.sha256(join(label("device-id"), signing, receiving, Uint8Array.of(0))),
  );
  assert.deepEqual(
    deviceId(platform, { ...keys, message }),
    platform.sha256(join(label("device-id"), signing, receiving, Uint8Array.of(1), message)),
  );
  assert.deepEqual(
    recoveryKeyId(platform, keys),
    platform.sha256(join(label("recovery-id"), signing, receiving)),
  );
  assert.deepEqual(
    relayKeyId(platform, signing),
    platform.sha256(join(label("relay-id"), signing)),
  );
  assert.throws(() => relayKeyId(platform, pk), "a P-256 key is no relay key");
  assert.notDeepEqual(deviceId(platform, keys), recoveryKeyId(platform, keys));
  assert.deepEqual(signedId(platform, pk), platform.sha256(pk));
  assert.throws(() => deviceId(platform, { ...keys, signing: signing.slice(1) }));
});

test("what a decoder returns does not alias its input (a Node Buffer is a view)", () => {
  const frame = Buffer.from("01".repeat(16), "hex");
  const got = decode(frame, (r) => r.b16());
  assert.ok(got.ok);
  frame.fill(0xff);
  assert.equal(got.ok && got.value[0], 1);
});

test("a view that is not a Uint8Array is a failure for decode, never a throw", () => {
  const fake = new DataView(new ArrayBuffer(4));
  Object.defineProperty(fake, Symbol.toStringTag, { value: "Uint8Array" });
  assert.equal(decode(fake as never, (r) => r.u8()).ok, false);
  assert.equal(decode(new Int8Array(1) as never, (r) => r.u8()).ok, false);
});

// The protocol imports its own files alone, so it holds its own of `src/values.ts`'s test of a JSON object.
test("the package's test of a JSON object answers as src/values.ts does", () => {
  const values: [unknown, boolean][] = [
    [{}, true],
    [{ a: 1 }, true],
    [Object.create(null), true],
    [new Uint8Array(2), true],
    [new Map(), true],
    [[], false],
    [[{}], false],
    [null, false],
    [undefined, false],
    [0, false],
    ["", false],
    ["{}", false],
    [false, false],
    [() => {}, false],
  ];
  for (const [value, record] of values) {
    assert.equal(isRecord(value), record, inspect(value));
    assert.equal(isRecordOfValues(value), record, inspect(value));
  }
});
