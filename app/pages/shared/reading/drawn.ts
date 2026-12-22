/**
 * What of a channel's timeline is drawn: the messages the pages reached and, below their floor, only those someone is waiting on. A
 * channel also holds old threads' opening messages for their states, with every message between them and the floor missing: drawn
 * in place they would read as a history with holes.
 */
import type { Channel } from "./channel.ts";
import { messageAt } from "./derived.ts";
import { threadState } from "./thread.ts";

/** How far a channel's pages went. */
export interface Reach {
  /** Every message at or above it is held; none before it was read. */
  readonly floor: number | undefined;
  /** The channel's first message is held. */
  readonly done: boolean;
}

/** Whether the pages reached `position`: everything, when the first message is held or no floor is known. */
export const reached = ({ floor, done }: Reach, position: number): boolean =>
  done || floor === undefined || position >= floor;

/** The positions of `channel`'s timeline that are drawn, oldest first. Below the floor: the openings of threads that run or wait, and what `keeps` names. */
export const drawnPositions = (
  channel: Channel,
  reach: Reach,
  keeps?: (key: string) => boolean,
): number[] =>
  channel.timeline.filter((position) => {
    if (reached(reach, position)) return true;
    const message = messageAt(channel, position);
    if (!message) return false;
    const thread = channel.threads.get(message.key);
    return (
      (thread !== undefined && threadState(thread) !== "idle") || (keeps?.(message.key) ?? false)
    );
  });
