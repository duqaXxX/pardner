/**
 * The app's entry to the package (step 6.3 design, 6.4; app data design, 3.3 to 5): what the app calls, and the
 * entry of the joined script, which only tests run.
 * It holds one `AppLink`, the shared `Link` with what must not cross into
 * the app taken out of its effects: no epoch key, file key or log ever leaves it. Its parts
 * (`app-*.ts`) keep a state each; `AppLink` gives them the link's effects, in one order, and the calls of the app, and keeps the
 * messages not yet opened, the file keys, the channels it could not read, and the profiles and usages told.
 */

import { Asks, lotsOf } from "./app-asks.ts";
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
  type SearchAsk,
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
import type { CopyItem, CopyPort } from "./copy-port.ts";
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
import { deviceId } from "./ids.ts";
import { ofNoThread, rowOf, writeItem } from "./items.ts";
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
import { keyOf } from "./thread-records.ts";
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
  SearchAsk,
  SearchFilters,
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
export type { AppOutbox, ArrangeAct, FieldSlot, OutboxView, PushRegistration };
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

  // Messages not opened yet, and what was told of them
  // Delivered unopened, by channel and epoch, in position order: no key of their epoch yet (4.2).
  #waiting = new Map<string, { message: Message; position: number }[]>();
  // The key and size of each file of a body this run opened, by channel and blob: memory alone, rebuilt as the history is read at each launch, and never across the bridge (crypto.md 8).
  #fileKeys = new Map<string, { key: Bytes; size: number; position: number }>();
  #copy: CopyPort | undefined;
  #scrubs = new Map<string, Bytes>(); // the channels a deletion was read in, or grew in, in this call: taken out of the copy at its end
  #fillDue = false; // the start's round ended, and what the copy still lacks is not asked yet
  #comingTold = "false "; // what a page that has heard no `coming` takes: everything
  #unreadable = new Map<string, Bytes>(); // channel -> its id: the channels whose analysis of the stubs threw since the start; memory only, emptied when a start set is chosen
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
  #released = new Map<string, Bytes>(); // the channels of what a search let go of, whose files' keys are looked at once the screens have what the call tells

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
    const channels = {
      guard: <T>(channel: Bytes, neutral: T, work: () => T) => this.#guard(channel, neutral, work),
      heads: (channel: Bytes) => this.#heads(channel),
      readable: (channel: Bytes) => this.#readable(channel),
      panels: (channel: Bytes) => toHex(channel) === this.#names.panels,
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
      restore: (channel, release) => {
        this.#history.restore(channel, release);
        this.#search.restore(channel);
      },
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
      gave: (key) => this.#history.gave(key),
      tells: (view) => this.#history.tells(view),
      given: (key) => this.#history.given(key),
      refused: (positions) => this.#history.refused(positions),
      refusedThread: (key, quiet) => this.#history.refusedThread(key, quiet),
      positionsOf: (key) => this.#link.reading.fetchThread(key),
      itemsOf: (key) => this.#link.reading.record(key)?.positions.length,
      heldFor: (position) => this.#link.reading.heldFor(position),
      listed: (position) => this.#link.reading.listed([position]),
    });
    this.#history = new History({
      platform,
      reading: this.#link.reading,
      owed: this.#owed,
      asks: this.#asks,
      note,
      ...channels,
      copied: (key) => this.#copied(key),
      alone: (record) => this.#copy !== undefined && !record.talk,
      waits: () => !this.#copy || this.#link.state === "rest",
      toFetch: () => this.#toFetch(),
      reads: (channel, sender, row) =>
        row === "channel-name"
          ? this.#names.channel(channel) !== undefined
          : !!(row === "profile" ? this.#profiles : this.#usages).of(sender),
      readAgain: () => this.#unreadable.clear(),
      atRest: () => this.#atRest(),
      started: () => {
        this.#fillDue = true;
        this.#fill();
      },
    });
    this.#search = new Search({
      reading: this.#link.reading,
      asks: this.#asks,
      ...channels,
      copied: (key) =>
        this.#inCopy(key)?.items.map(({ position, h, body }) => this.#message(h, position, body)),
      drops: (view) => this.#link.reading.deleted.drops(view.channel, view, view.thread),
      waits: ({ channel, epoch, position }) =>
        !!this.#waiting
          .get(`${idKey(channel)} ${idKey(epoch)}`)
          ?.some((w) => w.position === position),
      release: (key) => this.#release(key),
    });
    this.#copy = o.copy?.({
      platform,
      reading: this.#link.reading,
      device: this.#self,
      relay: o.relay,
      done: (key) => this.#history.done(key),
      owed: this.#owed,
      needs: ({ position, h }) =>
        this.#history.given(keyOf(h)) ||
        this.#asks.holds(position) ||
        this.#link.reading.wrote(h, this.#owed),
    });
  }

  /** The first call: with a copy, the screens have its conversation from here, before any relay answers (local copy design 6). */
  start(now: number): AppEffect[] {
    const launched = this.#restored();
    // What the store held is told once, as a change would be: no call has changed it yet.
    for (const channel of this.#outbox.boxes.channels()) {
      this.#outbox.touch(channel);
      this.#deletions.restore(channel);
    }
    this.#creations.restore();
    if (!launched) return this.#view(this.#link.start(now), now);
    const { outs, held, from } = launched;
    const told = outs.flatMap((out) => this.#reduce({ do: "deliver", out }));
    this.#scrubs.clear(); // read before this start: the files hold nothing of them
    for (const { position, h, body } of held) {
      // A channel's and the space's newest items are read now; of a thread, its state, and the rest as it is given.
      if (ofNoThread(h)) {
        this.#names.see(position, h);
        const view = body && this.#opened(h, position, body);
        if (view) this.#notes.push({ do: "deliver", out: view });
      } else if (body) this.#history.opened(position, h, body.content);
    }
    this.#devices.rest();
    this.#history.launched(from);
    return [...told, ...this.#view(this.#link.start(now), now)];
  }

  /**
   * The reading goes on from the copy: what that makes the link do, what the files hold and the saved point; `undefined` when it reads from
   * the start. A copy is good only beside the signed head it is checked against, and one whose logs are not taken is erased whole (local
   * copy design 5 and 6). A relay at fault draws nothing and erases nothing.
   */
  #restored(): { outs: Out[]; held: readonly CopyItem[]; from: number } | undefined {
    const { reading } = this.#link;
    if (!this.#copy || reading.state === "fault") return undefined;
    const launched = reading.kept.head && this.#copy.launch();
    if (launched) {
      const { point, held } = launched;
      const outs = reading.restore(point, held);
      if (!outs.some((o) => o.do === "fault" || o.do === "update-needed"))
        return { outs, held, from: point.position };
    }
    if (launched || !reading.kept.head) this.#copy.reset();
    return undefined;
  }

  /**
   * Saves the copy (local copy design 6): at a rest once enough is new or a save is owed, as after the first fill of a device with no
   * copy, or now when `quitting`, as the app stops or leaves the screen. With no copy yet, only once the start set is answered. The
   * host calls it after each event, once the store answered its `persist`. Nothing while the outbox's write waits, which goes first.
   */
  saveCopy(quitting = false): void {
    if (this.#outbox.settled)
      this.#copy?.save(this.#platform.now(), quitting, this.#history.settled);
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
   * that has not read the history): the app may try again.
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
      this.#scrubs.set(idKey(g.channel), g.channel);
      this.#notes.push(this.#erased(g.channel, d));
    }
    // A name the outbox dropped is stored before the outbox's write: by the `persist` that ends this list, or by one asked for it.
    // After a failed one, the next rest's `persist` carries them.
    this.#storeWrites.closing(closing);
    const tail = closing.flatMap((fx) => this.#reduce(fx));
    const retried = this.#retry(); // a key that came opens what waited before the settings are read and before anything is sent
    const settings = this.#names.settings();
    // Swept at rest alone: a prefix of a pass could drop what the whole pass keeps.
    if (this.#link.reading.state === "rest" && this.#history.settled) this.#deletions.sweep();
    for (const channel of this.#scrubs.values()) this.#copy?.scrub(channel);
    this.#scrubs.clear();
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
      ...this.#search.told(),
      ...retried,
      ...this.#told(),
      ...this.#usageTold(),
      ...this.#names.told(),
      // the call that answers a `persist` follows at once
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

  /** The one caller of `reading.stubsOf`: a channel in the set has no stubs, so nothing analyses it again (a source test holds it). */
  #heads(channel: Bytes): readonly Stub[] {
    return this.#readable(channel) ? this.#link.reading.stubsOf(channel) : [];
  }

  /**
   * Runs the analysis `work` of one channel's stubs, which keeps what it finds in locals: a throw puts the channel in the set, the history forgets what waits of it, and the call
   * answers `neutral`, so that one channel's header cannot stop the app from loading or end the connection.
   */
  #guard<T>(channel: Bytes, neutral: T, work: () => T): T {
    try {
      return work();
    } catch {
      const key = idKey(channel);
      if (this.#readableKey(key)) {
        this.#unreadable.set(key, channel);
        this.#history.forgetChannel(channel);
        // The space waits for its keys by its own rule (its sections and profiles): only a conversation channel lets go.
        if (!this.#link.reading.channel(channel)?.space)
          for (const at of this.#waiting.keys())
            if (at.startsWith(`${key} `)) this.#waiting.delete(at);
      }
      return neutral;
    }
  }

  /**
   * The list as the screens get it: each message once its thread is whole (`History.pass`), the threads that wait for the rest of
   * theirs asked, and `coming` when it changes. A `persist` or a `write` stays last, and no `get` goes with it.
   */
  #gated(now: number, all: AppEffect[]): AppEffect[] {
    const last = all.at(-1);
    const closing = last?.do === "persist" || last?.do === "write" ? last : undefined;
    const { effects, asked } = this.#history.pass(closing ? all.slice(0, -1) : all);
    for (const channel of this.#released.values()) this.#letGoFiles(channel);
    this.#released.clear();
    if (asked && !closing) effects.push(...this.#fetch(now));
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

  /** What a rest settles (design 4.3 point 5): once the start set is answered, and at each rest after it, never at the rest of a first pass, whose space, profiles and names are stubs still. */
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
  }

  #reduce(fx: Effect): AppEffect[] {
    if (fx.do === "close") this.#names.unreached(); // the link ended its connection itself: a deadline, a bad frame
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
    if (out.do === "incarnation" && (out.changed || out.restarted)) {
      // Another start of the relay: what was sent to the one before is not pending.
      // Sending
      this.#sender.rewind();
      // Creations
      this.#creations.rewind();
      // History: what the relay refused
      this.#history.retry();
      // Keeper
      this.#keeper.rewind();
    }
    if (["refused", "put-back", "fault", "give-back"].includes(out.do)) this.#names.unreached();
    if (out.do === "rest") {
      // Local copy design 3: the threads the reading holds in part are asked whole.
      for (const key of out.fetch ?? [])
        this.#asks.askThread(key, {
          quiet: (this.#copy && this.#history.forCopy(key)) || undefined,
        });
      if (this.#history.settled) this.#atRest();
      else this.#history.rested();
      this.#fill();
    }
    if (out.do === "deletion") {
      this.#scrubs.set(idKey(out.channel), out.channel);
      return this.#read(out.channel, out.deletion);
    }
    return out.do === "message" ? this.#heard(out) : [{ do: "deliver", out }];
  }

  /**
   * A message the reading gave: its views are kept with the batch that asked it until that is answered (5.2), else told now. The
   * history says when the screens have them.
   */
  #heard(out: Extract<Out, { do: "message" }>): AppEffect[] {
    const { position, request } = out;
    // A `get` cut by a dropped connection is asked again whole: a message of it already heard is not heard twice.
    if (this.#asks.wasHeard(position, request)) return [];
    const views = this.#take(out);
    const h = out.message.header;
    if (this.#link.reading.channel(h.channel)?.space) return views;
    if (this.#asks.hear(position, request, h, views)) return [];
    this.#history.arrived(h);
    return views;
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
    // One let go and asked again waits once.
    const others = (this.#waiting.get(at) ?? []).filter((w) => w.position !== out.position);
    this.#waiting.set(at, [...others, { message: out.message, position: out.position }]);
    // The space and a spare are no conversation: no view of theirs reaches the screen (personal space design 2.3).
    if (this.#link.reading.channel(h.channel)?.space) return [];
    return [{ do: "deliver", out: this.#message(h, out.position, undefined) }];
  }

  /** Whether a prompt written now is to be asked about when another thread is at work beside it (#682). False only from this device's pending change, or from an arrangement read by a reading that has reached rest in this run with no tree waiting for its key; a dropped connection keeps it. */
  get askBeside(): boolean {
    return this.#names.askBeside;
  }

  /** Whether the screens have what the start shows (design 4.3 point 5): the start set is answered, or the copy gave it. */
  get loaded(): boolean {
    return this.#history.loaded;
  }

  /**
   * The floor of `channel`, or of its thread `root`: the screens hold every message of it at or above, each thread whole (local copy
   * design 7). It is the place after the newest message, no field, of the threads not given, 0 with none. A page passes a thread the copy lacks, which
   * the relay then gives: the floor goes below it, no lower than 1 until it is given. It goes up at a reading from the
   * start, at a drop, to just above what went, and where a launch from the copy has its start set answered. A live message of a thread
   * below it does not move it up while that thread is on its way, nor does what came while the app was closed until then. The app reads
   * it to choose where a drop goes up to. With `open`, of the channel read without its `Done` threads (channel view paging design, V1): of
   * those with no state alone, since every thread not `Done` is given at the start.
   */
  floor(channel: Bytes, root?: Reference, open?: boolean): number {
    return this.#history.floor(channel, root, open);
  }

  /**
   * Asks the next page of `channel` (local copy design 5 and 7): its newest threads that are not given until their messages, fields apart,
   * reach 100, each whole. It stops above the first one that left the copy or is of controls alone, where the copy ends (design 11); when
   * that is the newest, the page ends with the relay's answer. Those the copy can draw fill it and are told at once, and the page ends. One
   * it should hold and lacks is asked of the relay beside them and told when it is answered. With none the copy can draw, the page is of
   * those it lacks and ends with the relay's answer, or at once where the relay cannot be waited for and the screens hold something below. The `page` effect comes after what it
   * told, and its `done` says that nothing older is left and nothing is still to come of a page. A thread's page, with `root`, tells at once
   * what the copy holds of a thread the screens do not have, and asks the relay for the whole of it, unless nothing of it is lacking. A drop asked
   * while a page is in flight is the caller's to avoid. With `open`, a page of the channel read without its `Done` threads (V1): of those
   * with no state.
   */
  page(channel: Bytes, now: number, root?: Reference, open?: boolean): PageAnswer {
    const page = this.#history.page(channel, root, open);
    return typeof page === "string" ? page : { page, effects: this.#view([], now) };
  }

  /**
   * Lets go of what `channel` holds below `upTo` (design 5.4; the space is refused as `page` refuses it): the messages leave this link's
   * `#waiting` and file keys, and the list of them is given back for the screens to drop. A thread stays or goes whole. One stays that is
   * open by its record, named working or not `Done`, one in `keep` (the roots the screens show running or waiting), one being asked, and
   * one whose newest item is at or above `upTo`. So do those with no state that the channel read without its `Done` threads reached (channel
   * view paging design, V2). With no `upTo` it takes all else it may. The next pages bring what went again.
   */
  drop(channel: Bytes, upTo?: number, keep: readonly Reference[] = []): Reference[] {
    const dropped = this.#history.drop(channel, upTo, keep);
    if (!dropped) return [];
    const { gone, threads } = dropped;
    this.#copy?.dropped(threads);
    this.#letGoWaiting(gone);
    this.#letGoFiles(channel);
    return [...gone.values()];
  }

  /** What a search fetched of the thread of the record `key` goes, its texts being read, unless the screens have it or the copy keeps it. */
  #release(key: string): void {
    const record = this.#link.reading.record(key);
    if (!record || this.#history.given(key) || (this.#copy && !record.left)) return;
    this.#copy?.dropped([key]);
    this.#letGoWaiting(new Set(record.positions));
    this.#released.set(idKey(record.channel), record.channel);
  }

  /** The messages at the positions `gone` wait for no key any more. */
  #letGoWaiting(gone: Pick<ReadonlySet<number>, "has">): void {
    for (const [at, list] of this.#waiting) {
      const rest = list.filter((w) => !gone.has(w.position));
      if (rest.length) this.#waiting.set(at, rest);
      else this.#waiting.delete(at);
    }
  }

  /** The keys of the files of `channel` that the screens do not hold go. */
  #letGoFiles(channel: Bytes): void {
    const k = idKey(channel);
    // A message heard into a batch still open is told at its end, with its files: its keys stay.
    const held = [...this.#history.holds(channel), ...this.#asks.heard()];
    const used = new Set<string>();
    for (const h of held)
      if (bytesEqual(h.channel, channel)) for (const b of h.blobs) used.add(`${k} ${idKey(b)}`);
    for (const key of this.#fileKeys.keys())
      if (key.startsWith(`${k} `) && !used.has(key)) this.#fileKeys.delete(key);
  }

  /**
   * The next batch of the search `run` (local copy design 8), told as a `found`: of a run not seen before the first, of the threads of its
   * scope as they are now. The copy is read at once, batch by batch, and nothing is asked of the relay for it. Then, with `older`, the
   * threads it lacks are asked whole, about one `get` of them at a time, behind what the screens ask: with no connection the batch waits
   * for one. The screens are told nothing of them, and the link keeps their texts alone, for the next runs, until `searchStop`, or until
   * a deletion read takes them.
   * `bad-input`: a channel nobody read, the space, the Panels channel, a root with no thread or with no channel.
   */
  searchOpen(run: number, ask: SearchAsk, now: number): SearchAnswer {
    if (!this.#history.loaded) return "not-ready";
    return this.#search.open(run, ask) ?? { effects: this.#view([], now) };
  }

  /** The search closes, when `run` is the current one: it ends, a batch asked tells nothing, and the texts of older threads go. */
  searchStop(run: number): void {
    this.#search.stop(run);
  }

  /**
   * Sends the `get`s owed that are not in flight, up to the window, once the reading allows; one the link refuses for now waits for the next call,
   * and a list the reading will never take is answered as the relay's refusal is, so that its batch ends and the asks behind it go.
   */
  #fetch(now: number): AppEffect[] {
    const sent: Effect[] = [];
    const { flying } = this.#asks;
    const went = this.#asks.send(now, false, flying, sent);
    this.#asks.send(now, true, flying + went, sent);
    return sent.flatMap((fx) => this.#reduce(fx));
  }

  // The waiting messages whose epoch key is now held, by epoch and in position order; one that does not open under it is dropped. One a batch holds
  // and has not told yet is told opened with the batch, in place of its unopened view. A message the screens hold unopened is told again, opened.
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
        if (!this.#asks.reopen(position, opened)) fx.push(...opened);
      }
    }
    return fx;
  }

  // A message opened now for the first time; delivered again only when it reads (`again`).
  #open(message: Message, position: number, key: Bytes, again: boolean): AppEffect[] {
    const h = message.header;
    const body = openMessage(this.#platform, key, message);
    if (!body.ok) {
      // Told though it does not open: it is waited for no longer.
      this.#names.take(position, h, body);
      if (again || this.#link.reading.channel(h.channel)?.space) return [];
      return [{ do: "deliver", out: this.#message(h, position, undefined) }];
    }
    // A message that waited for its key may have been covered by a deletion read since (design 3.6 point 1).
    if (again && this.#link.reading.hides({ h })) return [];
    const stub = this.#copy && this.#link.reading.pointStub(position);
    if (stub) this.#copy?.took(keyOf(h), [{ ...stub, body: body.value }]);
    const view = this.#opened(h, position, body.value);
    return view ? [{ do: "deliver", out: view }] : [];
  }

  /** What an opened body says to the parts that read it, whether the relay or the copy gave it, and its view for the screens: none of the space's. */
  #opened(h: MessageHeader, position: number, body: MessageBody): MessageView | undefined {
    for (const f of body.files) {
      // The first body to name a blob in a channel keeps it, by its place, since the newest thread is opened first: a later body cannot swap the key under a file shown.
      const at = `${idKey(h.channel)} ${idKey(f.blob)}`;
      if (position < (this.#fileKeys.get(at)?.position ?? Number.POSITIVE_INFINITY))
        this.#fileKeys.set(at, { key: f.fileKey, size: f.size, position });
    }
    const r = this.#link.reading;
    // A profile comes from the person's space alone: a spare is of the same class and is read as a message (design 2.3).
    const home = r.space();
    if (rowOf(h) === "profile" && home && bytesEqual(h.channel, home)) {
      this.#profiles.take(position, h, body.content);
      this.#shown.touch(h.sender);
    }
    this.#history.opened(position, h, body.content);
    // A usage comes from the person's space alone too (paged-history design 4.8).
    if (rowOf(h) === "usage" && home && bytesEqual(h.channel, home)) {
      this.#usages.take(position, h, body.content);
      this.#usageShown.touch(h.sender);
    }
    this.#names.take(position, h, { ok: true, value: body });
    return r.channel(h.channel)?.space ? undefined : this.#message(h, position, body);
  }

  /**
   * What the copy holds of the thread of the record `key`, for the screens, less what the deletions read since hide; `whole` when it lacks
   * nothing of the record. Of a thread whose steps it lacks the first message says when a step last changed.
   * `undefined` also when it lacks a message it keeps: one the relay gave by itself, as a thread's state, makes no thread.
   */
  #copied(key: string): { views: MessageView[]; whole: boolean } | undefined {
    const r = this.#link.reading;
    const held = this.#inCopy(key);
    const record = r.record(key);
    if (!held || !record) return undefined;
    const { items, whole } = held;
    const views = items.flatMap(({ position, h, body }) => {
      if (r.hides({ h })) return [];
      return (body ? this.#opened(h, position, body) : this.#message(h, position, undefined)) ?? [];
    });
    const [first, ...rest] = views;
    if (whole || !first || !record.stepped) return { views, whole };
    return { views: [{ ...first, stepped: record.stepped }, ...rest], whole };
  }

  /** The messages the copy holds of the thread of the record `key`, and whether nothing of it is lacking; `undefined` when it lacks one it keeps. */
  #inCopy(key: string): { items: CopyItem[]; whole: boolean } | undefined {
    const r = this.#link.reading;
    const items = this.#copy?.thread(key);
    const record = r.record(key);
    if (!items || !record) return undefined;
    const held = new Set(items.map((x) => x.position));
    const lacks = record.positions.filter((p) => !held.has(p) && !r.erased(p));
    return lacks.some((p) => r.copies(p)) ? undefined : { items, whole: lacks.length === 0 };
  }

  // Whether the own message of a name is in the outbox until it is read back.
  #owed = (name: Bytes): boolean => this.#outbox.awaits(name);

  /** What the device wants for the copy and was not given, its own messages that wait to be read back with it (local copy design 4). */
  #toFetch(): readonly number[] {
    const { reading } = this.#link;
    return reading.point({ owed: this.#owed, has: (p) => reading.passed(p) })?.toFetch ?? [];
  }

  /**
   * The first fill (local copy design 6): what the copy still lacks is asked behind all else, the newest first and with nothing told of it,
   * once the start's round said which threads are `Done`, so that the old ones leave before. It waits for a rest when the reading has no point.
   */
  #fill(): void {
    if (!this.#fillDue || !this.#copy?.leave(this.#platform.now())) return;
    this.#fillDue = false;
    this.#asks.askLots(lotsOf(this.#toFetch().toReversed()), () => this.#copy?.filled(), true);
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
    const hit = (h: Pick<MessageHeader, "channel" | "sender" | "name">) =>
      bytesEqual(h.channel, channel) &&
      (d.scope === "channel" || names.has(refKey({ device: h.sender, name: h.name })));
    this.#history.erase(hit);
    this.#asks.erase(hit);
    this.#search.erase(channel);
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
   * the link is at rest and its start set is answered, which `settled` says at every start: before that it holds
   * no name and no registration of its own, or those of the copy, which may be old.
   */
  pushState(): PushState | undefined {
    const r = this.#link.reading;
    const space = r.space();
    const generation = generationOf(r.devices);
    if (!space || !generation || !this.#history.settled) return undefined;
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
   * Whether the person's space has something on its way on this connection: the reading to rest and the start set, or a message of
   * the space submitted and not answered. What waits its turn behind either goes after it; `false` when nothing will.
   */
  spaceMoving(): boolean {
    const state = this.#link.state;
    if (state === "proving" || state === "reading") return true;
    if (state !== "rest") return false;
    if (!this.#history.settled) return this.#asks.flying > 0;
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
    // Nothing before the start set is answered: its read-backs come first, so that a store gone back sends no copy it could have read back (4.3 point 3).
    if (!this.#history.settled || !r.sendable || !this.#outbox.settled) return [];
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

  // Once per call, each bot whose shown usage changed in it (4.8): a usage that no longer reads or names none is `null`.
  #usageTold(): AppEffect[] {
    return this.#usageShown
      .changes(
        (bot) => this.#usages.of(bot),
        (usage) => writeItem("usage", usage),
      )
      .map(({ id: bot, value }) => ({ do: "usage", bot, usage: value }));
  }

  // The history says whether the screens hold it already (`again`).
  #message(h: MessageHeader, position: number, body: MessageBody | undefined): MessageView {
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
      again: false,
      ...(slot && { field: { slot, ...(kind && { senderKind: kind }) } }),
    };
  }
}

/** A link for the app, from the platform the host holds. */
export function appLink(platform: Platform, options: AppLinkOptions): AppLink {
  return new AppLink(platform, options);
}
