/**
 * The app's entry to the package (step 6.3 design, 6.4; app data design, 3.3 to 5): what the app calls, and the
 * entry of the joined script, which only tests run.
 * It holds one `AppLink`, the shared `Link` with what must not cross into
 * the app taken out of its effects: no epoch key, file key or log ever leaves it. Its parts
 * (`app-*.ts`) keep a state each; `AppLink` gives them the link's effects, in one order, and the calls of the app, and keeps the
 * messages held, those not yet opened, the file keys, the channels it could not read, and the profiles and usages told.
 */

import { Asks } from "./app-asks.ts";
import { Creations } from "./app-creations.ts";
import { Deletions } from "./app-deletions.ts";
import { Devices, recovered, recoveryIds, shapedPairing } from "./app-devices.ts";
import { History } from "./app-history.ts";
import { Keeper } from "./app-keeper.ts";
import {
  type AppEffect,
  type AppLinkOptions,
  type ArrangeAnswer,
  type CreateError,
  type DeviceAct,
  type DeviceActError,
  type MessageView,
  type NameShown,
  type PageAnswer,
  type PartHost,
  type ProfileAnswer,
  type PushState,
  RECEIVE,
  type SearchAnswer,
  type SearchScope,
  type SendError,
  SIGN,
  type Unopened,
} from "./app-link-types.ts";
import { AppNames } from "./app-names.ts";
import { type AppOutbox, Boxes, Outbox, type OutboxView } from "./app-outbox.ts";
import { Search } from "./app-search.ts";
import { Sender } from "./app-sender.ts";
import { keptOf, StoreWrites } from "./app-store.ts";
import type { ArrangeAct } from "./arrangement-act.ts";
import type { Usage } from "./bot-state.ts";
import { bytesEqual, sized, toHex } from "./bytes.ts";
import type { Deletion } from "./deletion.ts";
import { buildAdd, buildRemove } from "./device-builders.ts";
import {
  activeDevices,
  currentRecoveryId,
  type DeviceKeys,
  generationOf,
  idKey,
  namedDevices,
} from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { type FieldSlot, fieldSlot } from "./fields.ts";
import { openBlob, SEAL_OVERHEAD } from "./files.ts";
import { encodeFrame } from "./frames.ts";
import { type Held, isOpened } from "./gate.ts";
import { deviceId } from "./ids.ts";
import { rowOf, writeItem } from "./items.ts";
import type { ITEM, SubmitKind } from "./kinds.ts";
import { EXPORTER_LABEL, RELAY_EXPORTER_LABEL } from "./labels.ts";
import { type Effect, Link } from "./link.ts";
import { isOnlyMember } from "./member-log.ts";
import {
  type Message,
  type MessageBody,
  type MessageHeader,
  openMessage,
  type Reference,
  senderKind,
} from "./messages.ts";
import { type Draft, Run } from "./outbox.ts";
import { checkPairingProof } from "./pairing-string.ts";
import type { Bytes, Platform } from "./platform.ts";
import { encodeProfile, type Profile, Profiles } from "./profile.ts";
import type { PushRegistration } from "./push.ts";
import type { Identity, Out, Stub } from "./reading.ts";
import type { RecoverOptions } from "./recover.ts";
import { fail, type Result } from "./result.ts";
import type { SearchCandidate, SearchFilters } from "./search.ts";
import { plausibleRange } from "./time-range.ts";
import { Told } from "./told.ts";
import { Usages } from "./usages.ts";

export type {
  AppEffect,
  AppLinkOptions,
  AppPersist,
  ArrangeAnswer,
  ChannelBackView,
  CreateError,
  DeletionView,
  DeviceAct,
  DeviceActError,
  DeviceView,
  FileView,
  FoundEffect,
  MessageView,
  NameShown,
  PageAnswer,
  ProfileAnswer,
  PushState,
  SearchAnswer,
  SearchScope,
  SectionShown,
  SendError,
  Stored,
  StoredHead,
  Unopened,
  View,
} from "./app-link-types.ts";
export { RECEIVE, SIGN } from "./app-link-types.ts";
// The first device's entry 0 (design 3.5): the app calls it before any `AppLink` exists.
export { buildGenesis, buildReset, readDeviceEntry } from "./device-builders.ts";
export { type EntryRequest, openEntryBox } from "./entry-box.ts";
export {
  ENTRY_HOUR,
  encodeEntryText,
  entrySealingKey,
  entryTextHash,
  entryToken,
  entryTokenHash,
} from "./entry-text.ts";
export { checkPairingName } from "./name-rule.ts";
// The proof a joining device signs (design 3.7): a plain function of the platform.
export { makePairingProof } from "./pairing-string.ts";
// The recovery key's two halves (design 3.5 steps 3 and 5): made before entry 0 and shown after it, the app calls both the same way; `enterRecoveryKey` takes a typed one back (recovery design 2.2).
// The person's name typed at setup, checked as a profile's name is read.
export { checkPersonName } from "./profile-rules.ts";
export { createRecoveryKey, enterRecoveryKey, showRecoveryKey } from "./recovery.ts";
export { readEntryCode } from "./symbols.ts";
export type {
  AppOutbox,
  ArrangeAct,
  FieldSlot,
  OutboxView,
  PushRegistration,
  SearchCandidate,
  SearchFilters,
};
export { EXPORTER_LABEL, RELAY_EXPORTER_LABEL };

/**
 * The device's connection to the relay for the app: `Link`'s calls, with effects the app's driver
 * can take. A `persist` ends its list, and the driver answers it with `persisted`.
 */
export class AppLink {
  #link: Link;
  #platform: Platform;
  #person: Bytes;
  #self: Bytes;
  // Devices
  #devices: Devices;

  // Store writes
  #storeWrites: StoreWrites;

  // Messages held, and what was told of them
  // Delivered unopened, by channel and epoch, in position order: no key of their epoch yet (4.2).
  #waiting = new Map<string, { message: Message; position: number }[]>();
  // The key and size of each file of a body this run opened, by channel and blob: memory alone, rebuilt as the history is read at each launch, and never across the bridge (crypto.md 8).
  #fileKeys = new Map<string, { key: Bytes; size: number }>();
  #fetched = new Map<number, Held>(); // the conversation messages the relay gave, by position: from the end of the batch that asked them, or as they arrived; none of a channel in the set
  #comingTold = "false "; // what a page that has heard no `coming` takes: everything
  #unreadable = new Map<string, Bytes>(); // channel -> its id: the channels whose analysis of the stubs threw since the start; memory only, emptied at the first rest of an incarnation
  #unreadableTold = ""; // the keys of the list last told as `channels-unreadable`

  // Profiles and usages told
  #profiles = new Profiles();
  #shown = new Told<Profile, Bytes>(idKey); // the profile of each bot, as last told to the app
  #usages = new Usages();
  #usageShown = new Told<Usage, Bytes>(idKey); // the usage of each bot, as last told to the app

  // Names, the sidebar's tree and the profile write
  #names: AppNames;

  // Keeper
  #keeper: Keeper;

  #outbox: Outbox;

  // Sending
  #sender: Sender;

  #deletions: Deletions;

  // Creations
  #creations: Creations;

  // Asks
  #asks: Asks; // the `get`s owed, their batches and the window

  // Search
  #search: Search;

  // History
  #history: History; // what the screens are told, the floors and pages, the threads' states and the start set

  // What the answers undo and tell
  #asked = new Map<number, (code: number | "unanswered") => void>(); // request -> what its answer undoes
  #notes: AppEffect[] = []; // effects an answer made, told at the end of the call

  constructor(platform: Platform, o: AppLinkOptions) {
    this.#platform = platform;
    this.#person = o.person;
    this.#self = deviceId(platform, o);
    const s = o.stored;
    const boxes = new Boxes(o.outbox, this.#self);
    const run = o.run ?? new Run(platform);
    this.#link = new Link({
      who: {
        platform,
        relay: o.relay,
        person: o.person,
        self: this.#self,
        receiving: RECEIVE,
        light: true, // the first pass is stubs, and the screens' messages are asked by position (design 4.3)
      },
      keys: { kind: "app", signing: o.signing, receiving: o.receiving },
      sign: SIGN,
      kept: keptOf(o.relay, s),
      stored: { ...(s?.incarnation && { incarnation: s.incarnation }), fault: s?.fault ?? false },
      ...(o.constants && { constants: o.constants }),
      ...(o.enrol && { enrol: o.enrol }),
      ...(o.version !== undefined && { version: o.version }),
    });
    this.#outbox = new Outbox({ self: this.#self, reading: this.#link.reading, boxes });
    this.#storeWrites = new StoreWrites({
      store: () => this.#link.store(),
      reading: this.#link.reading,
    });
    this.#devices = new Devices({
      platform,
      person: this.#person,
      self: this.#self,
      reading: this.#link.reading,
    });
    this.#deletions = new Deletions({
      platform,
      person: this.#person,
      self: this.#self,
      outbox: this.#outbox,
      reading: this.#link.reading,
    });
    this.#names = new AppNames({
      platform,
      person: this.#person,
      self: this.#self,
      state: () => this.#link.state,
      outbox: this.#outbox,
      reading: this.#link.reading,
      ownName: o.ownName,
      typedName: o.typedName,
      noteKey: o.noteKey,
    });
    // What several parts are handed, written once.
    const note: PartHost["note"] = (effect) => void this.#notes.push(effect);
    const onAnswer: PartHost["onAnswer"] = (request, undo) => void this.#asked.set(request, undo);
    const get: PartHost["get"] = (...a) => this.#link.get(...a);
    const submit: PartHost["submit"] = (...a) => this.#sendKept(() => this.#link.submit(...a));
    const channels: Pick<PartHost, "guard" | "heads" | "readable"> = {
      guard: (channel, neutral, work) => this.#guard(channel, neutral, work),
      heads: (channel) => this.#heads(channel),
      readable: (channel) => this.#readable(channel),
    };
    this.#keeper = new Keeper({
      platform,
      person: this.#person,
      self: this.#self,
      reading: this.#link.reading,
      onAnswer,
      submit,
    });
    this.#creations = new Creations({
      platform,
      person: this.#person,
      self: this.#self,
      reading: this.#link.reading,
      outbox: this.#outbox,
      names: this.#names,
      keeper: this.#keeper,
      note,
      onAnswer,
      submit,
    });
    this.#sender = new Sender({
      platform,
      self: this.#self,
      reading: this.#link.reading,
      outbox: this.#outbox,
      names: this.#names,
      keeper: this.#keeper,
      restore: (channel, release) => this.#history.restore(channel, release),
      heads: (channel) => this.#heads(channel),
      creations: this.#creations,
      link: this.#link,
      submit,
      note,
      onAnswer,
      run,
      incarnation: s?.incarnation,
    });
    this.#asks = new Asks({
      get,
      note,
      onAnswer,
      advance: () => this.#history.advance(),
      hold: (position, held) => this.#hold(position, held),
      none: (position) => this.#history.none(position),
      refused: (positions) => this.#history.refused(positions),
    });
    this.#history = new History({
      platform,
      self: this.#self,
      reading: this.#link.reading,
      outbox: this.#outbox,
      asks: this.#asks,
      note,
      ...channels,
      held: (position) => this.#fetched.get(position),
      forget: (position) => void this.#fetched.delete(position),
      reads: (sender, row) => !!(row === "profile" ? this.#profiles : this.#usages).of(sender),
      readAgain: () => this.#unreadable.clear(),
      atRest: () => this.#atRest(),
    });
    this.#search = new Search({
      platform,
      reading: this.#link.reading,
      get,
      ...channels,
      panels: () => this.#names.panels,
      note,
    });
  }

  start(now: number): AppEffect[] {
    // What the store held is told once, as a change would be: no call has changed it yet.
    for (const channel of this.#outbox.boxes.channels()) {
      this.#outbox.touch(channel);
      this.#deletions.restore(channel);
    }
    this.#creations.restore();
    return this.#view(this.#link.start(now), now);
  }
  opened(conn: number, binding: Bytes, relayBinding: Bytes, now: number): AppEffect[] {
    this.#names.connected();
    this.#keeper.connected();
    return this.#view(this.#link.opened(conn, binding, relayBinding, now), now);
  }
  received(conn: number, bytes: Bytes, now: number): AppEffect[] {
    return this.#view(this.#link.received(conn, bytes, now), now);
  }
  closed(conn: number, now: number): AppEffect[] {
    const fx = this.#link.closed(conn, now);
    this.#sender.progressChanged(true);
    return this.#view(fx, now);
  }
  /** The driver wrote out a `paced` send of connection `conn` (`Link.written`): the put's next chunk, or its deadline. */
  sent(conn: number, now: number): AppEffect[] {
    const fx = this.#link.written(conn, now);
    this.#sender.progressChanged(false);
    return this.#view(fx, now);
  }
  tick(now: number): AppEffect[] {
    return this.#view(this.#link.tick(now), now);
  }
  invite(hashed: Bytes | undefined, now: number): AppEffect[] {
    return this.#view(this.#link.invite(hashed), now);
  }
  networkUp(now: number): AppEffect[] {
    return this.#view(this.#link.networkUp(now), now);
  }
  stop(now: number): AppEffect[] {
    const fx = this.#link.stop(now);
    this.#sender.progressChanged(true);
    return this.#view(fx, now);
  }
  /** The store's answer to the last `persist`: `false` when the write failed. */
  persisted(ok: boolean, now: number): AppEffect[] {
    this.#storeWrites.persisted(ok);
    return this.#view(this.#link.persisted(ok, now), now);
  }
  /**
   * The store's answer to the last `write`: `false` when it failed, after which nothing is created or sent
   * and the effect says `store-failed` (new channel design 3.1).
   */
  written(ok: boolean, now: number): AppEffect[] {
    this.#outbox.written(ok);
    return ok ? this.#view([], now) : [{ do: "store-failed" }];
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
    const channel = this.#creations.create(name);
    if (typeof channel === "string") return channel;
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
    const name = this.#sender.send(channel, draft);
    if (typeof name === "string") return name;
    return { name, effects: this.#view([], now) };
  }

  /**
   * The messages `targets` of `channel` deleted (design 3.1, 3.8): the deletion is signed here, kept in the outbox
   * and sent as the same bytes until it is read back. What it covers is neither sent nor shown from now on, and the
   * `deletion` effect tells the screens (D7). What waits under it in the outbox stays there until the deletion is read
   * back; one the relay refuses tells it as not delivered (messages design 10). The answers are `send`'s; `bad-input` also for no target, a target outside its
   * field, and one the relay would refuse (a device the person's log never named, a deletion of this channel).
   */
  deleteMessages(
    channel: Bytes,
    targets: Reference[],
    now: number,
  ): { name: Bytes; effects: AppEffect[] } | SendError {
    const shaped = (t: Reference | undefined) => sized(t?.device, 32) && sized(t?.name, 16);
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
    kind: Exclude<SubmitKind, typeof ITEM.deletion>,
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
    if (!sized(identity?.id, 32) || typeof identity.receiving !== "string")
      return { ok: false, error: "bad-input" };
    this.#link.reading.hold(identity);
    this.#keeper.owe(); // what it opened may owe a `renew`, and epochs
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
    return this.#creations.isPending(channel);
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
    const pending = this.#creations.pending();
    if (pending && this.#creations.pendingName(pending) === name) found.push(pending);
    return found;
  }

  /**
   * Whether the current generation lacks a secret this device holds, or the key store has not answered for them
   * all: an old recovery key may still be needed (keys design 4).
   */
  renewOwed(): boolean {
    return this.#link.reading.unlearned || this.#link.reading.renewOwed;
  }

  /** The id of the recovery key the device log names now (2.6, done reads it again): `undefined` before any log. */
  currentRecovery(): Bytes | undefined {
    return currentRecoveryId(this.#platform, this.#link.reading.devices);
  }

  /**
   * The add of a device that asked to join, built and signed against the log this link holds,
   * and not sent: the app keeps it pending, then `submit`s item-kind 1 (design 3.6). `busy` while the log is not at rest, as `submit`
   * answers, since a partial log would sign an entry the relay refuses, and while the current reading secret, which the
   * entry seals to the device, is not held. `now` is for symmetry with the other calls.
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
      this.#link.reading.secret as Bytes, // `checkPairing` saw it
    );
  }
  /** What `addDevice` would refuse before it signs: the app shows the person the reason before the confirmation (design 3.4). */
  checkPairing(
    pairing: { device: DeviceKeys; proof: Bytes },
    _now: number,
  ): { ok: true } | { ok: false; error: DeviceActError } {
    if (!this.#link.reading.sendable) return { ok: false, error: "busy" };
    if (!shapedPairing(pairing)) return { ok: false, error: "bad-input" };
    const { device, proof } = pairing;
    if (!checkPairingProof(this.#platform, this.#person, device, proof))
      return { ok: false, error: "proof" };
    const id = deviceId(this.#platform, device);
    if (namedDevices(this.#platform, this.#link.reading.devices).has(idKey(id)))
      return { ok: false, error: "named" };
    return this.#link.reading.secret ? { ok: true } : { ok: false, error: "busy" };
  }
  /** The remove of `target`, built and signed and not sent, as `addDevice`'s; this device is refused (design 3.9). */
  removeDevice(target: Bytes, _now: number): DeviceAct {
    if (!this.#link.reading.sendable) return { ok: false, error: "busy" };
    const r = this.#link.reading;
    return buildRemove(this.#platform, SIGN, r.devices, this.#self, target, new Map(r.secrets));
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

  // A `persist` ends its list: the messages a key opened in this call, then the profiles that changed, go
  // before it (design 3.3). The outbox's `write` ends a list that holds no `persist` (new channel design 3.1).
  #view(effects: Effect[], now: number): AppEffect[] {
    const closing = effects.at(-1)?.do === "persist" ? effects.slice(-1) : [];
    const out = effects.slice(0, effects.length - closing.length).flatMap((fx) => this.#reduce(fx));
    // What a message that passed made a deletion cover, before `kept` is written: the screens hear of it again and the outbox drops it (stub headers design 2.3).
    for (const g of this.#link.reading.deleted.grown()) {
      const d = { scope: "messages" as const, name: g.name };
      this.#deletions.cover(g.channel);
      this.#notes.push(this.#erased(g.channel, d));
    }
    // A name the outbox dropped is stored before the outbox's write: by the `persist` that ends this list, or by one asked for it.
    // After a failed one, the next rest's `persist` carries them.
    this.#storeWrites.closing(closing);
    const tail = closing.flatMap((fx) => this.#reduce(fx));
    const retried = this.#retry(); // a key that came opens what waited before the settings are read and before anything is sent
    const settings = this.#names.settings();
    // Swept at rest alone: a prefix of a pass could drop what the whole pass keeps.
    if (this.#link.reading.state === "rest" && this.#history.loaded) this.#deletions.sweep();
    if (!tail.length) {
      out.push(
        ...this.#fetch(now),
        ...this.#flush(now),
        ...this.#keeper.keep(now).flatMap((fx) => this.#reduce(fx)),
      ); // a held `persist` forbids any other call of the link
      if (this.#keeper.failed) out.push({ do: "key-store-failed" });
    }
    return this.#gated(now, [
      ...out,
      ...this.#notes.splice(0),
      ...retried,
      ...this.#told(),
      ...this.#usageTold(),
      ...this.#names.told(),
      // the call that answers a `persist` follows at once: a rewind has reset the reading before the link is told
      ...(tail.length ? [] : this.#names.writeTold(settings)),
      ...this.#devices.listing(),
      ...this.#outbox.told((key, item) => this.#sender.state(key, item)),
      ...(tail.length ? tail : this.#outbox.write(() => this.#storeWrites.unstored())),
    ]);
  }

  /** Whether `channel` is still read: not in the set of the ones whose analysis threw. */
  #readable(channel: Bytes): boolean {
    return this.#readableKey(idKey(channel));
  }

  // The same, by the key of its id.
  #readableKey(key: string): boolean {
    return !this.#unreadable.has(key);
  }

  /** The one caller of `reading.headers`: a channel in the set has no stubs, so nothing analyses it again (a source test holds it). */
  #heads(channel: Bytes): readonly Stub[] {
    return this.#readable(channel) ? this.#link.reading.headers(channel) : [];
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
      if (this.#readableKey(key)) {
        this.#unreadable.set(key, channel);
        this.#history.forgetChannel(channel); // finds the channel's waiting messages by the headers held: before they go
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

  /**
   * The list as the screens get it: each message once its thread is whole (whole-threads design 4), what the threads that wait lack
   * asked, and `coming` when it changes. A `persist` or a `write` stays last, and no `get` goes with it.
   */
  #gated(now: number, all: AppEffect[]): AppEffect[] {
    const last = all.at(-1);
    const closing = last?.do === "persist" || last?.do === "write" ? last : undefined;
    const { effects, lacks, urgent } = this.#history.pass(closing ? all.slice(0, -1) : all);
    // What a `get` owes in the background of a thread that now waits goes before the rest of it.
    this.#asks.hasten(urgent);
    if (lacks.length) {
      this.#asks.ask(lacks, false);
      if (!closing) effects.push(...this.#fetch(now));
    }
    const { started, channels } = this.#history.waiting();
    const coming = `${started} ${channels.map(toHex).join()}`;
    if (coming !== this.#comingTold) {
      this.#comingTold = coming;
      effects.push({ do: "coming", all: !started, channels });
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
    // Devices
    this.#devices.rest();
    // Keeper
    this.#keeper.owe();
    // Names, the sidebar's tree and the profile write
    this.#names.rest();
    // Sending
    this.#sender.rest((key) => this.#readableKey(key));
    // Creations
    this.#creations.rest();
    // Profiles and usages told
    this.#shown.rested();
    this.#usageShown.rested();
  }

  #reduce(fx: Effect): AppEffect[] {
    if (fx.do === "close") this.#names.unreached(); // the link ended its connection itself: a deadline, a bad frame
    if (fx.do === "answer" && this.#search.owns(fx.request))
      return this.#search.answered(fx.request, fx.code);
    if (fx.do === "answer") {
      const undo = this.#asked.get(fx.request);
      if (undo) {
        // The keeper's own request: its answer is the keeper's, not the driver's.
        undo(fx.code);
        this.#asked.delete(fx.request);
        return [];
      }
    }
    if (fx.do === "persist") return [{ do: "persist", what: this.#storeWrites.write(fx.what) }];
    if (fx.do === "recovery") return [recovered(this.#platform, this.#person, fx.outcome)];
    if (fx.do !== "deliver") return [fx];
    const out = fx.out;
    if (out.do === "incarnation") this.#sender.served(out.incarnation);
    if (out.do === "incarnation" && out.changed) {
      // The Reading rewinds and every position comes again (design 4.2, 5).
      // Sending
      this.#sender.rewind();
      // Creations
      this.#creations.rewind();
      // Messages held
      this.#waiting.clear();
      this.#fileKeys.clear(); // the history is read again and opens each body once more
      this.#fetched.clear();
      // History
      this.#history.rewind();
      // Asks
      this.#asks.rewind();
      // Search
      this.#search.rewind();
      // Keeper
      this.#keeper.rewind();
      // Profiles and usages told
      // A bot shown before is checked again once the pass reaches rest, and told `null` only if the new sequence names it nowhere.
      this.#profiles = new Profiles();
      this.#usages = new Usages();
      this.#shown.rewound();
      this.#usageShown.rewound();
      // Names, the sidebar's tree and the profile write
      this.#names.rewind();
    }
    if (["refused", "put-back", "fault", "give-back"].includes(out.do)) this.#names.unreached();
    if (out.do === "rest") {
      if (this.#history.loaded) this.#atRest();
      else this.#history.rested();
    }
    if (out.do === "deletion") return this.#read(out.channel, out.deletion);
    // A search's message is the search's, never the screens' (design 3.2): routed by its request before `#heard` can take it for a page's.
    if (out.do === "message" && out.request !== undefined && this.#search.owns(out.request))
      return this.#search.found(out, out.request);
    return out.do === "message" ? this.#heard(out) : [{ do: "deliver", out }];
  }

  /**
   * A message the reading gave: its views go where its position was asked, held with the batch's until the batch is answered (5.2); with no
   * batch the link has it at once. The gate says when the screens are told it.
   */
  #heard(out: Extract<Out, { do: "message" }>): AppEffect[] {
    // A `get` cut by a dropped connection is asked again whole: a message of it already heard is not heard twice.
    if (this.#asks.wasHeard(out.position)) return [];
    const views = this.#take(out);
    const h = out.message.header;
    if (this.#link.reading.channel(h.channel)?.space) return views;
    const held = { h, opened: views.some(isOpened) };
    if (this.#asks.hear(out.position, held, views)) return [];
    this.#hold(out.position, held);
    this.#history.arrived(h.channel, out.position);
    return views;
  }

  /** Keeps a message the screens are told of, but one of a channel that cannot be read. */
  #hold(position: number, held: Held): void {
    if (this.#readable(held.h.channel)) this.#fetched.set(position, held);
  }

  #take(out: Extract<Out, { do: "message" }>): AppEffect[] {
    const h = out.message.header;
    // A message of this device read back leaves its outbox.
    this.#outbox.readBack(h);
    this.#names.see(out.position, h);
    const key = this.#link.reading.key(h.channel, h.epoch);
    // A conversation channel in the set shows nothing: its message is neither held for a key nor opened, so a hostile bot cannot grow `#waiting` or `#fileKeys` with it.
    // Its name still reaches the sidebar when the key is held: the rename window works on a channel in the set.
    if (!this.#readable(h.channel) && !this.#link.reading.channel(h.channel)?.space) {
      if (key && rowOf(h) === "channel-name") {
        const body = openMessage(this.#platform, key, out.message);
        this.#names.take(out.position, h, body);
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

  /** Whether a prompt written now is to be asked about when another thread is at work beside it (#682). False only from this device's pending change, or from an arrangement read by a reading that has reached rest in this run with no tree waiting for its key; a dropped connection keeps it. */
  get askBeside(): boolean {
    return this.#names.askBeside;
  }

  /** Whether the start set is answered and the rest duties run (design 4.3 point 5): `loaded` tells it once, and again after a relay restart's asking again. */
  get loaded(): boolean {
    return this.#history.loaded;
  }

  /**
   * The floor of `channel`, or of its thread `root`: every message of it at or above is held (design 5.2, 5.3), a field message apart, which comes with
   * its root (thread fields design 6 point 6); the head at the start while no page moved it. The app reads it to choose where a drop goes up to.
   * With `open`, the floor of the channel read without its `Done` threads (channel view paging design, V1), computed from the headers at each
   * read and never stored: after the newest loose message the relay has not answered, 0 when every one is answered.
   */
  floor(channel: Bytes, root?: Reference, open?: boolean): number {
    return this.#history.floor(channel, root, open);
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
    const page = this.#history.page(channel, root, open);
    return typeof page === "string" ? page : { page, effects: this.#view([], now) };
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
    const staying = this.#history.staying(channel, upTo, keep);
    if (!staying) return [];
    const { to, stays } = staying;
    const k = idKey(channel);
    const gone: Reference[] = [];
    const dropped = new Set<number>();
    for (const [position, { h }] of this.#fetched) {
      if (stays.has(position) || !bytesEqual(h.channel, channel)) continue;
      this.#fetched.delete(position);
      this.#history.remove(position);
      dropped.add(position);
      gone.push({ device: h.sender, name: h.name });
    }
    // A message heard into a batch still open is told and held at its end, with its files: its keys stay.
    const held = [...this.#fetched.values(), ...this.#asks.heard()];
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
    this.#history.dropped(channel, to);
    return gone;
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
    if (!this.#history.loaded) return "not-ready";
    return this.#search.candidates(scope, filters);
  }

  /**
   * How many channels of `scope` a search skipped because they are in the unreadable set: the channels of the scope a search may open, or 0 or 1 for one channel and
   * for a thread in it. Asked after `searchCandidates`, so that a channel that analysis put in the set counts.
   */
  searchUnreadable(scope: SearchScope): number {
    return this.#search.unreadable(scope);
  }

  /**
   * Opens a batch of a search's candidates (design 3.2): 1 to 256 positions, each a stub the reading holds, asked ascending whatever order they come in; each message the
   * relay gives comes out as a `found` effect with `run`, the end of the batch as the `found` with `done`. One batch of a run at a time (`busy`); a batch of another run replaces
   * the old run's, whose `get` in flight stays asked and its answers are discarded. A positions list with a stub of any channel the candidates do not list (the space, its spares, the Panels channel, a deleted channel) is `bad-input`, and so is a run number
   * below the highest seen, or that one once stopped (a stopped run never comes back).
   */
  searchOpen(run: number, positions: readonly number[], now: number): SearchAnswer {
    if (!this.#history.loaded) return "not-ready";
    return this.#search.open(run, positions) ?? { effects: this.#view([], now) };
  }

  /** Stops `run` when it is the current one (design 3.5): its waiting batch is dropped, and the answers of the `get` in flight are discarded. */
  searchStop(run: number): void {
    this.#search.stop(run);
  }

  /**
   * Sends the `get`s owed that are not in flight, up to the window, once the reading allows; one the link refuses for now waits for the next call,
   * and a list the reading will never take is answered as the relay's refusal is, so that its batch ends and the asks behind it go.
   */
  #fetch(now: number): AppEffect[] {
    const sent: Effect[] = [];
    let flying = this.#asks.flying + this.#search.flying; // the search's one get in flight takes a slot of the window until its answer, a stopped run's too
    flying += this.#asks.send(now, false, flying, sent);
    // The search's one batch goes after every page ask (design 3.5), and before the background's: the line above leaves a page's unsent only for a full window or a link not ready, which stop the search's too.
    // It goes only when no search get is in flight, a stopped run's included, so a page waits behind one search get at most however fast the runs change.
    const went = this.#search.send(now, flying, sent);
    if (went === "refused")
      return [...sent.flatMap((fx) => this.#reduce(fx)), ...this.#search.end(true)];
    flying += went;
    this.#asks.send(now, true, flying, sent);
    return sent.flatMap((fx) => this.#reduce(fx));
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
        if (this.#asks.reopen(position, opened)) continue;
        const held = this.#fetched.get(position);
        if (held) held.opened = true;
        fx.push(...opened);
      }
    }
    return fx;
  }

  // A message opened now for the first time; delivered again only when it reads (`again`).
  #open(message: Message, position: number, key: Bytes, again: boolean): AppEffect[] {
    const body = openMessage(this.#platform, key, message);
    // Told before the returns below, which a body that does not open may take: it is waited for no longer.
    if (!body.ok) this.#names.take(position, message.header, body);
    if (again && !body.ok) return [];
    // A message that waited for its key may have been covered by a deletion read since (design 3.6 point 1).
    const { channel, sender, name, re, thread } = message.header;
    if (again && this.#link.reading.deleted.hides(channel, { sender, name, re }, thread)) return [];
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
    if (body.ok && rowOf(h) === "profile" && home && bytesEqual(h.channel, home)) {
      this.#profiles.take(position, h, body.value.content);
      this.#shown.touch(h.sender);
    }
    if (body.ok) this.#history.opened(position, h, body.value.content);
    // A usage comes from the person's space alone too (paged-history design 4.8).
    if (body.ok && rowOf(h) === "usage" && home && bytesEqual(h.channel, home)) {
      this.#usages.take(position, h, body.value.content);
      this.#usageShown.touch(h.sender);
    }
    if (body.ok) this.#names.take(position, h, body);
    return r.channel(h.channel)?.space ? [] : [{ do: "deliver", out: view }];
  }

  // A deletion of `scope` made here, and the screens told of it (design 3.1, 3.8).
  #delete(
    channel: Bytes,
    scope: Deletion["scope"],
    targets: Reference[],
    now: number,
  ): { name: Bytes; effects: AppEffect[] } | SendError {
    const made = this.#deletions.make(channel, scope, targets);
    if (typeof made === "string") return made;
    this.#notes.push(this.#erased(channel, made));
    return { name: made.name, effects: this.#view([], now) };
  }

  // A deletion read: the outbox takes it, then the screens are told (design 3.6 point 3).
  #read(channel: Bytes, d: Deletion): AppEffect[] {
    this.#deletions.read(channel, d);
    return [this.#erased(channel, d)];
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
        this.#history.none(position);
      }
    this.#history.erase(hit);
    this.#asks.erase(hit);
    return { do: "deliver", out: { do: "deletion", channel, scope: d.scope, covered } };
  }

  /**
   * A name the person sets (names design 4.1 to 4.3): kept pending under its own message name in the store, written at rest into
   * its channel (the space for a person's and a device's name). `target` is the channel for a channel's name. A newer name of the same target replaces it.
   * A person's name is their profile and is refused here: a rename is `setProfile`'s, and the setup name is pushed at rest from the typed name (names design 4.2).
   */
  setName(
    row: NameShown["row"],
    target: Bytes | undefined,
    text: string,
    now: number,
  ): { name: Bytes; effects: AppEffect[] } | SendError {
    const name = this.#names.set(row, target, text);
    if (typeof name === "string") return name;
    return { name, effects: this.#view([], now) };
  }

  /**
   * What this device's push registration and the iPhone's entry are made from (iPhone push design 5.2, 6): `undefined` unless
   * the link is at rest and `loaded`, since before that it holds no name and no registration of its own.
   */
  pushState(): PushState | undefined {
    const r = this.#link.reading;
    const space = r.space();
    const generation = generationOf(r.devices);
    if (!space || !generation || !this.#history.loaded) return undefined;
    if (this.#link.state !== "rest" || !r.sendable) return undefined;
    return {
      ...this.#names.push(),
      generation: generation.id,
      bots: [...activeDevices(this.#platform, r.devices)].flatMap(([, device]) => {
        if (device.kind !== "bot") return [];
        const id = deviceId(this.#platform, device);
        const name = this.#names.device(id);
        return [{ id, device: name, profile: this.#profiles.of(id) }];
      }),
      channels: r
        .channels()
        .flatMap((id) => (r.channel(id)?.space ? [] : [{ id, name: this.#names.channel(id) }])),
    };
  }

  /**
   * This device's push registration set or, with none, removed (iPhone push design 6): kept pending under its own message name
   * beside the device's name, as `setName` keeps a rename. `not-ready` while there is no name to keep it beside.
   */
  setPush(
    push: PushRegistration | undefined,
    now: number,
  ): { name: Bytes; effects: AppEffect[] } | SendError {
    const name = this.#names.setPush(push);
    if (typeof name === "string") return name;
    return { name, effects: this.#view([], now) };
  }

  /**
   * Whether the person's space has something on its way on this connection: the reading to rest and `loaded`, or a message of
   * the space submitted and not answered. What waits its turn behind either goes after it; `false` when nothing will.
   */
  spaceMoving(): boolean {
    const state = this.#link.state;
    if (state === "proving" || state === "reading") return true;
    if (state !== "rest") return false;
    if (!this.#history.loaded) return this.#asks.flying > 0;
    const space = this.#link.reading.space();
    return !!space && this.#sender.busy(space);
  }

  /**
   * An act of the person on the sections (sidebar sections design 3): built whole from the arrangement this device shows and stored as one
   * pending sidebar entry under a fresh message name, as `setName` stores a name. An entry not yet signed is replaced; one signed stays and goes first.
   */
  arrange(act: ArrangeAct, now: number): ArrangeAnswer {
    const name = this.#names.arrange(act);
    if (typeof name === "string") return name;
    return { answer: "queued", name, effects: this.#view([], now) };
  }

  /**
   * The person's change to their profile (person profile design 3): the fields of `patch` (`name`, `icon`, or both) over the profile this device shows, the
   * fields it does not know carried, built whole and stored as one pending profile entry under a fresh message name, as `setName` stores a name. An entry not yet
   * signed is replaced, a setup one included; one signed stays and goes first. Nothing is stored for an answer but `queued`.
   */
  setProfile(patch: { name?: string; icon?: Bytes | null }, now: number): ProfileAnswer {
    const name = this.#names.setProfile(patch);
    if (typeof name === "string") return name;
    return { answer: "queued", name, effects: this.#view([], now) };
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
    if (!this.#history.loaded || !r.sendable || !this.#outbox.settled) return [];
    this.#names.write();
    if (!this.#outbox.settled) return [];
    const sent: Effect[] = [];
    this.#creations.flush(sent, now);
    for (const channel of this.#outbox.boxes.channels()) this.#sender.step(channel, sent, now);
    return sent.flatMap((fx) => this.#reduce(fx));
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
    return this.#shown
      .changes((bot) => this.#profiles.of(bot), encodeProfile)
      .map(({ id: bot, value }) => ({ do: "profile", bot, profile: value }));
  }

  // Once per call, each bot whose shown usage changed in it (4.8): a usage that no longer reads or names none is `null`. While a rewind's pass has not reached rest, none is told: a pass reads an older usage before the newer one, and the shown value stands until it has read them all.
  #usageTold(): AppEffect[] {
    if (this.#names.rechecking) return [];
    return this.#usageShown
      .changes(
        (bot) => this.#usages.of(bot),
        (usage) => writeItem("usage", usage),
      )
      .map(({ id: bot, value }) => ({ do: "usage", bot, usage: value }));
  }

  #message(
    message: Message,
    position: number,
    body: MessageBody | undefined,
    again: boolean,
  ): MessageView {
    const h = message.header;
    // Thread fields design 7: the pages have no field name of their own, so a field message's view carries its slot and its sender's kind of device.
    const slot = fieldSlot(h);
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
      type: h.type,
      topic: h.topic,
      closes: h.closes,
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

/** A link for the app, from the platform the host holds. */
export function appLink(platform: Platform, options: AppLinkOptions): AppLink {
  return new AppLink(platform, options);
}
