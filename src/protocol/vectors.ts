import { applyAct } from "./arrangement-act.ts";
import { readableWorking, type WorkingRoot } from "./bot-state.ts";
import { decode, fromHex, isBytes, jsonObject, type Reader, toHex, Writer } from "./bytes.ts";
import { openCopy } from "./copy-box.ts";
import { decodeState, decodeThread, encodeState, encodeThread } from "./copy-format.ts";
import {
  Covered,
  checkDeletion,
  type Deletion,
  type DeletionWorld,
  decodeDeletion,
  decodeTombstone,
  encodeDeletion,
  encodeTombstone,
  type Held,
} from "./deletion.ts";
import {
  checkDeviceEntry,
  type DeviceEntry,
  type DeviceKeys,
  encodeDeviceEntry,
  encodeDevicePossession,
  type Generation,
  type LoggedEntry,
  type PublicKeys,
} from "./device-log.ts";
import { openEntryBox } from "./entry-box.ts";
import {
  decodeEntryText,
  encodeEntryText,
  entrySealingKey,
  entryTextHash,
  entryToken,
  entryTokenHash,
} from "./entry-text.ts";
import {
  checkEpochEntry,
  type EpochEntry,
  encodeEpochEntry,
  epochCommitment,
  type LoggedEpoch,
  openEpochSeal,
} from "./epochs.ts";
import { openBlob, sealBlobUnderKey } from "./files.ts";
import { decodeFrame, encodeFrame, type Frame, frameLength, type Side } from "./frames.ts";
import { deviceId, recoveryKeyId, relayKeyId, signedId } from "./ids.ts";
import { head, readItem, searchText, writeItem } from "./items.ts";
import {
  EXPORTER_LABEL,
  type LabelName,
  labelBytes,
  labelText,
  RELAY_EXPORTER_LABEL,
} from "./labels.ts";
import {
  checkMemberEntry,
  decodeMemberEntry,
  encodeMemberEntry,
  isSpaceEntry,
  type LoggedMember,
  type MemberEntry,
  spaceNonce,
} from "./member-log.ts";
import {
  decodeBody,
  decodeHeader,
  decodeMessage,
  encodeBody,
  encodeHeader,
  encodeMessage,
  type MessageBody,
  type MessageHeader,
  messageChecker,
  openMessage,
  type Reference,
  senderKey,
} from "./messages.ts";
import type { Bytes, KeyUse, Platform } from "./platform.ts";
import {
  encodeName,
  encodePersonProfile,
  encodeProfile,
  Names,
  type PersonProfile,
  type Profile,
  Profiles,
  readName,
  readPush,
} from "./profile.ts";
import {
  checkProof,
  checkRelayProof,
  decodeHead,
  decodeProof,
  type Expect,
  encodeHead,
  encodeProof,
  encodeRelayProof,
  type Proof,
  type ProofKind,
  runningHash,
} from "./proofs.ts";
import {
  decodePushNote,
  encodePushNote,
  fitPushNote,
  openPush,
  type PushRegistration,
  pushRegistrationJson,
  readPushRegistration,
} from "./push.ts";
import { createRecoveryKey, enterRecoveryKey, showRecoveryKey } from "./recovery.ts";
import { readReplyHost } from "./reply-host.ts";
import type { Result } from "./result.ts";
import { type Content, type RowName, type Rows, TABLE } from "./table.ts";
import { Usages } from "./usages.ts";

/** The test-only constructor that puts a private key under a name (design 3.3); never part of `Platform`. */
export type ImportKey = (name: string, use: KeyUse, privateKey: Bytes) => Result<Bytes>;

/** The test-only way to give a recovery its secret: a platform whose person types `secret` (design 3.3); never part of `Platform`. */
export type WithSecret = (secret: Bytes) => Platform;

/** A field of an `encoding.json` case: a type name, or `[type, ...what it holds]`. */
type Schema = string | [string, ...Schema[]];

/** The keys of a `device-entry.json` entry, in hex; a device's carry their kind, a bot's its message key. */
interface KeysJson {
  kind?: "app" | "bot";
  signing: string;
  receiving: string;
  message?: string;
}

/** A generation of a `device-entry.json` entry (keys design 4), in hex. */
interface ReadingJson {
  publicKey: string;
  seals: { to: string; enc: string; sealed: string }[];
  earlier: string;
}

/** The inputs of a `device-entry.json` case: an entry, its bytes in hex. */
interface EntryJson {
  person?: string;
  seq: number;
  prev?: string;
  kind: DeviceEntry["kind"];
  signer: string;
  device?: string | KeysJson;
  recovery?: KeysJson;
  set?: string[];
  newDevice?: KeysJson;
  proof?: string;
  reading?: ReadingJson;
  seal?: { enc: string; sealed: string };
}

/** The inputs of a `member-entry.json` case: an entry, its bytes in hex. */
interface MemberJson {
  channel?: string;
  seq: number;
  prev?: string;
  kind: MemberEntry["kind"];
  signerPerson: string;
  signerDevice: string;
  nonce?: string;
  person?: string;
  role?: string;
}

/** The inputs of an `epoch-entry.json` case: an entry, its bytes in hex. */
interface EpochJson {
  channel: string;
  seq: number;
  prev?: string;
  memberHead: { length: number; last: string };
  seals: { person: string; generation: string; enc: string; sealed: string }[];
  commitment: string;
  signerPerson: string;
  signerDevice: string;
}

/** The inputs of a `message.json` header and body, in hex; a file's key is `fk`. */
interface HeaderJson {
  channel: string;
  counter: number;
  epoch: string;
  sender: string;
  run: string;
  incarnation: string;
  time: number;
  type: number;
  topic: number;
  closes: boolean;
  to?: string;
  re?: { device: string; name: string };
  thread?: { device: string; name: string };
  blobs: string[];
  name: string;
}
interface BodyJson {
  files: { blob: string; fk: string; size: number; type: string; fname: string }[];
  content: string;
}
interface AtJson {
  id: string;
  channel: string;
  seals: { person: string; generation: string }[];
}

/** One case of a vector file; the fields an `op` reads are its own. */
interface Case {
  name: string;
  op: string;
  k?: string;
  nonce?: string;
  aad?: string;
  ikm?: string;
  info?: string;
  length?: number;
  input?: string;
  output?: string;
  fails?: string;
  error?: string;
  public?: string;
  message?: string;
  signature?: string;
  valid?: boolean;
  text?: string;
  /** `name.json`: the row of the message whose name is read or written. */
  row?: RowName;
  bytes?: string;
  signing?: string;
  receiving?: string;
  schema?: Schema[];
  values?: unknown[];
  log?: { bytes: string; signature: string }[];
  devices?: string;
  inputs?: EntryJson | MemberJson | EpochJson | HeaderJson | BodyJson;
  /** `message.json`: the epoch a `message-check` runs under. */
  at?: AtJson;
  /** `message-check`: whether the channel is a person's space; a case that leaves it out is a conversation channel. */
  space?: boolean;
  rule?: string;
  /** `epoch-entry.json`: the persons whose device logs the check reads, and the seals to open. */
  persons?: string[];
  opens?: { recipient: string; sk?: string; k?: string; fails?: string }[];
  sk?: string;
  channel?: string;
  prev?: string;
  /** `recovery.json`: the secret and two of the HKDF outputs; `blob.json`: the blob's id; `entry.json`: the text's hash.
   * `post-quantum.json`: `s` is a seed or the secret keys derive from. */
  s?: string;
  ikmSign?: string;
  ikmReceive?: string;
  id?: string;
  /** `proofs.json`, `frames.json`, `chain.json`: a proof's kind, its signatures, the key of the first, what the checker holds, the items, whether a frame follows a proof. */
  proofKind?: string;
  signatures?: string[];
  signer?: KeysJson;
  expect?: unknown;
  items?: string[];
  proven?: boolean;
  /** `frames.json`: the side that reads the frame. */
  reader?: string;
  /** `deletion.json`: what the sequence holds under a sender and a name (`deletion`); the messages held, those that arrive later, the targets, and the senders that are the person's own (`deletion-covers`). */
  held?: unknown[];
  headers?: unknown[];
  arrivals?: unknown[];
  targets?: unknown[];
  mine?: string[];
}

export interface VectorFile {
  structure: string;
  /** Device logs by name, which a case or an entry of the member log names. */
  deviceLogs?: Record<string, { bytes: string; signature: string }[]>;
  /** `epoch-entry.json`, `member-entry.json` and `deletion.json`: the channel's member log, each entry with the device log of its signer. */
  memberLog?: { bytes: string; signature: string; devices: string }[];
  cases: Case[];
}

const idOf = (item: unknown[], schema: Schema[]): Bytes => {
  const w = new Writer();
  put(w, schema[0] as Schema, item[0]);
  return w.bytes();
};

function put(w: Writer, field: Schema, value: unknown): void {
  const [type, ...inner] = typeof field === "string" ? [field] : field;
  const each = (x: Writer, item: unknown) => put(x, inner[0] as Schema, item);
  switch (type) {
    case "label":
      w.label(inner[0] as LabelName);
      break;
    case "u8":
    case "u16":
    case "u32":
    case "u64":
      w[type](value as number);
      break;
    case "b16":
    case "b32":
    case "pk":
    case "sig":
      w[type](fromHex(value as string));
      break;
    case "var":
      w.var(fromHex(value as string));
      break;
    case "opt":
      w.opt(value === null ? undefined : value, each);
      break;
    case "list":
      w.list(value as unknown[], each);
      break;
    case "set":
      w.set(
        value as unknown[][],
        (e) => idOf(e, inner),
        (x, e) => {
          for (const [i, f] of inner.entries()) put(x, f, e[i]);
        },
      );
      break;
    default:
      throw new TypeError(`unknown type ${type}`);
  }
}

function take(r: Reader, field: Schema): unknown {
  const [type, ...inner] = typeof field === "string" ? [field] : field;
  const item = (x: Reader) => take(x, inner[0] as Schema);
  switch (type) {
    case "label":
      r.label(inner[0] as LabelName);
      return null;
    case "u8":
    case "u16":
    case "u32":
    case "u64":
      return r[type]();
    case "b16":
    case "b32":
    case "pk":
    case "sig":
    case "var":
      return toHex(r[type]());
    case "opt":
      return r.opt(item) ?? null;
    case "list":
      return r.list(item);
    case "set": {
      const row = (x: Reader) => inner.map((f) => take(x, f));
      return r.set(row, (e) => idOf(e, inner));
    }
    default:
      throw new TypeError(`unknown type ${type}`);
  }
}

/** The bytes an `encoding.json` case's values encode to. */
function encodeValues(c: Case): string {
  const w = new Writer();
  for (const [i, f] of (c.schema ?? []).entries()) put(w, f, (c.values ?? [])[i]);
  return toHex(w.bytes());
}

/** An `encoding.json` case: the values encode to the bytes, which decode to the same values. */
function roundtrip(c: Case): string {
  const schema = c.schema ?? [];
  if (c.fails === "throws") return `taken ${encodeValues(c)}`; // reaching here means nothing threw
  const decoded = decode(fromHex(c.bytes), (r) => schema.map((f) => take(r, f)));
  if (!decoded.ok) return `error:${decoded.error === "bad-input" ? "decode" : decoded.error}`;
  if (c.fails !== undefined) return "decoded";
  const same = JSON.stringify(decoded.value) === JSON.stringify(c.values);
  return same ? encodeValues(c) : "differs";
}

const keysOf = (j: KeysJson): PublicKeys => ({
  signing: fromHex(j.signing),
  receiving: fromHex(j.receiving),
});
/** A device's keys, or a proof's signer's: a bot's holds its message key. */
const signerOf = (j: KeysJson) => ({
  ...keysOf(j),
  ...(j.message !== undefined && { message: fromHex(j.message) }),
});
function deviceOf(j: KeysJson): DeviceKeys {
  if (j.kind !== "app" && j.kind !== "bot") throw new TypeError("a device is an app or a bot");
  return { kind: j.kind, ...signerOf(j) };
}

function generationOfCase(j: ReadingJson | undefined): Generation {
  if (j === undefined) throw new TypeError("an entry of this kind makes a generation");
  return {
    key: fromHex(j.publicKey),
    seals: j.seals.map((s) => ({
      to: fromHex(s.to),
      enc: fromHex(s.enc),
      sealed: fromHex(s.sealed),
    })),
    earlier: fromHex(j.earlier),
  };
}

/** The entry a `device-entry.json` case's inputs describe. */
function entryOf(j: EntryJson): DeviceEntry {
  const head = {
    person: j.person === undefined ? undefined : fromHex(j.person),
    seq: j.seq,
    prev: j.prev === undefined ? undefined : fromHex(j.prev),
    signer: fromHex(j.signer),
  };
  const device = j.device as KeysJson;
  switch (j.kind) {
    case "genesis":
      return {
        ...head,
        kind: j.kind,
        device: deviceOf(device),
        recovery: keysOf(j.recovery as KeysJson),
        reading: generationOfCase(j.reading),
      };
    case "add":
      return {
        ...head,
        kind: j.kind,
        device: deviceOf(device),
        proof: fromHex(j.proof as string),
        seal: { enc: fromHex(j.seal?.enc), sealed: fromHex(j.seal?.sealed) },
      };
    case "remove":
      return {
        ...head,
        kind: j.kind,
        device: fromHex(j.device as string),
        reading: generationOfCase(j.reading),
      };
    case "renew":
      return { ...head, kind: j.kind, reading: generationOfCase(j.reading) };
    case "reset":
      return {
        ...head,
        kind: j.kind,
        set: (j.set ?? []).map((id) => fromHex(id)),
        newDevice: j.newDevice && {
          device: deviceOf(j.newDevice),
          proof: fromHex(j.proof as string),
        },
        recovery: j.recovery && keysOf(j.recovery),
        reading: generationOfCase(j.reading),
      };
    default:
      throw new TypeError("unknown entry kind");
  }
}

/** A `device-entry.json` case: the first `c.length` entries of the file's device log `c.devices` replay (an entry is long with its keys, so the logs are written once), then the entry is checked, encoded both ways and given its id. */
function deviceEntry(p: Platform, file: VectorFile, c: Case): string {
  const log = deviceLogOf(p, file, c.devices).slice(0, c.length);
  const verdict = checkDeviceEntry(p, log, fromHex(c.bytes), fromHex(c.signature));
  if (!verdict.ok)
    return verdict.rule === "decode" ? "error:decode" : `error:check:${verdict.rule}`;
  const written = c.inputs ? toHex(encodeDeviceEntry(entryOf(c.inputs as EntryJson))) : c.bytes;
  const again = toHex(encodeDeviceEntry(verdict.value.entry));
  return written === c.bytes && again === c.bytes ? toHex(verdict.value.id) : "differs";
}

/** A `device-entry.json` case of the bytes a new device signs: the person id and the device in the inputs. */
function devicePossession(c: Case): string {
  const { person, device } = c.inputs as { person: string; device: KeysJson };
  return toHex(encodeDevicePossession(fromHex(person), deviceOf(device)));
}

/** The entry a `member-entry.json` case's inputs describe. */
function memberOf(j: MemberJson): MemberEntry {
  const head = {
    channel: j.channel === undefined ? undefined : fromHex(j.channel),
    seq: j.seq,
    prev: j.prev === undefined ? undefined : fromHex(j.prev),
    signerPerson: fromHex(j.signerPerson),
    signerDevice: fromHex(j.signerDevice),
  };
  const field = (hex: string | undefined): Bytes => {
    if (hex === undefined) throw new TypeError("a case lacks a field its kind needs");
    return fromHex(hex);
  };
  switch (j.kind) {
    case "create":
      return { ...head, kind: j.kind, nonce: field(j.nonce) };
    case "accept":
      return { ...head, kind: j.kind };
    case "remove":
      return { ...head, kind: j.kind, person: field(j.person) };
    case "add":
    case "role":
      if (j.role !== "member" && j.role !== "admin")
        throw new TypeError("a role is member or admin");
      return { ...head, kind: j.kind, person: field(j.person), role: j.role };
    default:
      throw new TypeError("unknown entry kind");
  }
}

/** The checked entries of the device log a case names; none when it names none. */
const replayed = new WeakMap<Platform, WeakMap<VectorFile, Map<string, unknown>>>();
/** What `make` replays for a file, once for each platform: another platform may refuse what this one took. */
const cached = <T>(p: Platform, file: VectorFile, key: string, make: () => T): T => {
  const byFile = replayed.get(p) ?? new WeakMap();
  replayed.set(p, byFile);
  const held = byFile.get(file) ?? new Map();
  byFile.set(file, held);
  if (!held.has(key)) held.set(key, make());
  return held.get(key) as T;
};

const deviceLogOf = (p: Platform, file: VectorFile, name: string | undefined): LoggedEntry[] =>
  cached(p, file, `device ${name}`, () => {
    const held = name === undefined ? [] : file.deviceLogs?.[name];
    if (held === undefined) throw new TypeError(`no device log ${name} in the file`);
    const log: LoggedEntry[] = [];
    for (const { bytes, signature } of held) {
      const done = checkDeviceEntry(p, log, fromHex(bytes), fromHex(signature));
      if (!done.ok) throw new TypeError(`the device log ${name} fails: ${done.rule}`);
      log.push(done.value);
    }
    return log;
  });

/** A `member-entry.json` case: the first `c.length` entries of the file's member log replay, then the entry is checked, encoded both ways and given its id. */
function memberEntry(p: Platform, file: VectorFile, c: Case): string {
  const log = c.length ? memberLogOf(p, file).slice(0, c.length) : [];
  const devices = deviceLogOf(p, file, c.devices);
  const verdict = checkMemberEntry(p, log, fromHex(c.bytes), fromHex(c.signature), devices);
  if (!verdict.ok)
    return verdict.rule === "decode" ? "error:decode" : `error:check:${verdict.rule}`;
  const written = c.inputs ? toHex(encodeMemberEntry(memberOf(c.inputs as MemberJson))) : c.bytes;
  const again = toHex(encodeMemberEntry(verdict.value.entry));
  return written === c.bytes && again === c.bytes ? toHex(verdict.value.id) : "differs";
}

/** The checked member log of an epoch file; an entry that fails is a fault of the file. */
const memberLogOf = (p: Platform, file: VectorFile): LoggedMember[] =>
  cached(p, file, "members", () => replayMembers(p, file));

function replayMembers(p: Platform, file: VectorFile): LoggedMember[] {
  if (file.memberLog === undefined) throw new TypeError("no member log in the file");
  const log: LoggedMember[] = [];
  for (const { bytes, signature, devices } of file.memberLog) {
    const done = checkMemberEntry(
      p,
      log,
      fromHex(bytes),
      fromHex(signature),
      deviceLogOf(p, file, devices),
    );
    if (!done.ok) throw new TypeError(`the member log fails: ${done.rule}`);
    log.push(done.value);
  }
  return log;
}

const epochOf = (j: EpochJson): EpochEntry => ({
  channel: fromHex(j.channel),
  seq: j.seq,
  prev: j.prev === undefined ? undefined : fromHex(j.prev),
  memberHead: { length: j.memberHead.length, last: fromHex(j.memberHead.last) },
  seals: j.seals.map((s) => ({
    person: fromHex(s.person),
    generation: fromHex(s.generation),
    enc: fromHex(s.enc),
    sealed: fromHex(s.sealed),
  })),
  commitment: fromHex(j.commitment),
  signerPerson: fromHex(j.signerPerson),
  signerDevice: fromHex(j.signerDevice),
});

/** An `epoch-entry.json` case: the logs replay, the entry is checked, encoded both ways, its seals opened with the reading secrets it gives, and given its id. */
function epochEntry(p: Platform, file: VectorFile, c: Case): string {
  const members = memberLogOf(p, file);
  const devices = (c.persons ?? []).map((name) => deviceLogOf(p, file, name));
  const epochs: LoggedEpoch[] = [];
  for (const held of c.log ?? []) {
    const done = checkEpochEntry(
      p,
      epochs,
      members,
      devices,
      fromHex(held.bytes),
      fromHex(held.signature),
    );
    if (!done.ok) return `the log's own entry fails: ${done.rule}`;
    epochs.push(done.value);
  }
  const verdict = checkEpochEntry(
    p,
    epochs,
    members,
    devices,
    fromHex(c.bytes),
    fromHex(c.signature),
  );
  if (!verdict.ok)
    return verdict.rule === "decode" ? "error:decode" : `error:check:${verdict.rule}`;
  const written = c.inputs ? toHex(encodeEpochEntry(epochOf(c.inputs as EpochJson))) : c.bytes;
  if (written !== c.bytes || toHex(encodeEpochEntry(verdict.value.entry)) !== c.bytes)
    return "differs";
  for (const o of c.opens ?? []) {
    const secret = given(o.sk);
    const got = answer(openEpochSeal(p, () => secret, verdict.value, fromHex(o.recipient)));
    if (got !== (o.fails === undefined ? o.k : `error:${o.fails}`))
      return `the seal of ${o.recipient} opens otherwise`; // never `got`: it may be a key
  }
  return toHex(verdict.value.id);
}

/** A field a case names, in hex; a file that lacks it is at fault. */
function given(hex: string | undefined): Bytes {
  if (hex === undefined) throw new TypeError("a case lacks a field its kind needs");
  return fromHex(hex);
}

/**
 * A `recovery.json` case: the secret gives the HKDF outputs, an engine that is given the secret
 * derives the two public keys, the signing seed of the file and the secret give them on this engine
 * too, and the id comes out.
 */
function recovery(
  p: Platform,
  c: Case,
  importKey: ImportKey | undefined,
  withSecret: WithSecret | undefined,
): string {
  if (!importKey || !withSecret)
    throw new TypeError("a recovery needs an import function and a way to give a secret");
  const secret = given(c.s);
  const ikm = (label: "mldsa-seed" | "mlkem-seed", length: number) =>
    toHex(p.hkdf(secret, labelBytes(label), length));
  if (ikm("mldsa-seed", 32) !== toHex(given(c.ikmSign))) return "hkdf output differs";
  if (ikm("mlkem-seed", 64) !== toHex(given(c.ikmReceive))) return "hkdf output differs";
  const entered = enterRecoveryKey(withSecret(secret.slice()), "vector.recovery"); // the platform erases what it is given
  if (!entered.ok) return `error:${entered.error}`;
  const { signing, receiving, id } = entered.value;
  if (toHex(signing) !== c.signing || toHex(receiving) !== c.receiving) return "public keys differ";
  const seeded = importKey("vector.sign", "sign", given(c.ikmSign));
  if (!seeded.ok) throw new TypeError("the signing seed does not import");
  if (toHex(seeded.value) !== c.signing || toHex(p.secretPublicKey(secret)) !== c.receiving)
    return "another derivation differs";
  return toHex(id);
}

/**
 * What a platform does with a recovery, on each engine: `holds` (a created key holds no private key
 * and its secret is shown once, or erased by `deleteKey`; an entered one holds both pairs for
 * their use until `deleteKey`) and `taken` (refused).
 */
function recoveryBehaviour(c: Case, withSecret: WithSecret | undefined): string {
  if (!withSecret) throw new TypeError("a recovery needs a way to give a secret");
  const w = withSecret(given(c.s));
  const message = labelBytes("mldsa-seed"); // any bytes: what is asked is whether a key signs
  const refusal = (r: { ok: boolean; error?: string }) => (r.ok ? "taken" : `error:${r.error}`);
  switch (c.op) {
    case "recovery-taken": {
      w.makeKeyPair("vector.recovery.receive", "receive");
      const refused = w.enterRecovery("vector.recovery");
      return !refused.ok && w.publicKey("vector.recovery.sign").ok ? "held" : refusal(refused);
    }
    default: {
      const noKey = (name: string) => !w.publicKey(name).ok && !w.sign(name, message).ok;
      if (!createRecoveryKey(w, "vector.recovery").ok) return "create failed";
      if (!noKey("vector.recovery.sign") || !noKey("vector.recovery.receive"))
        return "created holds";
      if (showRecoveryKey(w, "vector.unmade", "sheet").ok) return "shown without a secret";
      if (createRecoveryKey(w, "vector.recovery").ok) return "created twice";
      if (!showRecoveryKey(w, "vector.recovery", "sheet").ok) return "show failed";
      if (showRecoveryKey(w, "vector.recovery", "sheet").ok) return "shown twice";
      if (!createRecoveryKey(w, "vector.recovery").ok) return "create after show failed";
      if (w.enterRecovery("vector.recovery").ok) return "entered over a secret";
      if (w.showRecovery("vector.recovery", undefined as never).ok) return "shown without context";
      if (createRecoveryKey(w, "vector.recovery").ok) return "context wiped the secret";
      if (!w.deleteKey("vector.recovery").ok) return "delete of a secret failed"; // never shown: erased
      if (!w.deleteKey("vector.never").ok) return "delete of nothing failed"; // a name never made
      if (!createRecoveryKey(w, "vector.held").ok) return "create failed";
      if (w.makeKeyPair("vector.held", "sign").ok) return "made over a secret";
      if (!createRecoveryKey(w, "vector.held.sign").ok) return "create failed";
      if (w.enterRecovery("vector.held").ok) return "entered over a secret name";
      if (!w.deleteKey("vector.held").ok || !w.deleteKey("vector.held.sign").ok)
        return "delete of a secret failed";
      if (!w.makeKeyPair("vector.bare", "sign").ok) return "make failed";
      if (createRecoveryKey(w, "vector.bare").ok) return "created over a key";
      if (w.enterRecovery("vector.bare").ok) return "entered over a key";
      if (!w.publicKey("vector.bare").ok) return "key lost to a refusal";
      w.deleteKey("vector.bare");
      if (showRecoveryKey(w, "vector.recovery", "sheet").ok) return "deleted secret shown";
      if (!enterRecoveryKey(w, "vector.recovery").ok) return "enter failed";
      if (!w.sign("vector.recovery.sign", message).ok || !w.publicKey("vector.recovery.receive").ok)
        return "enter holds nothing";
      w.deleteKey("vector.recovery.sign");
      w.deleteKey("vector.recovery.receive");
      return noKey("vector.recovery.sign") && noKey("vector.recovery.receive") ? "held" : "kept";
    }
  }
}

/** A `blob.json` case: the file seals to the blob and its id, and the blob opens back to the file. */
function blob(p: Platform, c: Case): string {
  const [fileKey, file, id] = [given(c.k), given(c.input), given(c.id)];
  const sealed = sealBlobUnderKey(p, fileKey, file);
  const opened = openBlob(p, sealed.id, fileKey, sealed.blob);
  if (toHex(sealed.id) !== toHex(id)) return "id differs";
  return opened.ok && toHex(opened.value) === toHex(file) ? toHex(sealed.blob) : "differs";
}

/**
 * A `deletion.json` case: `deletion` reads the bytes, writes them back from the inputs and from
 * what it read, and checks them against the device log `c.devices` and the file's member log with
 * the sequence holding `c.held`; `deletion-covers` builds the closure over `c.headers` for
 * `c.targets`, the senders `c.mine` being the person's own, and answers which of the headers, then
 * of `c.arrivals`, it covers.
 */
function deletionCase(p: Platform, file: VectorFile, c: Case): string {
  if (c.op === "deletion-encode") return toHex(encodeDeletion(fromJson(c.inputs) as Deletion));
  if (c.op === "deletion-covers") {
    const headers = fromJson(c.headers ?? []) as Held[];
    const arrivals = fromJson(c.arrivals ?? []) as Held[];
    const mine = (sender: Bytes) => (c.mine ?? []).includes(toHex(sender));
    const covered = new Covered(headers, fromJson(c.targets ?? []) as Reference[], mine);
    const which = (list: Held[]) =>
      list.flatMap((h, i) => (covered.covers(h) ? [i] : [])).join(",");
    return `${which(headers)}|${which(arrivals)}`;
  }
  const held = fromJson(c.held ?? []) as (Reference & { channel: Bytes; deletion: boolean })[];
  const world: DeletionWorld = {
    devices: deviceLogOf(p, file, c.devices),
    members: memberLogOf(p, file),
    // A deletion is judged inside its channel: what the case holds in another channel is not asked (#641).
    deletion: (device, name) =>
      held.some(
        (h) =>
          h.deletion &&
          toHex(h.device) === toHex(device) &&
          toHex(h.name) === toHex(name) &&
          channel === toHex(h.channel),
      ),
  };
  const read = decodeDeletion(fromHex(c.bytes ?? ""));
  const channel = read.ok ? toHex(read.value.channel) : "";
  return structure(c, decodeDeletion, encodeDeletion, (_d, bytes) => {
    const v = checkDeletion(p, world, fromHex(bytes), fromHex(c.signature));
    return v.ok ? toHex(v.value.id) : `error:check:${v.rule}`;
  });
}

const answer = (r: Result<Bytes>) => (r.ok ? toHex(r.value) : `error:${r.error}`);
const maybe = (hex: string | undefined) => (hex === undefined ? undefined : fromHex(hex));

/** The header a `message.json` case's inputs describe, and its body's. */
const headerOf = (j: HeaderJson): MessageHeader => ({
  ...j,
  channel: fromHex(j.channel),
  epoch: fromHex(j.epoch),
  sender: fromHex(j.sender),
  run: fromHex(j.run),
  incarnation: fromHex(j.incarnation),
  to: maybe(j.to),
  re: j.re && { device: fromHex(j.re.device), name: fromHex(j.re.name) },
  thread: j.thread && { device: fromHex(j.thread.device), name: fromHex(j.thread.name) },
  blobs: j.blobs.map((b) => fromHex(b)),
  name: fromHex(j.name),
});
const bodyOf = (j: BodyJson): MessageBody => ({
  content: j.content,
  files: j.files.map((f) => ({
    ...f,
    blob: fromHex(f.blob),
    fileKey: fromHex(f.fk),
    name: f.fname,
  })),
});

/**
 * A `message.json` case: a header or a body reads and writes back to its bytes, and encodes from
 * its inputs; a message does the same, has the id `c.id` and opens under `c.k`; `message-check`
 * runs the checker with the device logs `c.persons` name and a stand-in for the epoch (the
 * checker reads its id, channel and each seal's person and generation); a sender key from `c.k` and `c.bytes` (channel, epoch, sender, run).
 */
function messageCase(p: Platform, file: VectorFile, c: Case): string {
  const bytes = fromHex(c.bytes);
  const written = (r: Result<Bytes>, inputs: Bytes | undefined) =>
    inputs && toHex(inputs) !== c.bytes ? "differs" : answer(r);
  switch (c.op) {
    case "message-header": {
      const h = decodeHeader(bytes);
      const inputs = c.inputs && encodeHeader(headerOf(c.inputs as HeaderJson));
      return written(h.ok ? { ok: true, value: encodeHeader(h.value) } : h, inputs);
    }
    case "message-body": {
      const b = decodeBody(p, bytes);
      const inputs = c.inputs && encodeBody(p, bodyOf(c.inputs as BodyJson));
      return written(b.ok ? { ok: true, value: encodeBody(p, b.value) } : b, inputs);
    }
    case "sender-key": {
      const [channel, epoch, sender, run] = [0, 32, 64, 96].map((at, i) =>
        bytes.slice(at, at + (i === 3 ? 16 : 32)),
      );
      return toHex(senderKey(p, given(c.k), { channel, epoch, sender, run } as MessageHeader));
    }
    case "message-check": {
      const at = c.at as AtJson;
      const epoch = {
        id: fromHex(at.id),
        entry: {
          channel: fromHex(at.channel),
          seals: at.seals.map((s) => ({
            person: fromHex(s.person),
            generation: fromHex(s.generation),
          })),
        },
      } as unknown as LoggedEpoch;
      const logs = (c.persons ?? []).map((name) => deviceLogOf(p, file, name));
      const v = messageChecker(p, [epoch], logs, c.space === true)(bytes, fromHex(c.signature));
      if (v.ok) return toHex(v.value.id);
      return v.rule === "decode" ? "error:decode" : `error:check:${v.rule}`;
    }
    default: {
      const m = decodeMessage(bytes);
      if (!m.ok) return `error:${m.error}`;
      if (toHex(encodeMessage(m.value)) !== c.bytes) return "differs";
      if (toHex(signedId(p, bytes)) !== c.id) return "id differs";
      const body = openMessage(p, given(c.k), m.value);
      return answer(body.ok ? { ok: true, value: encodeBody(p, body.value) } : body);
    }
  }
}

/** A proof, head or frame as a vector writes it: bytes in hex, so every string but a `kind`, a `type`, a `scope`, a `version`, an `environment` or a `topic` is bytes. */
const fromJson = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (k, v) =>
    typeof v === "string" &&
    !["kind", "type", "scope", "version", "environment", "topic"].includes(k)
      ? fromHex(v)
      : v,
  );
const toJson = (value: unknown): string =>
  JSON.stringify(value, (_k, v) => (isBytes(v) ? toHex(v) : v));

/**
 * Decodes the case's bytes, checks the decoding against the inputs the case gives and the inputs
 * against the bytes, then answers with what `then` makes of the value and the bytes.
 */
function structure<T>(
  c: Case,
  read: (bytes: Bytes) => Result<T>,
  write: (v: T) => Bytes,
  then: (v: T, bytes: string) => string,
): string {
  const decoded = read(fromHex(c.bytes));
  if (!decoded.ok) return "error:decode";
  const bytes = c.bytes ?? "";
  const same =
    toHex(write(decoded.value)) === bytes &&
    (c.inputs === undefined ||
      (toJson(decoded.value) === JSON.stringify(c.inputs) &&
        toHex(write(fromJson(c.inputs) as T)) === bytes));
  return same ? then(decoded.value, bytes) : "differs";
}

/** A `profile-shown` case's message: its place, row, sender and name (hex), content, and how many files it lists. */
interface ShownJson {
  position: number;
  row: RowName;
  sender: string;
  name: string;
  content: string;
  files?: number;
}

/** A `name-shown` case's message: its place, row, channel, sender and name (hex), its content when it opened, and how many files it lists. */
interface NameShownJson extends Omit<ShownJson, "content"> {
  channel: string;
  content?: string;
}

/** What an app reads of `c.text` as the row `name`, as JSON; `error:bad-input` for what does not read. */
const readBack = (name: RowName, c: Case): string => {
  const got = readItem(name, c.text ?? "", "app");
  return got.is === "read" ? JSON.stringify(got.value) : "error:bad-input";
};

/**
 * A `profile.json` case: `profile-read` reads `c.text` and writes the value read; `profile-encode`
 * writes `c.inputs` (its icon in hex); `profile-shown` hands `c.values` to a `Profiles` in their
 * order and names the profile shown for the bot `c.text`, or "none".
 */
function profileCase(c: Case): string {
  switch (c.op) {
    case "profile-read":
      return readBack("profile", c);
    case "profile-encode": {
      const j = c.inputs as unknown as Omit<Profile, "icon"> & { icon?: string };
      return encodeProfile({ ...j, icon: maybe(j.icon) });
    }
    default: {
      const profiles = new Profiles();
      for (const m of (c.values ?? []) as ShownJson[])
        profiles.take(
          m.position,
          {
            ...head(m.row),
            sender: fromHex(m.sender),
            name: fromHex(m.name),
            blobs: Array.from({ length: m.files ?? 0 }, (_, i) => new Uint8Array(32).fill(i)),
          },
          m.content,
        );
      return profiles.of(fromHex(c.text))?.name ?? "none";
    }
  }
}

/**
 * A `bot-state.json` case: `usage-read` and `state-read` read `c.text` and write the value read; `usage-encode` and `state-encode`
 * write `c.inputs`; `usage-shown` hands `c.values` to a `Usages` in their order and names the `at` of the usage shown for the bot
 * `c.text`, or "none"; `state-working` cuts the roots `c.inputs` lists to what a writer keeps and writes them as JSON.
 */
function botStateCase(c: Case): string {
  switch (c.op) {
    case "usage-read":
      return readBack("usage", c);
    case "usage-encode":
      return writeItem("usage", c.inputs as unknown as Content<"usage">);
    case "usage-shown": {
      const usages = new Usages();
      for (const m of (c.values ?? []) as ShownJson[])
        usages.take(
          m.position,
          {
            ...head(m.row),
            sender: fromHex(m.sender),
            name: fromHex(m.name),
            blobs: Array.from({ length: m.files ?? 0 }, (_, i) => new Uint8Array(32).fill(i)),
          },
          m.content,
        );
      const shown = usages.of(fromHex(c.text));
      return shown ? String(shown.at) : "none";
    }
    case "state-read":
      return readBack("channel", c);
    case "state-encode":
      return writeItem("channel", c.inputs as unknown as Content<"channel">);
    default:
      return JSON.stringify(readableWorking(c.inputs as unknown as WorkingRoot[]));
  }
}

/** A `reply-host.json` case: the `host` of the reply `c.text`, written as JSON, "absent" for a reply with none. */
function replyHostCase(c: Case): string {
  const r = readReplyHost(jsonObject(c.text ?? "")?.host);
  if (!r.ok) return `error:${r.error}`;
  return r.value === undefined ? "absent" : JSON.stringify(r.value);
}

/** A `Names` holding the messages `c.values` list, in their order (a value with no `content` is a header the device could not open). */
function namesFrom(c: Case): Names {
  const names = new Names();
  for (const m of (c.values ?? []) as NameShownJson[]) {
    const h = {
      ...head(m.row),
      channel: fromHex(m.channel),
      sender: fromHex(m.sender),
      name: fromHex(m.name),
      blobs: Array.from({ length: m.files ?? 0 }, (_, i) => new Uint8Array(32).fill(i)),
    };
    if (m.content === undefined) names.see(m.position, h);
    else names.take(m.position, h, m.content);
  }
  return names;
}

/**
 * A `name.json` case: `name-read` reads `c.text` as the content of a message of the row `c.row` and
 * gives the name; `name-encode` writes the name `c.text` for that row; `name-shown` hands
 * `c.values` to a `Names` in their order (a value with no `content` is a header the device could not
 * open) and answers `c.text`: "channel-name:<channel>", "person:<space>" or "device:<space>:<device>".
 */
function nameCase(c: Case): string {
  switch (c.op) {
    case "name-read": {
      const r = readName(c.row, c.text ?? "");
      return r.ok ? r.value : `error:${r.error}`;
    }
    case "name-encode":
      return encodeName(c.row as RowName, c.text ?? "");
    default: {
      const names = namesFrom(c);
      const [kind, id, device] = (c.text ?? "").split(":");
      const at = fromHex(id ?? "");
      const name =
        kind === "channel-name"
          ? names.channel(at)
          : kind === "person"
            ? names.person(at)?.name
            : names.device(at, fromHex(device ?? ""));
      return name ?? "none";
    }
  }
}

/** The `inputs` of a `push.json` draft: ids in hex, its texts as they are. */
interface DraftJson {
  channel: string;
  thread: { device: string; name: string };
  request?: string;
  title: string;
  chip: string;
  body: string;
}

const registrationJson = (r: PushRegistration | undefined): string =>
  r ? JSON.stringify(pushRegistrationJson(r)) : "none";

/**
 * A `push.json` case: `push-read` reads the registration of the name message `c.text` and writes it, or "none"; `push-encode`
 * writes the name `c.text` of the row `c.row` with the registration of `c.inputs` and the note key `c.k`; `push-shown` hands `c.values` to a `Names` (as
 * `name-shown` does) and writes the registration of "<space>:<device>"; `push-note` reads a note's plaintext and writes it back;
 * `push-fit` writes the plaintext of the note fitted to the draft `c.inputs`; `push-envelope` opens an envelope with the note
 * key `c.k`, on the phone `c.id`, from the bot `c.input` it knows.
 */
function pushCase(p: Platform, c: Case): string {
  switch (c.op) {
    case "push-read":
      return registrationJson(readPush(c.text ?? ""));
    case "push-encode": {
      // `readPushRegistration` reads the hex; a value it would not read goes to the writer as it is, to be refused there.
      const registration = c.inputs && { ...c.inputs, key: c.k };
      const push =
        readPushRegistration(registration) ??
        (registration as unknown as PushRegistration | undefined);
      return encodeName(c.row as RowName, c.text ?? "", push);
    }
    case "push-shown": {
      const [space, device] = (c.text ?? "").split(":");
      return registrationJson(namesFrom(c).push(fromHex(space), fromHex(device)));
    }
    case "push-note":
      return structure(
        c,
        (b) => decodePushNote(p, b),
        (note) => encodePushNote(p, note),
        (note) => toJson(note),
      );
    case "push-fit": {
      const j = c.inputs as unknown as DraftJson;
      const draft = {
        ...j,
        channel: fromHex(j.channel),
        thread: { device: fromHex(j.thread.device), name: fromHex(j.thread.name) },
        request: maybe(j.request),
      };
      return toHex(encodePushNote(p, fitPushNote(p, draft)));
    }
    default: {
      const note = openPush(p, given(c.k), given(c.id), given(c.input), given(c.bytes));
      return note.ok ? toJson(note.value) : `error:${note.error}`;
    }
  }
}

/**
 * An `arrangement.json` case: `arrangement-read` reads `c.text` and writes the value read; `arrangement-encode` writes `c.inputs`;
 * `arrangement-shown` hands `c.values` (as `name-shown` does) to a `Names` and reads the space `c.text`: the section names of the
 * sidebar that stands (`-` when it has none, `none` when none stands), after `waiting|` while a message waits for its key;
 * `arrangement-act` applies the act `c.text` (JSON) to the arrangement `c.values[0].shown`, the conversation channels `held` (hex) and the
 * new section id `id`, and writes the result, or `error:` and the refusal.
 */
function arrangementCase(c: Case): string {
  if (c.op === "arrangement-encode") return writeItem("sidebar", c.inputs as never);
  if (c.op === "arrangement-shown") {
    const { value, waiting } = namesFrom(c).arrangement(fromHex(c.text ?? ""));
    const tree = value && (value.sections.map((s) => s.name).join(",") || "-");
    return `${waiting ? "waiting|" : ""}${tree ?? "none"}`;
  }
  if (c.op === "arrangement-act") {
    const { shown, held, id } = (c.values ?? [])[0] as {
      shown: string;
      held: string[];
      id: string;
    };
    const from = readItem("sidebar", shown, "app");
    if (from.is !== "read") return "error:bad-input";
    const made = applyAct(from.value, JSON.parse(c.text ?? "null"), new Set(held), () => id);
    return typeof made === "string" ? `error:${made}` : writeItem("sidebar", made);
  }
  return readBack("sidebar", c);
}

/**
 * A `person.json` case: `person-read` reads `c.text` and writes the value read; `person-encode` writes `c.inputs` (its icon in hex, or null);
 * `person-shown` hands `c.values` (as `name-shown` does) to a `Names` and reads the space `c.text`: the name and icon (hex, `-` for
 * none) of the profile that stands, `none` when none stands, after `waiting|` while a message waits for its key.
 */
function personCase(c: Case): string {
  if (c.op === "person-shown") {
    const { value, waiting } = namesFrom(c).profile(fromHex(c.text ?? ""));
    const shown = value && `${value.name}/${value.icon ? toHex(value.icon) : "-"}`;
    return `${waiting ? "waiting|" : ""}${shown ?? "none"}`;
  }
  if (c.op === "person-encode") {
    const j = c.inputs as unknown as Omit<PersonProfile, "icon"> & { icon: string | null };
    return encodePersonProfile({ ...j, icon: j.icon === null ? null : fromHex(j.icon) });
  }
  return readBack("person", c);
}

/** A case of `post-quantum.json`: ML-DSA-65 and the derivation from one secret, through `Platform` (keys design 3). The primitives beneath and the hybrid seal's parts are `hybrid.json`'s, which each engine's own test runs. */
function postQuantumCase(
  p: Platform,
  c: Case,
  importKey: ImportKey | undefined,
  withSecret: WithSecret | undefined,
): string {
  if (!importKey || !withSecret)
    throw new TypeError("a derivation needs an import function and a way to give a secret");
  const [s, message] = [fromHex(c.s ?? ""), fromHex(c.message ?? "")];
  switch (c.op) {
    case "mldsa-public":
      return answer(importKey("vector.sign", "sign", s));
    case "mldsa-sign": {
      const made = importKey("vector.sign", "sign", s);
      const signature = p.sign("vector.sign", message);
      const good = made.ok && signature.ok && p.verify(made.value, message, signature.value);
      return good ? "verified" : "failed";
    }
    case "derived-keys": {
      const entered = withSecret(s.slice()).enterRecovery("vector.recovery");
      if (!entered.ok) return `error:${entered.error}`;
      if (toHex(entered.value.signing) !== c.signing) return "another signing key";
      const receiving = toHex(entered.value.receiving);
      return receiving === c.receiving && toHex(p.secretPublicKey(s)) === c.receiving
        ? "derived"
        : "another receiving key";
    }
    default: {
      // derived-refuses
      let refused = false;
      try {
        p.secretPublicKey(s);
      } catch {
        refused = true;
      }
      const taken =
        importKey("vector.sign", "sign", s).ok ||
        withSecret(s.slice()).enterRecovery("vector.recovery").ok;
      return refused && !taken ? "refused" : "taken";
    }
  }
}

function outcome(
  p: Platform,
  file: VectorFile,
  c: Case,
  importKey?: ImportKey,
  withSecret?: WithSecret,
  rows?: Rows,
): string {
  const hex = [c.k, c.nonce, c.aad, c.input].map((h) => fromHex(h));
  const [key, nonce, aad, input] = hex as [Bytes, Bytes, Bytes, Bytes];
  const info = fromHex(c.info);
  const refusal = (r: { ok: boolean; error?: string }) => (r.ok ? "taken" : `error:${r.error}`);
  switch (c.op) {
    case "mldsa-public":
    case "mldsa-sign":
    case "derived-keys":
    case "derived-refuses":
      return postQuantumCase(p, c, importKey, withSecret);
    case "roundtrip":
      return roundtrip(c);
    case "encode":
      return encodeValues(c);
    case "device-entry":
      return deviceEntry(p, file, c);
    case "device-possession":
      return devicePossession(c);
    case "member-entry":
      return memberEntry(p, file, c);
    case "epoch-entry":
      return epochEntry(p, file, c);
    case "recovery":
      return recovery(p, c, importKey, withSecret);
    case "recovery-holds":
    case "recovery-same-info":
    case "recovery-taken":
      return recoveryBehaviour(c, withSecret);
    case "blob":
      return blob(p, c);
    case "message-header":
    case "message-body":
    case "message":
    case "message-check":
    case "sender-key":
      return messageCase(p, file, c);
    case "deletion":
    case "deletion-encode":
    case "deletion-covers":
      return deletionCase(p, file, c);
    case "tombstone":
      return structure(c, decodeTombstone, encodeTombstone, (_t, bytes) => bytes);
    case "tombstone-encode": // an encode that must throw is a case with `fails: "throws"`
      return toHex(encodeTombstone(fromJson(c.inputs) as Parameters<typeof encodeTombstone>[0]));
    case "profile-read":
    case "profile-encode":
    case "profile-shown":
      return profileCase(c);
    case "usage-read":
    case "usage-encode":
    case "usage-shown":
    case "state-read":
    case "state-encode":
    case "state-working":
      return botStateCase(c);
    case "reply-host-read":
      return replyHostCase(c);
    case "name-read":
    case "name-encode":
    case "name-shown":
      return nameCase(c);
    case "arrangement-read":
    case "arrangement-encode":
    case "arrangement-shown":
    case "arrangement-act":
      return arrangementCase(c);
    case "person-read":
    case "person-encode":
    case "person-shown":
      return personCase(c);
    case "push-read":
    case "push-encode":
    case "push-shown":
    case "push-note":
    case "push-fit":
    case "push-envelope":
      return pushCase(p, c);
    case "copy-state":
    case "copy-thread": {
      // A file of the copy, `state` or a thread's: opened under its name, read, and written again.
      const opened = openCopy(p, key, given(c.id), input);
      if (!opened.ok) return `error:${opened.error}`;
      if (c.op === "copy-state") {
        const state = decodeState(opened.value);
        return state.ok ? toHex(encodeState(state.value)) : `error:${state.error}`;
      }
      const read = decodeThread(opened.value);
      return read.ok ? toHex(encodeThread(read.value)) : `error:${read.error}`;
    }
    case "blob-open": {
      const opened = openBlob(p, given(c.id), key, input);
      return opened.ok ? toHex(opened.value) : `error:${opened.error}`;
    }
    case "epoch-commitment":
      return toHex(
        epochCommitment(
          p,
          fromHex(c.channel),
          c.prev === undefined ? undefined : fromHex(c.prev),
          fromHex(c.k),
        ),
      );
    case "proof": {
      const signatures = (c.signatures ?? []).map(fromHex);
      const signer = c.signer && signerOf(c.signer);
      return structure(
        c,
        (b) => decodeProof(b, c.proofKind as ProofKind),
        encodeProof,
        (proof, bytes) => {
          const v = checkProof(p, proof, signatures, fromJson(c.expect) as Expect, signer);
          return v.ok ? bytes : `error:check:${v.rule}`;
        },
      );
    }
    case "proof-encode": // an encode that must throw is a case with `fails: "throws"`
      return toHex(encodeProof(fromJson(c.inputs) as Proof));
    case "head":
      // Its mark is the relay's alone to check (keys design 6): the bytes are what a vector can say.
      return structure(c, decodeHead, encodeHead, (_head, bytes) => bytes);
    case "relay-proof": {
      const { relayNonce, binding } = fromJson(c.inputs) as { relayNonce: Bytes; binding: Bytes };
      const hello = { relayNonce, relayKey: fromHex(c.public), sig: fromHex(c.signature) };
      const bytes = toHex(encodeRelayProof(relayNonce, binding));
      if (bytes !== c.bytes) return "differs";
      return checkRelayProof(p, fromHex(c.id), hello, binding) ? bytes : "error:check:relay-proof";
    }
    case "entry-text": {
      const read = decodeEntryText(p, c.text ?? "");
      if (!read.ok) return `error:${read.error}`;
      if (encodeEntryText(p, read.value) !== c.text) return "differs";
      const token = entryToken(p, read.value.secret);
      const derived = [entryTextHash(p, read.value), token, entrySealingKey(p, read.value.secret)];
      return [...derived, entryTokenHash(p, token)].map(toHex).join("");
    }
    case "entry-box": {
      const read = openEntryBox(p, fromHex(c.k), fromHex(c.id), fromHex(c.bytes));
      return read.ok ? toHex(read.value.code) : `error:${read.error}`;
    }
    case "frame": {
      const proven = c.proven ?? true; // false: before a proof
      return structure(
        c,
        (b) => decodeFrame(b, proven, c.reader as Side),
        (f) => encodeFrame(f, proven),
        (_f, bytes) => bytes,
      );
    }
    case "frame-encode": // an encode that must throw is a case with `fails: "throws"`
      return toHex(encodeFrame(fromJson(c.inputs) as Frame, c.proven ?? true));
    case "frame-length": {
      const length = frameLength(fromHex(c.bytes), c.proven ?? true);
      return length.ok ? String(length.value) : "error:decode";
    }
    case "chain":
      return toHex(
        runningHash(
          p,
          (c.items ?? []).map((i) => signedId(p, fromHex(i))),
        ),
      );
    case "chain-ids": // the ids of the items, a tombstone's stored one among them (PD 6.6)
      return toHex(runningHash(p, (c.items ?? []).map(fromHex)));
    case "space-nonce":
      return toHex(spaceNonce(p, fromHex(c.input)));
    case "space-class": {
      const e = decodeMemberEntry(fromHex(c.bytes));
      return e.ok && isSpaceEntry(p, e.value) ? "space" : "conversation";
    }
    case "label":
      return labelText(c.name as LabelName) === c.text
        ? toHex(labelBytes(c.name as LabelName))
        : "text differs";
    case "exporter-label":
      return c.text ===
        { "tls-exporter": EXPORTER_LABEL, "tls-exporter-relay": RELAY_EXPORTER_LABEL }[c.name]
        ? toHex(p.utf8Encode(c.text ?? ""))
        : "text differs";
    case "device-id":
      return toHex(deviceId(p, signerOf(c as KeysJson)));
    case "recovery-id":
      return toHex(recoveryKeyId(p, keysOf(c as KeysJson)));
    case "relay-id":
      return toHex(relayKeyId(p, fromHex(c.public)));
    case "signed-id":
      return toHex(signedId(p, fromHex(c.bytes)));
    case "sha256":
      return toHex(p.sha256(input));
    case "hkdf":
      return toHex(p.hkdf(fromHex(c.ikm), info, c.length ?? 0));
    case "aes-seal":
      return toHex(p.aesGcmSeal(key, nonce, aad, input));
    case "aes-open":
      return answer(p.aesGcmOpen(key, nonce, aad, input));
    case "verify":
    case "mldsa-verify":
      return String(p.verify(fromHex(c.public), fromHex(c.message), fromHex(c.signature)));
    case "utf8": {
      const decoded = p.utf8Decode(fromHex(c.bytes));
      return `${toHex(p.utf8Encode(c.text ?? ""))}/${decoded.ok ? decoded.value : ""}`;
    }
    case "utf8-refuses":
      return p.utf8Decode(fromHex(c.bytes)).ok ? "decoded" : "refused";
    case "sign-roundtrip": {
      const made = p.makeKeyPair("vector.sign", "sign");
      const signature = p.sign("vector.sign", fromHex(c.message));
      return made.ok && signature.ok && p.verify(made.value, fromHex(c.message), signature.value)
        ? "verified"
        : "failed";
    }
    case "hpke-seal-refuses":
      return refusal(p.hpkeSeal(fromHex(c.public), info, aad, input));
    case "hpke-open-refuses": {
      p.makeKeyPair("vector.receive", "p256-receive"); // the cases' `enc` is a P-256 point
      const opened = p.hpkeOpen(
        "vector.receive",
        fromHex(c.bytes),
        info,
        aad,
        c.input === undefined ? new Uint8Array(32) : input,
      );
      return answer(opened);
    }
    case "make-key-refuses": {
      p.makeKeyPair("vector.other", "sign"); // the name is taken, so the use is what is refused
      return refusal(p.makeKeyPair("vector.other", c.text as "sign"));
    }
    case "not-bytes": {
      const call = (p as unknown as Record<string, (...args: unknown[]) => unknown>)[c.text ?? ""];
      return String(call?.(5, 5, 5, 5, 5));
    }
    case "hpke-roundtrip": {
      const made = p.makeKeyPair("vector.receive", "receive");
      const sealed = made.ok ? p.hpkeSeal(made.value, info, aad, input) : made;
      if (!sealed.ok) return `error:${sealed.error}`;
      const { enc, sealed: box } = sealed.value;
      const right = p.hpkeOpen("vector.receive", enc, info, aad, box);
      const wrong = p.hpkeOpen("vector.receive", enc, fromHex("00"), aad, box);
      return right.ok && toHex(right.value) === c.input && !wrong.ok ? "opened" : "failed";
    }
    case "item-write":
    case "item-read":
    case "item-search":
      return itemCase(c, rows);
    default:
      return `unknown op ${c.op}`;
  }
}

function expected(c: Case): string {
  if (c.fails === "throws") return c.error === undefined ? "throws" : `throws:${c.error}`;
  if (c.fails === "check") return `error:check:${c.rule}`;
  if (c.fails !== undefined) return `error:${c.fails}`;
  switch (c.op) {
    case "verify":
    case "mldsa-verify":
      return String(c.valid);
    case "utf8":
      return `${c.bytes}/${c.text}`;
    case "utf8-refuses":
      return "refused";
    case "sign-roundtrip":
      return "verified";
    case "hpke-roundtrip":
      return "opened";
    case "roundtrip":
      return c.bytes ?? "";
    default:
      return c.output ?? "";
  }
}

/** The ops that make platform keys, which are deleted after them. */
const KEYED = [
  "sign-roundtrip",
  "hpke-open-refuses",
  "make-key-refuses",
  "hpke-roundtrip",
  "recovery",
  "mldsa-public",
  "mldsa-sign",
];

/** The structures a vector file may name. */
const STRUCTURES = [
  "platform",
  "encoding",
  "labels",
  "ids",
  "device-entry",
  "member-entry",
  "epoch-entry",
  "recovery",
  "blob",
  "message",
  "proofs",
  "frames",
  "chain",
  "profile",
  "bot-state",
  "space",
  "name",
  "arrangement",
  "deletion",
  "person",
  "push",
  "reply-host",
  "post-quantum",
  "entry",
  "items",
  "copy",
];

/**
 * An `items` case, of the row `c.text`: `item-write` writes `c.inputs`, `item-read` reads `c.input` as `c.reader` and
 * gives the value's JSON or the outcome's word, `item-search` gives the text a search reads of `c.inputs`, or "none".
 */
function itemCase(c: Case, rows?: Rows): string {
  const name = c.text as RowName;
  const value = c.inputs as unknown as Content<RowName>;
  if (c.op === "item-write") return writeItem(name, value, rows);
  if (c.op === "item-search") return searchText(name, value, rows) ?? "none";
  const got = readItem(name, c.input ?? "", (c.reader ?? "app") as "app" | "bot", rows);
  return got.is === "read" ? JSON.stringify(got.value) : got.is;
}

/**
 * The vectors of the table: of each row, a value with every field, as written, as read back past a key no row has (a
 * content that is rewritten whole keeps it),
 * and as searched. They are made from `rows`, so a new field is in them with no other edit, and run on the joined
 * script they show that it writes and reads as the modules do.
 */
export function tableVectors(rows: Rows = TABLE): VectorFile {
  const cases = (Object.keys(rows) as RowName[]).flatMap((name) => {
    const value = rows[name].content.sample() as Content<RowName>;
    const written = writeItem(name, value, rows);
    const inputs = value as unknown as Case["inputs"];
    return [
      { name: `${name}: written`, op: "item-write", text: name, inputs, output: written },
      {
        name: `${name}: read back past a key no row has`,
        op: "item-read",
        text: name,
        input: JSON.stringify({ ...jsonObject(written), another: 1 }),
        output: JSON.stringify(
          rows[name].content.carries ? { ...(value as object), another: 1 } : value,
        ),
      },
      {
        name: `${name}: searched`,
        op: "item-search",
        text: name,
        inputs,
        output: searchText(name, value, rows) ?? "none",
      },
    ];
  });
  return { structure: "items", cases };
}

/**
 * Runs a parsed vector file against a platform; returns the names of the cases that failed. A
 * case that opens a seal needs `importKey`, the platform's test-only constructor, and a recovery
 * case `withSecret` beside it. An `items` file runs on the table, or on the `rows` it was made from.
 */
export function runVectors(
  platform: Platform,
  file: VectorFile,
  importKey?: ImportKey,
  withSecret?: WithSecret,
  rows?: Rows,
): string[] {
  if (!STRUCTURES.includes(file.structure)) return [`unknown structure ${file.structure}`];
  return file.cases
    .filter((c) => {
      let got: string;
      try {
        got = outcome(platform, file, c, importKey, withSecret, rows);
      } catch (error) {
        // a fault of the caller's input, which the case may expect, by its kind
        got = c.error === undefined ? "throws" : `throws:${(error as { name?: string }).name}`;
      } finally {
        if (KEYED.includes(c.op))
          for (const name of ["vector.sign", "vector.receive", "vector.other"])
            platform.deleteKey(name);
      }
      return got !== expected(c);
    })
    .map((c) => c.name);
}
