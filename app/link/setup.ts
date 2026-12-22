/**
 * Becoming a person's device (device pairing design 3.5 and 3.7):
 * the first device on a fresh relay, and a device that joins. The form is checked before
 * anything is written; `keys-made` is written before the keys, so that keys with no pairing are only
 * ever a fault; and nothing that carries entry 0 is written before the sheet is confirmed.
 */
import { KeyStoreFault } from "../../src/platform-js/key-store.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import {
  buildGenesis,
  checkPairingName,
  checkPersonName,
  createRecoveryKey,
  makePairingProof,
  RECEIVE,
  SIGN,
  showRecoveryKey,
} from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { Result } from "../../src/protocol/result.ts";
import type { ArgOf, Phase, Results } from "../host-interface.ts";
import { JOIN_UNMADE, RETRY } from "./advice.ts";
import type { RelayOptions } from "./connection.ts";
import type { PairingCore } from "./pairing.ts";
import type { PairingState } from "./pairing-store.ts";
import { EntryRefused, RecoveryRefused, reason, sentence } from "./problem.ts";
import { readHex, readRelay, relayAddress } from "./relay-address.ts";

/** The platform's name of the recovery key made at setup. */
const RECOVERY = "recovery";

/** What the two forms need of the controller beside its core. */
export interface Forms {
  readonly core: PairingCore;
  /** Starts the first connection of a setup, which carries entry 0 and the relay's secret. */
  enrol(state: PairingState, enrol: NonNullable<RelayOptions["enrol"]>): void;
  /** The joining screen of a stored join. */
  joining(state: PairingState): Phase;
}

/** The maps a new pairing starts with, its own: they are written in place. */
export const none = () => ({ labels: {}, seen: {}, bots: {} });
const failed = (core: PairingCore, advice: string) =>
  core.setPhase({ is: "fault", kind: "failed", advice });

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

/**
 * A decline, a cancel or a failure before the stage past `keys-made`: the held secret wiped, then the
 * keys and the pairing (design 3.5). At the quit they stay for the next launch, which erases them and
 * says the sheet opens nothing.
 */
async function abandon(core: PairingCore): Promise<void> {
  if (core.isShutDown) return;
  core.platform().deleteKey(RECOVERY);
  try {
    await core.eraseAll();
    core.setPhase({ is: "unpaired" });
  } catch (error) {
    failed(core, sentence(core.env.host, "Pardner could not erase the pairing", error, RETRY));
  }
}

/** `pairing:set-up`: resolves once the sheet was answered; a decline or a cancel ends in `unpaired`, a failure answers why. */
export async function setUp(
  { core, enrol }: Forms,
  form: ArgOf<"pairing:set-up">,
): Promise<Results["pairing:set-up"]> {
  if (core.isShutDown || core.phase().is !== "unpaired") return { refused: "notReady" };
  const relay = readRelay(core.env.host.crypto, form.address, form.relayKey);
  if (typeof relay === "string") return { refused: relay };
  const secret = readHex(form.secret, 32);
  if (!secret) return { refused: "enrolmentSecret" };
  const { name } = form;
  if (name !== undefined && !checkPersonName(core.platform(), name)) return { refused: "name" };
  core.setPhase({ is: "setting-up" });
  core.cancelRequested = false;
  const typed = name === undefined ? {} : { name };
  try {
    core.write({ stage: "keys-made", intent: "enrol", relay, ...typed, ...none() });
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
      ...typed,
      ...none(),
    };
    core.write(state);
    try {
      enrol(state, { secret, signed: genesis.signed, sig: genesis.sig });
    } catch (error) {
      // `enrolling` is on disk: the next launch resumes.
      const next = "Retry: the setup goes on where it stopped.";
      failed(core, sentence(core.env.host, "Pardner could not connect to the relay", error, next));
      throw error;
    }
    core.setPhase({ is: "enrolling", asksSecret: false });
    return {};
  } catch (error) {
    if (core.state()?.stage !== "enrolling") await abandon(core);
    const next = "Check the relay's values and try again.";
    return { failed: sentence(core.env.host, "Setup could not finish", error, next) };
  }
}

/** `pairing:join`: the keys, the proof (signed once) and `joining`; the connection runs with the proof alone. */
export async function join(
  { core, joining }: Forms,
  form: ArgOf<"pairing:join">,
): Promise<Results["pairing:join"]> {
  if (core.isShutDown || core.phase().is !== "unpaired") return { refused: "notReady" };
  const relay = readRelay(core.env.host.crypto, form.address, form.relayKey);
  if (typeof relay === "string") return { refused: relay };
  const person = readHex(form.person, 32);
  if (!person) return { refused: "person" };
  const { name } = form;
  if (!checkPairingName(core.platform(), name)) return { refused: "name" };
  core.setPhase({ is: "setting-up" });
  core.cancelRequested = false;
  try {
    core.write({ stage: "keys-made", intent: "join", relay, person, ...none() });
    const device = makeKeys(core);
    const proof = made(makePairingProof(core.platform(), SIGN, person, device), EntryRefused);
    const state: PairingState = { stage: "joining", relay, person, proof, name, ...none() };
    core.write(state);
    let screen: Phase;
    try {
      screen = joining(state); // before the connection: nothing it tells comes first
    } catch (error) {
      // `joining` is on disk: Retry resumes it, and Pair again starts over.
      core.setPhase({ is: "fault", kind: "join-unmade", advice: JOIN_UNMADE });
      throw error;
    }
    try {
      core.startConnection(state);
    } catch (error) {
      const next = "Retry: joining goes on where it stopped.";
      failed(core, sentence(core.env.host, "Pardner could not connect to the relay", error, next));
      throw error;
    }
    core.setPhase(screen);
    return {};
  } catch (error) {
    if (core.state()?.stage !== "joining") await abandon(core);
    const next = "Check the three values and try again.";
    return { failed: sentence(core.env.host, "Joining could not finish", error, next) };
  }
}
