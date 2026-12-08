/**
 * The request to bring a thread's message to the top of its channel's column (the `reveal` binding of `ChannelView`): the sessions board's
 * `#channel` is to make it, once the board is built. It is held until a column takes it, which may be drawn only after the request;
 * a column that does not hold the message lets it be.
 */
import type { Hex } from "../shared/reading/ids.ts";

export function createReveal() {
  let wanted: { channel: Hex; root: string } | undefined;
  const listeners = new Set<() => void>();
  return {
    /** Sends the column of `thread`'s channel to its message: at once, or when that column is drawn. */
    to(thread: { channel: Hex; root: string }): void {
      wanted = thread;
      for (const listener of [...listeners]) listener();
    },
    /** The key of the message the column of `channel` is to go to. A column just drawn lets a request for another channel go. */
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
