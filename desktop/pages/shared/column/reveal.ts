/**
 * The request to bring a row to the top of a list of a channel (the `reveal` binding of `ChannelView`): a thread's message in the
 * conversation, which the sessions board's `#channel` is to ask once the board is built, or a call's row in a thread's list. `root` is
 * the row's key. It is held until a list takes it, which may be drawn only after the request; a list that does not draw the row lets it
 * be. A request is matched on its channel alone and the first list that takes it has it: two lists of one channel need a `Reveal` each.
 */
import type { Hex } from "../reading/ids.ts";

/** The reader's input, which ends a reveal. Never a `scroll`, which a reveal makes itself. */
export const REVEAL_INPUTS = ["wheel", "pointerdown", "keydown"] as const;

export function createReveal() {
  let wanted: { channel: Hex; root: string } | undefined;
  const listeners = new Set<() => void>();
  return {
    /** Sends the list of `thread`'s channel to its row: at once, or when that list is drawn. */
    to(thread: { channel: Hex; root: string }): void {
      wanted = thread;
      for (const listener of [...listeners]) listener();
    },
    /** The key of the row the list of `channel` is to go to. A list just drawn lets a request for another channel go. */
    take(channel: Hex, drawn = false): string | undefined {
      const mine = wanted?.channel === channel ? wanted.root : undefined;
      if (mine !== undefined || drawn) wanted = undefined;
      return mine;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type Reveal = ReturnType<typeof createReveal>;
