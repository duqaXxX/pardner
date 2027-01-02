/**
 * The pairing's controller (P1 design 2.5): the launch table,
 * the one connection and its events, the light, the relay's state, the retyped secret, Cancel, Pair
 * again, Retry, the relay's address, the erase, and the recovery key's sheet and entry (`sheet.ts`).
 * The first device's set-up is `setup.ts`'s, and the stored recovery's resume is `recovery.ts`'s.
 *
 * There is no lock: the process is one thread, so what runs between two awaits is not interrupted.
 * Four things order what does await: the events of a connection are
 * handled one after another and dropped once it is not the running one; `serially` is the one queue
 * of the acts that write the store around a wait; `Pair again`, `Retry` and a recovery's start run
 * one at a time; and a later stop waits for an earlier one.
 *
 * A connection is started in this order: the link store, the connection, `hub.reset()`, each
 * `connecting`, then `start()`. Its `on` calls `hub.heard(event)` and each `heard` in the same turn,
 * then queues the pairing's own handling and each `handle`.
 */

import { RenamedOnly } from "../../src/platform-js/key-files.ts";
import { KeyStoreFault } from "../../src/platform-js/key-store.ts";
import { type ComposedPlatform, createPlatform } from "../../src/platform-js/platform.ts";
import { bytesEqual, toHex } from "../../src/protocol/bytes.ts";
import { RECEIVE, SIGN, type View } from "../../src/protocol/index.ts";
import type { ITEM, SubmitKind } from "../../src/protocol/kinds.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { RecoverOptions } from "../../src/protocol/recover.ts";
import { readAddress, relayAddress } from "../../src/relay-address.ts";
import { serial } from "../../src/serial.ts";
import {
  type Device,
  type DevicesState,
  type Events,
  failedPhase,
  type Phase,
  type Results,
} from "../host-interface.ts";
import {
  KEYS_WITHOUT_STORE,
  LINK_FAULT,
  MALFORMED_STORE,
  NEWER_STORE,
  NO_ENCLAVE,
  PUT_BACK,
  RETRY,
  STORE_FAILED,
} from "./advice.ts";
import {
  RelayConnection,
  type RelayEvent,
  type RelayOptions,
  type Submitted,
} from "./connection.ts";
import type { CopyStore } from "./copy-store.ts";
import { NO_DEVICES } from "./devices-state.ts";
import { createEntering } from "./entering.ts";
import type { Codec, LinkHost } from "./host.ts";
import type { Hub } from "./hub.ts";
import { PairingFault, type PairingState, removable } from "./pairing-store.ts";
import { reason, sentence } from "./problem.ts";
import { dropRecoveryKeys, launchRecovery } from "./recovery.ts";
import type { Forms } from "./setup.ts";
import { type Answered, createAsks } from "./sheet.ts";
import type { Stores } from "./stores.ts";
import type { Handlers } from "./table.ts";

/** The requests this controller answers; the recovery's are `devices.ts`'s. */
export type PairingChannel =
  | "pairing:cancel"
  | "pairing:pair-again"
  | "pairing:retry"
  | "pairing:enter"
  | "pairing:confirm-entry"
  | "pairing:change-relay"
  | "pairing:sheet-answer"
  | "pairing:key-answer"
  | "pairing:recovery-key"
  | "copy:save";

/** What `init` gave, and what the process made for it. */
export interface LinkEnvironment {
  /** The machine (`host.ts`); its port is the entry's (`main.ts`). */
  readonly host: Omit<LinkHost, "port">;
  readonly data: string;
  readonly set: "release" | "dev";
  /** What this link runs on. */
  readonly device: Device;
  /** This Mac's name, which the device that lets it in is shown. */
  readonly ownName?: string | undefined;
  /** This app's version, which the relay is told (messages design 11). */
  readonly version?: string | undefined;
  /** `<app group>/<app>/push`, which the iPhone alone has: its notification extension reads what the link writes there. */
  readonly pushFolder?: string | undefined;
  /** What writes `entry.json` there, the iPhone's alone as the folder is. */
  readonly codec?: Codec | undefined;
  readonly hub: Hub;
  /** Opens the stores under `data`; throws what a store or the addon throws, and then holds nothing. */
  openStores(): Stores;
  /** Makes a connection; the tests give one they speak for. */
  readonly connect?: (options: RelayOptions) => RelayConnection;
}

/** What `devices.ts` and `channels.ts` hang on the pairing. */
export interface LinkHooks {
  /** A connection is about to start, after the `reset`: what the last one told is not this one's. */
  connecting?(connection: RelayConnection): void;
  /** An event of the running connection, in the driver's own turn: for state a stop must not overtake. */
  heard?(event: RelayEvent): void;
  /** The same event after the pairing handled it; the next event waits for the answer. */
  handle?(event: RelayEvent): void | Promise<void>;
  /** The connection was stopped. */
  stopped?(): void;
  /** Everything of the pairing is being erased, inside `eraseAll`, before the keys go. */
  erasing?(): void | Promise<void>;
  /** The devices as they read with no connection yet: said at launch, over what main kept. */
  devices?(): DevicesState;
  /** The phone's note key now, for the running connection (`AppLinkOptions.noteKey`). */
  noteKey?(): Bytes | undefined;
  /**
   * `pairing:cancel` while the phase is `recovering`, except at `type-key`: there, as at a sheet,
   * the pairing ends what is asked as `cancelled` and the code that asked it decides.
   */
  cancelRecovery?(): Promise<Results["pairing:cancel"]>;
}

/** What the pairing offers the two files beside it. */
export interface PairingCore {
  readonly env: LinkEnvironment;
  /** The open stores; throws while there are none. */
  stores(): Stores;
  /** The platform over the stores' keys, one for the process. */
  platform(): ComposedPlatform;
  /**
   * The pairing held: the last one written, or the one a launch read past `keys-made` with both keys.
   * None otherwise, whatever the file holds: what is on disk is `stores().pairing.load()`.
   */
  state(): PairingState | undefined;
  /**
   * Writes it whole, then holds it; throws what the store throws and holds the last one written. A
   * write whose file is in place and whose folder's flush failed counts as written.
   */
  write(state: PairingState): void;
  /** `write`, or the fault `Pardner could not save the pairing` and `false`. */
  save(state: PairingState): boolean;
  phase(): Phase;
  /** Holds the phase and publishes `link:phase`. */
  setPhase(phase: Phase): void;
  /** Sets the fault `failed`, which says `advice`. */
  failed(advice: string): void;
  /** The public halves of this Mac's two keys; throws a `KeyStoreFault` when one cannot be read. */
  deviceKeys(): { kind: "app"; signing: Bytes; receiving: Bytes };
  /** The app quits: nothing more is started, written or erased. */
  readonly isShutDown: boolean;
  /** `pairing:cancel` asked the act in hand to stop; the act that starts one clears it. */
  cancelRequested: boolean;
  /** The running connection, none while stopped. */
  connection(): RelayConnection | undefined;
  /** Makes the connection of `state` and starts it; call it with none running. */
  startConnection(state: PairingState, recover?: RecoverOptions): void;
  /** Resolves once the connection ended and gave its store back. */
  stopConnection(): Promise<void>;
  /** Places a device log entry on the running connection; an answer `removed` ends this pairing. */
  submit(
    kind: Exclude<SubmitKind, typeof ITEM.deletion>,
    signed: Bytes,
    sig: Bytes,
  ): Promise<Submitted>;
  /** Stops the connection on a fault of the protocol's code, said as the `failed` fault. */
  hostFaulted(why: string): Promise<void>;
  /** The connection, the keys, the link's files, the avatars, the card edits and, unless kept, the pairing; in that order. */
  eraseAll(options?: { keepingPairing?: boolean }): Promise<void>;
  /** The devices' one queue: `work` runs once every turn before it ended. Not reentrant, and `eraseAll` takes a turn. */
  serially<T>(work: () => Promise<T>): Promise<T>;
  /**
   * The queue of the acts that one screen offers together: `act` runs once those before it ended.
   * Not reentrant. It may take a turn of `serially`, never the reverse, and it waits for no person.
   */
  inTurn<T>(act: () => Promise<T>): Promise<T>;
  /**
   * Shows the recovery key that `platform().showRecovery` has just handed over: phase `sheet`,
   * resolved by `pairing:sheet-answer`. Call it from `setting-up` or the recovery's step `starting`;
   * from any other phase it is not shown and answers `stopped`.
   *
   * A pending sheet or entry is ended here: `pairing:cancel` ends it as `cancelled`; the app's quit,
   * a removal, a connection that ends on a fault, Retry and an erase end it as `stopped`.
   */
  sheet(context: string): Promise<Answered>;
  /**
   * Waits for `pairing:key-answer` and, on `confirmed`, holds the 32 bytes it parses to for the next
   * `platform().enterRecovery`. The caller publishes the step `type-key` first; from any other phase
   * it answers `stopped`. Ended as `sheet` is.
   */
  typedKey(): Promise<Answered>;
  /** Ends a pending sheet or entry as `stopped` and wipes the keys they hold. */
  dropAsks(): void;
  /** Adds hooks; call it before `launch`. */
  use(hooks: LinkHooks): void;
}

export interface Pairing {
  readonly core: PairingCore;
  readonly handlers: Handlers<PairingChannel>;
  /**
   * Opens the stores and decides the phase. It resolves once calls can be answered, so it waits for
   * no person and no relay, and it never rejects: a failure is a phase.
   */
  launch(): Promise<void>;
  /** The Mac woke. */
  networkUp(): void;
  /** The app quits, or the person is taken off it (`erasing`: their folders go next, and no copy is saved): the connection ends, a held secret is wiped and the stores close. */
  stop(erasing?: boolean): Promise<void>;
}

/** A host name is case-insensitive and kept lowercased; an IPv6 literal (it holds a colon) is left as typed. */
const lowered = (host: string) => (host.includes(":") ? host : host.toLowerCase());

/** The pairing controller over `env`; nothing is opened or said until `launch`. */
export function createPairing(env: LinkEnvironment): Pairing {
  let stores: Stores | undefined;
  let platform: ComposedPlatform | undefined;
  let state: PairingState | undefined;
  let phase: Phase = { is: "starting" };
  const hooks: LinkHooks[] = [];
  let shutDown = false;
  let stopping: Promise<void> | undefined;
  let cancelRequested = false;
  let launching = false;
  const asks = createAsks();

  /** The running connection, and the queue in which what it tells is handled. */
  interface Run {
    connection: RelayConnection;
    readonly inOrder: ReturnType<typeof serial>;
  }
  let run: Run | undefined;
  let ending: Promise<void> = Promise.resolve();
  const serially = serial();
  /**
   * `Pair again`, `Retry` and a recovery's start: each reads the phase once the one before it ended.
   * Apart from `serially`, which each may take for an erase.
   */
  const inTurn = serial();
  /** A refusal 2 asked for the secret and none was retyped yet. */
  let refused = false;
  /** A retyped secret is on its way: the refusal of the old one may still arrive, until the next dial. */
  let secretRetyped = false;
  /** Whether the last dial to end reached the relay. */
  let reachable = true;
  let light: Events["link:light"] = "reconnecting";
  let present: string[] | null = null;
  /** What the relay reported of its version and of the oldest app it works with, and whether the link marked it as not reporting a version: all in memory, never stored. */
  let relayVersion: string | null = null;
  /** Held for `relayVersion`, the version it was answered for (#705). */
  let relayMinApp: string | null = null;
  let relaySilent = false;

  const now = () => phase;
  const setPhase = (next: Phase) => {
    phase = next;
    env.hub.publish("link:phase", next);
  };
  const failed = (advice: string) => setPhase(failedPhase(advice));

  // The light, the presence and the relay are said when they change.
  const said = new Map<string, string>();
  function tell<E extends "link:light" | "link:present" | "link:relay">(
    event: E,
    payload: Events[E],
  ): void {
    const text = JSON.stringify(payload);
    if (said.get(event) === text) return;
    said.set(event, text);
    env.hub.publish(event, payload);
  }
  function setLight(next: Events["link:light"]): void {
    light = next;
    tell("link:light", light);
  }
  function setPresent(next: string[] | null): void {
    present = next;
    tell("link:present", present);
  }
  /** Why a newer Pardner is asked for, until a connection is served. */
  type RelayUpdate = NonNullable<NonNullable<Events["link:relay"]["relay"]>["update"]>;
  let relayUpdate: RelayUpdate | null = null;
  const tellRelay = () =>
    tell("link:relay", {
      reachable,
      ...(state && {
        relay: {
          address: relayAddress(state.relay),
          key: toHex(state.relay.key),
          ...(relayVersion !== null && { version: relayVersion }),
          ...(relayMinApp !== null && { minApp: relayMinApp }),
          ...(relaySilent && { silent: true as const }),
          ...(relayUpdate !== null && { update: relayUpdate }),
        },
      }),
    });
  /** A relay that did not answer `about` is unknown, whatever an earlier connection said of it. */
  function setRelayVersion(next: string | null, silent = false): void {
    const version = silent ? null : next;
    if (version !== relayVersion) relayMinApp = null; // another version drops the minimum
    [relayVersion, relaySilent] = [version, silent];
    tellRelay();
  }
  function setUpdate(next: RelayUpdate | null): void {
    relayUpdate = next;
    tellRelay();
  }
  function setReachable(next: boolean): void {
    reachable = next;
    tellRelay();
  }
  /** A dial in flight keeps a red light: only a rest or another answer changes it. */
  const dialed = () => {
    if (light !== "unreached" && light !== "other-key") setLight("reconnecting");
  };

  // MARK: the stores

  const opened = (): Stores => {
    if (!stores) throw new Error("the stores are not open");
    return stores;
  };
  const platformMade = (): ComposedPlatform => {
    platform ??= createPlatform(env.host.crypto, opened().keys, undefined, asks.person);
    return platform;
  };
  function deviceKeys() {
    const read = (name: string): Bytes => {
      const key = platformMade().publicKey(name);
      if (!key.ok) throw new KeyStoreFault(reason(env.host, key.error));
      return key.value;
    };
    return { kind: "app" as const, signing: read(SIGN), receiving: read(RECEIVE) };
  }
  /** Holds the pairing, or none, and says its relay. */
  function hold(next: PairingState | undefined): void {
    state = next;
    if (!next) reachable = true; // what the last dial found was of the pairing that goes
    tellRelay();
  }
  function write(next: PairingState): void {
    try {
      opened().pairing.write(next);
    } catch (error) {
      if (!(error instanceof RenamedOnly)) throw error;
    }
    hold(next);
  }
  function save(next: PairingState): boolean {
    try {
      write(next);
      return true;
    } catch (error) {
      failed(sentence(env.host, "Pardner could not save the pairing", error, RETRY));
      return false;
    }
  }
  // MARK: the connection

  function startConnection(
    next: PairingState,
    options: Pick<RelayOptions, "enrol" | "recover"> = {},
  ): void {
    if (shutDown) return;
    setUpdate(null); // what an earlier connection was refused for is not this one's
    const { signing, receiving } = deviceKeys();
    const store = opened().openLink({ signing, receiving, relay: next.relay.key });
    const copy = openCopy();
    const mine = { inOrder: serial() } as Run;
    try {
      mine.connection = (env.connect ?? ((o) => new RelayConnection(o)))({
        host: env.host,
        platform: platformMade(),
        keys: { signing, receiving },
        person: next.person as Bytes, // every stage that connects holds one (`pairing-store.ts`)
        endpoint: { host: next.relay.host, port: next.relay.port, pin: next.relay.key },
        store,
        copy,
        noteKey: () => hooks.find((hook) => hook.noteKey)?.noteKey?.(),
        on: (event) => on(mine, event),
        ...options,
        ...(env.ownName !== undefined && { ownName: env.ownName }),
        // A build no release made names itself 0.0.0: it says none, which a relay serves, rather than be refused.
        ...(env.version !== undefined && env.version !== "0.0.0" && { version: env.version }),
        // The name typed at setup or at a join (names design 4.2, 4.3).
        ...(next.name !== undefined && { typedName: next.name }),
      });
      env.hub.reset();
      for (const hook of hooks) hook.connecting?.(mine.connection);
    } catch (error) {
      store.close();
      copy?.close();
      throw error;
    }
    run = mine;
    [refused, secretRetyped] = [false, false];
    setLight("reconnecting");
    setReachable(true);
    mine.connection.start();
  }

  /**
   * The copy's folder for a connection (local copy design 5); what a removal left there is erased first. None when that fails again or the
   * folder cannot be taken: the device then reads all from the relay, as one that has no copy.
   */
  function openCopy(): CopyStore | undefined {
    if (state?.copyOwed && !eraseOwed()) return undefined;
    try {
      return opened().openCopy();
    } catch {
      env.host.log("copy-not-opened");
      return undefined;
    }
  }

  /** An erase of the copy comes next: the running connection saves nothing more of it, its stop included. */
  const leaveCopy = () => run?.connection.leaveCopy();

  /** Whether `view` says that the relay removed this device. An entry's log that is refused does not: the entry goes on (`deliver`). */
  const removes = (view: View) =>
    view.do === "refused" && view.reason === 1 && !!state && !state.entry && removable(state);

  /**
   * The relay removed this device: nothing more of its copy is written, and the mark has the next start erase it (`openCopy`) where this
   * run does not come to it (local copy design 9).
   */
  function oweErase(): void {
    leaveCopy();
    if (!state || state.copyOwed) return;
    try {
      write({ ...state, copyOwed: true });
    } catch {} // the erase is tried all the same, and the relay says it again at the next start
  }

  /** Erases the copy of a device the relay removed, then clears the mark; `false` when either fails, and the next start tries again. */
  function eraseOwed(): boolean {
    try {
      opened().eraseCopy();
      if (state?.copyOwed) {
        const { copyOwed: _, ...rest } = state;
        write(rest);
      }
      return true;
    } catch {
      env.host.log("copy-not-erased");
      return false;
    }
  }

  /** The connection and, with an entry under way, its knock. */
  function stopConnection(): Promise<void> {
    entering.leave();
    return dropConnection();
  }

  function dropConnection(): Promise<void> {
    const mine = run;
    run = undefined;
    setPresent(null);
    relayUpdate = null;
    setRelayVersion(null);
    setLight("ended");
    for (const hook of hooks) hook.stopped?.();
    if (mine) ending = Promise.all([ending, mine.connection.stop()]).then(() => {});
    return ending;
  }

  /** Stops the connection and says why: the phase is set before the wait, so nothing finds the old one. */
  async function end(next: Phase): Promise<void> {
    dropRecoveryKeys(core);
    const ended = stopConnection();
    setPhase(next);
    await ended;
  }
  async function markRemoved(): Promise<void> {
    oweErase();
    const ended = end({ is: "removed" });
    // In the end that an erase and the quit wait for: once the connection gave the folder back, and while the stores are open.
    ending = ending.then(() => void eraseOwed());
    await Promise.all([ended, ending]);
  }
  const hostFaulted = (why: string) => end(failedPhase(why));

  function on(mine: Run, event: RelayEvent): void {
    if (run !== mine) return;
    // In the event's own turn: the connection saves the copy after it, and what is handled below waits for the events before it.
    if (event.do === "delivered" && event.views.some(removes)) oweErase();
    env.hub.heard(event);
    for (const hook of hooks) hook.heard?.(event);
    mine
      .inOrder(async () => {
        if (run !== mine) return;
        await handle(mine, event);
        for (const hook of hooks) {
          if (run !== mine) return;
          await hook.handle?.(event);
        }
      })
      .catch(() => env.host.log("listener-failed"));
  }

  // What is delivered may be the copy's: `reached` and `unreached` alone say whether the relay is there.
  async function handle(mine: Run, event: RelayEvent): Promise<void> {
    entering.heard(event);
    switch (event.do) {
      case "dialing":
        secretRetyped = false;
        dialed();
        setPresent(null);
        break;
      case "reached":
        setReachable(true);
        dialed();
        break;
      case "unreached":
        setReachable(false);
        setLight(event.otherKey ? "other-key" : "unreached");
        break;
      case "silent":
        // Cleared, the version is not known until the relay reports it on a later connection.
        setRelayVersion(relayVersion, event.silent);
        break;
      case "enrolled":
        becomePaired();
        break;
      case "enrol-refused":
        askForSecret();
        break;
      case "devices":
        becomePaired();
        await completeJoin(event);
        // The join may have ended the pairing, or the link shut down: the log belongs to a read of this run.
        if (run !== mine) return;
        recordLog(event);
        break;
      case "delivered":
        for (const view of event.views) {
          if (run !== mine) return;
          await deliver(view);
        }
        break;
      case "faulted":
        await hostFaulted(event.sentence);
        break;
      case "store-failed":
        await end(failedPhase(STORE_FAILED));
        break;
    }
  }

  /** What of a delivered view the pairing acts on; the pages get it whole from the hub. */
  async function deliver(view: View): Promise<void> {
    // An entry's log that is refused, put back or at fault: not in it, as far as this device can tell (entry design 7).
    // A relay that asks a newer Pardner (reason 7) says nothing of the log: the entry goes on (messages design 11).
    const notRead =
      view.do === "put-back" || view.do === "fault" || (view.do === "refused" && view.reason !== 7);
    if (state?.entry && notRead) return entering.notIn();
    switch (view.do) {
      case "rest":
        setUpdate(null);
        setLight("connected");
        becomePaired();
        break;
      case "present":
        setPresent(view.bots.map(toHex).sort());
        break;
      case "about":
        setRelayVersion(view.version);
        break;
      case "min-app":
        if (relayVersion === null) break; // no version to hold it beside
        relayMinApp = view.version;
        tellRelay();
        break;
      case "refused":
        setLight("unreached");
        if (view.reason === 7) setUpdate("required");
        else if (view.reason === 2 && state?.stage === "enrolling") askForSecret();
        else if (removes(view)) await markRemoved();
        break;
      case "update-needed": // the link stops at a newer entry and waits, as after a refusal: never green
        setLight("unreached");
        setUpdate("to-go-on");
        break;
      case "put-back":
        await end({ is: "put-back", advice: PUT_BACK });
        break;
      case "fault":
        await end({ is: "link-faulted", advice: LINK_FAULT });
        break;
    }
  }

  function askForSecret(): void {
    if (state?.stage !== "enrolling" || secretRetyped || refused) return;
    refused = true;
    setPhase({ is: "enrolling", asksSecret: true });
  }

  /** The first `served` of the first device: entry 0 is placed. */
  function becomePaired(): void {
    if (state?.stage !== "enrolling") return;
    const { genesis: _, ...rest } = state;
    if (save({ ...rest, stage: "paired" })) setPhase({ is: "paired" });
  }

  /** An entry ends on a log of this person that holds this device (design 3.7), and goes on until one does. */
  async function completeJoin(read: Extract<RelayEvent, { do: "devices" }>): Promise<void> {
    if (state?.stage !== "joining") return;
    const listed = read.devices.some((d) => d.active && bytesEqual(d.id, read.self));
    if (!listed || !state.person || !bytesEqual(read.person, state.person)) return entering.notIn();
    entering.leave(); // nothing more is knocked
    const { proof: _, entry: __, ...rest } = state;
    if (save({ ...rest, stage: "paired", device: read.self })) setPhase({ is: "paired" });
  }

  /** The log this Mac read, which a later recovery on it must find extended (`RecoverOptions.floor`). */
  function recordLog({ length, last, entries }: Extract<RelayEvent, { do: "devices" }>): void {
    if (state?.stage !== "paired" && state?.stage !== "recovered") return;
    const floor = state.log;
    // The floor only rises. A link store that is lost reads the log again with nothing to hold it to,
    // so a cut or forked log can reach here: it leaves the floor as it was.
    const at = floor && entries[floor.length - 1];
    if (floor && !(at && bytesEqual(at, floor.last) && length > floor.length)) return;
    save({ ...state, log: { length, last } });
  }

  // MARK: launch

  function open(): boolean {
    try {
      stores = env.openStores();
      return true;
    } catch (error) {
      failed(sentence(env.host, "Pardner could not open its stores", error, RETRY));
      return false;
    }
  }

  /** The launch table (design 2.5). */
  async function decide(): Promise<void> {
    if (!stores && !open()) return;
    if (!opened().available) return failed(NO_ENCLAVE);
    try {
      const { keys, pairing } = opened();
      const loaded = pairing.load();
      if (!loaded) {
        return setPhase(
          keys.has(SIGN) || keys.has(RECEIVE)
            ? { is: "fault", kind: "keys-without-store", advice: KEYS_WITHOUT_STORE }
            : { is: "unpaired" },
        );
      }
      const hasKeys = keys.has(SIGN) && keys.has(RECEIVE);
      // Held only past `keys-made` and with its keys: the hooks and the relay's state read no other.
      if (loaded.stage !== "keys-made" && hasKeys) hold(loaded);
      if (loaded.intent === "recover" || loaded.stage.startsWith("recover"))
        return await launchRecovery(core, loaded, hasKeys);
      if (loaded.stage === "keys-made") {
        // The sheet of a setup that stopped here opens nothing.
        const note = loaded.intent === "enrol" ? ({ note: "stale-sheet" } as const) : {};
        await eraseAll();
        return setPhase({ is: "unpaired", ...note });
      }
      if (!hasKeys) return setPhase({ is: "keys-missing" });
      // An entry under way knocks; the log is read once it is told added.
      if (loaded.entry) return shutDown ? undefined : entering.resume(loaded);
      const next: Phase =
        loaded.stage === "enrolling" ? { is: "enrolling", asksSecret: false } : { is: "paired" };
      // A restart holds no enrolment secret: the proof decides.
      startConnection(loaded);
      if (!shutDown) setPhase(next);
    } catch (error) {
      if (error instanceof PairingFault)
        return setPhase(
          error.newer
            ? { is: "fault", kind: "newer-store", advice: NEWER_STORE }
            : { is: "fault", kind: "malformed-store", advice: MALFORMED_STORE },
        );
      const advice = sentence(env.host, "Pardner could not read its pairing", error, RETRY);
      const stuck = state?.entry && error instanceof KeyStoreFault && { pairAgain: true as const };
      setPhase({ is: "fault", kind: "failed", advice, ...stuck });
    }
  }

  async function launch(): Promise<void> {
    if (phase.is !== "starting" || launching || shutDown) return;
    launching = true;
    try {
      await decide();
    } finally {
      launching = false;
    }
    // Main keeps the last of each, which a process that ended may have told it.
    tell("link:light", light);
    tell("link:present", present);
    tellRelay();
    // The devices read the stores, which may not have opened.
    let devices: DevicesState | undefined;
    try {
      devices = stores && hooks.find((hook) => hook.devices)?.devices?.();
    } catch {
      env.host.log("listener-failed"); // the calls are answered all the same
    }
    env.hub.publish("link:devices", devices ?? NO_DEVICES);
  }

  // MARK: the erase and the actions

  /**
   * Keys first, the link's files, the pairing last: a stop between leaves a store that the next
   * launch reads again. It takes its turn on the queue, so an act that copied the store and waits on
   * the link cannot write it back after. `onlyIf` is read inside that turn; `false` erases nothing.
   */
  function eraseAll(
    options: { keepingPairing?: boolean; onlyIf?: () => boolean } = {},
  ): Promise<boolean> {
    return serially(async () => {
      if (options.onlyIf && !options.onlyIf()) return false;
      leaveCopy();
      await stopConnection();
      dropRecoveryKeys(core);
      // The next pairing may read another person's sequence: nothing read under this one stays
      // drawn, even when a step below fails.
      env.hub.reset();
      for (const hook of hooks) await hook.erasing?.();
      const { keys, pairing, eraseLink } = opened();
      for (const name of [SIGN, RECEIVE]) {
        if (keys.has(name) && !platformMade().deleteKey(name).ok)
          throw new KeyStoreFault("a key could not be removed");
      }
      eraseLink();
      pairing.eraseAvatars(); // also when the file stays: a new pairing must not show these
      pairing.eraseCards();
      if (!options.keepingPairing) pairing.erase();
      hold(undefined);
      return true;
    });
  }

  /** Whether the screen shown offers `Pair again`; none does once the quit began. */
  function offersPairAgain(): boolean {
    if (shutDown) return false;
    if (phase.is === "paired") return light === "other-key" && !reachable;
    if (phase.is === "fault")
      return phase.pairAgain || ["malformed-store", "keys-without-store"].includes(phase.kind);
    return ["removed", "keys-missing", "put-back", "link-faulted"].includes(phase.is);
  }

  async function pairAgain(): Promise<boolean> {
    if (!offersPairAgain()) return false;
    try {
      // Read again inside the erase's turn: the relay may have answered, or the quit begun.
      if (!(await eraseAll({ onlyIf: offersPairAgain }))) return false;
    } catch (error) {
      failed(sentence(env.host, "Pardner could not erase the pairing", error, RETRY));
      return false;
    }
    setPhase({ is: "unpaired" });
    return true;
  }

  async function retry(): Promise<boolean> {
    if (launching) return false; // a launch or another Retry runs
    launching = true;
    try {
      return await inTurn(async () => {
        const again = phase.is === "fault" && phase.kind === "failed";
        if (!again || shutDown) return false;
        if (stores) dropRecoveryKeys(core);
        await stopConnection();
        hold(undefined);
        setPhase({ is: "starting" });
        await decide();
        return true;
      });
    } finally {
      launching = false;
    }
  }

  /**
   * The relay's text was pasted again after the relay refused its secret, or after a restart: the
   * connection sends the secret on a new dial. `retyped: false` when it could not take it.
   */
  async function retypeSecret(secret: Bytes): Promise<Results["pairing:enter"]> {
    const mine = run;
    const genesis = state?.genesis;
    if (phase.is !== "enrolling" || !mine || !genesis) return { refused: "notReady" };
    // The call starts its dial before it answers, and what that dial tells is the new secret's: the
    // mark takes its place among the events first.
    let settle!: (taken: boolean) => void;
    const taken = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    const marked = mine.inOrder(async () => {
      if (!(await taken) || run !== mine || now().is !== "enrolling") return;
      // A refusal before this one says nothing of the new secret.
      [refused, secretRetyped] = [false, true];
      setPhase({ is: "enrolling", asksSecret: false });
    });
    let retyped = false;
    try {
      const { signed, sig } = genesis;
      retyped = await mine.connection.enrol({ secret, signed, sig });
    } catch (error) {
      return { failed: sentence(env.host, "The secret could not be checked", error, "Try again.") };
    } finally {
      settle(retyped);
    }
    await marked;
    return { retyped };
  }

  async function eraseForCancel(): Promise<Results["pairing:cancel"]> {
    try {
      await eraseAll();
      setPhase({ is: "unpaired" });
      return { is: "erased" };
    } catch (error) {
      failed(sentence(env.host, "Pardner could not erase the setup", error, RETRY));
      const next = "Try again, or quit Pardner and open it again.";
      return {
        is: "failed",
        why: sentence(env.host, "The setup could not be erased", error, next),
      };
    }
  }

  /**
   * `pairing:cancel` (design 3.5, the cancel row). At a sheet or a key's entry the act that asked is
   * told. While enrolling: at once after a refused secret; when the relay answers nothing, on a
   * second confirmation; otherwise it waits for the relay's answer.
   */
  async function cancel(confirmedUnreachable: boolean): Promise<Results["pairing:cancel"]> {
    const asking =
      phase.is === "setting-up" ||
      phase.is === "sheet" ||
      (phase.is === "recovering" && phase.step.is === "type-key");
    if (asking) {
      cancelRequested = true;
      asks.end("cancelled");
      return { is: "abandoning" };
    }
    if (phase.is === "recovering") {
      const hook = hooks.find((added) => added.cancelRecovery);
      return (await hook?.cancelRecovery?.()) ?? { is: "not-cancellable" };
    }
    // An add that lands later names a device nobody holds: the person removes it (design 3.7).
    if (phase.is === "entering") return eraseForCancel();
    if (phase.is !== "enrolling") return { is: "not-cancellable" };
    if (refused) return eraseForCancel();
    if (reachable) return { is: "wait-for-answer" };
    return confirmedUnreachable ? eraseForCancel() : { is: "confirm-unreachable" };
  }

  /** `pairing:change-relay` (connection notices design 4.3): the one value of a pairing a person may change, since the key identifies the relay. */
  async function changeRelay(address: string): Promise<Results["pairing:change-relay"]> {
    if (phase.is !== "paired") return { refused: "notReady" };
    const typed = readAddress(address);
    if (!typed) return { refused: "address" };
    const host = lowered(typed.host);
    return serially(async () => {
      // A removal may have come while this waited.
      if (phase.is !== "paired" || state?.stage !== "paired") return { refused: "notReady" };
      if (host === lowered(state.relay.host) && typed.port === state.relay.port) return {};
      const next = { ...state, relay: { ...state.relay, host, port: typed.port } };
      if (!save(next)) throw new Error("the pairing could not be written");
      await stopConnection();
      // A removal or the quit may have come in the gap, and what it set stays.
      if (now().is !== "paired" || shutDown) return { refused: "notReady" };
      try {
        startConnection(next);
      } catch (error) {
        // The address is on disk: Retry starts from it.
        failed(sentence(env.host, "Pardner could not connect to the relay", error, RETRY));
        throw error;
      }
      return {};
    });
  }

  /** Why nothing is to be asked now, if it is not. */
  const unasked = (open: boolean): Answered | undefined => {
    if (shutDown) return "stopped";
    if (cancelRequested) return "cancelled";
    return open ? undefined : "stopped";
  };
  function dropAsks(): void {
    asks.end("stopped");
    asks.wipe();
  }

  const core: PairingCore = {
    env,
    stores: opened,
    platform: platformMade,
    state: () => state,
    write,
    save,
    phase: now,
    setPhase,
    failed,
    deviceKeys,
    get isShutDown() {
      return shutDown;
    },
    get cancelRequested() {
      return cancelRequested;
    },
    set cancelRequested(value) {
      cancelRequested = value;
    },
    connection: () => run?.connection,
    startConnection: (next, recover) => startConnection(next, recover && { recover }),
    stopConnection,
    async submit(kind, signed, sig) {
      const mine = run;
      if (!mine) return "ended";
      const removed = (answer: Submitted) =>
        answer === 5 && run === mine && !!state && removable(state);
      // In the answer's own turn, as `on` does for what is delivered: the connection saves the copy after it.
      const answer = await mine.connection.submit(kind, signed, sig, (heard) => {
        if (removed(heard)) oweErase();
      });
      if (removed(answer)) await markRemoved();
      return answer;
    },
    hostFaulted,
    async eraseAll(options) {
      await eraseAll(options);
    },
    serially,
    inTurn,
    sheet(context) {
      const open =
        phase.is === "setting-up" || (phase.is === "recovering" && phase.step.is === "starting");
      const over = unasked(open);
      if (over) {
        asks.wipe();
        return Promise.resolve(over);
      }
      const answered = asks.sheet();
      const recovering = phase.is === "recovering" && ({ recovering: true } as const);
      setPhase({ is: "sheet", context, ...recovering });
      return answered;
    },
    typedKey() {
      const over = unasked(phase.is === "recovering" && phase.step.is === "type-key");
      return over ? Promise.resolve(over) : asks.entry();
    },
    dropAsks,
    use: (added) => {
      hooks.push(added);
    },
  };

  const forms: Forms = { core, enrol: (next, enrol) => startConnection(next, { enrol }) };
  const entering = createEntering(forms, {
    retype: retypeSecret,
    drop: () => {
      leaveCopy(); // the next try erases what this one read (`eraseLink`)
      return dropConnection();
    },
  });

  return {
    core,
    handlers: {
      "pairing:cancel": ({ confirmedUnreachable }) => cancel(confirmedUnreachable),
      "pairing:pair-again": () => inTurn(pairAgain),
      "pairing:retry": retry,
      "pairing:enter": entering.enter,
      "pairing:confirm-entry": entering.confirm,
      "pairing:change-relay": ({ address }) => changeRelay(address),
      "pairing:sheet-answer": ({ confirmed }) => {
        asks.answerSheet(confirmed);
        return undefined;
      },
      "pairing:key-answer": ({ key }) => {
        asks.answerKey(key);
        return undefined;
      },
      "pairing:recovery-key": () => asks.shownKey(),
      "copy:save": async () => {
        await run?.connection.saveCopy();
        return undefined;
      },
    },
    launch,
    networkUp: () => {
      entering.networkUp();
      run?.connection.networkUp();
    },
    stop(erasing = false) {
      if (stopping) return stopping;
      if (erasing) leaveCopy();
      shutDown = true;
      cancelRequested = true;
      dropAsks();
      stopping = (async () => {
        await stopConnection();
        await serially(async () => {}); // an erase in hand finishes on open stores
        platform?.erase();
        stores?.close();
        stores = undefined;
      })();
      return stopping;
    },
  };
}
