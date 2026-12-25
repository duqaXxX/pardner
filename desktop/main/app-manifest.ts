/**
 * The signed manifest of an app release (self-update design, section 5): what the release script signs and the app verifies
 * before it reads a field. Bytes are laid out by hand, label first and length first (crypto checklist 2 and 3), and a signature is
 * ECDSA P-256 over SHA-256 as `r || s` (checklist 4). Both the app's main process and `desktop/build/` import this file.
 *
 * The version rule is plain `x.y.z`, stricter than `src/semver.ts`: a release the release script publishes is never a
 * pre-release, and `release.yml` refuses one.
 */
import { createHash, createPublicKey, type KeyObject, sign, verify } from "node:crypto";

const MANIFEST_LABEL = "app-release/1 manifest";
const KEY_ID_LABEL = "app-release/1 key-id";
const SIGNATURE_BYTES = 64;
const MOST_CARRIED_KEYS = 2;
const MOST_VERSION = 64;
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

/** Whether `text` is a version a manifest holds: plain `x.y.z`, of at most 64 characters. A release's tag names one. */
export const isReleaseVersion = (text: string) => text.length <= MOST_VERSION && VERSION.test(text);

/** The largest zip the app downloads: 1 GiB (the bundle is 252 MB); the smallest is 1 byte. */
export const MAX_SIZE = 2 ** 30;
/** The largest manifest the app reads: 1 MiB, before anything else. */
export const MAX_MANIFEST_BYTES = 1 << 20;

/** What a release says of itself. `bot-min` and `relay-min` may be empty (no minimum); `arch` 1 is arm64. */
export interface AppManifest {
  readonly keyId: Uint8Array;
  readonly version: string;
  readonly arch: 1;
  readonly size: number;
  readonly sha256: Uint8Array;
  readonly botMin: string;
  readonly relayMin: string;
}

/** Why a manifest was not opened: `signature` is every case where no carried key verified it, the others come after that. */
export type Refusal =
  | "too-long"
  | "short"
  | "signature"
  | "key-id"
  | "label"
  | "version"
  | "past-end"
  | "leftover"
  | "arch"
  | "size";

export type Opened =
  | { readonly ok: true; readonly manifest: AppManifest }
  | { readonly ok: false; readonly reason: Refusal };

/** `L(text)`: a length byte, then the ASCII text. */
const label = (text: string) =>
  Buffer.concat([Buffer.from([text.length]), Buffer.from(text, "ascii")]);

/**
 * The 65 byte point of a P-256 public key given as SPKI DER (91 bytes). Throws RangeError for any other key or length, so that
 * a carried key that is not P-256 stops the app before it verifies anything.
 */
function pointOf(spki: Uint8Array): { key: KeyObject; point: Buffer } {
  let key: KeyObject;
  try {
    key = createPublicKey({ key: Buffer.from(spki), format: "der", type: "spki" });
  } catch {
    throw new RangeError("not a public key");
  }
  const details = key.asymmetricKeyDetails;
  if (key.asymmetricKeyType !== "ec" || details?.namedCurve !== "prime256v1" || spki.length !== 91)
    throw new RangeError("not a P-256 public key");
  const point = Buffer.from(spki.subarray(spki.length - 65));
  if (point[0] !== 4) throw new RangeError("not an uncompressed point");
  return { key, point };
}

/** `SHA-256(L(app-release/1 key-id) || PK)`, `PK` the key's point: the id a manifest names its signer by. */
export function keyIdOf(spki: Uint8Array): Buffer {
  return createHash("sha256").update(label(KEY_ID_LABEL)).update(pointOf(spki).point).digest();
}

const text = (value: string) => {
  const bytes = Buffer.from(value, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
};

function checkFields(manifest: AppManifest): void {
  const fine =
    manifest.keyId.length === 32 &&
    manifest.sha256.length === 32 &&
    manifest.arch === 1 &&
    Number.isSafeInteger(manifest.size) &&
    manifest.size >= 1 &&
    manifest.size <= MAX_SIZE &&
    isReleaseVersion(manifest.version) &&
    [manifest.botMin, manifest.relayMin].every(
      (minimum) => minimum === "" || isReleaseVersion(minimum),
    );
  if (!fine) throw new RangeError("a field outside what the app accepts");
}

/** The signed bytes: the label, then each field. Throws RangeError for a value the decoder would refuse. */
export function encodeSigned(manifest: AppManifest): Buffer {
  checkFields(manifest);
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(BigInt(manifest.size));
  return Buffer.concat([
    label(MANIFEST_LABEL),
    manifest.keyId,
    text(manifest.version),
    Buffer.from([manifest.arch]),
    size,
    manifest.sha256,
    text(manifest.botMin),
    text(manifest.relayMin),
  ]);
}

/** The manifest as published: the signed bytes, then the 64 byte signature. */
export function signManifest(manifest: AppManifest, privateKey: KeyObject): Buffer {
  const signed = encodeSigned(manifest);
  return Buffer.concat([
    signed,
    sign("sha256", signed, { key: privateKey, dsaEncoding: "ieee-p1363" }),
  ]);
}

class Refused extends Error {
  readonly reason: Refusal;
  constructor(reason: Refusal) {
    super(reason);
    this.reason = reason;
  }
}

/** Reads the signed bytes. Called only after a signature verified. */
function decode(bytes: Buffer): AppManifest {
  let at = 0;
  const take = (length: number, reason: Refusal = "past-end") => {
    if (at + length > bytes.length) throw new Refused(reason);
    const part = bytes.subarray(at, at + length);
    at += length;
    return part;
  };
  const labelLength = take(1)[0];
  if (
    labelLength !== MANIFEST_LABEL.length ||
    take(labelLength, "label").toString("ascii") !== MANIFEST_LABEL
  )
    throw new Refused("label");
  const keyId = Buffer.from(take(32));
  const versionAt = (empty: boolean) => {
    const length = take(4).readUInt32BE(0);
    if (length > MOST_VERSION) throw new Refused("version");
    const value = take(length).toString("latin1");
    if (value === "" ? !empty : !VERSION.test(value)) throw new Refused("version");
    return value;
  };
  const version = versionAt(false);
  if (take(1)[0] !== 1) throw new Refused("arch");
  const size = take(8).readBigUInt64BE(0);
  if (size < 1n || size > BigInt(MAX_SIZE)) throw new Refused("size");
  const sha256 = Buffer.from(take(32));
  const botMin = versionAt(true);
  const relayMin = versionAt(true);
  if (at !== bytes.length) throw new Refused("leftover");
  return { keyId, version, arch: 1, size: Number(size), sha256, botMin, relayMin };
}

/**
 * Opens a manifest: the last 64 bytes are the signature, which must verify over the rest with one of `carried` (base64 SPKI DER
 * of at most two P-256 keys) before any field is read; the manifest's own `keyId` must then be that key's id. With no carried key
 * nothing verifies. Throws RangeError when `carried` is not a list the app could ship (more than two, or a key that is not P-256).
 */
export function openManifest(bytes: Uint8Array, carried: readonly string[]): Opened {
  if (carried.length > MOST_CARRIED_KEYS)
    throw new RangeError("more carried keys than the app holds");
  const keys = carried.map((entry) => {
    const spki = Buffer.from(entry, "base64");
    if (spki.toString("base64") !== entry) throw new RangeError("not a base64 key");
    return { ...pointOf(spki), spki };
  });
  if (bytes.length > MAX_MANIFEST_BYTES) return { ok: false, reason: "too-long" };
  if (bytes.length < SIGNATURE_BYTES) return { ok: false, reason: "short" };
  const signed = Buffer.from(bytes.subarray(0, bytes.length - SIGNATURE_BYTES));
  const signature = bytes.subarray(bytes.length - SIGNATURE_BYTES);
  for (const { key, spki } of keys) {
    if (!verify("sha256", signed, { key, dsaEncoding: "ieee-p1363" }, signature)) continue;
    try {
      const manifest = decode(signed);
      if (!Buffer.from(manifest.keyId).equals(keyIdOf(spki)))
        return { ok: false, reason: "key-id" };
      return { ok: true, manifest };
    } catch (error) {
      if (error instanceof Refused) return { ok: false, reason: error.reason };
      throw error;
    }
  }
  return { ok: false, reason: "signature" };
}
