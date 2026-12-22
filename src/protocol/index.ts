/**
 * The app's entry to the package (step 6.3 design, 6.4; app data design, 3.3 to 5): what the app calls, and the
 * entry of the joined script, which only tests run.
 * It holds one `AppLink`, the shared `Link` with what must not cross into
 * the app taken out of its effects: no epoch key, file key or log ever leaves it.
 */
import { type AppOutbox, Boxes, type OutboxView, type PendingName } from "./app-outbox.ts";
import { type ArrangeAct, applyAct } from "./arrangement-act.ts";
import { type ChannelState, encodeUsage, readState, type Usage, Usages } from "./bot-state.ts";
import { bytesEqual, isBytes, toHex } from "./bytes.ts";
import type { Fed } from "./deleted.ts";
import {
  buildDeletion,
  checkDeletion,
  type Deletion,
  decodeDeletion,
  ownDevices,
} from "./deletion.ts";
import { buildAdd, buildRemove, type SignedEntry } from "./device-builders.ts";
import { type DeviceKeys, foldLog, idKey, type LoggedEntry, namedDevices } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { buildEpoch, type EpochClock, tickEpoch } from "./epochs.ts";
import { type FieldSlot, fieldSlot, readField } from "./fields.ts";
import { openBlob, SEAL_OVERHEAD } from "./files.ts";
import { encodeFrame, GET_MAX } from "./frames.ts";
import { Gate, type GateLink, type Held, isOpened, withAgain } from "./gate.ts";
import { deviceId, recoveryKeyId, relayKeyId, signedId } from "./ids.ts";
import { makeSeal, sealKey, seals, soleHolders, startOf, starts } from "./keeper.ts";
import { EXPORTER_LABEL } from "./labels.ts";
import { Latest } from "./latest.ts";
import { type Effect, Link, type LinkOptions, type Persist } from "./link.ts";
import type { RecoveryOutcome } from "./link-types.ts";
import { encodeMemberEntry, isOnlyMember, spaceNonce } from "./member-log.ts";
import {
  botOnly,
  decodeMessage,
  KIND_ARRANGEMENT,
  KIND_CHANNEL_NAME,
  KIND_DEVICE_NAME,
  KIND_PERSON_NAME,
  KIND_PROFILE,
  KIND_STATE,
  KIND_USAGE,
  type Message,
  type MessageBody,
  type MessageHeader,
  messageChecker,
  openMessage,
  type Reference,
  senderKind,
} from "./messages.ts";
import {
  build,
  chainedTo,
  type Draft,
  dropCovered,
  KIND_DELETION,
  type OutboxItem,
  putAccepted,
  putAgain,
  queue,
  Run,
  readBack,
  rebuild,
  toPut,
} from "./outbox.ts";
import {
  fallbacks,
  membersOf,
  newestFields,
  openThreads,
  pageOf,
  startSet,
  type Thread,
  threadsOf,
} from "./paging.ts";
import { checkPairingProof, shortForm } from "./pairing-string.ts";
import type { Bytes, Platform } from "./platform.ts";
import {
  type Arrangement,
  type ArrangementWalk,
  checkPersonName,
  encodeArrangement,
  encodeName,
  encodePersonProfile,
  encodeProfile,
  Names,
  type PersonProfile,
  type PersonWalk,
  type Profile,
  Profiles,
  panelsOf,
  readArrangement,
  readableIcon,
  readName,
  readPersonProfile,
  type WalkStep,
} from "./profile.ts";
import type { Identity, Kept, KeptItem, Out, Stub } from "./reading.ts";
import type { RecoverOptions } from "./recover.ts";
import { fail, type PlatformError, type Result } from "./result.ts";
import { candidatesOf, type SearchCandidate, type SearchFilters } from "./search.ts";
import { plausibleRange } from "./time-range.ts";

// The first device's entry 0 (design 3.5): the app calls it before any `AppLink` exists.
export { buildGenesis, buildReset, readDeviceEntry } from "./device-builders.ts";
// What a pasted or a made pairing string says and the proof a joining device signs (design 3.4, 3.7): plain functions of the platform.
export {
  checkPairingName,
  inspectPairingString,
  makePairingProof,
  pairingString,
} from "./pairing-string.ts";
// The recovery key's two halves (design 3.5 steps 3 and 5): made before entry 0 and shown after it, the app calls both the same way; `enterRecoveryKey` takes a typed one back (recovery design 2.2).
// The person's name typed at setup, checked as kind 15 is read.
export { checkPersonName } from "./profile.ts";
export { createRecoveryKey, enterRecoveryKey, showRecoveryKey } from "./recovery.ts";
export type { AppOutbox, ArrangeAct, FieldSlot, OutboxView };
export { EXPORTER_LABEL };

/** The platform's names for the device's two keys: the app's key store holds them under these. */
export const SIGN = "device.sign";
export const RECEIVE = "device.receive";
/** History seals in flight at once: each is a request with the 30 s patience, so a long backlog must not all wait on one clock. */
const SEAL_WINDOW = 16;
/** `get`s in flight at once: each is a request with the 30 s patience, and the relay answers them one after another (design 4.2). */
const GET_WINDOW = 4;

/** A head the relay signed, as the app's store keeps it: the relay's key id is the pinned key's, added back on load. */
export interface StoredHead {
  n: number;
  chain: Bytes;
  sig: Bytes;
}

/** What the app's store gives back at launch (design 3.1): every field as the last confirmed write left it. */
export interface Stored {
  ids: Bytes[];
  /** What was read at each position from 0, absent or shorter in a store written before it (`Kept.items`). */
  items?: KeptItem[];
  head?: StoredHead | undefined;
  putBack: boolean;
  /** The names covered outside the relay's sequence (deletion design 3.2), given back as they were stored. */
  fed?: Fed[];
  incarnation?: Bytes | undefined;
  fault: boolean;
}

/**
 * A store write (design 3.3): `kept` on every write, since `Link` counts it stored after any, with only
 * the ids after the `from` the store last confirmed, the items after `itemsFrom` likewise (all of them once after a store written
 * before them), and the whole list of `fed` names, which a deletion of a
 * channel shortens; `incarnation` or `fault` when that is what is asked.
 */
export interface AppPersist {
  kept: {
    from: number;
    ids: Bytes[];
    itemsFrom: number;
    items: KeptItem[];
    head: StoredHead | undefined;
    putBack: boolean;
    fed: Fed[];
  };
  incarnation?: Bytes;
  fault?: true;
}

/** A file of an opened body, without the key that opens its blob (crypto.md 8). */
export interface FileView {
  blob: Bytes;
  size: number;
  type: string;
  name: string;
}

/**
 * What the screens read of a message (design 4.1): its place, its header, and, once its body opened
 * with its own epoch's key, the files and the text. `again` marks a message delivered unopened
 * before, now opened.
 */
export interface MessageView {
  do: "message";
  position: number;
  channel: Bytes;
  sender: Bytes;
  name: Bytes;
  epoch: Bytes;
  time: number;
  kind: number;
  to?: Bytes | undefined;
  re?: Reference | undefined;
  thread?: Reference | undefined;
  blobs: Bytes[];
  files?: FileView[] | undefined;
  text?: string | undefined;
  again: boolean;
  /** A field message's slot, read from its header (thread fields design 7), and the kind of its sender's device at the epoch's heads; absent for any other message. */
  field?: { slot: FieldSlot; senderKind?: "app" | "bot" | undefined } | undefined;
}

/**
 * A deletion read, or made here and not yet read back, as the screens take it (design 3.8): the channel, its scope
 * and the messages a screen may hold that it covers (its targets, and the messages it covers through them). A
 * channel's deletion covers every message of it, and lists none.
 */
export interface DeletionView {
  do: "deletion";
  channel: Bytes;
  scope: Deletion["scope"];
  covered: Reference[];
}

export type View = MessageView | DeletionView | Exclude<Out, { do: "message" | "deletion" }>;

/**
 * A device the log names (device pairing design 3.9): `addedBy` is the signer of the entry that named it, `null` for entry 0's
 * device and also for a device a reset named, which no device added.
 */
export interface DeviceView {
  id: Bytes;
  kind: "app" | "bot";
  active: boolean;
  addedBy: Bytes | null;
  position: number;
  /** The epochs this device is the only active one holding a counting seal for: what a removal of the others would lose (design 3.9). */
  onlyHolder: { channel: Bytes; epoch: Bytes }[];
  /** The id's first 8 bytes in four groups of four hex digits (design 3.2): the one form the person compares. */
  short: string;
}

/** Why `addDevice` or `removeDevice` built nothing: the log is not at rest, the proof is not for this person, the log names the device already, or the builder's own refusal. */
export type DeviceActError = "busy" | "proof" | "named" | PlatformError;
export type DeviceAct = { ok: true; value: SignedEntry } | { ok: false; error: DeviceActError };

/** Why `createChannel` made nothing: the device does not read its own log active, a creation is pending, the name is none or one `readName` refuses, or the platform's own refusal. */
export type CreateError = "not-ready" | "busy" | PlatformError;
/** Why `send` queued nothing: the draft is refused (6.4's table, files, a length), the channel is not one the reading holds or is being created (a spare of the space is none), it is faulted, or the store failed. */
export type SendError = "bad-input" | "not-member" | "fault" | "not-ready";

/** The deletion an outbox item holds, from its built bytes; `undefined` for a message. */
function deletionOf(item: OutboxItem): Deletion | undefined {
  const d =
    item.kind === KIND_DELETION && item.built ? decodeDeletion(item.built.signed) : undefined;
  return d?.ok ? d.value : undefined;
}

/** What `arrange` answers: `not-ready` while the device is not current (sections design 3.1), `bad-input` for an act it refuses, `too-many` when the result passes a limit (64 sections, 1,024 channels), `queued` with the entry's message name and the effects of storing it. */
export type ArrangeAnswer =
  "not-ready" | "bad-input" | "too-many" | { answer: "queued"; name: Bytes; effects: AppEffect[] };

/** A section as a screen draws it: ids in lowercase hex, its channels in order (the ones the device does not hold are the screen's to leave out, sections design 4), and the section it sits in, `null` for top level (nested sections design 2). */
export interface SectionShown {
  id: string;
  name: string;
  channels: string[];
  parent: string | null;
}

/** What the arrangement effect tells (sections design 4.1): the tree shown, the Panels channel it names (files panel design 4, `null` for none), `current` (3.1), `behind` (3.1's condition 2 failing) and `notApplied` (the line of 3.2). */
interface ArrangementShown {
  sections: SectionShown[] | null;
  panels: string | null;
  current: boolean;
  behind: boolean;
  notApplied: boolean;
}

/** The name a device now shows for a channel (kind 14), the person (15, `target` the person) or a device (16), or `null` when it shows none. For kind 15 `icon` is the profile's picture, `null` for none (person profile design 4.1). */
export interface NameShown {
  kind: number;
  target: Bytes;
  name: string | null;
  icon?: Bytes | null;
}

/** What `setProfile` answers: `not-ready` while the device is not current (person profile design 3.1), `bad-input` for a field it refuses, no name to start from, or a content that does not encode, `queued` with the entry's message name and the effects of storing it. */
export type ProfileAnswer =
  "not-ready" | "bad-input" | { answer: "queued"; name: Bytes; effects: AppEffect[] };

/** What the `profile-write` effect tells (person profile design 4.1): `current` and `behind` (3.1), whether there is a profile `base` to build over, this device's `pending` entry (a setup one only while no profile stands) and `notApplied` (the line of 3.2). */
interface ProfileWrite {
  current: boolean;
  behind: boolean;
  base: boolean;
  pending: { name: string; icon: Bytes | null } | null;
  notApplied: boolean;
}

/** What a rewind's `profile-write` carries before any was told: nothing to build over, nothing pending. */
const NO_PROFILE_WRITE: ProfileWrite = {
  current: false,
  behind: false,
  base: false,
  pending: null,
  notApplied: false,
};

/** The kinds whose messages stand by a base (sidebar sections design 3.2, person profile design 3.2): the walk, the gate, the drop and the verdicts are one mechanism for both. */
type WalkKind = typeof KIND_ARRANGEMENT | typeof KIND_PERSON_NAME;

/**
 * `Link`'s effects with `deliver` reduced to a `View` and `persist` to what the store writes, the shown profile of a bot when it changes (design 5), and `names` the names a device shows when one changes (names design 3).
 * Of the app's own outbox (new channel design 3): `write` ends its list as `persist` does, never in one with it, and the driver answers it with
 * `written`; `store-failed` after a failed write; `outbox` the items of a channel that changed; `channel-refused` a new channel the relay refused; `channel-fault` a channel stopped on a relay answer no check explains; `channel-fault-dropped` a stored fault on the person's space or a spare, dropped at the first rest (personal space design 2.6), or on a channel a deletion read took; `channels-unreadable` the channels whose analysis threw (unreadable-channel design); `creating` the channel being created (at `start` for a stored one, which carries its stored `name`, and at `createChannel`), or `channel: null` once none is pending (read back or refused).
 */
export type AppEffect =
  | Exclude<Effect, { do: "deliver" | "persist" | "recovery" }>
  | { do: "deliver"; out: View }
  | { do: "persist"; what: AppPersist }
  | { do: "write"; outbox: AppOutbox }
  | { do: "store-failed" }
  /** The start set is answered and the rest duties have run (design 4.3 point 5): what the screens show at the start is complete. */
  /** `heads` is each channel's newest header, by its hex id, now; `passed`, where the pass that led here ended. */
  | { do: "loaded"; heads: ReadonlyMap<string, number>; passed: ReadonlyMap<string, number> }
  /** What the screens do not have yet (whole-threads design 4): `all` until the start has ended, and the channels in which a message waits for the rest of its thread. Told when it changes. */
  | { do: "coming"; all: boolean; channels: readonly Bytes[] }
  // Every thread's state is read and every thread not `done` is on the screens: once after `loaded`, unless the relay refused one of the asks.
  | { do: "states" }
  /** A page `page` asked by `AppLink.page` is answered, after its messages: `done` when nothing older is left to ask in that channel (or, with `root`, thread). A page a relay restart cuts is told ended with `done: false` and no floor moved. */
  | { do: "page"; page: number; channel: Bytes; root?: Reference; open?: true; done: boolean }
  | FoundEffect
  | { do: "outbox"; channel: Bytes; items: OutboxView[] }
  | { do: "channel-refused"; channel: Bytes; code: number }
  | { do: "channel-fault"; channel: Bytes }
  | { do: "channel-fault-dropped"; channel: Bytes }
  /** The channels whose stubs this link could not analyse (a header that makes the analysis throw): the whole list, told when it differs from the last one, and empty once a start finds none. Memory only; a send there is not refused. */
  | { do: "channels-unreadable"; channels: Bytes[] }
  | { do: "creating"; channel: Bytes | null; name?: string }
  | { do: "profile"; bot: Bytes; profile: Profile | null }
  | { do: "usage"; bot: Bytes; usage: Usage | null }
  | { do: "names"; names: NameShown[] }
  | ({ do: "arrangement" } & ArrangementShown)
  | ({ do: "profile-write" } & ProfileWrite)
  | { do: "recovery"; outcome: Exclude<RecoveryOutcome, { log: readonly LoggedEntry[] }> }
  | {
      do: "recovery-log";
      person: Bytes;
      length: number;
      last: Bytes;
      devices: DeviceView[];
      recovery: Bytes;
      /** Every recovery key this person's log named, the oldest first and the current last: the keys an epoch's seal may be to, apart from other members' (2.6). */
      recoveries: Bytes[];
    }
  | {
      do: "devices";
      person: Bytes;
      length: number;
      last: Bytes;
      /** The id of each entry of the log, in order: what a floor kept of an earlier read is checked against. */
      entries: Bytes[];
      devices: DeviceView[];
      self: Bytes;
    };

/** The device and the relay it is paired with: the public keys of the device's own keys, the relay's pinned key, and what the store holds. */
export interface AppLinkOptions {
  relay: Bytes;
  person: Bytes;
  signing: Bytes;
  receiving: Bytes;
  stored?: Stored;
  constants?: LinkOptions["constants"];
  /** The first device's entry 0 and the relay's enrolment secret (device pairing design 3.5): see `LinkOptions.enrol`; a value that cannot be framed throws a `RangeError`. */
  enrol?: LinkOptions["enrol"];
  /** The app outbox as the last confirmed write left it (new channel design 4). */
  outbox?: AppOutbox;
  /** The name this Mac knows for itself, its computer name (names design 4.3): this device's name when it is the first device, or no `typedName` was given, and the space holds none of its own. */
  ownName?: string;
  /** The name typed at this device's setup or join (names design 4.2, 4.3): the person's name on the person's first device, this device's name on any other. */
  typedName?: string;
  /** The run the messages are built under, made here when absent (crypto.md 1): a test passes one at its counter limit. */
  run?: Run;
}

// Whether two pictures are the same bytes, or both none.
const sameIcon = (a: Bytes | null | undefined, b: Bytes | null | undefined): boolean =>
  a && b ? bytesEqual(a, b) : !a && !b;

// The base a pending entry's content names, or `null`: none (a setup entry), or a content that does not read.
function baseOf(kind: WalkKind, content: string): { sender: string; name: string } | null {
  const read = kind === KIND_ARRANGEMENT ? readArrangement(content) : readPersonProfile(content);
  return read.ok ? read.value.base : null;
}

// A pairing's shape, without `instanceof` (design 2.3: realms differ): the host's value is its own to get wrong.
const shaped = (p: { device?: Partial<DeviceKeys>; proof?: unknown } | undefined): boolean => {
  const key = (k: unknown) => isBytes(k) && k.length === 65;
  const d = p?.device;
  const proof = p?.proof;
  return (
    !!d &&
    (d.kind === "app" || d.kind === "bot") &&
    key(d.signing) &&
    key(d.receiving) &&
    isBytes(proof) &&
    proof.length === 64
  );
};

/** Messages held unopened in an epoch: the count and the range of their plausible times (`AppLink.epochs`). */
export interface Unopened {
  count: number;
  first?: number;
  last?: number;
}

/** The `get`s that complete together (the start set's step, a page, a thread fetched whole): their messages are told at the last answer, then `done` runs. */
interface Batch {
  left: number;
  positions: number[]; // every position asked, held by `#batchOf` until the batch ends
  views: AppEffect[];
  heard: Map<number, Held>; // the positions heard, held by the screens once the batch is told: a `get` asked again does not tell them twice
  start: boolean;
  background?: true; // old threads' states and the threads that are not `done`: its `get`s wait for every other one, until another batch needs one of its positions
  refused?: true; // a `get` of it was answered with a code but 0
  done?: (answered: boolean) => void; // `answered`: every `get` of the batch was answered 0
}

/** One `get` owed: at most 256 positions; `request` is set while it is in flight. */
interface Ask {
  positions: number[];
  batch: Batch;
  request?: number;
}

/**
 * What a search tells the screens of its run (search design 3.2): a message opened (`text` is its body as the sender wrote it), one that could not be
 * (`no-key`: this device holds no key of its epoch; `unopened`: the body does not open under the key held), the end of the batch (`unsearched`: the
 * positions a refusal left unheard), or the run stopped by a changed incarnation. Told as heard, in the order of the `deliver` effects. The found of a kind 2 message
 * with no thread and a `to` carries that `to` as `bot`, read from the signed header the reading checked: the one source of a thread's bot for a page that
 * has not read the thread.
 */
export type FoundEffect =
  | { do: "found"; run: number; position: number; text: string; bot?: Bytes }
  | { do: "found"; run: number; position: number; unread: "no-key" | "unopened"; bot?: Bytes }
  | { do: "found"; run: number; done: true; unsearched?: number }
  | { do: "found"; run: number; stopped: true };

/** What `AppLink.searchOpen` answers: `not-ready` before `loaded`, `bad-input` for a batch that is empty, over 256 or holds a position that is no stub, `busy` while the run's last batch is not over. */
export type SearchAnswer = "not-ready" | "bad-input" | "busy" | { effects: AppEffect[] };

/** Where a search looks (search design 3.1): everywhere with neither field, one channel, or the thread rooted at `root` in `channel`. */
export interface SearchScope {
  channel?: Bytes;
  root?: Reference;
}

export type { SearchCandidate, SearchFilters };

/** What `AppLink.page` answers: `not-ready` before `loaded`, `busy` while a page of that channel or thread is in flight, `bad-input` for a channel not read, the space, or a root the channel holds none of. */
export type PageAnswer =
  "not-ready" | "busy" | "bad-input" | { page: number; effects: AppEffect[] };

/** Whether `e` tells the screens the message at `position`. */
const isViewAt = (e: AppEffect, position: number): boolean =>
  e.do === "deliver" && e.out.do === "message" && e.out.position === position;

/**
 * The device's connection to the relay for the app: `Link`'s calls, with effects the app's driver
 * can take. A `persist` ends its list, and the driver answers it with `persisted`.
 */
export class AppLink {
  #link: Link;
  #platform: Platform;
  #person: Bytes;
  #self: Bytes;
  #rested = false; // a rest was delivered in this call
  #listed = ""; // the device log last told to the app, by length and last id
  #saved: number; // the ids the store confirmed
  #savedItems: number; // the items the store confirmed, which may be fewer than the ids
  #held: AppPersist | undefined;
  // The fed names a write the store confirmed holds, and whether a `store` was asked since: the outbox's write waits until every name it
  // dropped is stored (stub headers design 2.5).
  #fedStored: Set<string>;
  #storing = false;
  // Delivered unopened, by channel and epoch, in position order: no key of their epoch yet (4.2).
  #waiting = new Map<string, { message: Message; position: number }[]>();
  // The key and size of each file of a body this run opened, by channel and blob: memory alone, rebuilt as the history is read at each launch, and never across the bridge (crypto.md 8).
  #fileKeys = new Map<string, { key: Bytes; size: number }>();
  #profiles = new Profiles();
  #shown = new Map<string, { bot: Bytes; profile: Profile }>(); // the profile last told to the app
  #touched = new Map<string, Bytes>(); // the bots whose profile a message of this call may have changed
  #recheck = new Map<string, Bytes>(); // bots shown before a rewind: checked again at the next rest
  #usages = new Usages();
  #usageShown = new Map<string, { bot: Bytes; usage: Usage }>(); // the usage last told to the app
  #usageTouched = new Map<string, Bytes>(); // the bots whose usage a message of this call may have changed
  #usageRecheck = new Map<string, Bytes>(); // bots whose usage was shown before a rewind: checked again at the next rest
  #names = new Names();
  #nameShown = new Map<string, NameShown>(); // the names last told to the app, by kind and target
  #nameTouched = new Map<string, NameShown>(); // the targets whose name a message of this call may have changed
  #nameRecheck = new Map<string, NameShown>(); // names shown before a rewind: checked again at the next rest
  // The keeper (design 3.11): run once at each rest, and what it sent, so nothing is sent twice while its answer is pending.
  #owed = false; // a rest was delivered and the keeper has not run since
  #asked = new Map<number, (code: number | "unanswered") => void>(); // request -> what its answer undoes
  #starting = new Map<string, number>(); // channel -> the epochs it had when its start was sent, until answered
  #given = new Set<string>(); // `sealKey` of each seal sent and not yet answered
  #tried = new Set<string>(); // `sealKey` of each seal sent since the last rest: the relay's list shows it only at the next
  #clocks = new Map<string, EpochClock>(); // the first read of each channel's current epoch, in memory alone
  // The app's own outbox (new channel design 3): its state, its one write, and what the sends of this run depend on.
  #boxes: Boxes;
  #run: Run;
  #incarnation: Bytes | undefined; // the one the reading is served under, which an item not built takes
  #writing: AppOutbox | undefined; // the write the store has not answered: no other is emitted, and no send that depends on it
  #dirty = false; // the outbox changed and no write holds it yet
  #failed = false; // a write failed: nothing is created or sent
  #notes: AppEffect[] = []; // effects an answer made, told at the end of the call
  #changed = new Map<string, Bytes>(); // the channels whose items changed in this call
  #refused = new Map<string, OutboxItem[]>(); // the items dropped as not delivered in this call, told once
  #flying = new Map<string, number>(); // channel -> the request of its item submitted and not answered
  #putting = new Map<string, { channel: Bytes; request: number; name: string; file: string }>(); // channel -> the put in `#flying`: its item and file, cleared with it
  #swept = new Set<string>(); // the own messages a sweep asked a deletion of in this run
  #unbuilt = new Map<string, string>(); // channel -> the owed set a sweep could not build a deletion of, not tried again until it changes
  #stuck = new Set<string>(); // the channels whose last answer no rule handles: nothing more until the next rest
  #reput = new Set<string>(); // the names of the items put again after a 7 since the last rest: a second 7 waits for the next
  #accepted = new Map<string, Set<string>>(); // channel -> names given result 0 since the last rest
  #late = new Map<string, string>(); // channel -> the epoch that answered 3 or 4, where nothing is built again
  #rolled = new Map<string, string>(); // channel -> the epoch in which a build met the counter limit
  #ownName: string | undefined;
  #typedName: string | undefined;
  #nameRefused = false; // the relay refused a name on this connection (names design 2.2): none goes out until the next connection or incarnation
  #nameWritten = new Set<string>(); // the message names queued on this connection (4.3)
  // Paged history (design 4.3 points 3 to 5, 5.2 to 5.5): what the screens hold, what is asked of the relay, and where the start is.
  #loaded = false; // the start set under this incarnation is answered, and the rest duties run at each rest from here (4.3 point 5)
  #phase = 0; // the start set's steps: 0 not chosen yet, 1 asked, 2 the states before an unreadable newest asked, 3 the threads a state names working asked; `#loaded` follows
  #asks: Ask[] = []; // the `get`s owed, in order; one lost with its connection is asked again at the next rest
  #batchOf = new Map<number, Batch>(); // position -> the batch asking it: a position is asked once
  // The message search (design 3.2, 3.5): its run, its one batch kept outside `#asks` (`left`: the positions not heard, ascending), and the requests of its `get`s until answered, a stopped run's too.
  #searchRun: number | undefined;
  #searchLast: number | undefined; // the highest run number seen: a run number never comes back once passed or stopped (design 4.3)
  #searchAsk: { left: Set<number>; request?: number } | undefined;
  #searchSinks = new Set<number>();
  #fetched = new Map<number, Held>(); // the conversation messages the relay gave, by position: from the end of the batch that asked them, or as they arrived; none of a channel in the set
  #gate = new Gate(this.#gateLink()); // what of them the screens are told, and when (whole-threads design)
  #passed: ReadonlyMap<string, number> = new Map(); // each channel's newest header where the pass ended
  #started = false; // the start's asks are all answered under this incarnation
  #comingTold = "false "; // what a page that has heard no `coming` takes: everything
  #unreadable = new Map<string, Bytes>(); // channel -> its id: the channels whose analysis of the stubs threw since the start; memory only, emptied at the first rest of an incarnation
  #unreadableTold = ""; // the keys of the list last told as `channels-unreadable`
  #floors = new Map<string, number>(); // `channel` and `channel thread` -> the floor: every message of it at or above is held, field messages apart (5.2, 5.3)
  #start = 0; // the head at the first rest: the floor of a channel no page moved
  #paging = new Set<string>(); // `channel` and `channel thread` with a page in flight
  #pages = 0; // the pages asked: their numbers
  #states = new Map<string, Latest<ChannelState>>(); // channel -> the newest state each bot wrote in it that reads (4.8)
  #slots = new WeakMap<Stub, FieldSlot | null>(); // the slot of a field message, read from its header once (thread fields design 6)
  // Thread state (design 5): after `loaded` the states are asked, then the threads not `done`, whole.
  #stateStep = 0; // 0 not asked yet under this incarnation, 1 the states asked, 2 the open threads asked, 3 both answered
  #done = new Set<number>(); // the positions of the `state` fields that read `done`
  #byApps = new WeakMap<Stub, boolean>(); // whether an app device wrote a message, once the log says
  #reached = false; // the reading reached rest on this connection (sections design 3.1): a push keeps it; a drop, a rewind and any reading state but reading and rest clear it
  // An own tree or profile took no part, or an entry was dropped (sections design 3.2, person profile design 3.2): one flag per kind, until the next act on it
  #notApplied = { [KIND_ARRANGEMENT]: false, [KIND_PERSON_NAME]: false };
  #ownRead = new Set<string>(); // the message names of own kinds 15 and 17 read back in this run that cleared a pending entry, and those judged
  #judged = new Set<string>();
  #arrangementTold: ArrangementShown = {
    sections: null,
    panels: null,
    current: false,
    behind: false,
    notApplied: false,
  }; // as last told to the app
  #profileWriteTold: ProfileWrite | null = null; // as last told to the app; null until the first view after a link is made, which always tells (person profile design 4.1)
  #rechecking = false; // a rewind began and the pass has not reached rest: the tree told stands until then (sections design 4.1)
  #arrangementRefused = false; // the relay refused an arrangement on this connection (sections design 5): none goes out until the next connection or incarnation, and no name is held by it
  #spaceAsked = false; // the space's entry 0 was made in this incarnation: not made again until the relay is another
  // The entry 0 of each slot (a channel being created, the person's space): submitted and not answered, or answered and owed again at the next rest; and its request in flight.
  #entries = {
    pending: { state: undefined as "flying" | "tried" | undefined, request: 0 },
    space: { state: undefined as "flying" | "tried" | undefined, request: 0 },
  };

  constructor(platform: Platform, o: AppLinkOptions) {
    this.#platform = platform;
    this.#person = o.person;
    this.#self = deviceId(platform, o.signing, o.receiving);
    const s = o.stored;
    const head = s?.head && {
      head: { relay: relayKeyId(platform, o.relay), n: s.head.n, chain: s.head.chain },
      sig: s.head.sig,
    };
    const kept: Kept = {
      ids: s?.ids.slice() ?? [],
      items: s?.items?.slice() ?? [],
      head,
      putBack: s?.putBack ?? false,
      fed: s?.fed?.slice() ?? [],
    };
    this.#saved = kept.ids.length;
    this.#savedItems = (kept.items as KeptItem[]).length;
    this.#fedStored = new Set((kept.fed as Fed[]).map(fedKey));
    this.#boxes = new Boxes(o.outbox);
    this.#run = o.run ?? new Run(platform);
    this.#ownName = o.ownName;
    this.#typedName = o.typedName;
    this.#incarnation = s?.incarnation;
    this.#link = new Link({
      who: {
        platform,
        relay: o.relay,
        person: o.person,
        self: this.#self,
        receiving: RECEIVE,
        light: true, // the first pass is stubs, and the screens' messages are asked by position (design 4.3)
        active: true, // a message's sender must be active in the log as read at its place, as the bot holds a prompt's
      },
      keys: { kind: "app", signing: o.signing, receiving: o.receiving },
      sign: SIGN,
      kept,
      stored: { ...(s?.incarnation && { incarnation: s.incarnation }), fault: s?.fault ?? false },
      ...(o.constants && { constants: o.constants }),
      ...(o.enrol && { enrol: o.enrol }),
    });
  }

  start(now: number): AppEffect[] {
    // What the store held is told once, as a change would be: no call has changed it yet.
    for (const channel of this.#boxes.channels()) {
      this.#changed.set(idKey(channel), channel);
      // A deletion made and not read back hides what it covers from the first message read (design 3.8, D7).
      for (const i of this.#boxes.items(channel)) {
        const d = deletionOf(i);
        if (d) this.#link.reading.deleted.hold(channel, d, this.#mine);
      }
    }
    const pending = this.#boxes.pending;
    if (pending) {
      const channel = signedId(this.#platform, pending.signed);
      const name = this.#pendingName(channel);
      this.#notes.push({ do: "creating", channel, ...(name !== undefined && { name }) });
    }
    for (const channel of this.#boxes.snapshot().faults)
      this.#notes.push({ do: "channel-fault", channel });
    return this.#view(this.#link.start(now), now);
  }
  opened(conn: number, binding: Bytes, now: number): AppEffect[] {
    this.#newConnection();
    return this.#view(this.#link.opened(conn, binding, now), now);
  }
  received(conn: number, bytes: Bytes, now: number): AppEffect[] {
    return this.#view(this.#link.received(conn, bytes, now), now);
  }
  closed(conn: number, now: number): AppEffect[] {
    const fx = this.#link.closed(conn, now);
    this.#progressChanged(true);
    return this.#view(fx, now);
  }
  /** The driver wrote out a `paced` send of connection `conn` (`Link.written`): the put's next chunk, or its deadline. */
  sent(conn: number, now: number): AppEffect[] {
    const fx = this.#link.written(conn, now);
    this.#progressChanged(false);
    return this.#view(fx, now);
  }
  tick(now: number): AppEffect[] {
    return this.#view(this.#link.tick(now), now);
  }
  networkUp(now: number): AppEffect[] {
    return this.#view(this.#link.networkUp(now), now);
  }
  stop(now: number): AppEffect[] {
    const fx = this.#link.stop(now);
    this.#progressChanged(true);
    return this.#view(fx, now);
  }
  /** The store's answer to the last `persist`: `false` when the write failed. */
  persisted(ok: boolean, now: number): AppEffect[] {
    const held = this.#held;
    this.#held = undefined;
    if (ok && held) {
      this.#saved = held.kept.from + held.kept.ids.length;
      this.#savedItems = held.kept.itemsFrom + held.kept.items.length;
      this.#fedStored = new Set(held.kept.fed.map(fedKey));
      this.#storing = false;
    } else if (held) this.#storing = true; // no `store` until a write holds them: the next rest's `persist` is emitted again
    return this.#view(this.#link.persisted(ok, now), now);
  }
  /**
   * The store's answer to the last `write`: `false` when it failed, after which nothing is created or sent
   * and the effect says `store-failed` (new channel design 3.1).
   */
  written(ok: boolean, now: number): AppEffect[] {
    this.#writing = undefined;
    if (ok) return this.#view([], now);
    this.#failed = true;
    return [{ do: "store-failed" }];
  }

  /**
   * A new channel (new channel design 3.2; bot setup design 3.2): entry 0 made and signed here, kept in the app
   * outbox with the channel's name (required), and submitted once that is written. The channel's id is known at
   * once; its first epoch is the keeper's. No bot is named and no prompt is queued: a bot is set up on its first mention.
   */
  createChannel(
    { name }: { name: string },
    now: number,
  ): { channel: Bytes; effects: AppEffect[] } | CreateError {
    const { active } = foldLog(this.#platform, this.#link.reading.devices);
    if (this.#failed || !active.has(idKey(this.#self))) return "not-ready";
    if (this.#boxes.pending) return "busy";
    let content: string;
    try {
      content = encodeName(KIND_CHANNEL_NAME, name);
    } catch {
      return "bad-input";
    }
    const signed = encodeMemberEntry({
      seq: 0,
      kind: "create",
      nonce: this.#platform.random(16),
      signerPerson: this.#person,
      signerDevice: this.#self,
    });
    const sig = this.#platform.sign(SIGN, signed);
    if (!sig.ok) return sig.error;
    const channel = signedId(this.#platform, signed);
    // The name goes in the one write that keeps entry 0, so a stop leaves the same channel and its name to send (names design 4.1).
    this.#boxes.names.push({
      kind: KIND_CHANNEL_NAME,
      channel,
      name: this.#platform.random(16),
      content,
      setup: false,
    });
    this.#boxes.pending = { signed, sig: sig.value };
    this.#dirty = true;
    this.#notes.push({ do: "creating", channel });
    return { channel, effects: this.#view([], now) };
  }

  /**
   * A message in the outbox of `channel` (new channel design 3.3): written, then built in the channel's
   * open epoch and written again, then submitted, and kept until this device reads it back. A thread or channel
   * a deletion covers, or a message it covers answered, takes none: `bad-input`.
   */
  send(
    channel: Bytes,
    draft: Draft,
    now: number,
  ): { name: Bytes; effects: AppEffect[] } | SendError {
    const pending = this.#boxes.pending;
    const known =
      (this.#link.reading.channel(channel) && !this.#spare(channel)) ||
      (pending && bytesEqual(signedId(this.#platform, pending.signed), channel));
    if (this.#failed) return "not-ready";
    if (!known) return "not-member";
    if (this.#boxes.faulted(channel)) return "fault";
    // Nothing is written into a deleted thread or channel, a deletion held here or read (design 3.6 point 4).
    if (this.#link.reading.deleted.refuses(channel, draft.thread, draft.re)) return "bad-input";
    if (
      draft.name &&
      this.#boxes.items(channel).some((i) => bytesEqual(i.name, draft.name as Bytes))
    )
      return "bad-input"; // two items of one name would be built and read back as one
    if (botOnly(draft.kind)) return "bad-input"; // the table says who sends a kind
    if (draft.kind === KIND_ARRANGEMENT) return "bad-input"; // `arrange` is its one writer (sections design 2)
    // A name goes only into its own class, with a content the reading would accept and no file (names design 2.1). Kind 15 is a profile, which `readName` refuses: `setProfile` is its one writer (person profile design 2.2).
    if (draft.kind >= KIND_CHANNEL_NAME && draft.kind <= KIND_DEVICE_NAME) {
      const space = this.#link.reading.channel(channel)?.space === true;
      if (
        space !== (draft.kind !== KIND_CHANNEL_NAME) ||
        draft.files?.length ||
        !readName(draft.kind, draft.content).ok
      )
        return "bad-input";
    }
    const queued = queue(this.#platform, this.#boxes.items(channel), draft);
    if (!queued.ok) return "bad-input";
    this.#put(channel, queued.value);
    return { name: (queued.value.at(-1) as OutboxItem).name, effects: this.#view([], now) };
  }

  /**
   * The messages `targets` of `channel` deleted (design 3.1, 3.8): the deletion is signed here, kept in the outbox
   * and sent as the same bytes until it is read back. What it covers goes from the outbox at once and the `deletion`
   * effect tells the screens (D7). The answers are `send`'s; `bad-input` also for no target, a target outside its
   * field, and one the relay would refuse (a device the person's log never named, another channel's, a deletion).
   */
  deleteMessages(
    channel: Bytes,
    targets: Reference[],
    now: number,
  ): { name: Bytes; effects: AppEffect[] } | SendError {
    const shaped = (t: Reference | undefined) =>
      isBytes(t?.device) && t?.device.length === 32 && isBytes(t?.name) && t?.name.length === 16;
    if (!Array.isArray(targets) || !targets.length || !targets.every(shaped)) return "bad-input";
    const named = new Map(targets.map((t) => [`${idKey(t.device)}${idKey(t.name)}`, t]));
    return this.#delete(channel, "messages", [...named.values()], now);
  }

  /** The whole of `channel` deleted, by a device of an admin of it (design 3.4); as `deleteMessages`. */
  deleteChannel(channel: Bytes, now: number): { name: Bytes; effects: AppEffect[] } | SendError {
    return this.#delete(channel, "channel", [], now);
  }

  /** An item past the frame limit or outside its field is `invalid`: the caller's item is wrong, the link is not. */
  submit(
    kind: 1 | 2 | 3 | 4,
    signed: Bytes,
    sig: Bytes,
    now: number,
  ): { request: number; effects: AppEffect[] } | "busy" | "invalid" {
    // The frame `Link` will cut, made first: only its failure is the item's. Any other throw is a fault.
    try {
      encodeFrame({ type: "submit", request: 1, kind, signed, sig }, true);
    } catch (error) {
      if ((error as Error)?.name === "RangeError") return "invalid";
      throw error;
    }
    const sent = this.#link.submit(kind, signed, sig, now);
    return sent === "busy"
      ? sent
      : { request: sent.request, effects: this.#view(sent.effects, now) };
  }

  /**
   * Fetches the blob of a file a body of `channel` this run opened named (G 3.6): the size the link bounds the get by is the sealed one, taken from the key map and never from the
   * caller. `unknown` for a blob no opened body names; the rest is `Link.getBlob`'s. The `blob` effects come in order, then the `answer`; `openFile` takes the whole.
   */
  getBlob(
    channel: Bytes,
    blob: Bytes,
    now: number,
  ): { request: number; effects: AppEffect[] } | "busy" | "bad-input" | "unknown" {
    const held = this.#fileKeys.get(`${idKey(channel)} ${idKey(blob)}`);
    if (!held) return "unknown";
    const sent = this.#link.getBlob(blob, held.size + SEAL_OVERHEAD, now);
    return typeof sent === "string"
      ? sent
      : { request: sent.request, effects: this.#view(sent.effects, now) };
  }

  /**
   * The enrolment secret again, after an `enrol-refused` effect: the next connection sends it with entry 0 (design 3.5).
   * A value that cannot be framed is `bad-input` and changes nothing.
   */
  enrol(secret: Bytes, signed: Bytes, sig: Bytes): Result<undefined> {
    return this.#link.enrol({ secret, signed, sig });
  }

  /**
   * A recovery for a link not yet started (recovery design 2.3, 3): its `reset` absent, the link reads the device log, tells it as a
   * `recovery-log` effect (the active devices for the question of 2.4) and stops; present, it tries `prove-active` first and sends the
   * reset on a recovery connection of its own after a refusal, until `recovered`. `bad-input` once the link started or for a value of the wrong shape.
   * The app stores the reset's inputs (`key.id`, `trusted`, `replacement`) and gives them again after a restart: the link rebuilds the reset in each recovery
   * connection, never hands it over, and a rebuild has, at an unchanged log, the same signed bytes and id; at a moved log, a new position.
   */
  recover(value: RecoverOptions): Result<undefined> {
    return this.#link.recover(value);
  }

  /** A recovery key held after the read, for opening only (2.6): the epochs it opens are delivered at once. */
  holdRecovery(
    identity: Identity,
    now: number,
  ): { ok: true; effects: AppEffect[] } | { ok: false; error: "bad-input" } {
    if (
      !isBytes(identity?.id) ||
      identity.id.length !== 32 ||
      typeof identity.receiving !== "string"
    )
      return { ok: false, error: "bad-input" };
    this.#link.reading.hold(identity);
    return { ok: true, effects: this.#view([], now) };
  }

  /** Every recovery key the device log read names, the oldest first and the current last: what tells this person's keys from the other recipients in `epochs`. */
  recoveries(): Bytes[] {
    return recoveryIds(this.#platform, this.#link.reading.devices);
  }

  /**
   * What "done" needs (2.6): every epoch read, whether its key is held, who it is sealed to, and whether its channel is of the space class (the list leaves those out). An epoch not open adds
   * `unopened`: how many messages it holds unopened and the smallest and largest of their plausible times, the senders'
   * signed clocks, for display only (epoch dates design 2): the list never decides done.
   */
  epochs(): (ReturnType<Link["reading"]["epochStates"]>[number] & {
    space: boolean;
    unopened?: Unopened;
  })[] {
    const now = this.#platform.now();
    return this.#link.reading.epochStates().map((e) => {
      const space = this.#link.reading.channel(e.channel)?.space === true;
      if (e.open) return { ...e, space };
      const held = this.#waiting.get(`${idKey(e.channel)} ${idKey(e.epoch)}`) ?? [];
      const range = plausibleRange(
        held.map((w) => w.message.header.time),
        now,
      );
      return { ...e, space, unopened: { count: held.length, ...range } };
    });
  }

  /** Whether this person is the one member of `channel` as the reading folds its member log (files panel design 4, R3-6), or the channel is the one this device is creating (its entry 0 is the person's own); `false` for a channel not read. */
  aloneIn(channel: Bytes): boolean {
    const view = this.#link.reading.channel(channel);
    if (view) return isOnlyMember(view.members, this.#person);
    const pending = this.#boxes.pending;
    return !!pending && bytesEqual(signedId(this.#platform, pending.signed), channel);
  }

  /**
   * The channels this person is the one member of and that carry `name`, in no set order: those read, by the name the names fold shows, and the
   * one this device is creating, by the name stored with its entry 0. The reading takes a member entry of this person's alone (`Reading` refuses
   * any other), so every channel it holds was made by them. How the app finds the Panels channel again once the arrangement lost its name
   * (files panel design 4, D5); the shape's other conditions, no folder and no bot, are the app's.
   */
  ownAloneNamed(name: string): Bytes[] {
    const reading = this.#link.reading;
    const found = reading.channels().filter((id) => {
      const view = reading.channel(id);
      return (
        view &&
        !view.space &&
        isOnlyMember(view.members, this.#person) &&
        this.#names.channel(id) === name
      );
    });
    const pending = this.#boxes.pending;
    if (pending) {
      const channel = signedId(this.#platform, pending.signed);
      if (this.#pendingName(channel) === name) found.push(channel);
    }
    return found;
  }

  // The name stored with the entry 0 of the channel being created, or `undefined`.
  #pendingName(channel: Bytes): string | undefined {
    const stored = this.#boxes.names.find(
      (n) => n.kind === KIND_CHANNEL_NAME && n.channel && bytesEqual(n.channel, channel),
    );
    const read = stored && readName(KIND_CHANNEL_NAME, stored.content);
    return read?.ok ? read.value : undefined;
  }

  /** The id of the recovery key the device log names now (2.6, done reads it again): `undefined` before any log. */
  currentRecovery(): Bytes | undefined {
    const key = foldLog(this.#platform, this.#link.reading.devices).recovery;
    return key && recoveryKeyId(this.#platform, key.signing, key.receiving);
  }

  /**
   * The add of the device a pairing string names, built and signed against the log this link holds,
   * and not sent: the app keeps it pending, then `submit`s kind 1 (design 3.6). `busy` while the log is not at rest, as `submit`
   * answers, since a partial log would sign an entry the relay refuses. `now` is for symmetry with the other calls.
   */
  addDevice(pairing: { device: DeviceKeys; proof: Bytes }, now: number): DeviceAct {
    const refused = this.checkPairing(pairing, now);
    if (!refused.ok) return refused;
    return buildAdd(
      this.#platform,
      SIGN,
      this.#link.reading.devices,
      this.#self,
      pairing.device,
      pairing.proof,
    );
  }
  /** What `addDevice` would refuse before it signs: the app shows the person the reason before the confirmation (design 3.4). */
  checkPairing(
    pairing: { device: DeviceKeys; proof: Bytes },
    _now: number,
  ): { ok: true } | { ok: false; error: DeviceActError } {
    if (!this.#link.reading.sendable) return { ok: false, error: "busy" };
    if (!shaped(pairing)) return { ok: false, error: "bad-input" };
    const { device, proof } = pairing;
    if (!checkPairingProof(this.#platform, this.#person, device, proof))
      return { ok: false, error: "proof" };
    const id = deviceId(this.#platform, device.signing, device.receiving);
    if (namedDevices(this.#platform, this.#link.reading.devices).has(idKey(id)))
      return { ok: false, error: "named" };
    return { ok: true };
  }
  /** The remove of `target`, built and signed and not sent, as `addDevice`'s; this device is refused (design 3.9). */
  removeDevice(target: Bytes, _now: number): DeviceAct {
    if (!this.#link.reading.sendable) return { ok: false, error: "busy" };
    return buildRemove(this.#platform, SIGN, this.#link.reading.devices, this.#self, target);
  }

  /**
   * The file of a blob the relay gave, for a body of `channel` this run opened: the length is the size its body declares plus the tag and the hash is checked before the key is tried. `open-failed`
   * for another length, a hash or a key that fails: the file can no longer be read, which is no fault. `unknown` for a blob no opened body names (a launch
   * that has not read the history, or a key map an incarnation change cleared): the app may try again.
   */
  openFile(
    channel: Bytes,
    id: Bytes,
    blob: Bytes,
  ): Result<Bytes> | { readonly ok: false; readonly error: "unknown" } {
    const held = this.#fileKeys.get(`${idKey(channel)} ${idKey(id)}`);
    if (!held) return { ok: false, error: "unknown" };
    if (blob.length !== held.size + SEAL_OVERHEAD) return fail("open-failed");
    return openBlob(this.#platform, id, held.key, blob);
  }

  /** The label the connection's exporter is taken under. */
  exporterLabel(): string {
    return EXPORTER_LABEL;
  }

  // A `persist` ends its list: the messages a key opened in this call, then the profiles that changed, go
  // before it (design 3.3). The outbox's `write` ends a list that holds no `persist` (new channel design 3.1).
  #view(effects: Effect[], now: number): AppEffect[] {
    const closing = effects.at(-1)?.do === "persist" ? effects.slice(-1) : [];
    const out = effects.slice(0, effects.length - closing.length).flatMap((fx) => this.#reduce(fx));
    // What a message that passed made a deletion cover, before `kept` is written: the screens hear of it again and the outbox drops it (stub headers design 2.3).
    for (const g of this.#link.reading.deleted.grown()) {
      const d = { scope: "messages" as const, name: g.name };
      this.#cover(g.channel, d, () => true);
      this.#notes.push(this.#erased(g.channel, d));
    }
    // A name the outbox dropped is stored before the outbox's write: by the `persist` that ends this list, or by one asked for it.
    // After a failed one, the next rest's `persist` carries them.
    if (!closing.length && !this.#held && !this.#storing && this.#fedUnstored()) {
      closing.push(...this.#link.store());
      if (closing.length) this.#storing = true;
      else this.#fedStored = new Set(this.#link.reading.kept.fed?.map(fedKey)); // the store holds them already
    }
    const tail = closing.flatMap((fx) => this.#reduce(fx));
    const retried = this.#retry(); // a key that came opens what waited before the walk is judged and before anything is sent
    const walk = this.#walk();
    const people = this.#personWalk();
    // Judged at rest alone, as the model's `walked` is: a prefix of a pass could drop what the whole pass keeps.
    if (this.#link.reading.state === "rest" && this.#loaded) {
      this.#judge(KIND_ARRANGEMENT, walk.steps);
      this.#judge(KIND_PERSON_NAME, people.steps);
      this.#sweep();
    }
    if (!tail.length) out.push(...this.#fetch(now), ...this.#flush(now), ...this.#keep(now)); // a held `persist` forbids any other call of the link
    return this.#gated(now, [
      ...out,
      ...this.#notes.splice(0),
      ...retried,
      ...this.#told(),
      ...this.#usageTold(),
      ...this.#namesTold(),
      // the call that answers a `persist` follows at once: a rewind has reset the reading before the link is told
      ...(tail.length
        ? []
        : [...this.#arrangementEffect(walk), ...this.#profileWriteEffect(people)]),
      ...this.#listing(),
      ...this.#outboxTold(),
      ...(tail.length ? tail : this.#own()),
    ]);
  }

  /** The one caller of `reading.headers`: a channel in the set has no stubs, so nothing analyses it again (a source test holds it). */
  #heads(channel: Bytes): readonly Stub[] {
    return this.#unreadable.has(idKey(channel)) ? [] : this.#link.reading.headers(channel);
  }

  /**
   * Runs the analysis `work` of one channel's stubs, which keeps what it finds in locals: a throw puts the channel in the set, the gate forgets it, the link lets go of the messages it held of it, and the call
   * answers `neutral`, so that one channel's header cannot stop the app from loading or end the connection.
   */
  #guard<T>(channel: Bytes, neutral: T, work: () => T): T {
    try {
      return work();
    } catch {
      const key = idKey(channel);
      if (!this.#unreadable.has(key)) {
        this.#unreadable.set(key, channel);
        this.#gate.forgetChannel(channel); // finds the channel's waiting messages by the headers held: before they go
        for (const [position, { h }] of this.#fetched)
          if (bytesEqual(h.channel, channel)) this.#fetched.delete(position);
        // The space waits for its keys by its own rule (its sections and profiles): only a conversation channel lets go.
        if (!this.#link.reading.channel(channel)?.space)
          for (const at of this.#waiting.keys())
            if (at.startsWith(`${key} `)) this.#waiting.delete(at);
      }
      return neutral;
    }
  }

  #gateLink(): GateLink {
    return {
      channels: () => this.#link.reading.channels(),
      heads: (channel) => this.#heads(channel),
      guard: (channel, neutral, work) => this.#guard(channel, neutral, work),
      readable: (channel) => !this.#unreadable.has(idKey(channel)),
      held: (position) => this.#fetched.get(position),
      forget: (position) => {
        this.#fetched.delete(position);
      },
      asked: (position) => this.#batchOf.has(position),
      conversation: (channel) => !this.#link.reading.channel(channel)?.space,
      isField: (h) => fieldSlot(this.#platform, h) !== undefined,
      opens: (position, h) => this.#opens(position, h),
    };
  }

  /** Whether the message at `position` asks for its thread: any but a field, and a state of a thread it leaves open. */
  #opens(position: number, h: MessageHeader): boolean {
    const slot = fieldSlot(this.#platform, h);
    if (slot === undefined) return true;
    if (slot !== "state" || !h.thread || this.#done.has(position)) return false;
    const key = refKey(h.thread);
    const thread = this.#statedThreads(h.channel).find((t) => refKey(t.root) === key);
    return !!thread && this.#openToOwner(thread);
  }

  /**
   * The list as the screens get it: each message once its thread is whole (whole-threads design 4), what the threads that wait lack
   * asked, and `coming` when it changes. A `persist` or a `write` stays last, and no `get` goes with it.
   */
  #gated(now: number, all: AppEffect[]): AppEffect[] {
    const last = all.at(-1);
    const closing = last?.do === "persist" || last?.do === "write" ? last : undefined;
    const { effects, lacks, urgent } = this.#gate.pass(
      closing ? all.slice(0, -1) : all,
      this.#stateStep === 1,
    );
    // What a `get` owes in the background of a thread that now waits goes before the rest of it.
    for (const p of urgent) delete this.#batchOf.get(p)?.background;
    if (lacks.length && this.#phase > 0) {
      this.#ask(lacks, false);
      if (!closing) effects.push(...this.#fetch(now));
    }
    const channels = this.#gate.waitingIn;
    const coming = `${this.#started} ${channels.map(toHex).join()}`;
    if (coming !== this.#comingTold) {
      this.#comingTold = coming;
      effects.push({ do: "coming", all: !this.#started, channels });
    }
    const unreadable = [...this.#unreadable].sort(([a], [b]) => (a < b ? -1 : 1));
    const told = unreadable.map(([key]) => key).join();
    if (told !== this.#unreadableTold) {
      this.#unreadableTold = told;
      effects.push({ do: "channels-unreadable", channels: unreadable.map(([, c]) => c) });
    }
    if (closing) effects.push(closing);
    return effects;
  }

  /** What a rest settles (design 4.3 point 5): at `loaded`, and at each rest after it, never at the rest of a first pass, whose space, profiles and names are stubs still. */
  #atRest(): void {
    this.#rested = this.#owed = true;
    this.#reached = true;
    this.#rechecking = false;
    this.#tried = new Set(this.#given); // one in flight is answered before it is tried again
    // A channel in the set is never read back: what the relay accepted stays accepted, or each rest would send it again.
    for (const c of this.#boxes.channels())
      if (this.#accepted.has(idKey(c)) && !this.#unreadable.has(idKey(c)))
        this.#changed.set(idKey(c), c); // back to waiting: the screen is told
    for (const key of this.#accepted.keys())
      if (!this.#unreadable.has(key)) this.#accepted.delete(key); // what the pass did not read back is sent again, as the same bytes
    this.#late.clear();
    this.#stuck.clear();
    this.#reput.clear();
    for (const e of Object.values(this.#entries)) if (e.state === "tried") e.state = undefined;
    for (const [k, bot] of this.#recheck) this.#touched.set(k, bot);
    this.#recheck.clear();
    for (const [k, bot] of this.#usageRecheck) this.#usageTouched.set(k, bot);
    this.#usageRecheck.clear();
    this.#spaceAtRest();
    for (const [k, n] of this.#nameRecheck) this.#nameTouched.set(k, n);
    this.#nameRecheck.clear();
  }

  #reduce(fx: Effect): AppEffect[] {
    if (fx.do === "close") this.#reached = false; // the link ended its connection itself: a deadline, a bad frame
    if (fx.do === "answer" && this.#searchSinks.has(fx.request))
      return this.#searched(fx.request, fx.code);
    if (fx.do === "answer") {
      const undo = this.#asked.get(fx.request);
      if (undo) {
        // The keeper's own request: its answer is the keeper's, not the driver's.
        undo(fx.code);
        this.#asked.delete(fx.request);
        return [];
      }
    }
    if (fx.do === "persist") return [{ do: "persist", what: this.#write(fx.what) }];
    if (fx.do === "recovery") return [this.#recovered(fx.outcome)];
    if (fx.do !== "deliver") return [fx];
    const out = fx.out;
    if (out.do === "incarnation") this.#incarnation = out.incarnation;
    if (out.do === "incarnation" && out.changed) {
      this.#putting.clear();
      this.#flying.clear(); // what was sent under the old incarnation is not pending under the new: its answer frees nothing
      for (const e of Object.values(this.#entries)) if (e.state === "flying") e.state = undefined;
      // The Reading rewinds and every position comes again (design 4.2, 5). A bot shown before is checked
      // again once the pass reaches rest, and told `null` only if the new sequence names it nowhere.
      this.#waiting.clear();
      this.#fileKeys.clear(); // the history is read again and opens each body once more
      this.#states.clear();
      this.#fetched.clear();
      this.#gate.rewind();
      this.#started = false;
      // What was asked belongs to the old incarnation: the start set chooses again from the new stubs.
      // The states too: a batch cut below moves them no further.
      this.#stateStep = 0;
      this.#done.clear();
      // A page whose batch the restart cuts ends undone (5.5).
      for (const batch of new Set(this.#asks.map((a) => a.batch))) batch.done?.(false);
      this.#asks = [];
      // The search's waiting ask and its run belong to the old incarnation too; its requests answer `unanswered` already and stay sinks until then (search design 3.2).
      if (this.#searchRun !== undefined)
        this.#notes.push({ do: "found", run: this.#searchRun, stopped: true });
      this.#searchRun = this.#searchAsk = undefined;
      this.#batchOf.clear();
      this.#paging.clear();
      this.#loaded = false; // the start set is chosen again at the rest of the pass, and the rest duties wait for it (5.5)
      this.#phase = 0;
      this.#starting.clear(); // a start sent under the old incarnation is not pending under the new
      this.#spaceAsked = false; // a relay gone back may lack the space it placed
      this.#profiles = new Profiles();
      this.#usages = new Usages();
      for (const [k, { bot }] of this.#shown) this.#recheck.set(k, bot);
      for (const [k, { bot }] of this.#usageShown) this.#usageRecheck.set(k, bot);
      this.#newConnection();
      this.#names = new Names();
      this.#rechecking = true;
      for (const [k, n] of this.#nameShown) this.#nameRecheck.set(k, n);
    }
    if (["refused", "put-back", "fault", "give-back"].includes(out.do)) this.#reached = false;
    if (out.do === "rest") {
      if (this.#loaded) this.#atRest();
      else if (this.#phase === 0) this.#startSet();
    }
    if (out.do === "deletion") return this.#read(out.channel, out.deletion);
    // A search's message is the search's, never the screens' (design 3.2): routed by its request before `#heard` can take it for a page's.
    if (out.do === "message" && out.request !== undefined && this.#searchSinks.has(out.request))
      return this.#found(out, out.request);
    return out.do === "message" ? this.#heard(out) : [{ do: "deliver", out }];
  }

  /**
   * A message a search's `get` brought, opened as the reading's checks left it and told at once, never held: the screens, their files and the side models see nothing of it (design 3.2).
   * One of a stopped run, or of a batch a new run replaced, is dropped.
   */
  #found(out: Extract<Out, { do: "message" }>, request: number): AppEffect[] {
    const ask = this.#searchAsk;
    const run = this.#searchRun;
    if (!ask || run === undefined || ask.request !== request) return [];
    const { position, message } = out;
    ask.left.delete(position);
    // The bot of a thread is the `to` of its root, signed: told with the root's found, whatever the body does, and never from a stub.
    const { header } = message;
    const bot = header.kind === 2 && !header.thread && header.to ? { bot: header.to } : {};
    const key = this.#link.reading.key(header.channel, header.epoch);
    if (!key) return [{ do: "found", run, position, unread: "no-key", ...bot }];
    const body = openMessage(this.#platform, key, message);
    return [
      body.ok
        ? { do: "found", run, position, text: body.value.content, ...bot }
        : { do: "found", run, position, unread: "unopened", ...bot },
    ];
  }

  /**
   * The answer to a search's `get` (design 3.2's table): 0 ends the batch; `unanswered` keeps it, with the positions not heard, for the next rest to ask again under a new request
   * (every heard ends it); any other code ends it with the positions not heard counted. The answer of a stopped run's request ends nothing.
   */
  #searched(request: number, code: number | "unanswered"): AppEffect[] {
    this.#searchSinks.delete(request);
    const ask = this.#searchAsk;
    if (!ask || this.#searchRun === undefined || ask.request !== request) return [];
    ask.request = undefined;
    if (code === "unanswered" && ask.left.size) return [];
    return this.#searchEnd(code !== 0 && code !== "unanswered");
  }

  /** Ends the search's batch: with `refused`, the positions it left unheard are counted. */
  #searchEnd(refused: boolean): AppEffect[] {
    const [ask, run] = [this.#searchAsk, this.#searchRun];
    if (!ask || run === undefined) return [];
    this.#searchAsk = undefined;
    const unsearched = refused ? ask.left.size : 0;
    return [{ do: "found", run, done: true, ...(unsearched > 0 && { unsearched }) }];
  }

  /**
   * A message the reading gave: its views go where its position was asked, held with the batch's until the batch is answered (5.2); with no
   * batch the link has it at once. The gate says when the screens are told it.
   */
  #heard(out: Extract<Out, { do: "message" }>): AppEffect[] {
    // A `get` cut by a dropped connection is asked again whole: a message of it already heard is not heard twice.
    const batch = this.#batchOf.get(out.position);
    if (batch?.heard.has(out.position)) return [];
    const views = this.#take(out);
    const h = out.message.header;
    if (this.#link.reading.channel(h.channel)?.space) return views;
    const held = { h, opened: views.some(isOpened) };
    if (!batch) {
      if (!this.#unreadable.has(idKey(h.channel))) this.#fetched.set(out.position, held);
      this.#gate.arrived(h.channel, out.position);
      return views;
    }
    batch.heard.set(out.position, held);
    batch.views.push(...views);
    return [];
  }

  #take(out: Extract<Out, { do: "message" }>): AppEffect[] {
    const h = out.message.header;
    this.#readBack(h);
    this.#seeName(out.position, h);
    const key = this.#link.reading.key(h.channel, h.epoch);
    // A conversation channel in the set shows nothing: its message is neither held for a key nor opened, so a hostile bot cannot grow `#waiting` or `#fileKeys` with it.
    // Its name still reaches the sidebar when the key is held: the rename window works on a channel in the set.
    if (this.#unreadable.has(idKey(h.channel)) && !this.#link.reading.channel(h.channel)?.space) {
      if (key && h.kind === KIND_CHANNEL_NAME) {
        const body = openMessage(this.#platform, key, out.message);
        if (body.ok) this.#takeName(out.position, h, body.value.content); // as `#open`: a name that does not open is not taken
      }
      return [];
    }
    if (key) return this.#open(out.message, out.position, key, false);
    const at = `${idKey(h.channel)} ${idKey(h.epoch)}`;
    this.#waiting.set(at, [
      ...(this.#waiting.get(at) ?? []),
      { message: out.message, position: out.position },
    ]);
    // The space and a spare are no conversation: no view of theirs reaches the screen (personal space design 2.3).
    if (this.#link.reading.channel(h.channel)?.space) return [];
    return [{ do: "deliver", out: this.#message(out.message, out.position, undefined, false) }];
  }

  /** Whether the start set is answered and the rest duties run (design 4.3 point 5): `loaded` tells it once, and again after a relay restart's asking again. */
  get loaded(): boolean {
    return this.#loaded;
  }

  /**
   * The floor of `channel`, or of its thread `root`: every message of it at or above is held (design 5.2, 5.3), a field message apart, which comes with
   * its root (thread fields design 6 point 6); the head at the start while no page moved it. The app reads it to choose where a drop goes up to.
   * With `open`, the floor of the channel read without its `Done` threads (channel view paging design, V1), computed from the headers at each
   * read and never stored: after the newest loose message the relay has not answered, 0 when every one is answered.
   */
  floor(channel: Bytes, root?: Reference, open?: boolean): number {
    // 0 is "nothing older" to the history code: a channel in the set has no stub to ask.
    if (this.#unreadable.has(idKey(channel))) return 0;
    return this.#guard(channel, 0, () => this.#floorOf(channel, root, open));
  }

  #floorOf(channel: Bytes, root?: Reference, open?: boolean): number {
    if (open) {
      const lacks = this.#loose(channel).findLast((s) => !this.#gate.answered(s.position));
      return lacks ? lacks.position + 1 : 0;
    }
    const k = idKey(channel);
    return (root && this.#floors.get(`${k} ${refKey(root)}`)) ?? this.#floors.get(k) ?? this.#start;
  }

  /**
   * Asks the next page of `channel`, or of the thread rooted at `root` (design 5.2, 5.3): the newest 100 of its messages below the floor that
   * are not held, field messages apart (thread fields design 6 point 6), each with the whole of its thread (whole-threads design 4), in ascending
   * `get`s. A thread's page asks all that the thread lacks, so it says nothing older is left. Its messages are told together when its last `get` is
   * answered, then the `page` effect, whose `done` says so. The floor moves down to the page's lowest message then, and to 0 when nothing older is
   * left. A drop asked while it is in flight is the caller's to avoid. With `open`, a page of the channel read without its `Done` threads
   * (V1): the newest 100 loose messages not answered. It moves no floor, that one being read from the headers.
   */
  page(channel: Bytes, now: number, root?: Reference, open?: boolean): PageAnswer {
    const view = this.#link.reading.channel(channel);
    if (!this.#loaded) return "not-ready";
    if (!view || view.space || this.#unreadable.has(idKey(channel))) return "bad-input";
    const key = `${idKey(channel)}${root ? ` ${refKey(root)}` : open ? " open" : ""}`;
    // The guard ends before the ask: a later throw is not blamed on the channel.
    const plan = this.#guard(channel, "bad-input" as const, () => {
      const heads = open ? this.#loose(channel) : this.#heads(channel);
      if (root && !membersOf(heads, root).length) return "bad-input" as const;
      if (this.#paging.has(key)) return "busy" as const;
      const floor = this.#floorOf(channel, root, open);
      // What another batch asks is not held yet: the page takes it for its own and ends after that batch.
      const page = pageOf(
        heads,
        floor,
        (p) => this.#gate.answered(p),
        (s) => this.#isField(s),
        root,
      );
      return { floor, page, owing: this.#gate.owing(channel, page.positions) };
    });
    if (typeof plan === "string") return plan;
    const { floor, page, owing } = plan;
    const id = ++this.#pages;
    this.#paging.add(key);
    this.#askAll(owing, (answered) => {
      this.#paging.delete(key);
      // A page the relay refused moves nothing and says nothing is left to ask of it.
      // With nothing older left, everything is held: a floor left higher would let a drop take what no page asks again.
      const moves = answered && !open; // the floor without `Done` is read from the headers
      if (moves && page.done) this.#floors.set(key, 0);
      else if (moves && page.lowest !== undefined)
        this.#floors.set(key, Math.min(floor, page.lowest));
      this.#notes.push({
        do: "page",
        page: id,
        channel,
        ...(root && { root }),
        ...(open && { open: true as const }),
        done: answered && page.done,
      });
    });
    return { page: id, effects: this.#view([], now) };
  }

  /**
   * Lets go of what `channel` holds below `upTo` (design 5.4; the space is refused as `page` refuses it) and makes `upTo` its floor, or leaves the
   * floor where it is when that is higher: the messages leave this link's `#waiting` and file keys and the list of them is given back for the
   * screens to drop. A thread stays or goes whole (whole-threads design 4). One stays that is open by the stubs, named working or not `done`,
   * one in `keep` (the roots the screens show running or waiting), one with a message being asked, and one with a message held at or above
   * `upTo`. A message whose `get` is in flight is not held yet and stays, with its file keys. Asking the pages again delivers them again.
   * The loose messages at or above the floor of the channel read without its `Done` threads stay too (channel view paging design, V2). With
   * no `upTo` it takes all else it may, and the floor goes above the newest message, so that the next page starts there.
   */
  drop(channel: Bytes, upTo?: number, keep: readonly Reference[] = []): Reference[] {
    if (!this.#loaded) return []; // a relay restart's asking again has not given back what the screens hold
    const view = this.#link.reading.channel(channel);
    if (!view || view.space || this.#unreadable.has(idKey(channel))) return []; // as `page` refuses: the space is held whole and has no floor
    const k = idKey(channel);
    // What stays is read from the stubs and nothing is changed before it is known: a throw leaves the held messages as they are.
    const staying = this.#guard(channel, undefined, () => {
      const heads = this.#heads(channel);
      const to = upTo ?? (heads.at(-1)?.position ?? 0) + 1;
      const roots = new Set([...openThreads(heads).keys(), ...keep.map(refKey)]);
      for (const { root } of this.#workingRoots(channel))
        roots.add(refKey({ device: root.h.sender, name: root.h.name }));
      const seeds = heads.filter(
        (s) =>
          [{ device: s.h.sender, name: s.h.name }, s.h.thread, s.h.re].some(
            (x) => x && roots.has(refKey(x)),
          ) ||
          this.#batchOf.has(s.position) ||
          (s.position >= to && this.#fetched.has(s.position)),
      );
      const loose = this.#loose(channel);
      const reached = this.#floorOf(channel, undefined, true);
      seeds.push(...loose.filter((s) => s.position >= reached));
      for (const thread of this.#statedThreads(channel))
        if (this.#openToOwner(thread)) seeds.push(...thread.members);
      const stays = new Set<number>();
      for (const s of seeds)
        if (!stays.has(s.position))
          for (const p of this.#gate.thread(channel, s.position)) stays.add(p);
      return { to, stays };
    });
    if (!staying) return [];
    const { to, stays } = staying;
    const gone: Reference[] = [];
    const dropped = new Set<number>();
    for (const [position, { h }] of this.#fetched) {
      if (stays.has(position) || !bytesEqual(h.channel, channel)) continue;
      this.#fetched.delete(position);
      this.#gate.remove(position);
      dropped.add(position);
      gone.push({ device: h.sender, name: h.name });
    }
    // A message heard into a batch still open is told and held at its end, with its files: its keys stay.
    const held = [
      ...this.#fetched.values(),
      ...this.#asks.flatMap((a) => [...a.batch.heard.values()]),
    ];
    const used = new Set<string>();
    for (const { h } of held)
      if (bytesEqual(h.channel, channel)) for (const b of h.blobs) used.add(`${k} ${idKey(b)}`);
    for (const key of this.#fileKeys.keys())
      if (key.startsWith(`${k} `) && !used.has(key)) this.#fileKeys.delete(key);
    for (const [at, list] of this.#waiting) {
      const rest = list.filter((w) => !dropped.has(w.position));
      if (rest.length) this.#waiting.set(at, rest);
      else this.#waiting.delete(at);
    }
    for (const key of this.#floors.keys()) if (key.startsWith(`${k} `)) this.#floors.delete(key);
    this.#floors.set(k, Math.max(to, this.floor(channel))); // never down: the messages between were not all held
    return gone;
  }

  /** A conversation channel a search may open: neither the space nor the Panels channel the sections name. */
  #searchable(c: Bytes): boolean {
    const view = this.#link.reading.channel(c);
    return !!view && !view.space && toHex(c) !== this.#arrangementTold.panels;
  }

  /**
   * The messages a search opens (search design 3.1), newest first: of the conversation channels (never the space or the Panels channel the sections name),
   * or of one channel (`channel`), or of the thread rooted at `root` in it. `not-ready` before `loaded`, `bad-input` for a channel nobody read, the space or the Panels channel, a
   * root with no member or a root without its channel.
   */
  searchCandidates(
    scope: SearchScope,
    filters: SearchFilters,
    _now: number,
  ): SearchCandidate[] | "not-ready" | "bad-input" {
    const r = this.#link.reading;
    if (!this.#loaded) return "not-ready";
    const { channel, root } = scope;
    if (root && !channel) return "bad-input";
    const channels = channel ? [channel] : r.channels();
    if (channel && !this.#searchable(channel)) return "bad-input";
    // A channel in the set (also one the check itself put there) answers no candidates, not a refusal: `searchUnreadable` counts it for the same answer.
    if (
      root &&
      !this.#guard(
        channel as Bytes,
        false,
        () => membersOf(this.#heads(channel as Bytes), root).length > 0,
      ) &&
      !this.#unreadable.has(idKey(channel as Bytes))
    )
      return "bad-input";
    return channels
      .filter((c) => this.#searchable(c))
      .flatMap((c) => this.#guard(c, [], () => candidatesOf(this.#heads(c), filters, root)))
      .sort((a, b) => b.position - a.position);
  }

  /**
   * How many channels of `scope` a search skipped because they are in the unreadable set: the channels of the scope a search may open, or 0 or 1 for one channel and
   * for a thread in it. Asked after `searchCandidates`, so that a channel that analysis put in the set counts.
   */
  searchUnreadable(scope: SearchScope): number {
    const { channel } = scope;
    return (channel ? [channel] : this.#link.reading.channels()).filter(
      (c) => this.#searchable(c) && this.#unreadable.has(idKey(c)),
    ).length;
  }

  /**
   * Opens a batch of a search's candidates (design 3.2): 1 to 256 positions, each a stub the reading holds, asked ascending whatever order they come in; each message the
   * relay gives comes out as a `found` effect with `run`, the end of the batch as the `found` with `done`. One batch of a run at a time (`busy`); a batch of another run replaces
   * the old run's, whose `get` in flight stays asked and its answers are discarded. A positions list with a stub of any channel the candidates do not list (the space, its spares, the Panels channel, a deleted channel) is `bad-input`, and so is a run number
   * below the highest seen, or that one once stopped (a stopped run never comes back).
   */
  searchOpen(run: number, positions: readonly number[], now: number): SearchAnswer {
    if (!this.#loaded) return "not-ready";
    // A run number already passed, or the last one once stopped, cannot come back: a stopped run's candidates may be of another sequence (design 4.3).
    if (
      this.#searchLast !== undefined &&
      (run < this.#searchLast || (run === this.#searchLast && this.#searchRun !== run))
    )
      return "bad-input";
    const list = [...new Set(positions)].sort((a, b) => a - b);
    const r = this.#link.reading;
    if (!r.listed(list)) return "bad-input";
    // A conversation channel's stubs only, from the same channels `searchCandidates` lists: an allow-list, since the reading holds stubs of
    // channels it does not list (a spare of the space, a deleted channel).
    const allowed = new Set(
      r
        .channels()
        .filter((c) => this.#searchable(c))
        .flatMap((c) => this.#guard(c, [], () => this.#heads(c).map((h) => h.position))),
    );
    if (list.some((p) => !allowed.has(p))) return "bad-input";
    if (this.#searchRun === run && this.#searchAsk) return "busy";
    this.#searchRun = this.#searchLast = run;
    this.#searchAsk = { left: new Set(list) };
    return { effects: this.#view([], now) };
  }

  /** Stops `run` when it is the current one (design 3.5): its waiting batch is dropped, and the answers of the `get` in flight are discarded. */
  searchStop(run: number): void {
    if (this.#searchRun !== run) return;
    this.#searchRun = this.#searchAsk = undefined;
  }

  #isField(s: Stub): boolean {
    return this.#slotOf(s) !== undefined;
  }

  #slotOf(s: Stub): FieldSlot | undefined {
    let slot = this.#slots.get(s);
    if (slot === undefined) {
      slot = fieldSlot(this.#platform, s.h) ?? null;
      this.#slots.set(s, slot);
    }
    return slot ?? undefined;
  }

  /**
   * Asks `positions`, ascending, in `get`s of at most 256 that complete together (design 5.2); a position already asked is not asked again. `done` runs
   * after the batch's messages are told, and a start batch (4.3 points 4 and 5) takes the start set to its next step. A `background` batch is sent
   * after every other; a batch that is not takes out of the background the one that asks a position of its own.
   */
  #ask(
    positions: Iterable<number>,
    start: boolean,
    done?: (answered: boolean) => void,
    background?: true,
  ): void {
    const all = [...new Set(positions)];
    if (!background) for (const p of all) delete this.#batchOf.get(p)?.background;
    const list = all.filter((p) => !this.#batchOf.has(p)).sort((a, b) => a - b);
    const batch: Batch = {
      left: Math.ceil(list.length / GET_MAX),
      positions: list,
      views: [],
      heard: new Map(),
      start,
      ...(done && { done }),
      ...(background && { background }),
    };
    for (let i = 0; i < list.length; i += GET_MAX)
      this.#asks.push({ positions: list.slice(i, i + GET_MAX), batch });
    for (const p of list) this.#batchOf.set(p, batch);
    if (!batch.left) this.#finish(batch);
  }

  #finish(batch: Batch): void {
    this.#notes.push(...batch.views);
    for (const [position, held] of batch.heard)
      if (!this.#unreadable.has(idKey(held.h.channel))) this.#fetched.set(position, held);
    for (const p of batch.positions) this.#batchOf.delete(p);
    batch.done?.(!batch.refused);
    if (batch.start) this.#advance();
  }

  /**
   * Sends the `get`s owed that are not in flight, up to the window, once the reading allows; one the link refuses for now waits for the next call,
   * and a list the reading will never take is answered as the relay's refusal is, so that its batch ends and the asks behind it go.
   */
  #fetch(now: number): AppEffect[] {
    const sent: Effect[] = [];
    let flying = this.#asks.filter((a) => a.request !== undefined).length + this.#searchSinks.size; // the search's one get in flight takes a slot of the window until its answer, a stopped run's too
    const send = (background: boolean): void => {
      while (flying < GET_WINDOW) {
        const ask = this.#asks.find(
          (a) => a.request === undefined && !!a.batch.background === background,
        );
        if (!ask) return;
        const got = this.#link.get(ask.positions, now);
        if (got === "busy") return;
        if (got === "bad-input") {
          this.#answeredGet(ask, 1); // leaves the queue
          continue;
        }
        flying += 1;
        ask.request = got.request;
        sent.push(...got.effects);
        this.#asked.set(got.request, (code) => this.#answeredGet(ask, code));
      }
    };
    send(false);
    // The search's one batch goes after every page ask (design 3.5), and before the background's: the line above leaves a page's unsent only for a full window or a link not ready, which stop the search's too.
    // It goes only when no search get is in flight, a stopped run's included, so a page waits behind one search get at most however fast the runs change.
    const search = this.#searchAsk;
    if (search && search.request === undefined && !this.#searchSinks.size && flying < GET_WINDOW) {
      const got = this.#link.get([...search.left], now);
      if (got === "bad-input")
        return [...sent.flatMap((fx) => this.#reduce(fx)), ...this.#searchEnd(true)];
      if (got !== "busy") {
        search.request = got.request;
        this.#searchSinks.add(got.request);
        sent.push(...got.effects);
        flying += 1;
      }
    }
    send(true);
    return sent.flatMap((fx) => this.#reduce(fx));
  }

  /** A `get` answered, whatever the code: a list the relay does not take is not asked again; a connection that ended before the answer asks again at the next rest. */
  #answeredGet(ask: Ask, code: number | "unanswered"): void {
    ask.request = undefined;
    if (code === "unanswered") return;
    this.#asks.splice(this.#asks.indexOf(ask), 1);
    if (code !== 0) {
      ask.batch.refused = true;
      this.#gate.refused(ask.positions);
    } else for (const p of ask.positions) if (!ask.batch.heard.has(p)) this.#gate.none(p);
    if (--ask.batch.left === 0) this.#finish(ask.batch);
  }

  /**
   * What the first rest under an incarnation asks (design 4.3 points 3 and 4, 5.5), chosen from the stubs: the space, each channel's newest name and each bot's
   * newest state, the open threads, the own stubs the outbox holds (read back), and what the screens hold already; each with the whole of its
   * thread (whole-threads design 4).
   */
  #startSet(): void {
    const r = this.#link.reading;
    this.#unreadable.clear(); // found again below: a message deleted since, or a relay that answers differently, clears a channel
    this.#start = r.cursor;
    this.#passed = this.#newestHeads();
    this.#floors.clear();
    const owed = new Set(
      [...this.#boxes.channels().flatMap((c) => this.#boxes.items(c)), ...this.#boxes.names].map(
        (i) => idKey(i.name),
      ),
    );
    const positions = new Set<number>();
    // Each channel's work is collected in locals and merged when its analysis ends: a throw leaves nothing of it.
    for (const channel of r.channels()) {
      const mine = this.#guard(channel, [], () => {
        const local = new Set<number>();
        const heads = this.#heads(channel);
        const space = r.channel(channel)?.space === true;
        for (const p of startSet(heads, space)) local.add(p);
        if (!space) this.#whole(channel, openThreads(heads), local);
        for (const s of heads)
          if (bytesEqual(s.h.sender, this.#self) && owed.has(idKey(s.h.name)))
            local.add(s.position);
        return [...local];
      });
      for (const p of mine) positions.add(p);
    }
    // Only a position the reading holds as a stub can be asked: a message the relay erased since is a tombstone now. After the loop above, so that
    // a channel it put in the set gives no stub and none of its held positions is asked.
    const stubs = new Set(r.channels().flatMap((c) => this.#heads(c).map((s) => s.position)));
    for (const p of this.#gate.told) if (stubs.has(p) && !this.#fetched.has(p)) positions.add(p);
    for (const channel of r.channels())
      if (!r.channel(channel)?.space)
        for (const p of this.#guard(channel, [], () => this.#gate.owing(channel, [...positions])))
          positions.add(p);
    // The screens hold what they held once the relay answered it: a channel's floor is where the run of held messages below its head begins (5.2), the head when the newest is not held.
    // A field stub not asked is no message of a page and does not end the run (thread fields design 6 point 6).
    const floors = new Map<string, number>();
    for (const channel of r.channels()) {
      const floor = this.#guard(channel, this.#start, () => {
        let floor = this.#start;
        for (const s of this.#heads(channel).toReversed()) {
          if (positions.has(s.position)) floor = s.position;
          else if (!this.#isField(s)) break;
        }
        return floor;
      });
      if (floor !== this.#start) floors.set(idKey(channel), floor);
    }
    this.#phase = 1;
    // A start batch the relay refused holds nothing: no floor moves (row 7's rule).
    this.#ask(positions, true, (answered) => {
      if (answered) for (const [k, floor] of floors) this.#floors.set(k, floor);
    });
  }

  /** What the threads `threads` of `channel` lack joins `positions`. */
  #whole(channel: Bytes, threads: Map<string, Stub[]>, positions: Set<number>): void {
    for (const members of threads.values())
      for (const p of this.#gate.owing(
        channel,
        members.map((s) => s.position),
      ))
        positions.add(p);
  }

  #newestHeads(): Map<string, number> {
    const r = this.#link.reading;
    return new Map(
      r.channels().flatMap((c) => {
        const last = this.#heads(c).at(-1);
        return last ? [[toHex(c), last.position] as const] : [];
      }),
    );
  }

  /** The start set's next step once the asks of the one before are answered (4.3 points 4 and 5): the states before a newest that does not read, the threads a state names working, then `loaded`. */
  #advance(): void {
    while (!this.#loaded && this.#phase > 0 && !this.#asks.some((a) => a.batch.start)) {
      const r = this.#link.reading;
      const step = this.#phase++;
      if (step === 1) {
        const positions = r.channels().flatMap((c) =>
          this.#guard(c, [], () => {
            const kinds = r.channel(c)?.space ? [KIND_PROFILE, KIND_USAGE] : [KIND_STATE];
            return fallbacks(this.#heads(c), kinds, (sender, kind) => this.#reads(c, sender, kind));
          }),
        );
        this.#ask(positions, true);
      } else if (step === 2) {
        const positions = new Set<number>();
        for (const c of r.channels())
          if (!r.channel(c)?.space)
            for (const p of this.#guard(c, [], () => {
              const local = new Set<number>();
              this.#whole(c, this.#workingThreads(c), local);
              return [...local];
            }))
              positions.add(p);
        this.#ask(positions, true);
      } else {
        this.#loaded = true;
        this.#notes.push({ do: "loaded", heads: this.#newestHeads(), passed: this.#passed });
        // A push may have put the reading back to `reading` while the start set was asked: its next rest settles what a rest does.
        if (this.#link.reading.state === "rest") this.#atRest();
        this.#askStates();
      }
    }
  }

  /** Whether a bot's newest item of `kind` that was asked reads (profile, usage, or a channel's state). */
  #reads(channel: Bytes, sender: Bytes, kind: number): boolean {
    if (kind === KIND_PROFILE) return !!this.#profiles.of(sender);
    if (kind === KIND_USAGE) return !!this.#usages.of(sender);
    return !!this.#states.get(idKey(channel))?.of(sender);
  }

  /** The roots of the threads the newest state of an active bot names working in `channel`, with their members: only a root whose `to` is that bot counts (4.8). */
  #workingThreads(channel: Bytes): Map<string, Stub[]> {
    const found = new Map<string, Stub[]>();
    for (const { root, members } of this.#workingRoots(channel))
      found.set(refKey({ device: root.h.sender, name: root.h.name }), members);
    return found;
  }

  #workingRoots(channel: Bytes): Thread[] {
    const states = this.#states.get(idKey(channel));
    if (!states) return [];
    const heads = this.#heads(channel);
    const { active } = foldLog(this.#platform, this.#link.reading.devices);
    // A state names a thread by the hex of its root's sender and name; `threadsOf` keys by `refKey`.
    const threads = new Map(
      [...threadsOf(heads).values()].map((t) => [toHex(t.root.h.sender) + toHex(t.root.h.name), t]),
    );
    const found: Thread[] = [];
    for (const bot of new Map(
      heads.filter((s) => s.h.kind === KIND_STATE).map((s) => [idKey(s.h.sender), s.h.sender]),
    ).values()) {
      if (!active.has(idKey(bot))) continue;
      for (const w of states.of(bot)?.working ?? []) {
        const thread = threads.get(w.sender + w.name);
        if (thread?.root.h.to && bytesEqual(thread.root.h.to, bot)) found.push(thread);
      }
    }
    return found;
  }

  /**
   * The threads of `channel` whose state is read (thread state design 5): each root with a `to` and no `thread`, with its messages. None
   * in a space, and none whose root a deletion covers once its message passed (point 6): a stub's header is the relay's word, and its
   * thread is asked like any other (stub headers design 2.2).
   */
  #statedThreads(channel: Bytes): StatedThread[] {
    const r = this.#link.reading;
    if (r.channel(channel)?.space) return [];
    return [...threadsOf(this.#heads(channel)).values()].flatMap(({ root: stub, members }) => {
      const { h, position } = stub;
      const root = { device: h.sender, name: h.name };
      const gone =
        r.passed(position) &&
        r.deleted.covers(channel, { sender: h.sender, name: h.name, re: h.re }, h.thread);
      return gone ? [] : [{ root, members }];
    });
  }

  /** The newest `state` field message of each sender of `thread` among those `among` takes. */
  #stateFields({ root, members }: StatedThread, among: (s: Stub) => boolean = () => true): Stub[] {
    return newestFields(members.filter(among), new Set([refKey(root)]), (s) => {
      const slot = this.#slotOf(s);
      return slot === "state" ? slot : undefined;
    });
  }

  /**
   * Whether `thread` is open to the owner (thread state design 2 and 5 point 5): the newest `state` field by position that an app
   * device wrote is not one that read `done`. With none, or one not read, it is open.
   */
  #openToOwner({ root, members }: StatedThread): boolean {
    const key = refKey(root);
    const state = members.findLast(
      (s) =>
        s.h.thread && refKey(s.h.thread) === key && this.#slotOf(s) === "state" && this.#byApp(s),
    );
    return !state || !this.#done.has(state.position);
  }

  /**
   * The loose messages of `channel` (channel view paging design, V1): of no thread (no root with a `to` among the messages linked to them), and
   * neither a thread's field nor what the start set asks by its kind. No thread's state decides whether they are read.
   */
  #loose(channel: Bytes): Stub[] {
    const heads = this.#heads(channel);
    const threaded = new Set<number>();
    for (const { root } of threadsOf(heads).values())
      for (const p of this.#gate.thread(channel, root.position)) threaded.add(p);
    return heads.filter(
      (s) =>
        !threaded.has(s.position) &&
        !this.#isField(s) &&
        s.h.kind !== KIND_STATE &&
        s.h.kind !== KIND_CHANNEL_NAME,
    );
  }

  #byApp(s: Stub): boolean {
    let app = this.#byApps.get(s);
    if (app === undefined) {
      const r = this.#link.reading;
      const epoch = r.channel(s.h.channel)?.epochs.find((e) => bytesEqual(e.id, s.h.epoch));
      const kind = epoch && senderKind(this.#platform, epoch, [r.devices], s.h.sender);
      if (!kind) return false; // the log may name its sender later
      app = kind === "app";
      this.#byApps.set(s, app);
    }
    return app;
  }

  /**
   * Asks what of `positions` is not asked yet, and calls `done` once all of them are answered, those another batch is asking included:
   * `false` when the relay refused one of the gets.
   */
  #askAll(
    positions: readonly number[],
    done: (answered: boolean) => void,
    background?: true,
  ): void {
    const others = new Set(positions.flatMap((p) => this.#batchOf.get(p) ?? []));
    let left = others.size + 1;
    let all = true;
    const one = (answered: boolean) => {
      all &&= answered;
      if (--left === 0) done(all);
    };
    for (const batch of others) {
      const before = batch.done;
      batch.done = (answered) => {
        before?.(answered);
        one(answered);
      };
    }
    this.#ask(positions, false, one, background);
  }

  /** Thread state design 5 points 1 and 2: the newest state of each sender of every thread, then the threads not `done`. */
  #askStates(): void {
    this.#stateStep = 1;
    const positions = this.#link.reading
      .channels()
      .flatMap((c) =>
        this.#guard(c, [], () => this.#statedThreads(c).flatMap((t) => this.#stateFields(t))),
      )
      .map((s) => s.position)
      .filter((p) => !this.#fetched.has(p));
    positions.sort((a, b) => b - a);
    const lots: number[][] = [];
    for (let i = 0; i < positions.length; i += GET_MAX) lots.push(positions.slice(i, i + GET_MAX));
    this.#askLots(lots, (answered) => {
      // A batch a relay restart cut ends here too, and moves nothing.
      if (this.#stateStep === 1) this.#askOpen(answered);
    });
  }

  /**
   * Asks each of `lots` as a background batch of its own, so that a page waits for the ones it needs and no other, and calls `done`
   * once every one is answered: `false` when the relay refused one of the gets. With no lot, at once.
   */
  #askLots(lots: readonly number[][], done: (answered: boolean) => void): void {
    let left = lots.length;
    let all = true;
    const one = (answered: boolean) => {
      all &&= answered;
      if (--left === 0) done(all);
    };
    if (!left) done(true);
    for (const lot of lots) this.#askAll(lot, one, true);
  }

  /**
   * Thread state design 5 point 2: every thread open to the owner, whole, the newest threads first and some at a time, so that the screens
   * fill as they are answered; then `states`, unless the relay refused one of the gets, `statesAnswered` for those before.
   */
  #askOpen(statesAnswered: boolean): void {
    this.#stateStep = 2;
    const threads = this.#link.reading
      .channels()
      .flatMap((c) =>
        this.#guard(c, [], () =>
          this.#statedThreads(c)
            .filter((t) => this.#openToOwner(t))
            .map((t) =>
              this.#gate
                .owing(
                  c,
                  t.members.map((s) => s.position),
                )
                .sort((a, b) => a - b),
            ),
        ),
      )
      .filter((t) => t.length)
      .sort((a, b) => (b.at(-1) as number) - (a.at(-1) as number));
    const lots: number[][] = [];
    for (const thread of threads) {
      const lot = lots.at(-1);
      if (lot && lot.length < GET_MAX) lot.push(...thread);
      else lots.push([...thread]);
    }
    this.#askLots(lots, (answered) => {
      if (this.#stateStep !== 2) return;
      this.#stateStep = 3;
      this.#started = true;
      if (statesAnswered && answered) this.#notes.push({ do: "states" });
    });
  }

  // A log read by a recovery connection, as the devices it names; the rest of an outcome crosses as it is.
  #recovered(outcome: RecoveryOutcome): AppEffect {
    if (!("log" in outcome)) return { do: "recovery", outcome };
    const { log } = outcome;
    const { recovery } = foldLog(this.#platform, log);
    return {
      do: "recovery-log",
      person: this.#person,
      length: log.length,
      last: (log.at(-1) as LoggedEntry).id,
      devices: deviceViews(this.#platform, log, new Map()),
      recovery: recoveryKeyId(
        this.#platform,
        (recovery as DeviceKeys).signing,
        (recovery as DeviceKeys).receiving,
      ),
      recoveries: recoveryIds(this.#platform, log),
    };
  }

  #write(w: Persist): AppPersist {
    const k = this.#link.reading.kept;
    const what: AppPersist = {
      kept: {
        from: this.#saved,
        ids: k.ids.slice(this.#saved),
        itemsFrom: this.#savedItems,
        items: (k.items ?? []).slice(this.#savedItems),
        head: k.head && { n: k.head.head.n, chain: k.head.head.chain, sig: k.head.sig },
        putBack: k.putBack,
        fed: (k.fed ?? []).slice(),
      },
      ...("incarnation" in w && { incarnation: w.incarnation }),
      ...("fault" in w && { fault: true as const }),
    };
    this.#held = what;
    return what;
  }

  // The waiting messages whose epoch key is now held, by epoch and in position order; one that does not open under it is dropped. One a batch holds
  // and has not told yet is told opened with the batch, in place of its unopened view, as that view was told: new, or again for a message the
  // screens held. A message the screens hold unopened is told again, opened.
  #retry(): AppEffect[] {
    const fx: AppEffect[] = [];
    for (const [at, list] of this.#waiting) {
      const h = (list[0] as { message: Message }).message.header;
      const key = this.#link.reading.key(h.channel, h.epoch);
      if (!key) continue;
      this.#waiting.delete(at);
      for (const { message, position } of list) {
        const opened = this.#open(message, position, key, true);
        if (!opened.length) continue;
        const batch = this.#asks.find((a) => a.batch.heard.has(position))?.batch;
        const held = batch?.heard.get(position) ?? this.#fetched.get(position);
        if (held) held.opened = true;
        if (!batch) fx.push(...opened);
        else {
          const unopened = batch.views.find((e) => isViewAt(e, position));
          const again =
            unopened?.do === "deliver" && unopened.out.do === "message" ? unopened.out.again : true;
          batch.views = [
            ...batch.views.filter((e) => !isViewAt(e, position)),
            ...opened.map((e) => (isViewAt(e, position) ? withAgain(e, again) : e)),
          ];
        }
      }
    }
    return fx;
  }

  /** A name message that opened: kept by `Names`, and told to the screens (a message that opens in a later call, once its key arrives, is told then). */
  #takeName(position: number, h: MessageHeader, content: string): void {
    this.#names.take(position, h, content);
    if (h.kind !== KIND_ARRANGEMENT) this.#touchName(h);
  }

  // A message opened now for the first time; delivered again only when it reads (`again`).
  #open(message: Message, position: number, key: Bytes, again: boolean): AppEffect[] {
    const body = openMessage(this.#platform, key, message);
    // Sections design 3.1, person profile design 3.1: a kind 15 or 17 body that does not open under a held key takes no part; it is not waited for.
    if (
      !body.ok &&
      (message.header.kind === KIND_ARRANGEMENT || message.header.kind === KIND_PERSON_NAME)
    )
      this.#names.take(position, message.header, undefined);
    if (again && !body.ok) return [];
    // A message that waited for its key may have been covered by a deletion read since (design 3.6 point 1).
    const { channel, sender, name, re, thread } = message.header;
    if (again && this.#link.reading.deleted.covers(channel, { sender, name, re }, thread))
      return [];
    if (body.ok)
      for (const f of body.value.files) {
        // The first body to name a blob in a channel keeps it: a later body cannot swap the key under a file shown.
        const at = `${idKey(message.header.channel)} ${idKey(f.blob)}`;
        if (!this.#fileKeys.has(at)) this.#fileKeys.set(at, { key: f.fileKey, size: f.size });
      }
    const view = this.#message(message, position, body.ok ? body.value : undefined, again);
    const h = message.header;
    const r = this.#link.reading;
    // A profile comes from the person's space alone: a spare is of the same class and is read as a message (design 2.3).
    const home = r.space();
    if (body.ok && h.kind === KIND_PROFILE && home && bytesEqual(h.channel, home)) {
      this.#profiles.take(position, h, body.value.content);
      this.#touched.set(idKey(h.sender), h.sender);
    }
    // A thread's state that reads `done` closes it for what the link holds (thread state design 5).
    if (body.ok && fieldSlot(this.#platform, h) === "state") {
      const read = readField("state", body.value.content);
      if (read.ok && read.value.slot === "state" && read.value.state === "done")
        this.#done.add(position);
    }
    // A channel's state is a conversation channel's: the newest of each bot that reads names the threads at work (4.8).
    if (body.ok && h.kind === KIND_STATE && !r.channel(h.channel)?.space) {
      const k = idKey(h.channel);
      const states =
        this.#states.get(k) ??
        new Latest(KIND_STATE, (c: string) => {
          const read = readState(c);
          return read.ok ? read.value : undefined;
        });
      this.#states.set(k, states);
      states.take(position, h, body.value.content);
    }
    // A usage comes from the person's space alone too (paged-history design 4.8).
    if (body.ok && h.kind === KIND_USAGE && home && bytesEqual(h.channel, home)) {
      this.#usages.take(position, h, body.value.content);
      this.#usageTouched.set(idKey(h.sender), h.sender);
    }
    if (body.ok && h.kind >= KIND_CHANNEL_NAME && h.kind <= KIND_ARRANGEMENT) {
      this.#takeName(position, h, body.value.content);
    }
    return r.channel(h.channel)?.space ? [] : [{ do: "deliver", out: view }];
  }

  // A message of kinds 14 to 17 that passed the check, opened or not: its header places the first copy of its name (names design 3).
  #seeName(position: number, h: MessageHeader): void {
    if (h.kind < KIND_CHANNEL_NAME || h.kind > KIND_ARRANGEMENT) return;
    this.#names.see(position, h);
    if (h.kind !== KIND_ARRANGEMENT) this.#touchName(h);
  }

  #touchName(h: MessageHeader): void {
    const target =
      h.kind === KIND_CHANNEL_NAME
        ? h.channel
        : h.kind === KIND_PERSON_NAME
          ? this.#person
          : h.sender;
    this.#nameTouched.set(`${h.kind} ${idKey(target)}`, { kind: h.kind, target, name: null });
  }

  /**
   * The keeper's work at a rest (design 3.11), sent through `Link` like any request: the epoch of each
   * channel that needs one (kind 3, as the bot sends it) and the history seals this device owes. A
   * start or a seal sent is not sent again while its answer is pending; any answer, or none
   * (`unanswered`), ends that, and what the relay's list read at the next read still lacks is owed
   * again (security design 5.10). A frame past the limit is a refusal: nothing is sent for it.
   */
  #keep(now: number): AppEffect[] {
    const r = this.#link.reading;
    if (!this.#owed || !r.sendable) return [];
    this.#owed = false;
    const sent: Effect[] = [];
    for (const channel of r.channels()) {
      const k = idKey(channel);
      const clock = tickEpoch(this.#clocks.get(k), r.channel(channel)?.epochs ?? [], now, true);
      if (clock) this.#clocks.set(k, clock);
    }
    const clock = (c: Bytes) => this.#clocks.get(idKey(c));
    for (const { channel } of starts(r, clock, now, (c) => this.#rolling(c))) {
      if (this.#boxes.faulted(channel)) continue; // stopped until paired again (design 3.5)
      const [k, view] = [idKey(channel), r.channel(channel)];
      if (!view || this.#starting.get(k) === view.epochs.length) continue;
      const built = buildEpoch(this.#platform, view.members, view.epochs, [r.devices], {
        person: this.#person,
        device: this.#self,
        sign: SIGN,
      });
      const send =
        built.ok &&
        this.#sendKept(() => this.#link.submit(3, built.value.signed, built.value.sig, now));
      if (!send || send === "busy") continue;
      this.#starting.set(k, view.epochs.length);
      this.#asked.set(send.request, () => this.#starting.delete(k));
      sent.push(...send.effects);
    }
    for (const owed of seals(this.#platform, r, this.#self)) {
      if (this.#given.size >= SEAL_WINDOW) break; // the next ones follow the answers
      const k = sealKey(owed);
      const made =
        this.#given.has(k) || this.#tried.has(k)
          ? undefined
          : makeSeal(this.#platform, r, owed, SIGN, this.#self);
      const send =
        made?.ok && this.#sendKept(() => this.#link.giveSeal(made.value.seal, made.value.sig, now));
      if (!send || send === "busy") continue;
      this.#given.add(k);
      this.#tried.add(k);
      this.#asked.set(send.request, () => {
        this.#given.delete(k);
        this.#owed = true; // room for the next seal, owed as the log reads by then
      });
      sent.push(...send.effects);
    }
    return sent.flatMap((fx) => this.#reduce(fx));
  }

  // A channel of the space class that is not the person's space: nothing is written into it (personal space design 2.3).
  #spare(channel: Bytes): boolean {
    const r = this.#link.reading;
    const home = r.space();
    return r.channel(channel)?.space === true && !(home && bytesEqual(home, channel));
  }

  /**
   * What the space needs at a rest (personal space design 2.3, 2.6): a stored fault on it or on a spare is dropped
   * (it could not be before the reading named the space) and told once; the items of a spare are dropped as
   * not delivered; with no space read, this device makes it as a channel is made, with the space's own nonce and no prompt.
   */
  #spaceAtRest(): void {
    const r = this.#link.reading;
    const home = this.#boxes.space;
    // Another device's space is read: this device's own entry 0 is not sent (a second space would be a spare).
    if (
      home &&
      r.space() &&
      !bytesEqual(r.space() as Bytes, signedId(this.#platform, home.signed))
    ) {
      this.#boxes.space = null;
      this.#entries.space.state = undefined;
      this.#dirty = true;
    }
    // Nothing is dropped or told once a write failed: the store still holds it, and the next start tells it again.
    if (this.#failed) return;
    for (const channel of this.#boxes.snapshot().faults) {
      if (!r.channel(channel)?.space) continue;
      this.#boxes.unfault(channel);
      this.#dirty = true;
      this.#notes.push({ do: "channel-fault-dropped", channel });
    }
    // A spare's items go without a word: no screen shows a spare, so none would clear a refused row.
    for (const channel of this.#boxes.channels())
      if (this.#spare(channel)) {
        this.#boxes.set(channel, []);
        this.#dirty = true;
      }
    if (r.space() || this.#spaceAsked || this.#boxes.space || this.#failed) return;
    if (!foldLog(this.#platform, r.devices).active.has(idKey(this.#self))) return;
    const signed = encodeMemberEntry({
      seq: 0,
      kind: "create",
      nonce: spaceNonce(this.#platform, this.#person),
      signerPerson: this.#person,
      signerDevice: this.#self,
    });
    const sig = this.#platform.sign(SIGN, signed);
    if (!sig.ok) return;
    this.#spaceAsked = true;
    this.#boxes.space = { signed, sig: sig.value };
    this.#dirty = true;
  }

  // The outbox's changes come before the next flush, which runs on every call: the one place its state is read from the reading.
  #put(channel: Bytes, items: readonly OutboxItem[]): void {
    // A deletion that leaves the outbox, read back or not, no longer hides anything (design 3.8, D7).
    for (const i of this.#boxes.items(channel))
      if (i.kind === KIND_DELETION && !items.some((j) => bytesEqual(j.name, i.name)))
        this.#link.reading.deleted.release(channel, i.name);
    this.#boxes.set(channel, items);
    this.#dirty = true;
    this.#changed.set(idKey(channel), channel);
  }

  // Whether a build met the counter limit under the channel's current epoch: the mark ends with that epoch (a start owed at every epoch would never end).
  #rolling(channel: Bytes): boolean {
    const current = this.#link.reading.channel(channel)?.epochs.at(-1);
    return !!current && this.#rolled.get(idKey(channel)) === idKey(current.id);
  }

  // The devices the person's log names, as it reads now, for a deletion made here whose place in the sequence is not yet known.
  #named?: { at: string; own: (sender: Bytes) => boolean };
  #mine = (sender: Bytes): boolean => {
    const log = this.#link.reading.devices;
    const at = `${log.length} ${log.length ? idKey(log[log.length - 1]?.id as Bytes) : ""}`;
    if (this.#named?.at !== at) this.#named = { at, own: ownDevices(this.#platform, log) };
    return this.#named.own(sender);
  };

  // A deletion of `targets` signed here against the log as read, as the outbox keeps it; `undefined` when the relay would refuse it.
  #sign(
    channel: Bytes,
    scope: Deletion["scope"],
    targets: Reference[],
    name = this.#platform.random(16),
  ): { deletion: Deletion; item: OutboxItem } | undefined {
    const world = this.#link.reading.deletionWorld(channel);
    const deletion: Deletion = {
      channel,
      signerPerson: this.#person,
      signer: this.#self,
      name,
      scope,
      targets,
    };
    const built = world && buildDeletion(this.#platform, SIGN, world, deletion);
    if (!built?.ok) return undefined;
    const signature = built.value.sig;
    return {
      deletion,
      item: {
        name,
        kind: KIND_DELETION,
        content: "",
        files: [],
        built: { signed: built.value.signed, signature },
      },
    };
  }

  // A deletion of `scope` made here: built against the log as read, hidden at once and kept in the outbox (design 3.1, 3.8).
  #delete(
    channel: Bytes,
    scope: Deletion["scope"],
    targets: Reference[],
    now: number,
  ): { name: Bytes; effects: AppEffect[] } | SendError {
    const r = this.#link.reading;
    if (this.#failed) return "not-ready";
    if (!r.deletionWorld(channel)) return "not-member";
    if (this.#boxes.faulted(channel)) return "fault";
    let made = this.#sign(channel, scope, targets);
    if (!made) return "bad-input";
    r.deleted.hold(channel, made.deletion, this.#mine);
    const { dropped } = this.#cover(channel, made.deletion, () => true);
    // What the hold took from the outbox may be placed already, though not read back: the deletion names it too (3.6 point 4).
    if (scope === "messages" && dropped.length) {
      const all = new Map(
        [...targets, ...dropped.map((i) => ({ device: this.#self, name: i.name }))].map((t) => [
          refKey(t),
          t,
        ]),
      );
      const wider = this.#sign(channel, scope, [...all.values()], made.deletion.name);
      if (wider) {
        r.deleted.release(channel, made.deletion.name);
        r.deleted.hold(channel, wider.deletion, this.#mine);
        made = wider;
      }
    }
    this.#put(channel, [...this.#boxes.items(channel), made.item]);
    this.#notes.push(this.#erased(channel, made.deletion));
    return { name: made.deletion.name, effects: this.#view([], now) };
  }

  // A deletion read: what it covers leaves the outbox, the one this device made leaves it read back, and the screens are told (design 3.6 point 3).
  #read(channel: Bytes, d: Deletion): AppEffect[] {
    const own = bytesEqual(d.signer, this.#self);
    this.#cover(
      channel,
      d,
      (i) => !(own && i.kind === KIND_DELETION && bytesEqual(i.name, d.name)),
    );
    // The channel is gone: so is the fault it was stopped on.
    // Nothing is dropped or told once a write failed: the store still holds it, and the next start tells it again.
    if (d.scope === "channel" && this.#boxes.faulted(channel) && !this.#failed) {
      this.#boxes.unfault(channel);
      this.#dirty = true;
      this.#notes.push({ do: "channel-fault-dropped", channel });
    }
    return [this.#erased(channel, d)];
  }

  /** Whether `fed` holds a name no write the store confirmed carried. */
  #fedUnstored(): boolean {
    return (this.#link.reading.kept.fed ?? []).some((f) => !this.#fedStored.has(fedKey(f)));
  }

  // The outbox of `channel` as the deletions held leave it, of the items `keep` allows to stay, and the items dropped; a channel's deletion takes its pending names too (invariant 3).
  #cover(
    channel: Bytes,
    d: Pick<Deletion, "scope" | "name">,
    keep: (item: OutboxItem) => boolean,
  ): { dropped: OutboxItem[] } {
    const held = this.#boxes.items(channel);
    const { kept, dropped } = dropCovered(
      this.#link.reading.deleted,
      channel,
      this.#self,
      held.filter(keep),
    );
    if (kept.length !== held.length) this.#put(channel, kept);
    const names = this.#boxes.names.filter(
      (n) => d.scope !== "channel" || !n.channel || !bytesEqual(n.channel, channel),
    );
    if (names.length !== this.#boxes.names.length) {
      this.#boxes.names = names;
      this.#dirty = true;
    }
    return { dropped };
  }

  // What the screens are told of a deletion: the messages of `channel` it covers that they may hold, its own closure alone. They hold none of them from then on,
  // and none a batch holds is told after it (L4).
  #erased(channel: Bytes, d: Pick<Deletion, "scope" | "name">): AppEffect {
    const covered =
      d.scope === "channel" ? [] : this.#link.reading.deleted.members(channel, d.name);
    const names = new Set(covered.map(refKey));
    const hit = (h: MessageHeader) =>
      bytesEqual(h.channel, channel) &&
      (d.scope === "channel" || names.has(refKey({ device: h.sender, name: h.name })));
    // Its `got` was taken and is covered now: the position stays answered, with no message.
    for (const [position, { h }] of this.#fetched)
      if (hit(h)) {
        this.#fetched.delete(position);
        this.#gate.none(position);
      }
    this.#gate.erase(hit);
    for (const batch of new Set(this.#asks.map((a) => a.batch))) {
      const held = [...batch.heard].filter(([, { h }]) => hit(h)).map(([p]) => p);
      for (const p of held) batch.heard.delete(p);
      batch.views = batch.views.filter(
        (e) => !(e.do === "deliver" && e.out.do === "message" && held.includes(e.out.position)),
      );
    }
    return { do: "deliver", out: { do: "deletion", channel, scope: d.scope, covered } };
  }

  /**
   * At a rest, the messages of its own that a deletion read covers and the relay's closure does not take are
   * deleted with a deletion of the device's own (design 3.6 point 4), as the bot does: its authority is plain and
   * no other device need be online. One already in a deletion of the outbox, or asked in this run, is not asked again.
   */
  #sweep(): void {
    const r = this.#link.reading;
    if (this.#failed) return;
    for (const channel of r.channels()) {
      if (!r.deleted.has(channel) || this.#boxes.faulted(channel)) continue;
      const items = this.#boxes.items(channel);
      const pending = new Set(items.flatMap((i) => deletionOf(i)?.targets ?? []).map(refKey));
      const owed = r.deleted
        .owed(channel)
        .filter((m) => !pending.has(refKey(m)) && !this.#swept.has(refKey(m)));
      const k = idKey(channel);
      const set = owed.map(refKey).join();
      if (!owed.length || this.#unbuilt.get(k) === set) continue;
      const made = this.#sign(channel, "messages", owed);
      if (!made) {
        this.#unbuilt.set(k, set);
        continue;
      }
      this.#unbuilt.delete(k);
      for (const m of owed) this.#swept.add(refKey(m));
      this.#put(channel, [...items, made.item]);
    }
  }

  // A message of this device read back leaves its outbox (SD 5.6), by name.
  #readBack(h: MessageHeader): void {
    const held = this.#boxes.items(h.channel);
    const rest = readBack([...held], this.#self, h);
    if (rest.length !== held.length) this.#put(h.channel, rest);
    // Cleared only by a message of this device under the pending message name, never by the name's value (names design 4.4).
    const names = this.#boxes.names;
    if (!bytesEqual(h.sender, this.#self) || !names.some((n) => bytesEqual(n.name, h.name))) return;
    if (h.kind === KIND_ARRANGEMENT || h.kind === KIND_PERSON_NAME)
      this.#ownRead.add(idKey(h.name));
    this.#boxes.names = names.filter((n) => !bytesEqual(n.name, h.name));
    this.#dirty = true;
  }

  // Whether this device is the person's first: entry 0 of its log names it.
  #first(): boolean {
    const g = this.#link.reading.devices[0]?.entry;
    return (
      g?.kind === "genesis" &&
      bytesEqual(deviceId(this.#platform, g.device.signing, g.device.receiving), this.#self)
    );
  }

  #newConnection(): void {
    this.#reached = false;
    this.#arrangementRefused = false;
    this.#nameRefused = false;
    this.#nameWritten.clear();
  }

  /**
   * A name the person sets (names design 4.1 to 4.3): kept pending under its own message name in the store, written at rest into
   * its channel (the space for a person's and a device's name). `target` is the channel for a kind 14. A newer name of the same target replaces it.
   * Kind 15 is the person's profile and is refused here: a rename is `setProfile`'s, and the setup name is pushed at rest from the typed name (names design 4.2).
   */
  setName(
    kind: number,
    target: Bytes | undefined,
    text: string,
    now: number,
  ): { name: Bytes; effects: AppEffect[] } | SendError {
    if (this.#failed) return "not-ready";
    const named = kind === KIND_CHANNEL_NAME;
    if (!named && kind !== KIND_DEVICE_NAME) return "bad-input";
    const view = target && this.#link.reading.channel(target);
    if (named && (!view || view.space || !target)) return "not-member";
    let content: string;
    try {
      content = encodeName(kind, text);
    } catch {
      return "bad-input";
    }
    const same = (n: PendingName) =>
      n.kind === kind && (!named || bytesEqual(n.channel as Bytes, target as Bytes));
    const old = this.#boxes.names.find(same);
    const where = old && (named ? old.channel : this.#link.reading.space());
    // The replaced name's item goes out of the outbox unless it was built: a built one may be in flight (names design 4.4).
    if (old && where)
      this.#put(
        where,
        this.#boxes.items(where).filter((i) => !bytesEqual(i.name, old.name) || i.built),
      );
    const made: PendingName = {
      kind,
      channel: named ? target : undefined,
      name: this.#platform.random(16),
      content,
      setup: false,
    };
    this.#boxes.names = [...this.#boxes.names.filter((n) => !same(n)), made];
    this.#dirty = true;
    return { name: made.name, effects: this.#view([], now) };
  }

  // Sections design 3.2: the walk over the kind 17 messages of the space, as `Names` reads them.
  #walk(): ArrangementWalk {
    const space = this.#link.reading.space();
    return space ? this.#names.arrangement(space) : { steps: [] };
  }

  // Person profile design 3.2: the same walk over the kind 15 messages of the space.
  #personWalk(): PersonWalk {
    const space = this.#link.reading.space();
    return space ? this.#names.profile(space) : { steps: [] };
  }

  // Sections design 3.1's condition 2 failing: a first copy of a kind 15 or 17 of the space waits for its key, earlier or later than what is read.
  #behind(steps: WalkStep[]): boolean {
    return steps.some((x) => x.status === "passed");
  }

  /** Sections design 3.1, person profile design 3.1: the reading reached rest on this connection (`#reached`), and no first copy of the walk's kind waits for its key. */
  #current(steps: WalkStep[]): boolean {
    const state = this.#link.state;
    return this.#reached && (state === "reading" || state === "rest") && !this.#behind(steps);
  }

  // The arrangement this device shows (sections design 4): its own pending one first, else the standing tree.
  #shownArrangement(walk: ArrangementWalk = this.#walk()): Arrangement | undefined {
    const own = this.#boxes.names.filter((n) => n.kind === KIND_ARRANGEMENT).at(-1);
    const read = readArrangement(own?.content ?? "");
    return read.ok ? read.value : walk.standing?.value;
  }

  // Person profile design 4: this device's latest pending kind 15 entry that is no setup one, else its setup name while no profile stands.
  #pendingProfile(walk: PersonWalk): PersonProfile | undefined {
    const mine = this.#boxes.names.filter((n) => n.kind === KIND_PERSON_NAME);
    const entry = mine.filter((n) => !n.setup).at(-1) ?? (walk.standing ? undefined : mine.at(-1));
    const read = entry && readPersonProfile(entry.content);
    return read?.ok ? read.value : undefined;
  }

  // Sections design 3.2, person profile design 3.2: an item of an entry of kind 15 or 17 waits while an earlier pending entry of its kind has no item ahead of it.
  #entryAhead(item: OutboxItem, items: readonly OutboxItem[]): boolean {
    if (item.kind !== KIND_ARRANGEMENT && item.kind !== KIND_PERSON_NAME) return false;
    const entries = this.#boxes.names.filter((n) => n.kind === item.kind).map((n) => n.name);
    const own = entries.findIndex((e) => bytesEqual(e, item.name));
    if (own < 0) return false; // an item whose entry is gone waits behind nothing
    const at = items.indexOf(item);
    return entries.slice(0, own).some((e) => {
      const i = items.findIndex((x) => bytesEqual(x.name, e));
      return i < 0 || i > at;
    });
  }

  // The pending entries of `kind` built over an own message, in the order they were made: each one's name and the name of the message it is built over, as hex.
  #ownBases(kind: WalkKind): { name: string; over: string }[] {
    const own = toHex(this.#self);
    return this.#boxes.names.flatMap((n) => {
      const read =
        n.kind !== kind
          ? undefined
          : kind === KIND_ARRANGEMENT
            ? readArrangement(n.content)
            : readPersonProfile(n.content);
      const base = read?.ok ? read.value.base : null;
      return base?.sender === own ? [{ name: toHex(n.name), over: base.name }] : [];
    });
  }

  /**
   * Sections design 3.2, person profile design 3.2, after a walk at rest (`#readBack` runs before it and cannot judge): an own message of `kind` read back in this run is judged once, and one that took no
   * part at its turn raises `notApplied`, unless a first copy placed before it, or it itself, waits for its key (the `behind` line stays). With no first copy of the kind
   * waiting, every pending entry built over an own message that took no part is dropped, read back in this run or not, and raises it too.
   */
  #judge(kind: WalkKind, steps: WalkStep[]): void {
    const waiting = steps.some((x) => x.status === "passed");
    const bases = this.#ownBases(kind);
    steps.forEach((step, at) => {
      if (!bytesEqual(step.sender, this.#self)) return;
      const key = idKey(step.name);
      if (step.status === "none" && !waiting && bases.length && this.#dropDoomed(step.name, bases))
        this.#notApplied[kind] = true;
      if (!this.#ownRead.has(key) || this.#judged.has(key)) return;
      if (steps.slice(0, at + 1).some((x) => x.status === "passed")) return;
      this.#judged.add(key);
      if (step.status === "none") this.#notApplied[kind] = true;
    });
  }

  // The pending entries built over `name`, directly or through other pending entries, can never stand: they go, with their item unless it is built (a built item goes out and takes no part where it lands). How many went.
  #dropDoomed(name: Bytes, bases: { name: string; over: string }[]): number {
    const doomed = new Set([toHex(name)]);
    // In the order they were made, each entry is built over an earlier one: one pass finds the chain.
    for (const b of bases) if (doomed.has(b.over)) doomed.add(b.name);
    doomed.delete(toHex(name));
    if (!doomed.size) return 0; // nothing to drop: no write, or every call would ask for one
    const gone = (n: { name: Bytes }) => doomed.has(toHex(n.name));
    const space = this.#link.reading.space();
    if (space)
      this.#put(
        space,
        this.#boxes.items(space).filter((i) => !gone(i) || i.built),
      );
    this.#boxes.names = this.#boxes.names.filter((n) => !gone(n));
    this.#dirty = true;
    return doomed.size;
  }

  // Once per call, the shown tree and its two flags when any differs from the last told (sections design 4.1). While a rewind's pass has not reached rest, `current` alone is told: the tree stands until the pass has read it again.
  #arrangementEffect(walk: ArrangementWalk): AppEffect[] {
    const behind = this.#behind(walk.steps);
    const current = this.#current(walk.steps);
    const shown = this.#shownArrangement(walk);
    const now: ArrangementShown = this.#rechecking
      ? { ...this.#arrangementTold, current }
      : {
          sections: shown
            ? shown.sections.map(({ id, name, channels, parent }) => ({
                id,
                name,
                channels: [...channels],
                parent,
              }))
            : null,
          panels: shown ? panelsOf(shown) : null,
          current,
          behind,
          notApplied: this.#notApplied[KIND_ARRANGEMENT],
        };
    if (JSON.stringify(now) === JSON.stringify(this.#arrangementTold)) return [];
    this.#arrangementTold = now;
    return [{ do: "arrangement", ...now }];
  }

  // Once per call, whether a Save can go and what is pending, when any differs from the last told (person profile design 4.1). While a rewind's pass has not reached rest, `current` alone is told, as for the arrangement.
  #profileWriteEffect(walk: PersonWalk): AppEffect[] {
    const current = this.#current(walk.steps);
    const pending = this.#pendingProfile(walk);
    const now: ProfileWrite = this.#rechecking
      ? { ...(this.#profileWriteTold ?? NO_PROFILE_WRITE), current }
      : {
          current,
          behind: this.#behind(walk.steps),
          base: !!(pending ?? walk.standing),
          pending: pending ? { name: pending.name, icon: pending.icon } : null,
          notApplied: this.#notApplied[KIND_PERSON_NAME],
        };
    const had = this.#profileWriteTold;
    const same =
      had !== null &&
      now.current === had.current &&
      now.behind === had.behind &&
      now.base === had.base &&
      now.notApplied === had.notApplied &&
      now.pending?.name === had.pending?.name &&
      !now.pending === !had.pending &&
      sameIcon(now.pending?.icon, had.pending?.icon);
    if (same) return [];
    this.#profileWriteTold = now;
    return [{ do: "profile-write", ...now }];
  }

  /**
   * An act of the person on the sections (sidebar sections design 3): built whole from the arrangement this device shows and stored as one
   * pending kind 17 entry under a fresh message name, as `setName` stores a name. An entry not yet signed is replaced; one signed stays and goes first.
   */
  arrange(act: ArrangeAct, now: number): ArrangeAnswer {
    const r = this.#link.reading;
    if (this.#failed || !this.#current(this.#walk().steps)) return "not-ready";
    const held = new Set(
      r
        .channels()
        .filter((c) => !r.channel(c)?.space)
        .map(toHex),
    );
    const shown = this.#shownArrangement() ?? {
      base: null,
      sections: [],
      carried: Object.create(null),
    };
    const made = applyAct(shown, act, held, () => toHex(this.#platform.random(16)));
    if (typeof made === "string") return made;
    const space = r.space();
    const entries = this.#boxes.names.filter((n) => n.kind === KIND_ARRANGEMENT);
    const signed = (n: PendingName) =>
      !!space && this.#boxes.items(space).some((i) => bytesEqual(i.name, n.name) && i.built);
    const unsigned = entries.filter((n) => !signed(n));
    const kept = entries.filter(signed).at(-1);
    const standing = this.#walk().standing;
    // The base: the earliest unsigned entry's (each later one is built over an earlier one never sent), else the signed entry that stays, else the standing tree's.
    const over = unsigned[0] && readArrangement(unsigned[0].content);
    const id = (x: { sender: Bytes; name: Bytes }) => ({
      sender: toHex(x.sender),
      name: toHex(x.name),
    });
    made.base = over?.ok
      ? over.value.base
      : kept
        ? id({ sender: this.#self, name: kept.name })
        : standing
          ? id(standing)
          : null;
    let content: string;
    try {
      content = encodeArrangement(made);
    } catch {
      return "bad-input"; // the name or a limit
    }
    const name = this.#platform.random(16);
    const gone = new Set(unsigned.map((n) => idKey(n.name)));
    if (space)
      this.#put(
        space,
        this.#boxes.items(space).filter((i) => !gone.has(idKey(i.name))),
      );
    this.#boxes.names = [
      ...this.#boxes.names.filter((n) => !gone.has(idKey(n.name))),
      { kind: KIND_ARRANGEMENT, name, content, setup: false },
    ];
    this.#dirty = true;
    // Until the next change of the sections (sections design 3.2): the person never sees the `panels` act, so it leaves the line as it is.
    if (act.type !== "panels") this.#notApplied[KIND_ARRANGEMENT] = false;
    return { answer: "queued", name, effects: this.#view([], now) };
  }

  /**
   * The person's change to their profile (person profile design 3): the fields of `patch` (`name`, `icon`, or both) over the profile this device shows, the
   * fields it does not know carried, built whole and stored as one pending kind 15 entry under a fresh message name, as `setName` stores a name. An entry not yet
   * signed is replaced, a setup one included; one signed stays and goes first. Nothing is stored for an answer but `queued`.
   */
  setProfile(patch: { name?: string; icon?: Bytes | null }, now: number): ProfileAnswer {
    const people = this.#personWalk();
    if (this.#failed || !this.#current(people.steps)) return "not-ready";
    if (typeof patch !== "object" || patch === null) return "bad-input";
    const has = (k: "name" | "icon") => Object.hasOwn(patch, k);
    const over = this.#pendingProfile(people) ?? people.standing?.value;
    const name = has("name") ? patch.name : over?.name;
    const icon = has("icon") ? patch.icon : (over?.icon ?? null);
    // No name to start from: a profile needs one, so `setProfile` itself refuses it, not the pane alone.
    if (name === undefined || (has("name") && !checkPersonName(this.#platform, name)))
      return "bad-input";
    if (icon === undefined || (icon !== null && !(isBytes(icon) && readableIcon(icon))))
      return "bad-input";
    const made: PersonProfile = {
      base: null,
      name,
      icon,
      rest: over?.rest ?? Object.create(null),
    };
    const space = this.#link.reading.space();
    const entries = this.#boxes.names.filter((n) => n.kind === KIND_PERSON_NAME);
    const signed = (n: PendingName) =>
      !!space && this.#boxes.items(space).some((i) => bytesEqual(i.name, n.name) && i.built);
    const unsigned = entries.filter((n) => !signed(n));
    const kept = entries.filter(signed).at(-1);
    const standing = people.standing;
    // The base: what the shown profile is (this device's pending entry, else the standing profile, else a pending setup name), by identity; an unsigned entry it replaces
    // passes its own base, the earliest one's. A pending setup entry is the shown profile only while no profile stands.
    const id = (x: { sender: Bytes; name: Bytes }) => ({
      sender: toHex(x.sender),
      name: toHex(x.name),
    });
    const pends = entries.some((n) => !n.setup) || (!standing && entries.length > 0);
    made.base = pends
      ? unsigned[0]
        ? baseOf(KIND_PERSON_NAME, unsigned[0].content)
        : kept
          ? id({ sender: this.#self, name: kept.name })
          : null
      : standing
        ? id(standing)
        : null;
    let content: string;
    try {
      content = encodePersonProfile(made);
    } catch {
      return "bad-input"; // the name or the picture, or a limit
    }
    const entry = this.#platform.random(16);
    const gone = new Set(unsigned.map((n) => idKey(n.name)));
    if (space)
      this.#put(
        space,
        this.#boxes.items(space).filter((i) => !gone.has(idKey(i.name))),
      );
    this.#boxes.names = [
      ...this.#boxes.names.filter((n) => !gone.has(idKey(n.name))),
      { kind: KIND_PERSON_NAME, name: entry, content, setup: false },
    ];
    this.#dirty = true;
    this.#notApplied[KIND_PERSON_NAME] = false; // until the next change (person profile design 3.2)
    return { answer: "queued", name: entry, effects: this.#view([], now) };
  }

  /**
   * At a rest, the pending names are queued as the model's `writeNames` says: a setup name the sequence has since overtaken is
   * dropped, the device's own name is taken when the space holds none, and each name goes once per connection, none after the relay refused one.
   */
  #writeNames(): void {
    const r = this.#link.reading;
    const space = r.space();
    const home = space && r.channel(space);
    const open = !!home?.key && !!home.epochs.at(-1); // the space's first epoch, whose key this device holds
    const boxes = this.#boxes;
    for (const n of boxes.names.filter((x) => x.setup)) {
      if (!space || !this.#names.personNamedOtherwise(space, n.name)) continue;
      boxes.names = boxes.names.filter((x) => x !== n);
      this.#put(
        space,
        boxes.items(space).filter((i) => !bytesEqual(i.name, n.name)),
      );
    }
    const first = this.#first();
    const own = first ? this.#ownName : (this.#typedName ?? this.#ownName);
    if (
      !this.#nameRefused &&
      own !== undefined &&
      !boxes.names.some((n) => n.kind === KIND_DEVICE_NAME) &&
      !(space && this.#names.hasDevice(space, this.#self)) &&
      readName(KIND_DEVICE_NAME, JSON.stringify({ name: own })).ok
    ) {
      // Kept at the first rest, before the space's epoch is open: a typed name is gone from the pairing's reach after a join, and a restart must still send it.
      boxes.names.push({
        kind: KIND_DEVICE_NAME,
        name: this.#platform.random(16),
        content: encodeName(KIND_DEVICE_NAME, own),
        setup: false,
      });
      this.#dirty = true;
    }
    // The person's own name, typed at the first device's setup: written only while the sequence names the person nowhere (4.2).
    if (
      !this.#nameRefused &&
      first &&
      this.#typedName !== undefined &&
      !boxes.names.some((n) => n.kind === KIND_PERSON_NAME) &&
      !(space && this.#names.hasPerson(space)) &&
      checkPersonName(this.#platform, this.#typedName)
    ) {
      boxes.names.push({
        kind: KIND_PERSON_NAME,
        name: this.#platform.random(16),
        // Over no base, so it stands only while no profile does (person profile design 3.2).
        content: encodePersonProfile({ base: null, name: this.#typedName, icon: null, rest: {} }),
        setup: true,
      });
      this.#dirty = true;
    }
    for (const n of boxes.names) {
      const channel = n.kind === KIND_CHANNEL_NAME ? n.channel : open ? space : undefined;
      const key = idKey(n.name);
      if (!channel || !r.channel(channel) || boxes.faulted(channel) || this.#nameWritten.has(key))
        continue;
      if (n.kind === KIND_ARRANGEMENT ? this.#arrangementRefused : this.#nameRefused) continue;
      if (boxes.items(channel).some((i) => bytesEqual(i.name, n.name))) continue;
      const queued = queue(this.#platform, boxes.items(channel), {
        kind: n.kind,
        content: n.content,
        name: n.name,
      });
      if (!queued.ok) continue;
      this.#nameWritten.add(key);
      if (n.kind === KIND_ARRANGEMENT || n.kind === KIND_PERSON_NAME) {
        // In the order the entries were made: before an item of a later entry of its kind (sections design 3.2, person profile design 3.2).
        const entries = boxes.names.filter((x) => x.kind === n.kind);
        const rank = (name: Bytes) => entries.findIndex((x) => bytesEqual(x.name, name));
        const later = queued.value.findIndex(
          (i) => i.kind === n.kind && rank(i.name) > rank(n.name),
        );
        if (later >= 0) queued.value.splice(later, 0, queued.value.pop() as OutboxItem);
      }
      this.#put(channel, queued.value);
    }
  }

  // The write of the app outbox when it changed, at the end of a list that holds no `persist`; none while one is held or after one failed,
  // nor while a name it dropped is not stored: a stop between the two would lose what names it (stub headers design 2.5).
  #own(): AppEffect[] {
    if (!this.#dirty || this.#writing || this.#failed || this.#fedUnstored()) return [];
    this.#dirty = false;
    this.#writing = this.#boxes.snapshot();
    return [{ do: "write", outbox: this.#writing }];
  }

  // The channels whose put is in flight are told again, for the bar under their message: all of them when the connection ended (the share went back), else those with a chunk written.
  #progressChanged(all: boolean): void {
    for (const [k, p] of this.#putting)
      if (all || (this.#link.putWritten(p.request) ?? 0) > 0) this.#changed.set(k, p.channel);
  }

  // `size` and `sent` of a waiting item with files: the files the relay accepted, and the put in flight up to one byte short, so a full bar means every blob was accepted.
  #progress(k: string, item: OutboxItem): { size: number; sent: number } | undefined {
    if (!item.files.length) return undefined;
    const p = this.#putting.get(k);
    const own = p && p.name === idKey(item.name) ? p : undefined;
    let [size, sent] = [0, 0];
    for (const f of item.files) {
      size += f.blob.length;
      if (f.put) sent += f.blob.length;
      else if (own?.file === idKey(f.id))
        sent += Math.min(this.#link.putWritten(own.request) ?? 0, f.blob.length - 1);
    }
    return { size, sent };
  }

  // The items of each channel that changed in this call, and the ones dropped as not delivered, once.
  #outboxTold(): AppEffect[] {
    const fx = [...this.#changed].map(([k, channel]): AppEffect => {
      const done = this.#accepted.get(k);
      const state = (i: OutboxItem): OutboxView["state"] =>
        done?.has(idKey(i.name)) ? "sent" : "waiting";
      // A deletion is no message: no screen draws it as one.
      const items = this.#boxes
        .items(channel)
        .filter((i) => i.kind !== KIND_DELETION)
        .map((i) => {
          const s = state(i);
          return { ...view(i), state: s, ...(s === "waiting" && this.#progress(k, i)) };
        });
      const refused = (this.#refused.get(k) ?? [])
        .filter((i) => i.kind !== KIND_DELETION)
        .map((i) => ({
          ...view(i),
          state: "refused" as const,
        }));
      return { do: "outbox", channel, items: [...items, ...refused] };
    });
    this.#changed.clear();
    this.#refused.clear();
    return fx;
  }

  /**
   * The outbox's work at a rest and after each answer (new channel design 3): entry 0 of the channel being
   * created, submitted as the same bytes until it is read back, and for each channel its items in order, one in
   * flight, each built once in the open epoch whose key this device holds and submitted only after a write
   * holds the built bytes (SD 5.9). Nothing while a change is not written, the store has a write unanswered or one failed.
   */
  #flush(now: number): AppEffect[] {
    const r = this.#link.reading;
    // Nothing before `loaded`: the read-backs of the start set come first, so that a store gone back sends no copy it could have read back (4.3 point 3).
    if (!this.#loaded || !r.sendable || this.#dirty || this.#writing || this.#failed) return [];
    this.#writeNames();
    if (this.#dirty) return [];
    const sent: Effect[] = [];
    this.#creation(sent, now, "pending");
    this.#creation(sent, now, "space");
    for (const channel of this.#boxes.channels()) this.#step(channel, sent, now);
    return sent.flatMap((fx) => this.#reduce(fx));
  }

  // Entry 0 of the channel being created (`pending`) or of the person's space (`space`), submitted as the same bytes until it is read back.
  #creation(sent: Effect[], now: number, slot: "pending" | "space"): void {
    const held = this.#boxes[slot];
    if (!held) return;
    const mine = this.#entries[slot];
    const channel = signedId(this.#platform, held.signed);
    if (this.#link.reading.channel(channel)) {
      // Entry 0 is not a delivery: its being read is what says it was placed. The keeper owes the first epoch.
      this.#boxes[slot] = null;
      if (slot === "pending") this.#notes.push({ do: "creating", channel: null });
      this.#dirty = this.#owed = true;
      mine.state = undefined;
      return;
    }
    if (mine.state) return;
    const send = this.#sendKept(() => this.#link.submit(2, held.signed, held.sig, now));
    if (!send || send === "busy") return;
    mine.state = "flying";
    mine.request = send.request;
    this.#asked.set(send.request, (code) => {
      if (mine.request !== send.request) return; // sent under an earlier incarnation: its answer is not this entry's
      if (code !== 1 && code !== 2 && code !== 5) {
        if (mine.state === "flying") mine.state = "tried"; // 0, or none: owed again at the next rest
        return;
      }
      this.#boxes[slot] = null;
      this.#dirty = true; // a creation with no outbox (the space's) changes nothing else
      mine.state = undefined;
      // The space is no sheet's channel and has no outbox: a second device that placed it first answers this one 2 and the next read finds it
      // (design 3). Any other refusal, 1 or 5, is dropped as well and holds `#spaceAsked` for the run, with no fault and no owner line (2.6):
      // 1 cannot meet an active device's correct entry on an updated relay, 5 (a removed device) ends at the next prove-active, and a retry
      // at every rest would loop. The app has no log channel.
      if (slot === "space") return;
      // Refused (a random id cannot be taken, so 2 is the relay's own verdict, treated as 1): the channel never was, and its outbox goes with it.
      this.#boxes.names = this.#boxes.names.filter(
        (n) => !n.channel || !bytesEqual(n.channel, channel),
      ); // its name goes with it (invariant 3)
      this.#notes.push({ do: "creating", channel: null });
      for (const item of this.#boxes.items(channel)) this.#drop(channel, item); // told as refused
      this.#notes.push({ do: "channel-refused", channel, code });
    });
    sent.push(...send.effects);
  }

  // One item of `channel`: built, or submitted when a write holds its bytes; the next follows its answer.
  #step(channel: Bytes, sent: Effect[], now: number): void {
    const [r, k] = [this.#link.reading, idKey(channel)];
    const view = r.channel(channel);
    if (
      !view ||
      this.#spare(channel) ||
      this.#flying.has(k) ||
      this.#stuck.has(k) ||
      this.#boxes.faulted(channel)
    )
      return;
    const done = this.#accepted.get(k);
    // A deletion needs no epoch, key or build (design 3.1): the next one goes before any message.
    const deletion = this.#boxes
      .items(channel)
      .find((i) => i.kind === KIND_DELETION && !done?.has(idKey(i.name)));
    if (deletion) {
      this.#submit(channel, deletion, sent, now);
      return;
    }
    const last = view.epochs.at(-1);
    const incarnation = this.#incarnation;
    if (!last || !incarnation) return;
    // An epoch owed, or the one that answered 3 or 4 still the current one: the keeper's, the next rest's.
    if (
      startOf(r, channel, this.#clocks.get(k), now, this.#rolling(channel)) ||
      this.#late.get(k) === idKey(last.id)
    )
      return;
    // A name is held in place while the relay refused one on this connection (names design 2.2).
    const held = (i: OutboxItem) =>
      i.kind === KIND_ARRANGEMENT
        ? this.#arrangementRefused
        : this.#nameRefused && i.kind >= KIND_CHANNEL_NAME && i.kind <= KIND_DEVICE_NAME;
    const items = this.#boxes.items(channel);
    const item = items.find(
      (i) => !done?.has(idKey(i.name)) && !held(i) && !this.#entryAhead(i, items),
    );
    if (!item) return;
    // The blobs go before the message, one in flight; an item built before the relay lost a blob puts it again (SD 5.12 point 3).
    const unput = toPut(item)[0];
    if (unput) {
      this.#putBlob(channel, item, unput, sent, now);
      return;
    }
    if (!item.built) {
      const at = {
        channel,
        epoch: last.id,
        epochKey: view.key as Bytes,
        sender: this.#self,
        incarnation,
      };
      const made = build(this.#platform, this.#run, item, at, SIGN);
      if (!made.ok) return; // no key to sign with: nothing is sent
      if (made.value === "rollover") {
        this.#rolled.set(k, idKey(last.id));
        this.#owed = true;
        return;
      }
      const next = made.value;
      this.#put(
        channel,
        this.#boxes.items(channel).map((i) => (bytesEqual(i.name, item.name) ? next : i)),
      );
      return; // written before it is submitted
    }
    this.#submit(channel, item, sent, now);
  }

  // A blob of `item` put, one in flight; the message follows once every blob is accepted.
  #putBlob(
    channel: Bytes,
    item: OutboxItem,
    file: OutboxItem["files"][number],
    sent: Effect[],
    now: number,
  ): void {
    const put = this.#link.putBlob(file.id, file.blob, now);
    if (typeof put === "string") return; // `busy`: the link is final
    const k = idKey(channel);
    this.#flying.set(k, put.request);
    this.#putting.set(k, {
      channel,
      request: put.request,
      name: idKey(item.name),
      file: idKey(file.id),
    });
    this.#asked.set(put.request, (code) => {
      if (this.#flying.get(k) !== put.request) return; // sent under an earlier incarnation
      this.#flying.delete(k);
      this.#putting.delete(k);
      const held = this.#boxes.items(channel).find((i) => bytesEqual(i.name, item.name));
      if (!held) return; // dropped meanwhile
      if (code === "unanswered")
        this.#stuck.add(k); // put again at the next rest
      else if (code === 0) {
        // The mark lives in memory with the item, which is never written: no write follows (D1). The bar is told.
        this.#boxes.set(
          channel,
          this.#boxes.items(channel).map((i) => (i === held ? putAccepted(held, file.id) : i)),
        );
        this.#changed.set(k, channel);
      } else this.#drop(channel, held); // too large (8) or refused: not delivered
    });
    sent.push(...put.effects);
  }

  // A built item of `channel` submitted as the same bytes, one in flight.
  #submit(channel: Bytes, item: OutboxItem, sent: Effect[], now: number): void {
    const k = idKey(channel);
    const { signed, signature } = item.built as NonNullable<OutboxItem["built"]>;
    const kind = item.kind === KIND_DELETION ? 6 : 4;
    const send = this.#sendKept(() => this.#link.submit(kind, signed, signature, now));
    if (send === "busy") return;
    if (!send) {
      this.#drop(channel, item); // a frame past the limit: not deliverable, whatever the relay would say
      return;
    }
    this.#flying.set(k, send.request);
    this.#asked.set(send.request, (code) => this.#answered(channel, item, send.request, code));
    sent.push(...send.effects);
  }

  // The relay's result for an item: kept until read back, built again in the next epoch, dropped, or a fault.
  #answered(channel: Bytes, item: OutboxItem, request: number, code: number | "unanswered"): void {
    const k = idKey(channel);
    if (this.#flying.get(k) !== request) return; // sent under an earlier incarnation: nothing waits for it
    this.#flying.delete(k);
    this.#putting.delete(k);
    const held = this.#boxes.items(channel).find((i) => bytesEqual(i.name, item.name));
    if (!held) return; // read back meanwhile
    if (code === "unanswered") {
      this.#stuck.add(k); // sent again at the next rest
      return;
    }
    const r = this.#link.reading;
    const epoch = r.channel(channel)?.epochs.at(-1);
    // A deletion is checked against the logs as read when it is built. The relay answers 1 to one it finds invalid: if this device finds it valid still, the channel stops as for a refused message; if not, it is not delivered. A code that cannot change (2, 5, 8, 9) drops it; 12 (its channel is deleted) and any other leave it until a deletion read covers it, sent again at the next rest.
    if (held.kind === KIND_DELETION && code !== 0) {
      if (code === 1 || [2, 5, 8, 9].includes(code)) {
        const { signed, signature } = held.built as NonNullable<OutboxItem["built"]>;
        const world = r.deletionWorld(channel);
        const valid = world && checkDeletion(this.#platform, world, signed, signature).ok;
        this.#put(
          channel,
          this.#boxes.items(channel).filter((i) => i !== held),
        );
        if (code === 1 && valid) {
          this.#boxes.fault(channel);
          this.#dirty = true;
          this.#notes.push({ do: "channel-fault", channel });
        }
      } else this.#stuck.add(k);
      return;
    }
    if (code === 0) {
      this.#accepted.set(k, (this.#accepted.get(k) ?? new Set<string>()).add(idKey(item.name)));
      this.#changed.set(k, channel);
    } else if (code === 3 || code === 4) {
      const built = decodeMessage((held.built as NonNullable<OutboxItem["built"]>).signed);
      if (built.ok) this.#late.set(k, idKey(built.value.header.epoch)); // the epoch it was built in, not the current one
      this.#put(
        channel,
        this.#boxes.items(channel).map((i) => (i === held ? rebuild(held) : i)),
      );
    } else if (code === 5 || code === 8 || (code === 9 && held.files.length))
      this.#drop(channel, held); // 9: a blob the sequence no longer wants (SD 5.12 point 3)
    else if (code === 7 && held.files.length && !this.#reput.has(idKey(held.name))) {
      // The relay dropped an unnamed blob: put again, then the same bytes go (SD 5.12 point 3).
      this.#reput.add(idKey(held.name));
      this.#boxes.set(
        channel,
        this.#boxes.items(channel).map((i) => (i === held ? putAgain(held) : i)),
      );
      this.#changed.set(k, channel); // the bar goes back to 0
    } else if (code === 12) {
      // Answered deleted. The reading may hold a deletion the outbox has not applied yet (read in the same chunk, or a chain a `got` completed): what the closure that decides what is hidden covers leaves first, fed and silent, as at a deletion read (3.6 point 3).
      const all = this.#boxes.items(channel);
      const { kept } = dropCovered(this.#link.reading.deleted, channel, this.#self, all);
      if (kept.length !== all.length) this.#put(channel, kept);
      const items = this.#boxes.items(channel);
      const still = items.find((i) => bytesEqual(i.name, item.name));
      if (still && this.#judgeCovers(channel, still)) {
        // Only the judge closure covers it (3.6 point 2): its chain to a deleted message runs through tombstones or stubs, the relay's word. It leaves as not delivered, told once, and the channel goes on. The items of the outbox that name it leave with it: nothing is fed, since the relay's answer decides nothing the device hides, so a start would not find their chain.
        const chained = chainedTo(items, this.#self, still);
        const gone = items.filter((i) => i === still || chained.includes(i));
        this.#refused.set(k, [...(this.#refused.get(k) ?? []), ...gone]);
        this.#put(
          channel,
          items.filter((i) => !gone.includes(i)),
        );
      } else if (still) this.#stuck.add(k); // sent again at the next rest, until a deletion read covers it
    } else if (code !== 1)
      this.#stuck.add(k); // a result no rule here handles: the next rest asks again
    else {
      const { signed, signature } = held.built as NonNullable<OutboxItem["built"]>;
      const verdict = messageChecker(
        this.#platform,
        epoch ? (r.channel(channel)?.epochs ?? []) : [],
        [r.devices],
        r.channel(channel)?.space === true,
      )(signed, signature);
      // Kind, class, `to` and `re` depend on the draft and its channel alone: a refusal by them is the app's own, not the relay's (SD 4, I3).
      // In the space any refusal drops the item and never stops the channel (design 2.6), and a relay older than the kinds 13 to 16 refuses one anywhere: never a fault (names design 2.2, D-N3 A).
      if (held.kind >= KIND_CHANNEL_NAME && held.kind <= KIND_DEVICE_NAME) this.#nameRefused = true;
      if (held.kind === KIND_ARRANGEMENT) this.#arrangementRefused = true; // a mark of its own (sections design 5)
      if (
        r.channel(channel)?.space ||
        (held.kind >= KIND_PROFILE && held.kind <= KIND_DEVICE_NAME) ||
        (!verdict.ok && ["kind", "class", "to", "re"].includes(verdict.rule))
      )
        this.#drop(channel, held);
      else {
        this.#boxes.fault(channel);
        this.#dirty = true;
        this.#notes.push({ do: "channel-fault", channel });
      }
    }
  }

  // Whether the deletions read cover `item` through the judge closure, which grows over tombstone headers too and feeds nothing the others hold.
  #judgeCovers(channel: Bytes, item: OutboxItem): boolean {
    return this.#link.reading.deleted.covers(
      channel,
      { sender: this.#self, name: item.name, re: item.re },
      item.thread,
      true,
    );
  }

  // An item that will not be delivered leaves the outbox, and the screen is told once.
  #drop(channel: Bytes, item: OutboxItem): void {
    const k = idKey(channel);
    this.#refused.set(k, [...(this.#refused.get(k) ?? []), item]);
    this.#put(
      channel,
      this.#boxes.items(channel).filter((i) => i !== item),
    );
  }

  // A frame past the limit throws before anything is sent: only that is the item's, as in `submit`.
  #sendKept<T>(send: () => T): T | undefined {
    try {
      return send();
    } catch (error) {
      if ((error as Error)?.name === "RangeError") return undefined;
      throw error;
    }
  }

  // Once per call, each bot whose shown profile changed in it.
  #told(): AppEffect[] {
    const fx: AppEffect[] = [];
    for (const [k, bot] of this.#touched) {
      const profile = this.#profiles.of(bot);
      const had = this.#shown.get(k);
      // By content: after a rewind the same profile is read again into a new object.
      if (had ? profile && encodeProfile(had.profile) === encodeProfile(profile) : !profile)
        continue;
      if (profile) this.#shown.set(k, { bot, profile });
      else this.#shown.delete(k);
      fx.push({ do: "profile", bot, profile: profile ?? null });
    }
    this.#touched.clear();
    return fx;
  }

  // Once per call, each bot whose shown usage changed in it (4.8): a usage that no longer reads or names none is `null`. While a rewind's pass has not reached rest, none is told: a pass reads an older usage before the newer one, and the shown value stands until it has read them all.
  #usageTold(): AppEffect[] {
    const fx: AppEffect[] = [];
    if (this.#rechecking) return fx;
    for (const [k, bot] of this.#usageTouched) {
      const usage = this.#usages.of(bot);
      const had = this.#usageShown.get(k);
      // By content: after a rewind the same usage is read again into a new object.
      if (had ? usage && encodeUsage(had.usage) === encodeUsage(usage) : !usage) continue;
      if (usage) this.#usageShown.set(k, { bot, usage });
      else this.#usageShown.delete(k);
      fx.push({ do: "usage", bot, usage: usage ?? null });
    }
    this.#usageTouched.clear();
    return fx;
  }

  // Once per call, the names whose shown value changed in it; 15 and 16 are read from the channel `space()` names alone. Kind 15 is told with its picture, and a change of either counts (person profile design 4.1).
  #namesTold(): AppEffect[] {
    const space = this.#link.reading.space();
    const names: NameShown[] = [];
    for (const [k, t] of this.#nameTouched) {
      const person = space && t.kind === KIND_PERSON_NAME ? this.#names.person(space) : undefined;
      const name =
        t.kind === KIND_CHANNEL_NAME
          ? this.#names.channel(t.target)
          : space &&
            (t.kind === KIND_PERSON_NAME ? person?.name : this.#names.device(space, t.target));
      const icon = person?.icon ?? null;
      const had = this.#nameShown.get(k);
      if (
        (had?.name ?? undefined) === name &&
        (t.kind !== KIND_PERSON_NAME || sameIcon(had?.icon, icon))
      )
        continue;
      if (name === undefined) this.#nameShown.delete(k);
      else this.#nameShown.set(k, { ...t, name, ...(t.kind === KIND_PERSON_NAME && { icon }) });
      names.push({
        kind: t.kind,
        target: t.target,
        name: name ?? null,
        ...(t.kind === KIND_PERSON_NAME && { icon }),
      });
    }
    this.#nameTouched.clear();
    return names.length ? [{ do: "names", names }] : [];
  }

  // At a rest, the devices the log names when it is not the one last told (design 4.2).
  #listing(): AppEffect[] {
    const rested = this.#rested;
    this.#rested = false;
    const log = this.#link.reading.devices;
    const last = log.at(-1);
    if (!rested || !last) return [];
    // The seals and epochs read move who holds what, with no entry of the device log.
    const r = this.#link.reading;
    const held = r.channels().reduce((n, c) => n + (r.channel(c)?.epochs.length ?? 0), 0);
    const at = `${log.length} ${idKey(last.id)} ${r.seals.length} ${held}`;
    if (at === this.#listed) return [];
    this.#listed = at;
    const devices = deviceViews(this.#platform, log, soleHolders(this.#platform, r));
    return [
      {
        do: "devices",
        person: this.#person,
        length: log.length,
        last: last.id,
        entries: log.map((e) => e.id),
        devices,
        self: this.#self,
      },
    ];
  }

  #message(
    message: Message,
    position: number,
    body: MessageBody | undefined,
    again: boolean,
  ): MessageView {
    const h = message.header;
    // Thread fields design 7: the pages have no field name of their own, so a field message's view carries its slot and its sender's kind of device.
    const slot = fieldSlot(this.#platform, h);
    const r = this.#link.reading;
    const epoch = slot && r.channel(h.channel)?.epochs.find((e) => bytesEqual(e.id, h.epoch));
    const kind = epoch ? senderKind(this.#platform, epoch, [r.devices], h.sender) : undefined;
    return {
      do: "message",
      position,
      channel: h.channel,
      sender: h.sender,
      name: h.name,
      epoch: h.epoch,
      time: h.time,
      kind: h.kind,
      to: h.to,
      re: h.re,
      thread: h.thread,
      blobs: h.blobs,
      files: body?.files.map(({ blob, size, type, name }) => ({ blob, size, type, name })),
      text: body?.content,
      again,
      ...(slot && { field: { slot, ...(kind && { senderKind: kind }) } }),
    };
  }
}

/** A thread whose state the link reads: its root, and the messages that are its own (`threadsOf`). */
interface StatedThread {
  root: Reference;
  members: Stub[];
}

/** A fed name as one string, to tell the names stored from the ones not yet stored. */
const fedKey = (f: Fed): string => `${idKey(f.channel)} ${idKey(f.device)} ${idKey(f.name)}`;

/** The ids of the recovery keys a log named, in the order it named them; the last is the current one. */
const recoveryIds = (platform: Platform, log: readonly LoggedEntry[]): Bytes[] =>
  [...foldLog(platform, log).recoveries.values()].map((k) =>
    recoveryKeyId(platform, k.signing, k.receiving),
  );

/** The devices a log names, each with whether it is active, who added it and what removing the others would lose it (`sole`). */
function deviceViews(
  platform: Platform,
  log: readonly LoggedEntry[],
  sole: Map<string, { channel: Bytes; epoch: Bytes }[]>,
): DeviceView[] {
  const { active } = foldLog(platform, log);
  return log.flatMap(({ entry: e }): DeviceView[] => {
    // An entry of the recovery key names its new device too, with no device as the adder.
    const named =
      "newDevice" in e
        ? e.newDevice?.device
        : e.kind === "add" || e.kind === "genesis"
          ? e.device
          : undefined;
    if (!named) return [];
    const id = deviceId(platform, named.signing, named.receiving);
    const addedBy = e.kind === "add" ? e.signer : null;
    const on = active.has(idKey(id));
    const onlyHolder = on ? (sole.get(idKey(id)) ?? []) : [];
    return [
      {
        id,
        kind: named.kind,
        active: on,
        addedBy,
        position: e.seq,
        onlyHolder,
        short: shortForm(platform, named),
      },
    ];
  });
}

const view = ({ name, kind, to, re, thread, content, files }: OutboxItem) => ({
  name,
  kind,
  to,
  re,
  thread,
  content,
  files: files.map((f) => ({ name: f.name, type: f.type })),
});

/** A link for the app, from the platform the host holds. */
export function appLink(platform: Platform, options: AppLinkOptions): AppLink {
  return new AppLink(platform, options);
}
