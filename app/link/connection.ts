/**
 * The app's connection to the relay (P1 design 2.4): the driver
 * of `AppLink` (`src/protocol/index.ts`), which holds the policy. This file holds what only the
 * platform can do, asked of the host (`host.ts`): the socket, the one timer, the clock, the
 * network's changes and the store. One serial queue: each event is handled to the end, its effects with it, before the
 * next, and the store's writes are synchronous, so no call reaches the link while a `persist` or a
 * `write` is unanswered, and nothing a listener calls from inside an event runs before its end.
 */
import { RenamedOnly } from "../../src/platform-js/key-files.ts";
import { AppCopy } from "../../src/protocol/app-copy.ts";
import { bytesEqual, concat } from "../../src/protocol/bytes.ts";
import type { SignedEntry } from "../../src/protocol/device-builders.ts";
import type { DeviceKeys } from "../../src/protocol/device-log.ts";
import { deviceId } from "../../src/protocol/ids.ts";
import {
  type AppEffect,
  type AppLink,
  type AppLinkOptions,
  type ArrangeAct,
  type ArrangeAnswer,
  appLink,
  type CreateError,
  type DeviceActError,
  type NameShown,
  type PageAnswer,
  type ProfileAnswer,
  type PushRegistration,
  type PushState,
  type SearchAnswer,
  type SearchAsk,
  type SendError,
  type View,
} from "../../src/protocol/index.ts";
import type { ITEM, SubmitKind } from "../../src/protocol/kinds.ts";
import { EXPORTER_LABEL, RELAY_EXPORTER_LABEL } from "../../src/protocol/labels.ts";
import type { Reference } from "../../src/protocol/messages.ts";
import type { Draft } from "../../src/protocol/outbox.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import type { Identity } from "../../src/protocol/reading.ts";
import type { RecoverOptions } from "../../src/protocol/recover.ts";
import type { Found } from "../host-interface.ts";
import { fold } from "../pages/shared/match.ts";
import type { CopyStore } from "./copy-store.ts";
import type { DialEvents, LinkHost, RelaySocket } from "./host.ts";
import { type LinkIdentity, LinkStore, LinkStoreMismatch } from "./link-store.ts";
import type { LogWord } from "./log.ts";
import { hitOf } from "./search-hit.ts";
import type { StoreHost } from "./store-disk.ts";

/** What a connection asks of the machine. */
export type ConnectionHost = Pick<LinkHost, "dial" | "monotonic" | "timer" | "onNetworkUp" | "log">;

/** Where the relay is and the id of the key it was paired with. */
export interface RelayEndpoint {
  host: string;
  port: number;
  pin: Bytes;
}

type Performed =
  | "dial"
  | "relay-proof"
  | "send"
  | "close"
  | "wake"
  | "deliver"
  | "persist"
  | "write"
  | "device-name-answered";

/**
 * What the connection tells its owner, in order: each dial and how it went, a run of the link's
 * `deliver` effects as one batch, the link's other effects as they are, what a `drop` let go of, and
 * `faulted` when the connection cannot go on, with the sentence the person reads.
 */
export type RelayEvent =
  | { do: "dialing"; purpose: Extract<AppEffect, { do: "dial" }>["purpose"] }
  /** The relay proved the pinned key over this connection, before anything it answers. */
  | { do: "reached" }
  /** A dial ended without ever getting there. `otherKey`: a relay answered and did not prove the pinned key. */
  | { do: "unreached"; otherKey: boolean }
  | { do: "delivered"; views: View[] }
  | { do: "dropped"; channel: Bytes; gone: Reference[] }
  | { do: "faulted"; sentence: string }
  | Found
  | Exclude<AppEffect, { do: Performed | "blob" | "answer" | "found" }>;

/** The relay's result code, or why there is none: send it again, nothing was sent, not an item, or the connection is over. */
export type Submitted = number | "unanswered" | "busy" | "invalid" | "ended";

/** The connection was over before the call, or the call threw. */
type Ended = { is: "ended" };
type Refused<Why> = { is: "refused"; why: Why } | Ended;

/** A device act on the log the link holds: an add built, or a removal built. */
export type DeviceRequest =
  { act: "add"; device: DeviceKeys; proof: Bytes } | { act: "remove"; target: Bytes };
export type Built = { is: "built"; entry: SignedEntry } | Refused<DeviceActError>;
/** A change of the app's outbox. `not-saved`: the write that held it failed, so the caller keeps what was typed. */
export type Queued<Why> = { is: "queued"; name: Bytes } | { is: "not-saved" } | Refused<Why>;
export type Created = { is: "created" | "not-saved"; channel: Bytes } | Refused<CreateError>;
/** `gone`: the file can no longer be read. `ended`: nothing was learned about it, so asking again is right. */
export type Fetched = { is: "file"; bytes: Bytes } | { is: "gone" } | Ended;
export type Paged = { is: "asked"; page: number } | Refused<Extract<PageAnswer, string>>;
export type SearchOpened = { is: "asked" } | Refused<Extract<SearchAnswer, string>>;
/** What a recovery reads of the log (recovery design 2.6): every epoch, the keys the log named and the current one. */
export interface RecoveryReading {
  epochs: ReturnType<AppLink["epochs"]>;
  recoveries: Bytes[];
  current: Bytes | undefined;
  /** The last generation's block lacks a secret this device holds: an old key may still be needed. */
  renewOwed: boolean;
}

/** The frames of one get so far, and the caller waiting for the file. */
interface Get {
  channel: Bytes;
  blob: Bytes;
  chunks: Bytes[];
  size: number;
  answer: (outcome: Fetched) => void;
}

export interface RelayOptions {
  host: ConnectionHost;
  /** Holds the device's keys under the names `SIGN` and `RECEIVE`. */
  platform: Platform;
  /** The public halves of those two keys. */
  keys: { signing: Bytes; receiving: Bytes };
  /** The id of the person the device was paired for. */
  person: Bytes;
  endpoint: RelayEndpoint;
  /** The link's store for these keys and this relay (`openLinkStore`): claimed here, closed when the connection ends. */
  store: LinkStore;
  /** The folder of the device's copy (local copy design 5), closed when the connection ends; with none the link keeps no copy. */
  copy?: CopyStore | undefined;
  /** Told of each event; nothing more once `stop` was called. */
  on: (event: RelayEvent) => void;
  /** The first device's entry 0 and the relay's secret: handed to the link, which drops them at the first `served`, and not kept here. */
  enrol?: AppLinkOptions["enrol"];
  recover?: RecoverOptions;
  ownName?: string;
  /** This app's version, which the relay is told before each proof; none is said when absent. */
  version?: string;
  typedName?: string;
  /** The phone's note key, as the link asks for it (`AppLinkOptions.noteKey`). */
  noteKey?: AppLinkOptions["noteKey"];
  /** Tests shorten the link's `first`, `max`, `patience` and `ask`. */
  constants?: AppLinkOptions["constants"];
  /** Tests give their own link. */
  makeLink?: typeof appLink;
}

/** `host.dial` of a relay under Pardner's two labels, a binding that fails said in the log. */
export const dialAt = (
  link: Pick<LinkHost, "dial" | "log">,
  { host, port }: Pick<RelayEndpoint, "host" | "port">,
  events: Omit<DialEvents, "failed">,
) =>
  link.dial(
    { host, port, exporterLabel: EXPORTER_LABEL, relayExporterLabel: RELAY_EXPORTER_LABEL },
    { ...events, failed: () => link.log("dial-failed") },
  );

/** The link's store as the link opens it: what a load starts again from is logged. */
export const openLinkStore = (
  host: StoreHost & Pick<LinkHost, "log">,
  folder: string,
  identity: LinkIdentity,
  exclude: (path: string) => void,
): LinkStore => new LinkStore(host, folder, identity, exclude, (word) => host.log(word));

/** The connection cannot go on: the message says why, in words alone. */
class Fault extends Error {}

const sentence = (why: string) =>
  `Pardner stopped its connection: Pardner's protocol code stopped (${why}). Retry, or quit Pardner and open it again.`;

/** An event of the queue; `drop` answers its caller when the connection ends before it ran. */
interface Task {
  run: () => void;
  drop?: () => void;
}

export class RelayConnection {
  /** This device's id, which a message it writes names where its header carries its sender (a field message's `re`). */
  readonly self: Bytes;
  #link: AppLink;
  #host: ConnectionHost;
  #endpoint: RelayEndpoint;
  #store: LinkStore;
  #copy: CopyStore | undefined;
  #copyLeft = false; // the copy is about to be erased: nothing more of it is written
  #on: (event: RelayEvent) => void;
  #queue: Task[] = [];
  #draining = false;
  #started = false;
  #stopped = false; // `stop` was called: nothing more is told or dialled
  #final = false; // the link is over: the connection ends after the event in hand
  #ended = false;
  #ending: (() => void)[] = [];
  #sockets = new Map<number, RelaySocket>();
  #ready = new Set<number>(); // the dials that reached the relay and have not ended
  #otherKey = 0; // the last dial whose relay did not prove the pinned key
  #conn = 0; // the last connection dialled
  #pending = new Map<number, (code: number | "unanswered" | "ended") => void>();
  #fetches = new Map<number, Get>();
  #firstWrite: boolean | undefined; // whether the first outbox write of the call in hand was stored
  /** The name that takes the push registration back, while the relay has not answered it. */
  #withdrawal: { name?: Bytes; readonly done: (taken: boolean) => void } | undefined; // `name`: the message that takes it back, once queued
  #failed = false; // a call threw since this drain began
  #disarm: (() => void) | undefined; // set while the timer is armed
  #unwatch: (() => void) | undefined;
  #query = ""; // what the search that goes looks for
  #last = 0; // the time the link was last given: it is never given an earlier one

  /**
   * Claims `store` and makes the link from what it holds; a store of other keys or another relay, one
   * already claimed or one that cannot be read throws, as an `enrol` or a `recover` of the wrong shape
   * does. A store and a copy this throws for stay their owner's to close.
   */
  constructor(o: RelayOptions) {
    const { host } = o;
    this.#host = host;
    this.#endpoint = o.endpoint;
    this.#store = o.store;
    const disk = o.copy;
    this.#copy = disk;
    this.#on = o.on;
    const { signing, receiving } = o.keys;
    this.self = deviceId(o.platform, o.keys);
    const { identity } = o.store;
    if (
      !bytesEqual(identity.signing, signing) ||
      !bytesEqual(identity.receiving, receiving) ||
      !bytesEqual(identity.relay, o.endpoint.pin)
    )
      throw new LinkStoreMismatch("the link's store belongs to other keys or another relay");
    o.store.claim();
    try {
      const stored = o.store.load();
      const outbox = o.store.loadOutbox();
      this.#link = (o.makeLink ?? appLink)(o.platform, {
        relay: o.endpoint.pin,
        person: o.person,
        signing,
        receiving,
        ...(stored && { stored }),
        ...(outbox && { outbox }),
        ...(disk && { copy: (of) => new AppCopy({ ...of, disk }) }),
        ...(o.enrol && { enrol: o.enrol }),
        ...(o.ownName !== undefined && { ownName: o.ownName }),
        ...(o.version !== undefined && { version: o.version }),
        ...(o.typedName !== undefined && { typedName: o.typedName }),
        ...(o.noteKey && { noteKey: o.noteKey }),
        ...(o.constants && { constants: o.constants }),
      });
      if (o.recover && !this.#link.recover(o.recover).ok)
        throw new Error("the link refused the recovery's options");
    } catch (error) {
      o.store.release();
      throw error;
    }
  }

  /** The sockets held now, for tests. */
  get sockets(): number {
    return this.#sockets.size;
  }

  /** Starts dialling and watching the network; after `stop` it does nothing. */
  start(): void {
    if (this.#started || this.#stopped) return;
    this.#started = true;
    this.#unwatch = this.#host.onNetworkUp(
      () => this.networkUp(),
      () => this.#host.log("network-unread"),
    );
    this.#queue.unshift({
      run: () => {
        let effects: AppEffect[];
        try {
          effects = this.#link.start(this.#time());
        } catch {
          // No socket and no timer yet: nothing would ever call the link again.
          throw new Fault("it could not start");
        }
        this.#perform(effects);
      },
    });
    this.#drain();
  }

  /** Saves the copy unless it was left, ends the connection and the dialling, and gives the stores back; resolves when that is done. */
  stop(): Promise<void> {
    this.#stopped = true;
    if (!this.#started) this.#end();
    if (this.#ended) return Promise.resolve();
    return new Promise((resolve) => {
      this.#ending.push(resolve);
      this.#push(() => {
        this.#final = true; // whatever the two throw
        this.#saveCopy(true);
        this.#perform(this.#link.stop(this.#time()));
      });
    });
  }

  /** The network came back, or the Mac woke: a back-off is cut short, a connection at rest asks. */
  networkUp(): void {
    this.#push(() => this.#perform(this.#link.networkUp(this.#time())));
  }

  /** Saves the copy now, as the app leaves the screen; resolves when that is done. */
  saveCopy(): Promise<void> {
    return this.#call<void>(undefined, (answer) => {
      this.#saveCopy(true);
      answer();
    });
  }

  /** The owner is about to erase the copy: from now on nothing of it is saved, at the stop either. */
  leaveCopy(): void {
    this.#copyLeft = true;
  }

  /** What of the copy is due after an event, whose writes the store has answered by then (local copy design 6); all of it when `quitting`. */
  #saveCopy(quitting = false): void {
    if (this.#copy && !this.#copyLeft) this.#link.saveCopy(quitting);
  }

  /** Sends one item at rest and says what came of it: the relay's answer to `heard` too, in its own turn, before the copy is saved after it. */
  submit(
    kind: Exclude<SubmitKind, typeof ITEM.deletion>,
    signed: Bytes,
    sig: Bytes,
    heard?: (answer: Submitted) => void,
  ): Promise<Submitted> {
    return this.#call<Submitted>("ended", (answer) => {
      const sent = this.#link.submit(kind, signed, sig, this.#time());
      if (typeof sent === "string") return answer(sent);
      this.#pending.set(sent.request, (code) => {
        heard?.(code);
        answer(code);
      });
      this.#perform(sent.effects);
    });
  }

  /**
   * Gives the running link its enrolment again (the secret typed again after `enrol-refused`) and
   * dials at once. False when the link cannot frame it or the connection has ended.
   */
  enrol(value: NonNullable<AppLinkOptions["enrol"]>): Promise<boolean> {
    return this.#call(false, (answer) => {
      const taken = this.#link.enrol(value.secret, value.signed, value.sig).ok;
      answer(taken);
      if (taken) this.#perform(this.#link.networkUp(this.#time()));
    });
  }

  /** The token's hash of an open text (entry design 4), or `undefined` to stop saying it. */
  invite(hashed: Bytes | undefined): void {
    this.#push(() => this.#perform(this.#link.invite(hashed, this.#time())));
  }

  /** Builds and signs a device's entry against the log the link holds and sends nothing: the caller keeps it pending, then `submit`s kind 1. */
  build(request: DeviceRequest): Promise<Built> {
    return this.#call<Built>({ is: "ended" }, (answer) => {
      const now = this.#time();
      if (request.act === "remove") {
        const made = this.#link.removeDevice(request.target, now);
        return answer(
          made.ok ? { is: "built", entry: made.value } : { is: "refused", why: made.error },
        );
      }
      const made = this.#link.addDevice({ device: request.device, proof: request.proof }, now);
      answer(made.ok ? { is: "built", entry: made.value } : { is: "refused", why: made.error });
    });
  }

  /** Makes a channel with its name, kept in the app's outbox before anything is sent. */
  createChannel(name: string): Promise<Created> {
    return this.#call<Created>({ is: "ended" }, (answer) => {
      const made = this.#link.createChannel({ name }, this.#time());
      if (typeof made === "string") return answer({ is: "refused", why: made });
      const stored = this.#saved(made.effects);
      answer({ is: stored ? "created" : "not-saved", channel: made.channel });
    });
  }

  /** Queues a message in the outbox of `channel`. */
  send(channel: Bytes, draft: Draft): Promise<Queued<SendError>> {
    return this.#queued((now) => this.#link.send(channel, draft, now));
  }

  /** Sets a name the person typed: `channel-name` names the channel `target`, `device` this device; the person's is `setProfile`'s. */
  setName(
    row: NameShown["row"],
    target: Bytes | undefined,
    text: string,
  ): Promise<Queued<SendError>> {
    return this.#queued((now) => this.#link.setName(row, target, text, now));
  }

  /** What the link reads of the iPhone's notifications (`AppLink.pushState`): none until it is at rest. */
  pushState(): Promise<PushState | undefined> {
    return this.#call<PushState | undefined>(undefined, (answer) => answer(this.#link.pushState()));
  }

  /** Sets this device's push registration, or takes it back with `undefined` (in the device's name message, with the name it has). */
  setPush(push: PushRegistration | undefined): Promise<Queued<SendError>> {
    return this.#queued((now) => this.#link.setPush(push, now));
  }

  /**
   * Takes the push registration back for a person being removed (iPhone push design 11.1): `true` once the relay accepted
   * the name that holds none. While connected it waits for its turn: the reading to reach rest, a message of the space in
   * flight to be answered. `false` as soon as the name cannot go on this connection (not connected, no key, a name refused,
   * the space stuck or owing an epoch, nothing to take back), the connection drops or the relay answers otherwise. It has
   * no time limit of its own: the link's patience bounds what it waits for.
   */
  withdrawPush(): Promise<boolean> {
    return this.#call<boolean>(false, (answer) => {
      this.#withdrawal = { done: answer }; // judged after this event, as after each one
    });
  }

  /** The withdrawal in hand after an event: its name queued once the link says what it holds, given up once nothing moves. */
  #withdraw(): void {
    const withdrawal = this.#withdrawal;
    if (!withdrawal) return;
    // Nothing on its way, so no answer of the relay will come for it.
    if (!this.#queueWithdrawal(withdrawal) || !this.#link.spaceMoving()) this.#withdrawn(false);
  }

  /** The name that takes the registration back, queued once: `false` when there is none to take back or it cannot be queued. */
  #queueWithdrawal(withdrawal: { name?: Bytes }): boolean {
    const state = withdrawal.name ? undefined : this.#link.pushState();
    if (!state) return true; // queued already, or not told yet what the relay holds
    // A pending name counts even when it holds none: its answer may have come already, or the registration before it
    // was never read back. So the withdrawal always sends its own name, and waits for that one.
    if (state.refused || (!state.pending && !state.registration)) return false;
    const made = this.#link.setPush(undefined, this.#time());
    if (typeof made === "string" || !this.#saved(made.effects)) return false;
    withdrawal.name = made.name;
    return true;
  }

  #withdrawn(taken: boolean): void {
    const withdrawal = this.#withdrawal;
    this.#withdrawal = undefined;
    withdrawal?.done(taken);
  }

  /** Queues the person's change to their profile: its name, its icon or both. */
  setProfile(patch: {
    name?: string;
    icon?: Bytes | null;
  }): Promise<Queued<Extract<ProfileAnswer, string>>> {
    return this.#queued<Extract<ProfileAnswer, string>>((now) => this.#link.setProfile(patch, now));
  }

  /** Whether the person asks to be asked before a prompt is written beside another thread at work (#682), as the link says: true while it has no arrangement it can go by. */
  get askBeside(): boolean {
    return this.#link.askBeside;
  }

  /** An act on the sidebar's sections, or on the person's `askBeside`, which the same arrangement holds. */
  arrange(act: ArrangeAct): Promise<Queued<Extract<ArrangeAnswer, string>>> {
    return this.#queued<Extract<ArrangeAnswer, string>>((now) => this.#link.arrange(act, now));
  }

  /** Queues the deletion of `targets` in `channel`, signed here and kept in the outbox until it is read back. */
  deleteMessages(channel: Bytes, targets: Reference[]): Promise<Queued<SendError>> {
    return this.#queued((now) => this.#link.deleteMessages(channel, targets, now));
  }

  /** Queues the deletion of the whole of `channel`, which a device of an admin of it can ask. */
  deleteChannel(channel: Bytes): Promise<Queued<SendError>> {
    return this.#queued((now) => this.#link.deleteChannel(channel, now));
  }

  /** Gives the link a recovery key, for opening the epochs sealed to it. False when it refused the key or the connection ended. */
  holdRecovery(identity: Identity): Promise<boolean> {
    return this.#call(false, (answer) => {
      const held = this.#link.holdRecovery(identity, this.#time());
      answer(held.ok);
      if (held.ok) this.#perform(held.effects);
    });
  }

  /** The epochs, the recovery keys and the current one, as the link's reading holds them; `null` when the connection ended. */
  recoveryReading(): Promise<RecoveryReading | null> {
    return this.#call<RecoveryReading | null>(null, (answer) =>
      answer({
        epochs: this.#link.epochs(),
        recoveries: this.#link.recoveries(),
        current: this.#link.currentRecovery(),
        renewOwed: this.#link.renewOwed(),
      }),
    );
  }

  /** Whether the person is the one member of `channel`, as the link's reading holds it. */
  aloneIn(channel: Bytes): Promise<boolean> {
    return this.#call(false, (answer) => answer(this.#link.aloneIn(channel)));
  }

  /** The channels the person is alone in that carry `name`. */
  ownAloneNamed(name: string): Promise<Bytes[]> {
    return this.#call<Bytes[]>([], (answer) => answer(this.#link.ownAloneNamed(name)));
  }

  /** Fetches the file a message of `channel` names by `blob`, whole and opened. */
  fetch(channel: Bytes, blob: Bytes): Promise<Fetched> {
    return this.#call<Fetched>({ is: "ended" }, (answer) => {
      const sent = this.#link.getBlob(channel, blob, this.#time());
      // A blob no opened message names yet, or a link that takes no get now, is asked again later;
      // an id of another shape is a file that cannot be read.
      if (typeof sent === "string") return answer({ is: sent === "bad-input" ? "gone" : "ended" });
      this.#fetches.set(sent.request, { channel, blob, chunks: [], size: 0, answer });
      this.#perform(sent.effects);
    });
  }

  /**
   * Asks the next page of `channel`, or of its thread `root`. Its messages, then its `page` effect with
   * the answer's number, come as events: later, once the relay answered, or before this call's answer
   * when there is nothing to ask the relay for.
   */
  page(channel: Bytes, root?: Reference, open?: boolean): Promise<Paged> {
    return this.#call<Paged>({ is: "ended" }, (answer) => {
      const asked = this.#link.page(channel, this.#time(), root, open);
      if (typeof asked === "string") return answer({ is: "refused", why: asked });
      this.#perform(asked.effects);
      answer({ is: "asked", page: asked.page });
    });
  }

  /** The floor of `channel` or of its thread `root`: every message at or above it is held, field messages apart. Null once the connection ended. */
  floor(channel: Bytes, root?: Reference, open?: boolean): Promise<number | null> {
    return this.#call<number | null>(null, (answer) =>
      answer(this.#link.floor(channel, root, open)),
    );
  }

  /** Lets go of what `channel` holds below `upTo`, or all a drop may with none, except the threads of `keep`; what went is told as `dropped`. */
  drop(channel: Bytes, upTo: number | undefined, keep: Reference[]): Promise<void> {
    return this.#call<void>(undefined, (answer) => {
      const gone = this.#link.drop(channel, upTo, keep);
      if (gone.length) this.#tell({ do: "dropped", channel, gone });
      answer();
    });
  }

  /** Asks the next batch of the search `run` for `query`: what it found comes as a `found` event. */
  searchOpen(run: number, query: string, ask: SearchAsk): Promise<SearchOpened> {
    return this.#call<SearchOpened>({ is: "ended" }, (answer) => {
      const opened = this.#link.searchOpen(run, ask, this.#time());
      if (typeof opened === "string") return answer({ is: "refused", why: opened });
      this.#query = query;
      this.#perform(opened.effects);
      answer({ is: "asked" });
    });
  }

  /** The search closes, when `run` is the current one: nothing more of it is told. */
  searchStop(run: number): Promise<void> {
    return this.#call<void>(undefined, (answer) => {
      this.#link.searchStop(run);
      answer();
    });
  }

  /** A call of the app's outbox: the link's refusal, or the item's name once its effects ran. */
  #queued<Why extends string>(
    act: (now: number) => { name: Bytes; effects: AppEffect[] } | Why,
  ): Promise<Queued<Why>> {
    return this.#call<Queued<Why>>({ is: "ended" }, (answer) => {
      const made = act(this.#time());
      if (typeof made === "string") return answer({ is: "refused", why: made });
      answer(this.#saved(made.effects) ? { is: "queued", name: made.name } : { is: "not-saved" });
    });
  }

  /** Performs an outbox call's effects and says whether its first write, which holds the call's own change, was stored. */
  #saved(effects: AppEffect[]): boolean {
    this.#firstWrite = undefined;
    this.#perform(effects);
    return this.#firstWrite ?? true;
  }

  /** Queues a call of the owner's: answered once, with `ended` when it cannot run or throws. */
  #call<T>(ended: T, act: (answer: (value: T) => void) => void): Promise<T> {
    if (this.#ended) return Promise.resolve(ended);
    return new Promise((resolve) => {
      this.#queue.push({
        run: () => {
          try {
            act(resolve);
          } catch (error) {
            resolve(ended);
            throw error;
          }
        },
        drop: () => resolve(ended),
      });
      this.#drain();
    });
  }

  #push(run: () => void): void {
    if (this.#ended) return;
    this.#queue.push({ run });
    this.#drain();
  }

  /** Runs the events one at a time; one already running takes what is added meanwhile. */
  #drain(): void {
    if (this.#draining || !this.#started) return;
    this.#draining = true;
    this.#failed = false;
    while (!this.#final) {
      const task = this.#queue.shift();
      if (!task) break;
      try {
        task.run();
        if (!this.#final) {
          this.#withdraw();
          this.#saveCopy();
        }
      } catch (error) {
        this.#withdrawn(false); // the event threw: the connection is dropped, or ends
        if (error instanceof Fault) this.#fault(error.message);
        else this.#threw(this.#conn);
      }
      // A throw that left no event queued, no socket and no timer: nothing would call the link again.
      const stranded = !this.#queue.length && !this.#sockets.size && !this.#disarm;
      if (this.#failed && stranded && !this.#final) this.#fault("it could not go on");
    }
    this.#draining = false;
    if (this.#final) this.#end();
  }

  /** The connection cannot go on: its owner is told why, and it ends after the event in hand. */
  #fault(why: string): void {
    this.#tell({ do: "faulted", sentence: sentence(why) });
    this.#final = true;
  }

  /** The link threw (a hostile relay or bot, or a defect): that connection ends, its `closed` comes through the queue, and the loop goes on while something is left to call the link. */
  #threw(conn: number): void {
    this.#failed = true;
    this.#host.log("call-failed");
    this.#sockets.get(conn)?.close();
  }

  #end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#disarm?.();
    this.#unwatch?.();
    for (const socket of this.#sockets.values()) socket.close();
    this.#sockets.clear();
    for (const answer of this.#pending.values()) answer("ended");
    this.#pending.clear();
    this.#withdrawn(false);
    for (const get of this.#fetches.values()) get.answer({ is: "ended" });
    this.#fetches.clear();
    // Closed before the claim is given back, so no claim lands on a store about to close; the
    // folder's lock goes now, and the owner may erase the store at once, as the copy's.
    this.#store.close();
    this.#store.release();
    this.#copy?.close();
    for (const task of this.#queue.splice(0)) task.drop?.();
    for (const done of this.#ending.splice(0)) done();
  }

  /** The time for the link: the host's clock, which counts the time asleep, never earlier than the last given nor than a deadline `at` the timer fired for. */
  #time(at = 0): number {
    this.#last = Math.max(this.#last, at, this.#host.monotonic());
    return this.#last;
  }

  #tell(event: RelayEvent): void {
    if (this.#stopped) return; // an owner that stopped this connection may hold another's state by now
    try {
      this.#on(event);
    } catch {
      this.#host.log("listener-failed"); // the effects after it still run: a `persist` must be answered
    }
  }

  /** The effects in order, each on its own: a throw is logged and the rest still run, then the connection is dropped. */
  #perform(effects: AppEffect[]): void {
    const conn = this.#conn; // the connection a throw is about: a dial in this list replaces #conn
    // A run of `deliver` effects is one event, told before any effect of another kind.
    let views: View[] = [];
    const flush = () => {
      if (views.length) this.#tell({ do: "delivered", views });
      views = [];
    };
    for (const fx of effects) {
      if (fx.do !== "deliver") flush();
      try {
        if (fx.do === "deliver") {
          if (fx.out.do === "put-back" || fx.out.do === "fault") this.#final = true;
          views.push(fx.out);
        } else this.#effect(fx);
      } catch (error) {
        if (error instanceof Fault) throw error;
        this.#threw(conn);
      }
    }
    flush();
  }

  #effect(fx: Exclude<AppEffect, { do: "deliver" }>): void {
    switch (fx.do) {
      case "dial":
        this.#dial(fx.conn, fx.purpose);
        break;
      case "relay-proof":
        if (!fx.holds) {
          this.#otherKey = fx.conn;
          this.#host.log("relay-other-key");
        } else if (this.#sockets.has(fx.conn)) {
          this.#ready.add(fx.conn);
          this.#tell({ do: "reached" });
        }
        break;
      case "send":
        // A chunk of a put is reported once written out: the link sends the next one then. A write
        // that failed reports nothing: the socket's `closed` starts the put again.
        this.#sockets
          .get(fx.conn)
          ?.send(
            fx.bytes,
            fx.paced
              ? () => this.#push(() => this.#perform(this.#link.sent(fx.conn, this.#time())))
              : undefined,
          );
        break;
      case "close": {
        if (fx.why !== undefined) this.#host.log("connection-dropped");
        if (fx.refused !== undefined) this.#host.log("give-back-refused");
        const socket = this.#sockets.get(fx.conn);
        if (!socket) break;
        this.#sockets.delete(fx.conn);
        socket.close();
        // Its `closed` finds the socket gone, so a dial that never reached the relay is told here.
        if (!this.#ready.has(fx.conn))
          this.#tell({ do: "unreached", otherKey: this.#otherKey === fx.conn });
        break;
      }
      case "wake":
        this.#arm(fx.at);
        break;
      case "persist":
        this.#persisted(fx.what);
        break;
      case "key-store-failed":
        this.#host.log("call-failed"); // a call of the protocol package threw, and it went on
        break;
      case "write":
        this.#written(fx.outbox);
        break;
      case "device-name-answered":
        if (this.#withdrawal?.name && bytesEqual(this.#withdrawal.name, fx.name))
          this.#withdrawn(fx.code === 0);
        break;
      case "blob": {
        const get = this.#fetches.get(fx.request);
        if (!get) break;
        // The link orders the frames: one out of order fails the fetch whole.
        if (fx.offset !== get.size) {
          this.#fetches.delete(fx.request);
          get.answer({ is: "gone" });
          break;
        }
        get.chunks.push(fx.chunk);
        get.size += fx.chunk.length;
        break;
      }
      case "answer": {
        const get = this.#fetches.get(fx.request);
        if (get) {
          this.#fetches.delete(fx.request);
          this.#opened(get, fx.code);
          break;
        }
        this.#pending.get(fx.request)?.(fx.code);
        this.#pending.delete(fx.request);
        break;
      }
      case "found": {
        const needle = fold(this.#query);
        const { views, ...told } = fx;
        const hits = views.flatMap((view) => hitOf(view, this.#query, needle) ?? []);
        this.#tell({ ...told, hits });
        break;
      }
      default:
        // The link stops itself after these (`recovery`: the log of a reading, a refusal 2 or 3, a
        // fault, a log behind the floor; a 6 marks a put-back): the connection ends and gives the store back.
        if (fx.do === "recovery-log" || (fx.do === "recovery" && finishes(fx.outcome)))
          this.#final = true;
        this.#tell(fx);
    }
  }

  /** The end of a get: its caller is answered, also when opening the file throws. */
  #opened(get: Get, code: number | "unanswered"): void {
    try {
      get.answer(this.#whole(get, code));
    } catch (error) {
      get.answer({ is: "ended" });
      throw error;
    }
  }

  #whole(get: Get, code: number | "unanswered"): Fetched {
    if (code !== 0) return { is: code === "unanswered" ? "ended" : "gone" };
    const file = this.#link.openFile(get.channel, get.blob, concat(get.chunks));
    if (file.ok) return { is: "file", bytes: file.value };
    // A key the link no longer holds (the relay's incarnation changed meanwhile) is not a lost file.
    return { is: file.error === "unknown" ? "ended" : "gone" };
  }

  /** Whether the store wrote; a write no link of this store could make is final. */
  #stored(write: () => void, what: string, failed: LogWord): boolean {
    try {
      write();
    } catch (error) {
      // The package and this store disagree: asking again would fail again, for good.
      if (error instanceof LinkStoreMismatch)
        throw new Fault(`the link asked the store for ${what} it cannot make: ${error.message}`);
      // `RenamedOnly` took effect: only the flush of its folder failed.
      if (error instanceof RenamedOnly) return true;
      this.#host.log(failed);
      return false;
    }
    return true;
  }

  /** A `persist` ends its list: the write, then what the link gives once it is answered. */
  #persisted(what: Extract<AppEffect, { do: "persist" }>["what"]): void {
    const ok = this.#stored(() => this.#store.write(what), "a write", "store-write-failed");
    this.#perform(this.#link.persisted(ok, this.#time()));
  }

  /** A `write` of the app's outbox ends its list as a `persist` does. */
  #written(outbox: Extract<AppEffect, { do: "write" }>["outbox"]): void {
    const write = () => this.#store.writeOutbox(outbox);
    const ok = this.#stored(write, "an outbox write", "outbox-write-failed");
    this.#firstWrite ??= ok;
    this.#perform(this.#link.written(ok, this.#time()));
  }

  /**
   * The one timer. The link repeats its `wake` after every call and each one arms it again: a timer
   * can fire a millisecond before its deadline, and the tick is then given the deadline itself.
   */
  #arm(at: number): void {
    this.#disarm?.();
    if (this.#final) return;
    this.#disarm = this.#host.timer(Math.max(0, at - this.#host.monotonic()), () => {
      this.#disarm = undefined;
      this.#push(() => this.#perform(this.#link.tick(this.#time(at))));
    });
  }

  #dial(conn: number, purpose: Extract<AppEffect, { do: "dial" }>["purpose"]): void {
    if (this.#final || this.#stopped) return;
    this.#conn = conn;
    this.#tell({ do: "dialing", purpose });
    if (this.#stopped) return; // the owner stopped it from inside that event
    const dialed = dialAt(this.#host, this.#endpoint, {
      opened: (binding, relayBinding) =>
        this.#push(() =>
          this.#perform(this.#link.opened(conn, binding, relayBinding, this.#time())),
        ),
      received: (bytes) =>
        this.#push(() => this.#perform(this.#link.received(conn, bytes, this.#time()))),
      closed: () =>
        this.#push(() => {
          // One the `close` effect ended was told then.
          const known = this.#sockets.delete(conn);
          if (!this.#ready.delete(conn) && known) this.#tell({ do: "unreached", otherKey: false });
          this.#perform(this.#link.closed(conn, this.#time()));
        }),
    });
    if (dialed.is === "socket") {
      this.#sockets.set(conn, dialed.socket);
      return;
    }
    this.#host.log("dial-failed");
    this.#tell({ do: "unreached", otherKey: false });
    // No socket will bring its `closed`.
    this.#push(() => this.#perform(this.#link.closed(conn, this.#time())));
  }
}

const finishes = (outcome: Extract<AppEffect, { do: "recovery" }>["outcome"]): boolean =>
  "fault" in outcome ||
  "behind" in outcome ||
  ("refused" in outcome && [2, 3, 6].includes(outcome.refused));
