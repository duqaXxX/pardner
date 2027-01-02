/**
 * The keeper (device pairing design 3.11): the epochs one device owes its person's channels after it
 * has read them to their end, the same function for the bot and the app. An epoch is owed where
 * `whyStart` says (security design 5.4, 5.7). Pure and holding no secret.
 */
import { Code } from "./codes.ts";
import { type StartReason, whyStart } from "./epochs.ts";
import type { Bytes } from "./platform.ts";
import type { Reading } from "./reading.ts";

/** What of the reading the keeper's functions read. */
export type KeeperReading = Pick<Reading, "channel" | "channels">;

/** A channel whose next epoch this device owes, and why. */
export interface OwedStart {
  channel: Bytes;
  why: StartReason;
}

/** Why `channel` needs an epoch of this device's, when it does; `rollover` says whether a build met the counter limit under its current epoch. */
export function startOf(
  reading: KeeperReading,
  channel: Bytes,
  rollover = false,
): StartReason | undefined {
  const view = reading.channel(channel);
  return view && whyStart(view, rollover);
}

/** The channels read to their end that need an epoch, by `whyStart`. */
export function starts(
  reading: KeeperReading,
  rollover: (channel: Bytes) => boolean = () => false,
): OwedStart[] {
  return reading.channels().flatMap((channel) => {
    const why = startOf(reading, channel, rollover(channel));
    return why ? [{ channel, why }] : [];
  });
}

/**
 * Whether the relay's answer `code` to an epoch entry refuses the new key (messages design 10). One taken does not, nor one
 * another device was first to or whose heads moved, which the next read says, nor one of a deleted channel, whose deletion
 * takes what waits.
 */
export const refusesKey = (code: number): boolean =>
  code !== Code.accepted && code !== Code.position && code !== Code.deleted;
