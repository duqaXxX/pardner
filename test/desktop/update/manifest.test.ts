/**
 * The signed manifest of an app release (self-update design, sections 5 and 6): the byte layout, and every refusal of the decoder.
 * The keys are made here; no real key exists. This folder also runs on Electron's Node (`npm run test:electron-node`), whose
 * BoringSSL signs and verifies what the app's main process will.
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { test } from "node:test";
import {
  type AppManifest,
  encodeSigned,
  keyIdOf,
  MAX_MANIFEST_BYTES,
  MAX_SIZE,
  openManifest,
  signManifest,
} from "../../../desktop/main/app-manifest.ts";

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest();

function newKey(curve = "prime256v1") {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: curve });
  const spki = publicKey.export({ type: "spki", format: "der" });
  return { privateKey, spki, carried: spki.toString("base64") };
}

const current = newKey();
const next = newKey();
const stranger = newKey();
const CARRIED = [current.carried, next.carried];

const manifestFor = (key = current, rest: Partial<AppManifest> = {}): AppManifest => ({
  keyId: keyIdOf(key.spki),
  version: "0.19.0",
  arch: 1,
  size: 119_000_000,
  sha256: sha("zip"),
  botMin: "",
  relayMin: "0.18.0",
  ...rest,
});

/** A signed structure written by hand, byte by byte, so that a test can build what the encoder refuses. */
function raw(fields: {
  label?: string;
  keyId?: Uint8Array;
  version?: Uint8Array | string;
  arch?: number;
  size?: bigint;
  sha256?: Uint8Array;
  botMin?: string;
  relayMin?: string;
  extra?: Uint8Array;
}): Buffer {
  const text = (value: Uint8Array | string) => {
    const bytes = typeof value === "string" ? Buffer.from(value, "latin1") : Buffer.from(value);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    return Buffer.concat([length, bytes]);
  };
  const label = Buffer.from(fields.label ?? "app-release/1 manifest", "ascii");
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(fields.size ?? 1n);
  return Buffer.concat([
    Buffer.from([label.length]),
    label,
    fields.keyId ?? keyIdOf(current.spki),
    text(fields.version ?? "0.19.0"),
    Buffer.from([fields.arch ?? 1]),
    size,
    fields.sha256 ?? sha("zip"),
    text(fields.botMin ?? ""),
    text(fields.relayMin ?? ""),
    fields.extra ?? Buffer.alloc(0),
  ]);
}

const signRaw = (signed: Uint8Array, key: KeyObject = current.privateKey) =>
  Buffer.concat([signed, sign("sha256", signed, { key, dsaEncoding: "ieee-p1363" })]);

const refusal = (bytes: Uint8Array, carried: readonly string[] = CARRIED) => {
  const opened = openManifest(bytes, carried);
  assert.equal(opened.ok, false, "the manifest was accepted");
  return opened.ok ? undefined : opened.reason;
};

// A throwaway public key (its private half was discarded) and the values an independent computation (Python's hashlib, on
// the layout of the design) gave for it, so that the layout and the key id cannot drift with the code.
const VECTOR_KEY = Buffer.from(
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE8Mvs/6Mm7CT3WYr1oJY+rdwT1f90fwS/RU667+SQvP/drFCfgL1ucwJXradydHPvbmoNJumazn371QySZNrDEg==",
  "base64",
);
const VECTOR_KEY_ID = "441578d6cf5324cc01a93cfe9c57a134a13ca369d8eea394aeb14808db7f1e81";
const VECTOR_SIGNED =
  "166170702d72656c656173652f31206d616e6966657374441578d6cf5324cc01a93cfe9c57a134a13ca369d8eea394aeb14808db7f1e8100000006302e31392e3001000000000717cbc04a70fe9aa6436e02c2dea340fbd1e352e4ef2d8ce6ca52ad25d4b95471fc8bf20000000000000006302e31382e30";

test("the key id is the hash of its label and the 65 byte point, not of the whole key", () => {
  assert.equal(keyIdOf(VECTOR_KEY).toString("hex"), VECTOR_KEY_ID);
  assert.notEqual(keyIdOf(VECTOR_KEY).toString("hex"), sha(VECTOR_KEY).toString("hex"));
});

test("the signed bytes are the label, the key id, then each field as the design lays them out", () => {
  const signed = encodeSigned({
    keyId: Buffer.from(VECTOR_KEY_ID, "hex"),
    version: "0.19.0",
    arch: 1,
    size: 119_000_000,
    sha256: sha("zip"),
    botMin: "",
    relayMin: "0.18.0",
  });
  assert.equal(signed.toString("hex"), VECTOR_SIGNED);
});

test("encode then decode gives the value, and decode then encode gives the bytes", () => {
  const manifest = manifestFor();
  const bytes = signManifest(manifest, current.privateKey);
  assert.equal(bytes.length, 120 + 64, "the layout is 120 bytes and the signature 64");
  const opened = openManifest(bytes, CARRIED);
  assert.ok(opened.ok);
  assert.deepEqual(opened.manifest, manifest);
  assert.deepEqual(encodeSigned(opened.manifest), bytes.subarray(0, bytes.length - 64));
});

test("a manifest signed by either carried key opens, whatever the order of the carried keys", () => {
  const byNext = signManifest(manifestFor(next), next.privateKey);
  assert.ok(openManifest(byNext, CARRIED).ok);
  assert.ok(openManifest(byNext, [next.carried, current.carried]).ok);
  assert.ok(
    openManifest(signManifest(manifestFor(), current.privateKey), [next.carried, current.carried])
      .ok,
  );
});

test("a flipped bit in any field or in the signature is refused as a signature, with no field read", () => {
  const good = signManifest(manifestFor(), current.privateKey);
  // Every bit of every byte: the label's length and text, the key id, each length prefix and value, the minimums, the signature.
  // A decoder that read a field before the signature would answer with that field's own refusal (`label`, `version`, `past-end`...).
  for (let at = 0; at < good.length; at++) {
    for (let bit = 0; bit < 8; bit++) {
      const bad = Buffer.from(good);
      bad[at] = (bad[at] as number) ^ (1 << bit);
      assert.equal(refusal(bad), "signature", `byte ${at}, bit ${bit}`);
    }
  }
});

test("a cut manifest, a manifest with a byte more and one with its tail replaced are refused", () => {
  const good = signManifest(manifestFor(), current.privateKey);
  for (let length = 0; length < good.length; length++) {
    const reason = refusal(good.subarray(0, length));
    assert.ok(reason === "short" || reason === "signature", `cut to ${length}: ${reason}`);
  }
  assert.equal(refusal(Buffer.concat([good, Buffer.from([0])])), "signature");
  assert.equal(refusal(Buffer.concat([Buffer.from([0]), good])), "signature");
});

test("a manifest past one mebibyte is refused before anything else, however it is signed", () => {
  const signed = raw({ extra: Buffer.alloc(MAX_MANIFEST_BYTES) });
  assert.equal(refusal(signRaw(signed)), "too-long");
  assert.equal(refusal(Buffer.alloc(MAX_MANIFEST_BYTES + 1)), "too-long");
});

test("a signature by a key the app does not carry is refused, also with that key's own id", () => {
  const bytes = signManifest(manifestFor(stranger), stranger.privateKey);
  assert.equal(refusal(bytes), "signature");
});

test("a key id that names the other carried key is refused", () => {
  const wrong = signRaw(raw({ keyId: keyIdOf(next.spki) }), current.privateKey);
  assert.equal(refusal(wrong), "key-id");
  // And an id of no carried key at all.
  assert.equal(refusal(signRaw(raw({ keyId: sha("nothing") }))), "key-id");
});

test("a DER signature is refused: the last 64 bytes are not the signature", () => {
  const signed = encodeSigned(manifestFor());
  const der = Buffer.concat([signed, sign("sha256", signed, current.privateKey)]);
  assert.ok(der.length > signed.length + 64);
  assert.equal(refusal(der), "signature");
});

test("the signature of the right key over another key's carried list is refused", () => {
  assert.equal(
    refusal(signManifest(manifestFor(), current.privateKey), [next.carried]),
    "signature",
  );
});

test("no carried key means nothing verifies, however well signed", () => {
  assert.equal(refusal(signManifest(manifestFor(), current.privateKey), []), "signature");
});

test("more than two carried keys, a key that is not a P-256 key and a text that is not a key are errors", () => {
  const bytes = signManifest(manifestFor(), current.privateKey);
  assert.throws(
    () => openManifest(bytes, [current.carried, next.carried, stranger.carried]),
    RangeError,
  );
  assert.throws(() => openManifest(bytes, [newKey("secp384r1").carried]), RangeError);
  assert.throws(() => openManifest(bytes, ["not a key"]), RangeError);
  assert.throws(() => openManifest(bytes, [""]), RangeError);
});

test("an arch other than 1 is refused after the signature verifies", () => {
  for (const arch of [0, 2, 255]) assert.equal(refusal(signRaw(raw({ arch }))), "arch");
});

test("a size of 0 or above 1 GiB is refused, 1 byte and 1 GiB are not, and 2^64 - 1 does not wrap", () => {
  assert.equal(MAX_SIZE, 2 ** 30);
  assert.equal(refusal(signRaw(raw({ size: 0n }))), "size");
  assert.ok(openManifest(signRaw(raw({ size: 1n })), CARRIED).ok);
  assert.ok(openManifest(signRaw(raw({ size: BigInt(MAX_SIZE) })), CARRIED).ok);
  assert.equal(refusal(signRaw(raw({ size: BigInt(MAX_SIZE) + 1n }))), "size");
  assert.equal(refusal(signRaw(raw({ size: 2n ** 64n - 1n }))), "size");
  assert.equal(refusal(signRaw(raw({ size: 2n ** 53n + 1n }))), "size");
});

test("a version that is not a plain x.y.z is refused, in each of the three version fields", () => {
  const bad = [
    "",
    "../../x",
    "1.0",
    "1.0.0.0",
    "01.0.0",
    "1.0.0-rc.1",
    "1.0.0+b",
    "v1.0.0",
    " 1.0.0",
    "1.0.0\n",
    "1.0.0/..",
    "9".repeat(65),
    "١.٠.٠",
  ];
  for (const version of bad) assert.equal(refusal(signRaw(raw({ version }))), "version", version);
  for (const version of bad.filter((text) => text !== ""))
    for (const field of ["botMin", "relayMin"] as const)
      assert.equal(refusal(signRaw(raw({ [field]: version }))), "version", `${field} ${version}`);
  // The minimums may be empty; the version may not.
  assert.ok(openManifest(signRaw(raw({ botMin: "", relayMin: "" })), CARRIED).ok);
  assert.ok(openManifest(signRaw(raw({ version: "10.20.30", botMin: "0.0.1" })), CARRIED).ok);
});

test("a length that runs past the end and leftover bytes are refused after the signature verifies", () => {
  const signed = raw({});
  // The version's length prefix sits after the label (1 + 22) and the key id (32).
  const long = Buffer.from(signed);
  long.writeUInt32BE(0xffff_ffff, 55);
  assert.equal(refusal(signRaw(long)), "version");
  // A length that is allowed (64) but has fewer bytes behind it than it says.
  const far = Buffer.from(signed.subarray(0, 59 + 63));
  far.writeUInt32BE(64, 55);
  assert.equal(refusal(signRaw(far)), "past-end");
  // The last field's length claims one byte more than is left.
  const last = Buffer.from(signed);
  last.writeUInt32BE(1, last.length - 4);
  assert.equal(refusal(signRaw(last)), "past-end");
  assert.equal(refusal(signRaw(raw({ extra: Buffer.from([0]) }))), "leftover");
  // Cut inside the signed part: a valid signature over too few bytes.
  assert.equal(refusal(signRaw(signed.subarray(0, 40))), "past-end");
  assert.equal(refusal(signRaw(Buffer.alloc(0))), "past-end");
});

test("a label other than this structure's is refused: a signature over a message of another use opens nothing", () => {
  assert.equal(refusal(signRaw(raw({ label: "app-release/1 key-id" }))), "label");
  assert.equal(refusal(signRaw(raw({ label: "app-release/2 manifest" }))), "label");
  assert.equal(refusal(signRaw(raw({ label: "" }))), "label");
});

test("the encoder refuses what the decoder would", () => {
  const sign_ = (rest: Partial<AppManifest>) => () => encodeSigned(manifestFor(current, rest));
  assert.throws(sign_({ arch: 2 as 1 }), RangeError);
  assert.throws(sign_({ size: MAX_SIZE + 1 }), RangeError);
  assert.throws(sign_({ size: 0 }), RangeError);
  assert.throws(sign_({ size: -1 }), RangeError);
  assert.throws(sign_({ size: 1.5 }), RangeError);
  assert.throws(sign_({ version: "" }), RangeError);
  assert.throws(sign_({ version: "1.0" }), RangeError);
  assert.throws(sign_({ relayMin: "x" }), RangeError);
  assert.throws(sign_({ keyId: Buffer.alloc(31) }), RangeError);
  assert.throws(sign_({ sha256: Buffer.alloc(33) }), RangeError);
  assert.doesNotThrow(sign_({ size: MAX_SIZE }));
});
