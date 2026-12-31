/**
 * Becoming a person's device (device pairing design 3.5 and 3.7; entry design 7):
 * the first device on a fresh relay, and what a new device keeps before it knocks. The name is checked before
 * anything is written; `keys-made` is written before the keys, so that keys with no pairing are only
 * ever a fault; and nothing that carries entry 0 is written before the sheet is confirmed.
 */
import { KeyStoreFault } from "../../src/platform-js/key-store.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import {
  buildGenesis,
  checkPersonName,
  createRecoveryKey,
  makePairingProof,
  RECEIVE,
  SIGN,
  showRecoveryKey,
} from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { Result } from "../../src/protocol/result.ts";
import { relayAddress } from "../../src/relay-address.ts";
import type { Results } from "../host-interface.ts";
import { RETRY } from "./advice.ts";
import type { RelayOptions } from "./connection.ts";
import type { PairingCore } from "./pairing.ts";
import type { PairingState } from "./pairing-store.ts";
import { EntryRefused, RecoveryRefused, reason, sentence } from "./problem.ts";

/** The platform's name of the recovery key made at setup. */
const RECOVERY = "recovery";

/** What a set-up and an entry need of the controller beside its core. */
export interface Forms {
  readonly core: PairingCore;
  /** Starts the first connection of a setup, which carries entry 0 and the relay's secret. */
  enrol(state: PairingState, enrol: NonNullable<RelayOptions["enrol"]>): void;
}

/** The maps a new pairing starts with, its own: they are written in place. */
export const none = () => ({ labels: {}, seen: {}, bots: {} });

/** The two device keys, made. */
export function makeKeys(core: PairingCore) {
  const make = (name: string, use: "sign" | "receive"): Bytes => {
    const made = core.platform().makeKeyPair(name, use);
    if (!made.ok) throw new KeyStoreFault(reason(core.env.host, made.error));
    return made.value;
  };
  return {
    kind: "app" as const,
    signing: make(SIGN, "sign"),
    receiving: make(RECEIVE, "receive"),
  };
}

/** The value of `result`, or its word thrown as a `refusal`. */
export function made<T>(result: Result<T>, refusal: new (reason: string) => Error): T {
  if (!result.ok) throw new refusal(result.error);
  return result.value;
}

/** The public values the recovery key's sheet names beside the key. */
export const sheetContext = (person: Bytes, relay: PairingState["relay"]) =>
  `Person: ${toHex(person)}\nRelay: ${relayAddress(relay)}\nRelay key: ${toHex(relay.key)}`;

/** `keys-made`, then this device's keys and their proof for `person`. */
export function joiningDevice(core: PairingCore, relay: PairingState["relay"], person: Bytes) {
  core.write({ stage: "keys-made", intent: "join", relay, person, ...none() });
  const device = makeKeys(core);
  const proof = made(makePairingProof(core.platform(), SIGN, person, device), EntryRefused);
  return { device, proof };
}

const RESUMES = "Retry: joining goes on where it stopped.";
/** The connection of a stored `joining` could not start: the fault that Retry resumes. */
export const notConnected = (core: PairingCore, error: unknown) =>
  core.failed(sentence(core.env.host, "Pardner could not connect to the relay", error, RESUMES));

/** A join that failed: before `joining` nothing is left and `next` says what to do; after it the join stays. */
export async function joinFailed(core: PairingCore, error: unknown, next: string) {
  const kept = core.state()?.stage === "joining";
  if (!kept) await abandon(core);
  const words = kept ? RESUMES : next;
  return { failed: sentence(core.env.host, "Joining could not finish", error, words) };
}

/**
 * A decline, a cancel or a failure before the stage past `keys-made`: the held secret wiped, then the
 * keys and the pairing (design 3.5). At the quit they stay for the next launch, which erases them and
 * says the sheet opens nothing.
 */
export async function abandon(core: PairingCore): Promise<void> {
  if (core.isShutDown) return;
  core.platform().deleteKey(RECOVERY);
  try {
    await core.eraseAll();
    core.setPhase({ is: "unpaired" });
  } catch (error) {
    core.failed(sentence(core.env.host, "Pardner could not erase the pairing", error, RETRY));
  }
}

/**
 * The first device's set-up, from its text: resolves once the sheet was answered; a decline or a cancel ends in
 * `unpaired`, a failure answers why.
 */
export async function setUp(
  { core, enrol }: Forms,
  form: { relay: PairingState["relay"]; secret: Bytes; name: string },
): Promise<Results["pairing:enter"]> {
  const { relay, secret, name } = form;
  if (!checkPersonName(core.platform(), name)) return { refused: "name" };
  core.setPhase({ is: "setting-up" });
  core.cancelRequested = false;
  try {
    core.write({ stage: "keys-made", intent: "enrol", relay, name, ...none() });
    const device = makeKeys(core);
    const platform = core.platform();
    const recovery = made(createRecoveryKey(platform, RECOVERY), RecoveryRefused);
    const genesis = made(buildGenesis(platform, SIGN, device, recovery), EntryRefused);
    const context = sheetContext(genesis.id, relay);
    made(showRecoveryKey(platform, RECOVERY, context), RecoveryRefused);
    const answered = await core.sheet(context);
    if (answered === "stopped") return {};
    if (answered !== "confirmed" || core.cancelRequested) {
      await abandon(core);
      return {};
    }
    const state: PairingState = {
      stage: "enrolling",
      relay,
      person: genesis.id,
      genesis,
      name,
      ...none(),
    };
    core.write(state);
    try {
      enrol(state, { secret, signed: genesis.signed, sig: genesis.sig });
    } catch (error) {
      // `enrolling` is on disk: the next launch resumes.
      const next = "Retry: the setup goes on where it stopped.";
      core.failed(sentence(core.env.host, "Pardner could not connect to the relay", error, next));
      throw error;
    }
    core.setPhase({ is: "enrolling", asksSecret: false });
    return {};
  } catch (error) {
    if (core.state()?.stage !== "enrolling") await abandon(core);
    return { failed: sentence(core.env.host, "Setup could not finish", error, "Try again.") };
  }
}
