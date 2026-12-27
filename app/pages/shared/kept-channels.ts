/**
 * Which channels this device still keeps something of by channel: a fold of the sessions board, a picked repository of the
 * repository view, a usage box left open.
 */
import type { Phase } from "../../host-interface.ts";
import type { Hex } from "./reading/ids.ts";

/** Whether the pairing is over, and with it what this device keeps of its channels. */
export const pairingOver = (phase: Phase["is"]): boolean =>
  phase === "unpaired" || phase === "removed";

/**
 * Says of a channel whether this device still keeps what it holds by channel: not once the channel is deleted, and of none once the
 * pairing is over.
 */
export const keptChannels =
  (phase: Phase["is"], erased: ReadonlySet<Hex>) =>
  (channel: string): boolean =>
    !pairingOver(phase) && !erased.has(channel as Hex);
