/**
 * The types of the app's link (`AppLink`, `index.ts`), with the platform's names for the device's two keys and the window of the `get`s. It holds no
 * state. `index.ts` exports each public one again, so what the app calls imports from there.
 */
import type { AppOutbox, OutboxView, PendingRow } from "./app-outbox.ts";
import type { Usage } from "./bot-state.ts";
import type { CopyLink, CopyPort } from "./copy-port.ts";
import type { Fed } from "./deleted.ts";
import type { Deletion } from "./deletion.ts";
import type { SignedEntry } from "./device-builders.ts";
import type { LoggedEntry } from "./device-log.ts";
import type { FieldSlot } from "./fields.ts";
import type { ItemHead } from "./items.ts";
import type { Effect, Link, LinkOptions } from "./link.ts";
import type { RecoveryOutcome } from "./link-types.ts";
import type { Reference } from "./messages.ts";
import type { NotifyToggles } from "./notify-toggles.ts";
import type { Run } from "./outbox.ts";
import type { Bytes } from "./platform.ts";
import type { Profile } from "./profile.ts";
import type { PushRegistration } from "./push.ts";
import type { Out, Stub } from "./reading.ts";
import type { PlatformError } from "./result.ts";

/** The platform's names for the device's two keys: the app's key store holds them under these. */
export const SIGN = "device.sign";
export const RECEIVE = "device.receive";

/**
 * The files of a person's copy on the device (local copy design 5), by name. A throw says that it cannot be done now,
 * and nothing about the file.
 */
export interface CopyDisk {
  /** The names of all its files, what a write that never ended left included. */
  list(): string[];
  /** The bytes of the file; `undefined` when there is none. */
  read(name: string): Bytes | undefined;
  /** The file whole, in place of any other: a failure leaves the one before. */
  write(name: string, bytes: Bytes): void;
  /** No such file is no failure. */
  remove(name: string): void;
  /** Every file, the key's first and on the disk before the rest (design 9): a throw says that not all of them are gone. */
  erase(): void;
}

/** `get`s in flight at once: each is a request with the 30 s patience, and the relay answers them one after another (design 4.2). */
export const GET_WINDOW = 4;

/** A head the relay marked, as the app's store keeps it: the relay's key id is the pinned one, added back on load. */
export interface StoredHead {
  n: number;
  chain: Bytes;
  mark: Bytes;
}

/** What a store gives back at launch (design 3.1): every field as the last confirmed write left it. */
export interface Stored {
  head?: StoredHead | undefined;
  putBack: boolean;
  /** The names covered outside the relay's sequence (deletion design 3.2), given back as they were stored. */
  fed: Fed[];
  incarnation?: Bytes | undefined;
  fault: boolean;
}

/**
 * A store write (design 3.3): `kept` on every write, since `Link` counts it stored after any, with the whole list of `fed` names, which a
 * deletion of a channel shortens; `incarnation` or `fault` when that is what is asked.
 */
export interface AppPersist {
  kept: {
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
export interface MessageView extends ItemHead {
  do: "message";
  position: number;
  channel: Bytes;
  sender: Bytes;
  name: Bytes;
  epoch: Bytes;
  time: number;
  to?: Bytes | undefined;
  re?: Reference | undefined;
  thread?: Reference | undefined;
  blobs: Bytes[];
  files?: FileView[] | undefined;
  text?: string | undefined;
  again: boolean;
  /** A field message's slot, read from its header (thread fields design 7), and the kind of its sender's device at the epoch's heads; absent for any other message. */
  field?: { slot: FieldSlot; senderKind?: "app" | "bot" | undefined } | undefined;
  /** A step drawn from the copy alone, whose changes are on the relay: it is drawn with its title and no state, until it is told again without this (local copy design 7). */
  alone?: true | undefined;
  /** On the first message of a thread: the time of the bot's last change of a step, which the copy does not keep and which moves the time of the last reply (local copy design 4 and 7). */
  stepped?: number | undefined;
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

/** A channel's deletion the relay refused (messages design 10): the channel is there again, and a screen that let it go holds it, with no message or with those told after. */
export interface ChannelBackView {
  do: "channel-back";
  channel: Bytes;
}

export type View =
  MessageView | DeletionView | ChannelBackView | Exclude<Out, { do: "message" | "deletion" }>;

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
  /** The id's first 8 bytes in four groups of four hex digits (design 3.2): the one form the person compares. */
  short: string;
}

/** What this device's push registration and the iPhone's entry are made from (iPhone push design 5.2, 6). */
export interface PushState {
  /** The registration of this device, as read back. */
  registration: PushRegistration | undefined;
  /** The name entry not read back yet that has decided its registration, by its message name. */
  pending: { name: Bytes; registration: PushRegistration | undefined } | undefined;
  /** The relay refused a name on this connection: none goes out until the next. */
  refused: boolean;
  /** The generation of the person's device log, which the note key belongs to (keys design 7). */
  generation: Bytes;
  /** The active bots of the person's device log: their device's name and their profile. */
  bots: { id: Bytes; device: string | undefined; profile: Profile | undefined }[];
  /** The conversation channels, each with its name where one is read. */
  channels: { id: Bytes; name: string | undefined }[];
}

/** Why `addDevice` or `removeDevice` built nothing: the log is not at rest, the proof is not for this person, the log names the device already, or the builder's own refusal. */
export type DeviceActError = "busy" | "proof" | "named" | PlatformError;
export type DeviceAct = { ok: true; value: SignedEntry } | { ok: false; error: DeviceActError };

/** Why `createChannel` made nothing: the device does not read its own log active, a creation is pending, the name is none or one `readName` refuses, or the platform's own refusal. */
export type CreateError = "not-ready" | "busy" | PlatformError;
/** Why `send` queued nothing: the draft is refused (6.4's table, files, a length), the channel is not one the reading holds or is being created (a spare of the space is none), or the store failed. */
export type SendError = "bad-input" | "not-member" | "not-ready";

/** What `arrange` answers: `not-ready` while the device is not current (sections design 3.1), `bad-input` for an act it refuses, `too-many` when the result passes a limit (64 sections, 1,024 channels), `nothing` when an act that fills only what is absent finds nothing to fill, `queued` with the entry's message name and the effects of storing it. */
export type ArrangeAnswer =
  | "not-ready"
  | "bad-input"
  | "too-many"
  | "nothing"
  | { answer: "queued"; name: Bytes; effects: AppEffect[] };

/** A section as a screen draws it: ids in lowercase hex, its channels in order (the ones the device does not hold are the screen's to leave out, sections design 4), and the section it sits in, `null` for top level (nested sections design 2). */
export interface SectionShown {
  id: string;
  name: string;
  channels: string[];
  parent: string | null;
}

/** What the arrangement effect tells (sections design 4.1): the tree shown, the Panels channel it names (files panel design 4, `null` for none), `askBeside` (#682, true until one is read), `notify` (push design 6, absent while it holds no toggle), `current` (3.1) and `behind` (3.1's condition 2 failing). */
export interface ArrangementShown {
  sections: SectionShown[] | null;
  panels: string | null;
  askBeside: boolean;
  notify?: NotifyToggles;
  current: boolean;
  behind: boolean;
}

/** The name a device now shows for a channel, the person (`target` the person) or a device, by the row of its name, or `null` when it shows none. For a person `icon` is the profile's picture, `null` for none (person profile design 4.1). */
export interface NameShown {
  row: Exclude<PendingRow, "sidebar">;
  target: Bytes;
  name: string | null;
  icon?: Bytes | null;
}

/** What `setProfile` answers: `not-ready` while the device is not current (person profile design 3.1), `bad-input` for a field it refuses, no name to start from, or a content that does not encode, `queued` with the entry's message name and the effects of storing it. */
export type ProfileAnswer =
  "not-ready" | "bad-input" | { answer: "queued"; name: Bytes; effects: AppEffect[] };

/** What the `profile-write` effect tells (person profile design 4.1): `current` and `behind` (3.1), whether there is a profile to change (`base`) and this device's `pending` entry (a setup one only while no profile stands). */
export interface ProfileWrite {
  current: boolean;
  behind: boolean;
  base: boolean;
  pending: { name: string; icon: Bytes | null } | null;
}

/**
 * `Link`'s effects with `deliver` reduced to a `View` and `persist` to what the store writes, the shown profile of a bot when it changes (design 5), and `names` the names a device shows when one changes (names design 3).
 * Of the app's own outbox (new channel design 3): `write` ends its list as `persist` does, never in one with it, and the driver answers it with
 * `written`; `store-failed` after a failed write; `outbox` the items of a channel that changed; `channel-refused` a new channel the relay refused; `channels-unreadable` the channels whose analysis threw (unreadable-channel design); `creating` the channel being created (at `start` for a stored one, which carries its stored `name`, and at `createChannel`), or `channel: null` once none is pending (read back or refused).
 */
export type AppEffect =
  | Exclude<Effect, { do: "deliver" | "persist" | "recovery" }>
  | { do: "deliver"; out: View }
  | { do: "persist"; what: AppPersist }
  | { do: "write"; outbox: AppOutbox }
  | { do: "store-failed" }
  /** The key store did not answer for a key a rest needed: the work is asked again, and the host logs a word. */
  | { do: "key-store-failed" }
  /**
   * The start set is answered and the rest duties have run (design 4.3 point 5): what the screens show at the start is complete. A start from
   * the copy tells it at once, and again where its first pass ends, ahead of what that brings (local copy design 6).
   */
  /** `heads` is each channel's newest header, by its hex id, now; `passed`, where the pass that led here ended. */
  | { do: "loaded"; heads: ReadonlyMap<string, number>; passed: ReadonlyMap<string, number> }
  /**
   * The start set is answered, each ask of it granted or refused, after the `loaded` of every start: what a start from the copy lacked and the
   * relay gives is on the screens, and what the link says of this device is the relay's word from here (`AppLink.pushState`).
   */
  | { do: "settled" }
  /** What the screens do not have yet (whole-threads design 4): `all` until the start has ended, and the channels in which a message waits for the rest of its thread. Told when it changes. */
  | { do: "coming"; all: boolean; channels: readonly Bytes[] }
  // Every thread's state is read and every thread not `done` is on the screens: once after `loaded`, unless the relay refused one of the asks. A start from the copy tells it there too, when the copy has them all.
  | { do: "states" }
  /** A page `page` asked by `AppLink.page` is answered, after its messages: `done` when nothing older is left to ask in that channel (or, with `root`, thread). */
  | { do: "page"; page: number; channel: Bytes; root?: Reference; open?: true; done: boolean }
  | FoundEffect
  | { do: "outbox"; channel: Bytes; items: OutboxView[] }
  | { do: "channel-refused"; channel: Bytes; code: number }
  /** The relay's answer to a name message of this device, or that none will come: what `push:leave` waits on (iPhone push design 11.1). */
  | { do: "device-name-answered"; name: Bytes; code: number | "unanswered" }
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

/** The device and the relay it is paired with: the public keys of the device's own keys, the pinned id of the relay's key, and what the store holds. */
export interface AppLinkOptions {
  relay: Bytes;
  person: Bytes;
  signing: Bytes;
  receiving: Bytes;
  stored?: Stored;
  constants?: LinkOptions["constants"];
  /** The app's version, said before each proof (messages design 11): see `LinkOptions.version`. */
  version?: LinkOptions["version"];
  /** The first device's entry 0 and the relay's enrolment secret (device pairing design 3.5): see `LinkOptions.enrol`; a value that cannot be framed throws a `RangeError`. */
  enrol?: LinkOptions["enrol"];
  /** The app outbox as the last confirmed write left it (new channel design 4). */
  outbox?: AppOutbox;
  /** Makes the device's copy, which a start goes on from and a thread is given from before the relay is asked for it (local copy design 6 and 7); with none, all is read again and every thread is asked. */
  copy?: (of: CopyLink) => CopyPort;
  /** The name this Mac knows for itself, its computer name (names design 4.3): this device's name when it is the first device, or no `typedName` was given, and the space holds none of its own. */
  ownName?: string;
  /** The name typed at this device's setup or join (names design 4.2, 4.3): the person's name on the person's first device, this device's name on any other. */
  typedName?: string;
  /** A phone's note key now (keys design 7), taken as the message of its push registration is built: nothing stored holds it. */
  noteKey?: (() => Bytes | undefined) | undefined;
  /** The run the messages are built under, made here when absent (crypto.md 1): a test passes one at its counter limit. */
  run?: Run;
}

/** Messages held unopened in an epoch: the count and the range of their plausible times (`AppLink.epochs`). */
export interface Unopened {
  count: number;
  first?: number;
  last?: number;
}

/** Where a search looks: everywhere with neither field, one channel, or the thread rooted at `root` in `channel`. */
export interface SearchScope {
  channel?: Bytes;
  root?: Reference;
}

/** What a run keeps: messages of the devices `from` (none named, of any) and of header time `since` or later. */
export interface SearchFilters {
  from?: readonly Uint8Array[];
  since?: number;
}

/** What a run of the search looks for (local copy design 8), and whether its next batch may be `older`, of the threads the relay alone gives. */
export interface SearchAsk extends SearchFilters {
  scope: SearchScope;
  older: boolean;
}

/**
 * What a search tells of its run as a batch ends. `views` are the texts to look in, each with its body: a thread's title only when it is the
 * newest by the bot its root names. The rest is of the whole run so far: how many items of its threads were `searched` of how many, how
 * many messages could not be (no key, a body that does not open, a thread the relay refused), how many channels could not be read, and where
 * the next batch is; with none the run is at its end.
 */
export interface FoundEffect {
  do: "found";
  run: number;
  views: MessageView[];
  searched: number;
  total: number;
  unsearched: number;
  unreadable: number;
  left?: "copy" | "older";
}

/** What `AppLink.searchOpen` answers: `not-ready` before `loaded`, `bad-input` for a scope no search takes, `busy` while the run's last batch is not over. */
export type SearchAnswer = "not-ready" | "bad-input" | "busy" | { effects: AppEffect[] };

/** What `AppLink.page` answers: `not-ready` before `loaded`, `busy` while a page of that channel or thread is in flight, `bad-input` for a channel not read, the space, or a root the channel holds none of. */
export type PageAnswer =
  "not-ready" | "busy" | "bad-input" | { page: number; effects: AppEffect[] };

/** What `AppLink` hands to more than one of its parts; each part's interface picks what it uses. */
export interface PartHost {
  /** An effect told at the end of the call. */
  note(effect: AppEffect): void;
  /** What the answer of `request` undoes. */
  onAnswer(request: number, undo: (code: number | "unanswered") => void): void;
  get: Link["get"];
  /** `Link.submit`: `undefined` for a frame past the limit. */
  submit(...a: Parameters<Link["submit"]>): ReturnType<Link["submit"]> | undefined;
  /** Runs one channel's analysis of its stubs: a throw puts the channel out of reach (`readable`) and answers `neutral`. */
  guard<T>(channel: Bytes, neutral: T, work: () => T): T;
  /** The headers held of `channel` (`Reading.stubsOf`), in position order. */
  heads(channel: Bytes): readonly Stub[];
  /** Whether `channel` is still read: the guard gave up on no analysis of it. */
  readable(channel: Bytes): boolean;
}
