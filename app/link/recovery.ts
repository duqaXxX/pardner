/**
 * The recovery with the recovery key (recovery design 2).
 * In order: the device keys, the key typed, a
 * connection that reads the device log with it, the two questions, the reset stored and sent until
 * the relay serves this device, then the past opened until done is declared. No secret is stored: a
 * restart asks for the key again.
 */
import { KeyStoreFault } from "../../src/platform-js/key-store.ts";
import { bytesEqual, toHex } from "../../src/protocol/bytes.ts";
import {
  createRecoveryKey,
  enterRecoveryKey,
  makePairingProof,
  RECEIVE,
  SIGN,
  showRecoveryKey,
} from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { RecoverOptions } from "../../src/protocol/recover.ts";
import type { ArgOf, RecoveryStep, Results } from "../host-interface.ts";
import { LINK_FAULT, RECOVERY_QUIT, RETRY } from "./advice.ts";
import type { RecoveryReading, RelayEvent } from "./connection.ts";
import type { PairingCore } from "./pairing.ts";
import { PairingFault, type PairingLog, type PairingState } from "./pairing-store.ts";
import { EntryRefused, RecoveryRefused, reason, sentence } from "./problem.ts";
import { readHex, readRelay } from "./relay-address.ts";
import { made, makeKeys, none, sheetContext } from "./setup.ts";
import type { Handlers } from "./table.ts";

export type RecoveryChannel =
  | "pairing:recover"
  | "pairing:answer-devices"
  | "pairing:answer-new-key"
  | "pairing:another-key"
  | "pairing:quit-recovery"
  | "pairing:recovery-done"
  | "pairing:earlier-key"
  | "pairing:give-up";

/** The platform's names of the recovery keys: the one typed, and a new one. */
export const ENTERED = "recovery.entered";
export const NEXT = "recovery.next";

export type RecoveryRefusal = Extract<RecoveryStep, { is: "refused" }>["why"];

/** What a recovery holds in memory only. */
interface Memory {
  /** This run's answers, until the reset is stored: `active` and `log` as the person was shown them, `kept` the devices they kept. */
  attempt: {
    key?: Bytes;
    active: Bytes[];
    previous: Bytes[];
    kept?: Bytes[];
    log?: PairingLog;
  };
  /** This Mac's earlier keys may be active and no id of them was stored; a cancel keeps it. */
  unnamedEarlier: boolean;
  /** The recovery keys the running link opens the past with, by the name each is held under. */
  held: { id: Bytes; name: string }[];
  gaveUp: Set<string>;
  earlierKeys: number;
}

const memories = new WeakMap<PairingCore, Memory>();

function memoryOf(core: PairingCore): Memory {
  let memory = memories.get(core);
  if (!memory) {
    const attempt = { active: [], previous: [] };
    memory = { attempt, unnamedEarlier: false, held: [], gaveUp: new Set(), earlierKeys: 0 };
    memories.set(core, memory);
  }
  return memory;
}

/** `enterRecovery` holds a typed key under two suffixed names. */
function deleteTyped(core: PairingCore, name: string): void {
  for (const suffix of ["sign", "receive"]) core.platform().deleteKey(`${name}.${suffix}`);
}

/** The keys held for opening are the running link's: a new one starts with none, and none given up. */
function forgetHeld(core: PairingCore): void {
  const memory = memoryOf(core);
  // The one typed to start stays: a connection of the recovery signs with it.
  for (const { name } of memory.held) if (name !== ENTERED) deleteTyped(core, name);
  memory.held = [];
  memory.gaveUp.clear();
  memory.earlierKeys = 0;
}

/**
 * Every recovery key held and not the setup's, the typed ones and a new one not yet shown, with a
 * pending sheet or entry ended as `stopped`.
 */
export function dropRecoveryKeys(core: PairingCore): void {
  core.dropAsks();
  if (core.isShutDown) return; // the stop erases the platform, and the key store is closing
  forgetHeld(core);
  deleteTyped(core, ENTERED);
  core.platform().deleteKey(NEXT);
}

const at = (core: PairingCore, step: RecoveryStep) => core.setPhase({ is: "recovering", step });

/** The recovery's step, or none outside one. */
function stepOf(core: PairingCore): RecoveryStep | undefined {
  const phase = core.phase();
  return phase.is === "recovering" ? phase.step : undefined;
}

/** A refusal that stops the connection and puts every recovery key held away (2.2). */
export async function refuse(
  core: PairingCore,
  why: RecoveryRefusal,
  stored = false,
): Promise<void> {
  dropRecoveryKeys(core);
  // The phase before the wait, so that nothing acts on the step that was refused.
  const stopped = core.stopConnection();
  at(core, { is: "refused", why, ...(stored && { stored: true }) });
  await stopped;
}

/**
 * Ends a recovery that stored no reset: the keys put away and everything erased. When the erase
 * failed, shows the fault and answers its sentence.
 */
export async function abandonRecovery(core: PairingCore): Promise<string | undefined> {
  dropRecoveryKeys(core);
  if (core.isShutDown) return;
  const state = core.state();
  try {
    // The file that holds this Mac's earlier device or the log it read stays, as at a restart: the
    // next attempt can still name the one and check the other.
    await core.eraseAll({
      keepingPairing:
        state?.intent === "recover" && (state.earlier !== undefined || state.log !== undefined),
    });
    core.setPhase({ is: "unpaired" });
  } catch (error) {
    const advice = sentence(core.env.host, "Pardner could not erase the recovery", error, RETRY);
    core.setPhase({ is: "fault", kind: "failed", advice });
    return advice;
  }
}

/** The reset a stored recovery sends on every connection of its own. */
function resetInputs(state: PairingState): NonNullable<RecoverOptions["reset"]> {
  const reset = state.recovery?.reset;
  if (!reset || !state.proof) throw new PairingFault("the pairing at recovering holds no reset");
  return {
    proof: state.proof,
    trusted: reset.keepOthers ? reset.active : [],
    ...(reset.replacement && { replacement: reset.replacement }),
  };
}

/** Steps 2 and 3: the key is typed, then the reading connection (or, at `recovering`, the reset's) starts. */
export async function enterKey(core: PairingCore): Promise<void> {
  const state = core.state();
  if (!state) return;
  const reset = state.recovery?.reset; // stored: the device may be in the log, so nothing here erases it
  const declined = async () => {
    core.cancelRequested = false;
    if (reset) await refuse(core, "not-typed");
    else await abandonRecovery(core);
  };
  try {
    dropRecoveryKeys(core); // an earlier attempt's: `enterRecovery` refuses a name already held
    core.setPhase({ is: "recovering", step: { is: "type-key" } });
    const answered = await core.typedKey();
    if (answered === "stopped" || core.isShutDown) return;
    // A cancel may come between the key's answer and here.
    if (answered !== "confirmed" || core.cancelRequested) return await declined();
    const typed = enterRecoveryKey(core.platform(), ENTERED);
    if (!typed.ok) {
      if (typed.error === "bad-input") return await declined();
      throw new RecoveryRefused(typed.error);
    }
    const { id, signing, receiving } = typed.value;
    if (reset) {
      if (!bytesEqual(id, reset.key)) {
        const fresh =
          reset.replacement &&
          bytesEqual(reset.replacement.signing, signing) &&
          bytesEqual(reset.replacement.receiving, receiving);
        return await refuse(core, fresh ? "your-new-key" : "not-the-start-key"); // 2.5 row 3
      }
    } else if (state.recovery?.made.some((earlier) => bytesEqual(earlier, id))) {
      return await refuse(core, "made-earlier");
    } else {
      memoryOf(core).attempt.key = id;
    }
    core.startConnection(state, {
      key: { id, sign: `${ENTERED}.sign` },
      ...(reset && { reset: resetInputs(state) }),
      ...(state.log && { floor: state.log }),
    });
    core.setPhase({ is: "recovering", step: { is: reset ? "sending" : "reading" } });
  } catch (error) {
    if (core.isShutDown) return;
    dropRecoveryKeys(core);
    const next = reset ? RETRY : "Retry starts the recovery over: type the recovery key again.";
    const advice = sentence(core.env.host, "Pardner could not start the recovery", error, next);
    core.setPhase({ is: "fault", kind: "failed", advice });
  }
}

/**
 * The store's recovery stages at launch (2.7): `keys-made` starts over (the keys and the link go,
 * the ids of keys made stay), `recovering` asks for the key again, `recovered` runs an ordinary
 * connection.
 */
export async function launchRecovery(
  core: PairingCore,
  state: PairingState,
  hasKeys: boolean,
): Promise<void> {
  if (state.stage === "keys-made") {
    const named = !!state.recovery?.made.length; // the ids of keys made are all the store keeps then
    // And the earlier device's id and the log it read, which only the stale file still holds.
    const kept = state.earlier !== undefined || state.log !== undefined;
    await core.eraseAll({ keepingPairing: named || kept });
    core.setPhase({ is: "unpaired", ...(named && { note: "stale-recovery-key" }) });
  } else if (!hasKeys) {
    core.setPhase({ is: "keys-missing" });
  } else if (state.stage === "recovering") {
    core.cancelRequested = false; // an earlier act's cancel must not answer this one's entry
    void enterKey(core); // the key is typed by the person: the launch does not wait for it
  } else {
    core.startConnection(state);
    // The keys are asked again by `opening`, as the rest says what is unopened.
    if (!core.isShutDown) core.setPhase({ is: "recovering", step: { is: "placed" } });
  }
}

/** What of the store a new recovery for `person` carries on: this Mac's earlier device, the keys made and the log it read. */
function carried(core: PairingCore, person: Bytes) {
  let on: PairingState | undefined;
  try {
    on = core.stores().pairing.load();
  } catch {}
  // At `recovering` or `recovered` the device held is the one that recovery made active, not an
  // earlier one, and the last id made is the placed reset's new key: it is the current one, so it is
  // not carried as one that opens nothing.
  const placed = on?.stage === "recovering" || on?.stage === "recovered";
  const keys = on?.recovery?.made ?? [];
  // The log stays this person's at every stage; a relay made again is a new person, whose log starts anew.
  const same = on?.person !== undefined && bytesEqual(on.person, person);
  return {
    earlier: placed ? undefined : (on?.device ?? on?.earlier),
    made: on?.recovery?.reset?.replacement ? keys.slice(0, -1) : keys,
    log: same ? on?.log : undefined,
  };
}

/** What done still waits on, from what the link read (2.6). */
function progressOf(reading: RecoveryReading, memory: Memory) {
  const recorded = new Set(reading.recoveries.map(toHex));
  const held = new Set(memory.held.map((key) => toHex(key.id)));
  const current = reading.current && toHex(reading.current);
  const places = new Map<string, number>();
  const missing = new Map<string, Extract<RecoveryStep, { is: "opening" }>["waiting"][number]>();
  let unsealed = 0;
  for (const epoch of reading.epochs) {
    const channel = toHex(epoch.channel);
    const place = places.get(channel) ?? 0;
    places.set(channel, place + 1);
    const sealedTo = new Set(epoch.sealedTo.map(toHex));
    if (epoch.open) {
      if (!current || !sealedTo.has(current)) unsealed++;
      continue;
    }
    // Any of the person's recovery keys it is sealed to opens it, so one held is enough.
    const keys = [...sealedTo].filter((key) => recorded.has(key));
    if (keys.some((key) => held.has(key))) continue;
    for (const key of keys.filter((k) => !memory.gaveUp.has(k))) {
      const entry = missing.get(key) ?? { key, isCurrent: key === current, epochs: [] };
      missing.set(key, entry);
      const { space, unopened = { count: 0 } } = epoch;
      entry.epochs.push({ channel, epoch: toHex(epoch.epoch), place, space, unopened });
    }
  }
  return { waiting: [...missing.values()], unsealed };
}

type LogRead = Extract<RelayEvent, { do: "recovery-log" }>;
type Outcome = Extract<RelayEvent, { do: "recovery" }>["outcome"];

/** The recovery's requests, and what it hangs on the pairing. Call it once, before the launch. */
export function createRecovery(core: PairingCore): Handlers<RecoveryChannel> {
  const memory = memoryOf(core);
  /** A rest of this connection was seen: what the link read is all it reads until the log moves. */
  let atRest = false;
  let snapshot: Extract<RelayEvent, { do: "devices" }> | undefined;

  /**
   * The checks, the claim and a dead end's erase, in the turn of `Pair again` and `Retry`: a `Pair
   * again` still erasing would publish `unpaired` over the claim. It waits for no person.
   */
  async function claim(form: ArgOf<"pairing:recover">) {
    const before = core.phase();
    const open = ["unpaired", "removed", "keys-missing"].includes(before.is);
    if (core.isShutDown || !open) return { refused: "notReady" as const };
    const relay = readRelay(core.env.host.crypto, form.address, form.relayKey);
    if (typeof relay === "string") return { refused: relay };
    const person = readHex(form.person, 32);
    if (!person) return { refused: "person" as const };
    const { earlier, made: keys, log } = carried(core, person);
    at(core, { is: "starting" }); // claimed before the first wait: a second start is refused
    core.cancelRequested = false;
    if (before.is !== "unpaired") {
      // A dead end: the old keys and pairing go.
      try {
        await core.eraseAll();
      } catch (error) {
        core.setPhase(before);
        throw error;
      }
    }
    return { before: before.is, relay, person, earlier, keys, log };
  }

  async function start(form: ArgOf<"pairing:recover">): Promise<Results["pairing:recover"]> {
    const unstarted = (error: unknown) => {
      const next = "Check the three values and try again.";
      return { failed: sentence(core.env.host, "The recovery could not start", error, next) };
    };
    const claimed = await core.inTurn(() => claim(form)).catch(unstarted);
    if ("refused" in claimed || "failed" in claimed) return claimed;
    if (core.isShutDown) return {};
    const { before, relay, person, earlier, keys, log } = claimed;
    memory.attempt = { active: [], previous: [] };
    // After "removed" the earlier device is not active; from `unpaired` this run's answer stands.
    if (before === "keys-missing") memory.unnamedEarlier = !earlier;
    if (before === "removed") memory.unnamedEarlier = false;
    try {
      core.write({
        stage: "keys-made",
        intent: "recover",
        relay,
        person,
        recovery: { made: keys },
        ...(earlier && { earlier }),
        ...(log && { log }),
        ...none(),
      });
      makeKeys(core);
      await enterKey(core);
    } catch (error) {
      await abandonRecovery(core);
      return unstarted(error);
    }
    return {};
  }

  /** Step 5 and 6: the new key, if asked for, shown before the reset's inputs are stored and sent. */
  async function answerNewKey(make: boolean): Promise<Results["pairing:answer-new-key"]> {
    const state = core.state();
    const { key, kept, previous, log } = memory.attempt;
    const person = state?.person;
    let recovery = state?.recovery;
    const ready = !core.isShutDown && stepOf(core)?.is === "ask-new-key";
    if (!ready || !state || !person || !recovery || !key || !kept || !log)
      return { refused: "notReady" };
    core.cancelRequested = false;
    at(core, { is: "starting" }); // no cancel lands while the key is made and written
    const stopped = (error: unknown) => {
      const next = "Start the recovery again.";
      return { failed: sentence(core.env.host, "The recovery could not go on", error, next) };
    };
    let next: PairingState;
    try {
      const platform = core.platform();
      let replacement: { signing: Bytes; receiving: Bytes } | undefined;
      if (make) {
        const fresh = made(createRecoveryKey(platform, NEXT), RecoveryRefused);
        recovery = { made: [...recovery.made, fresh.id] };
        // Before it is shown: after a restart the app can name it.
        core.write({ ...state, recovery });
        const context = sheetContext(person, state.relay);
        made(showRecoveryKey(platform, NEXT, context), RecoveryRefused);
        const answered = await core.sheet(context);
        if (answered === "stopped") return {};
        at(core, { is: "starting" });
        if (answered === "cancelled" || core.cancelRequested) {
          await abandonRecovery(core);
          return {};
        }
        if (answered !== "confirmed") {
          at(core, { is: "ask-new-key" });
          return {};
        }
        replacement = { signing: fresh.signing, receiving: fresh.receiving };
      }
      const publicKey = (name: string) => {
        const held = platform.publicKey(name);
        if (!held.ok) throw new KeyStoreFault(reason(core.env.host, held.error));
        return held.value;
      };
      const proof = made(
        makePairingProof(platform, SIGN, person, {
          kind: "app",
          signing: publicKey(SIGN),
          receiving: publicKey(RECEIVE),
        }),
        EntryRefused,
      );
      const { intent: _, ...rest } = state;
      const keepOthers = kept.length > 0; // no row ticked is the reset of `Yes`
      const reset = {
        key,
        keepOthers,
        active: kept,
        previous,
        ...(replacement && { replacement }),
      };
      // The floor is raised to the log read: every rebuild must extend the log the person answered on.
      next = { ...rest, stage: "recovering", proof, recovery: { ...recovery, reset }, log };
      core.write(next); // before the first connection that carries the reset
    } catch (error) {
      await abandonRecovery(core);
      return stopped(error);
    }
    try {
      core.startConnection(next, {
        key: { id: key, sign: `${ENTERED}.sign` },
        reset: resetInputs(next),
        floor: log,
      });
    } catch (error) {
      dropRecoveryKeys(core);
      const retry = "Retry: the recovery goes on where it stopped.";
      const advice = sentence(
        core.env.host,
        "Pardner could not connect to the relay",
        error,
        retry,
      );
      core.setPhase({ is: "fault", kind: "failed", advice });
      return stopped(error);
    }
    at(core, { is: "sending" });
    return {};
  }

  /** The reading connection's log: it is closed before the person answers the first question. */
  async function logRead(read: LogRead): Promise<void> {
    if (stepOf(core)?.is !== "reading") return;
    const listed = read.devices.filter((d) => d.active);
    const active = listed.map((d) => d.id);
    const log = { length: read.length, last: read.last };
    Object.assign(memory.attempt, { active, previous: read.recoveries, log });
    const id = core.state()?.earlier;
    const devices = listed.map((d) => ({
      id: toHex(d.id),
      kind: d.kind,
      shortForm: d.short,
      position: d.position,
      earlier: id !== undefined && bytesEqual(d.id, id),
    }));
    const earlier: Extract<RecoveryStep, { is: "ask-devices" }>["earlier"] = {
      is: devices.some((d) => d.earlier)
        ? "named"
        : !id && memory.unnamedEarlier
          ? "unnamed"
          : "not-active",
    };
    const stopped = core.stopConnection();
    at(core, { is: "ask-devices", length: read.length, devices, earlier });
    await stopped;
  }

  /** What the relay answered the recovery's connection; a reset's result needs nothing. */
  async function answered(outcome: Outcome): Promise<void> {
    if ("fault" in outcome) {
      dropRecoveryKeys(core);
      const stopped = core.stopConnection();
      core.setPhase({ is: "link-faulted", advice: LINK_FAULT });
      await stopped;
      return;
    }
    // After a reset is stored nothing can be stopped or typed again for another person.
    const stored = core.state()?.stage === "recovering";
    if ("behind" in outcome) return refuse(core, "older-log", stored);
    if (!("refused" in outcome) || (outcome.refused !== 2 && outcome.refused !== 3)) return;
    if (outcome.refused === 2) return refuse(core, stored ? "person-gone" : "unknown-person");
    return refuse(core, stored ? "no-longer-current" : "not-current");
  }

  /** The reset is in the log: the key typed to start is given to the link to open the past with. */
  async function placed(): Promise<void> {
    const state = core.state();
    const reset = state?.recovery?.reset;
    if (state?.stage !== "recovering" || !reset) return;
    const { proof: _, ...rest } = state;
    if (!core.save({ ...rest, stage: "recovered" })) return;
    at(core, { is: "placed" });
    const link = core.connection();
    const identity = { id: reset.key, receiving: `${ENTERED}.receive` };
    const took = await link?.holdRecovery(identity);
    if (core.isShutDown) return;
    // Held only when the link took it: otherwise its epochs are asked for.
    if (took && core.connection() === link) memory.held = [{ id: reset.key, name: ENTERED }];
    else deleteTyped(core, ENTERED);
  }

  /** The connection to look at the past with: at rest, with the reset placed. */
  const opening = () =>
    atRest && core.state()?.stage === "recovered" ? core.connection() : undefined;

  async function evaluate(refusedKey = false): Promise<void> {
    const link = opening();
    const reading = await link?.recoveryReading();
    const step = stepOf(core)?.is;
    // The person or another look may have moved on while the link answered.
    if (!reading || core.isShutDown || opening() !== link) return;
    if (step !== "placed" && step !== "opening") return;
    const progress = progressOf(reading, memory);
    const { current } = reading;
    if (current && progress.waiting.length === 0 && progress.unsealed === 0) return finish(current);
    at(core, { is: "opening", ...progress, refusedKey });
  }

  /** Done: the store is `paired`, the keys to destroy are named and every one held goes (2.2). */
  function finish(current: Bytes): void {
    const state = core.state();
    if (!state) return;
    const { recovery: _, ...rest } = state;
    const read = snapshot;
    const listed = read?.devices.some((d) => d.active && bytesEqual(d.id, read.self));
    const { held } = memory;
    memory.unnamedEarlier = false;
    // With no log read, the next one gives this Mac's id.
    const device = listed ? read?.self : undefined;
    if (!core.save({ ...rest, stage: "paired", ...(device && { device }) })) return;
    const keep = held.some((key) => key.name === ENTERED && bytesEqual(key.id, current));
    at(core, {
      is: "done",
      destroyable: held.filter((key) => !bytesEqual(key.id, current)).map((key) => toHex(key.id)),
      ...(keep && { keep: toHex(current) }),
    });
    dropRecoveryKeys(core);
  }

  async function earlierKey(): Promise<void> {
    const link = core.connection();
    if (core.isShutDown || stepOf(core)?.is !== "opening" || !link) return;
    if (core.state()?.stage !== "recovered") return;
    const name = `recovery.earlier.${++memory.earlierKeys}`;
    const mine = () => {
      const step = stepOf(core)?.is;
      const entry = step === "starting" || step === "type-key";
      return !core.isShutDown && core.connection() === link && entry;
    };
    core.cancelRequested = false;
    at(core, { is: "type-key" });
    let refusedKey = false;
    try {
      const answer = await core.typedKey();
      if (answer === "stopped" || !mine()) return;
      const confirmed = answer === "confirmed" && !core.cancelRequested;
      if (!confirmed) {
        // A Cancel may overtake a confirmed key: nothing will enter that secret, so it is wiped.
        core.dropAsks();
        core.cancelRequested = false;
      }
      at(core, { is: "starting" });
      const typed = confirmed ? enterRecoveryKey(core.platform(), name) : undefined;
      // A decline, or a key that does not read, changes nothing.
      if (typed && !typed.ok && typed.error !== "bad-input") throw new RecoveryRefused(typed.error);
      if (typed?.ok) {
        const { id } = typed.value;
        const reading = await link.recoveryReading();
        const wanted =
          mine() &&
          reading?.recoveries.some((known) => bytesEqual(known, id)) &&
          !memory.held.some((key) => bytesEqual(key.id, id));
        const took = wanted && (await link.holdRecovery({ id, receiving: `${name}.receive` }));
        if (!mine()) return deleteTyped(core, name);
        if (took) memory.held.push({ id, name });
        else {
          deleteTyped(core, name);
          refusedKey = true;
        }
      }
    } catch (error) {
      if (!mine()) return;
      const advice = sentence(
        core.env.host,
        "Pardner could not use that recovery key",
        error,
        RETRY,
      );
      core.setPhase({ is: "fault", kind: "failed", advice });
      return;
    }
    if (!mine()) return;
    at(core, { is: "placed" });
    await evaluate(refusedKey);
  }

  core.use({
    connecting() {
      atRest = false;
      snapshot = undefined;
      forgetHeld(core);
    },
    stopped() {
      atRest = false;
    },
    async handle(event) {
      switch (event.do) {
        case "dialing":
          atRest = false; // a new dial reads again: nothing is declared before the next rest
          break;
        case "devices":
          snapshot = event;
          if (core.state()?.stage === "paired") memory.unnamedEarlier = false;
          break;
        case "delivered":
          if (!event.views.some((view) => view.do === "rest")) break;
          atRest = true;
          await evaluate();
          break;
        case "recovery-log":
          await logRead(event);
          break;
        case "recovery":
          await answered(event.outcome);
          break;
        case "recovered":
          await placed();
          break;
      }
    },
    async cancelRecovery() {
      const step = stepOf(core)?.is;
      const stoppable = ["ask-devices", "ask-new-key", "refused", "reading", "sending"];
      // A stored reset may be placed and this device in the log: nothing here could undo it.
      if (!step || !stoppable.includes(step) || core.state()?.stage === "recovering")
        return { is: "not-cancellable" };
      const why = await abandonRecovery(core);
      return why === undefined ? { is: "erased" } : { is: "failed", why };
    },
  });

  return {
    "pairing:recover": start,
    "pairing:answer-devices": ({ kept }) => {
      if (stepOf(core)?.is !== "ask-devices") return false;
      // Only a device the list showed: an id the log read did not name active is never trusted.
      const chosen = new Set(kept);
      memory.attempt.kept = memory.attempt.active.filter((id) => chosen.has(toHex(id)));
      at(core, { is: "ask-new-key" });
      return true;
    },
    "pairing:answer-new-key": ({ make }) => answerNewKey(make),
    "pairing:another-key": async () => {
      const step = stepOf(core);
      if (step?.is !== "refused") return undefined;
      // Another key cannot change the log the relay serves.
      if (["unknown-person", "no-longer-current", "older-log"].includes(step.why)) return undefined;
      core.cancelRequested = false;
      await enterKey(core);
      return undefined;
    },
    "pairing:quit-recovery": () => {
      const step = stepOf(core);
      const why = step?.is === "refused" ? step.why : undefined;
      const stored = why === "older-log" && step?.is === "refused" && step.stored;
      if (why !== "no-longer-current" && why !== "person-gone" && !stored) return false;
      // Nothing is erased: the keys, the reset and the stage stay for Retry or the next launch.
      core.setPhase({ is: "fault", kind: "failed", advice: RECOVERY_QUIT });
      return true;
    },
    "pairing:recovery-done": () => {
      if (stepOf(core)?.is === "done") core.setPhase({ is: "paired" });
      return undefined;
    },
    "pairing:earlier-key": async () => {
      await earlierKey();
      return undefined;
    },
    "pairing:give-up": async ({ key }) => {
      const step = stepOf(core);
      if (step?.is !== "opening") return undefined;
      if (!step.waiting.some((missing) => missing.key === key && !missing.isCurrent))
        return undefined;
      memory.gaveUp.add(key);
      at(core, { is: "placed" });
      await evaluate();
      return undefined;
    },
  };
}
