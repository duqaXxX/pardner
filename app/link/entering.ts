/**
 * Entering by one text (entry design 7 and 9). The first device's text, which names no person, is a set-up with its relay
 * and its secret. Any other makes this device's keys and knocks until the relay, or after a paste the owner, says it is added; then
 * the link's connection reads the log, and a log that does not hold this device sends the same knock on.
 */
import { bytesEqual } from "../../src/protocol/bytes.ts";
import {
  driveKnock,
  type EntryRecord,
  type Knocking,
  type KnockView,
  newEntry,
} from "../../src/protocol/entry-knock.ts";
import { decodeEntryText, type EntryText } from "../../src/protocol/entry-text.ts";
import { deviceId } from "../../src/protocol/ids.ts";
import { fitPairingName } from "../../src/protocol/name-rule.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { entryCodeText } from "../../src/protocol/symbols.ts";
import { readAddress, relayAddress } from "../../src/relay-address.ts";
import type { ArgOf, Phase, Results } from "../host-interface.ts";
import { dialAt, type RelayEvent } from "./connection.ts";
import type { PairingEntry, PairingRelay, PairingState } from "./pairing-store.ts";
import { type Forms, joinFailed, joiningDevice, none, notConnected, setUp } from "./setup.ts";

/** What entering asks of the pairing's controller beside what the two forms do. */
export interface EnteringDeps {
  /** The secret of the relay's text, while enrolling: the connection sends it on a new dial. */
  retype(secret: Bytes): Promise<Results["pairing:enter"]>;
  /** Stops the running connection, the knock aside; resolves once every connection gave its store back. */
  drop(): Promise<void>;
}

/** The pairing's entry by a text: it reads the text, keeps the knock and says the phase `entering`. */
export function createEntering(forms: Forms, { retype, drop }: EnteringDeps) {
  const { core } = forms;
  const { env } = core;
  let knocking: Knocking | undefined;
  let unwatch: (() => void) | undefined;
  /** While the log is read: the dials made, and whether one ended with no log. */
  let [dials, silent] = [0, false];

  /** The knock is over, or waits for the next launch or `Retry`. */
  function leave(): void {
    knocking?.stop();
    unwatch?.();
    [knocking, silent] = [undefined, false];
  }

  const screen = ({ relay, name = "" }: PairingState, view: KnockView): Phase => ({
    is: "entering",
    address: relayAddress(relay),
    name,
    ...(view.code && { code: entryCodeText(view.code) }),
    asking: view.asking,
    reading: view.reading,
    closed: view.closed,
    unanswered: view.unanswered || silent,
    ...(view.unlisted && { unlisted: true }),
  });

  /** Says the entry again, unless a later phase took its place. */
  function show(): void {
    const state = core.state();
    if (state && knocking && core.phase().is === "entering")
      core.setPhase(screen(state, knocking.view()));
  }

  /** Added, as far as this device was told: the log is read by the link's connection, from nothing. */
  async function read(mine: Knocking): Promise<void> {
    try {
      await drop(); // an earlier try's connection gives its store back first
      if (knocking !== mine) return;
      [dials, silent] = [0, false];
      core.stores().eraseLink(); // or a put-back or a fault an earlier try read is told again
      core.startConnection(core.state() as PairingState);
    } catch (error) {
      leave();
      notConnected(core, error);
    }
  }

  /** Draws the entry of the stored `state` and knocks: from the paste, and at each launch while it is not over. */
  function resume(state: PairingState): void {
    const { relay } = state;
    const platform = core.platform();
    const record: EntryRecord = {
      relay: relay.key,
      address: relayAddress(relay),
      person: state.person as Bytes, // a `joining` state holds both (`pairing-store.ts`)
      device: deviceId(platform, core.deviceKeys()),
      ...(state.entry as PairingEntry),
    };
    const mine: Knocking = driveKnock(platform, record, {
      dial: (events) => {
        const dialed = dialAt(env.host, relay, {
          opened: (_, relayBinding) => events.opened(relayBinding),
          received: events.received,
          closed: events.closed,
        });
        if (dialed.is === "socket") return dialed.socket;
        env.host.log("dial-failed");
        return undefined;
      },
      monotonic: () => env.host.monotonic(),
      timer: (ms, fire) => env.host.timer(ms, fire),
      store: ({ shown, asking }) => {
        const now = core.state();
        if (now?.entry && !core.save({ ...now, entry: { ...now.entry, shown, asking } })) leave();
      },
      enter: () => void read(mine),
      changed: show,
    });
    knocking = mine;
    unwatch = env.host.onNetworkUp(mine.networkUp, () => env.host.log("network-unread"));
    core.setPhase(screen(state, mine.view()));
    try {
      mine.start();
    } catch (error) {
      leave(); // or the knock and its watch stay alive under the fault
      throw error;
    }
  }

  /** A new device's text: `keys-made`, the keys, then the entry, and the knock. */
  async function join(
    relay: PairingRelay,
    text: EntryText & { person: Bytes },
    pasted: boolean,
  ): Promise<Results["pairing:enter"]> {
    const { person } = text;
    const own = fitPairingName(core.platform(), env.ownName ?? "") || env.device;
    core.setPhase({ is: "setting-up" });
    try {
      const { token, box, code, shown, asking } = newEntry(core.platform(), text, pasted, () => ({
        ...joiningDevice(core, relay, person),
        name: own,
      }));
      const entry = { token, box, code, pasted, shown, asking };
      core.write({ stage: "joining", relay, person, name: own, entry, ...none() });
      resume(core.state() as PairingState);
      return {};
    } catch (error) {
      if (core.state()?.stage === "joining") notConnected(core, error);
      return joinFailed(core, error, "Try again.");
    }
  }

  return {
    leave,
    resume,

    /** `pairing:enter`: a text just scanned or pasted; `name` is the person's, which the first device's alone needs. */
    async enter({ text, pasted, name }: ArgOf<"pairing:enter">): Promise<Results["pairing:enter"]> {
      const { is } = core.phase();
      if (core.isShutDown || (is !== "unpaired" && is !== "enrolling"))
        return { refused: "notReady" };
      const read = decodeEntryText(core.platform(), text);
      if (!read.ok) return { refused: read.error };
      const { address, relay: key, person, secret } = read.value;
      if (is === "enrolling") {
        if (person) return { refused: "device-text" };
        // The secret goes to no relay but the one that made it (design 9).
        const held = core.state()?.relay.key;
        if (!held || !bytesEqual(key, held)) return { refused: "relayKey" };
        return retype(secret);
      }
      const at = readAddress(address);
      if (!at) return { refused: "address" };
      if (person) return join({ ...at, key }, { ...read.value, person }, pasted);
      if (env.device === "iPhone") return { refused: "first-device" };
      if (name === undefined) return { asksName: true };
      return setUp(forms, { relay: { ...at, key }, secret, name });
    },

    /** `pairing:confirm-entry`: `Yes` to "Does your other device say it is added?". */
    confirm(): undefined {
      knocking?.yes();
    },

    /** The network is back, or the machine woke. */
    networkUp: (): void => knocking?.networkUp(),

    /** The log does not hold this device, or does not read: the same entry knocks on. */
    notIn(): void {
      void drop();
      silent = false;
      knocking?.notIn();
    },

    /** An event of the connection that reads the log: a relay that stops answering is said, until it is reached again. */
    heard(event: RelayEvent): void {
      if (!knocking) return;
      const reached = event.do === "reached";
      if (reached || event.do === "unreached" || (event.do === "dialing" && dials++ > 0)) {
        silent = !reached;
        show();
      }
    },
  };
}
