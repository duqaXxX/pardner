/**
 * The request to bring a row to the top of a list of a channel (the `reveal` binding of `ChannelView`): a thread's message in the
 * conversation, which the sessions board's `#channel` is to ask once the board is built, or a call's row in a thread's list. `root` is
 * the row's key. It is held until a list takes it, which may be drawn only after the request; a list that does not draw the row lets it
 * be. A request is matched on its channel alone and the first list that takes it has it: two lists of one channel need a `Reveal` each.
 */
import type { Hex } from "../reading/ids.ts";

/** The `root` of a request for the top of the list, which has no row of its own (a thread's opening message draws no `data-row`): the row it is told of is the list's content. */
export const TOP = "#top";

/** What a request is told of a row it was taken to: the parts of its element that the request touches. */
export interface RevealedRow {
  readonly classList: { add(name: string): void; remove(name: string): void };
  /** Reading it makes the document lay the row out, so that a class taken off and put back starts its animation again. */
  readonly offsetWidth: number;
}

/** A row to bring to the top of the list of `channel`: `root` is its key. */
export interface RevealRequest {
  readonly channel: Hex;
  readonly root: string;
  /** A thread list's call a fold hides, which is `root`: the list opens its fold with the request, so that the row is drawn. */
  readonly unfold?: string | undefined;
  /** The words searched, where the row holds the hit: a thread's list opens the step that holds them and marks them. */
  readonly words?: string | undefined;
  /** Told once a list has the row at its top: not when no list drew the row. */
  readonly landed?: ((row: RevealedRow) => void) | undefined;
}

/** A request for a thread's own list, as the shell holds it beside the thread it goes with: `n` is one per opening, so that a list reveals once for each. */
export interface RevealTarget {
  readonly n: number;
  readonly request: RevealRequest;
}

/** The reader's input, which ends a reveal. Never a `scroll`, which a reveal makes itself. */
export const REVEAL_INPUTS = ["wheel", "pointerdown", "keydown"] as const;

export function createReveal() {
  let wanted: RevealRequest | undefined;
  const listeners = new Set<() => void>();
  return {
    /** Sends the list of `thread`'s channel to its row: at once, or when that list is drawn. */
    to(thread: RevealRequest): void {
      wanted = thread;
      for (const listener of [...listeners]) listener();
    },
    /** The request the list of `channel` is to go to. A list just drawn lets a request for another channel go. */
    take(channel: Hex, drawn = false): RevealRequest | undefined {
      const mine = wanted?.channel === channel ? wanted : undefined;
      if (mine !== undefined || drawn) wanted = undefined;
      return mine;
    },
    /** Lets `request` go if no list has taken it: the one who asked no longer wants it, and a later list of its channel must not find it. Another request stays. */
    cancel(request: RevealRequest): void {
      if (wanted === request) wanted = undefined;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type Reveal = ReturnType<typeof createReveal>;
