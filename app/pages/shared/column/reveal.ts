/**
 * The request to bring a row to the top of a list of a channel (the `reveal` binding of `ChannelView`): a thread's message in the
 * conversation, which `Go to #channel` asks, or a call's row in a thread's list. It names the row, or a message of the
 * thread whose row the thread's list finds. It is held until a list takes it, which may be drawn only after the request; a list that does not
 * draw the row it names lets it be. A request is matched on its channel alone and the first list that takes it has it: two lists of one channel need a `Reveal` each.
 */
import type { Hex } from "../reading/ids.ts";
import { listenerSet } from "../store.ts";

/** The `root` of a request for the top of the list, which has no row of its own (a thread's opening message draws no `data-row`): the row it is told of is the list's content. */
export const TOP = "#top";

/** What a request is told of a row it was taken to: the parts of its element that the request touches. */
export interface RevealedRow {
  readonly classList: { add(name: string): void; remove(name: string): void };
  /** Reading it makes the document lay the row out, so that a class taken off and put back starts its animation again. */
  readonly offsetWidth: number;
}

/** What a request says beside the row it is for, in the list of `channel`. */
export interface Asked {
  readonly channel: Hex;
  /** The words searched, where a message holds them: a thread's list opens the step that holds them and marks them. */
  readonly words?: string | undefined;
  /**
   * Told once a list has the row at its top, and again each time another row takes its place there: not when no list drew the row. `exact`
   * is false for the row nearest to a message that no row draws.
   */
  readonly landed?: ((row: RevealedRow, exact: boolean) => void) | undefined;
}

/** A row to bring to the top: `root` is its key. */
export interface RowRequest extends Asked {
  readonly root: string;
  readonly message?: undefined;
}

/**
 * A thread's message to bring to the top, by its position. Its row is the thread's list's to find, and to find again when what is drawn
 * changes, until the reader's own input: a thread drawn from the device's copy has other rows than the whole one (local copy design 7).
 */
export interface MessageRequest extends Asked {
  readonly message: number;
  readonly root?: undefined;
}

export type RevealRequest = RowRequest | MessageRequest;

/** A request for a thread's own list, as the shell holds it beside the thread it goes with: `n` is one per opening, so that a list reveals once for each. */
export interface RevealTarget {
  readonly n: number;
  readonly request: RevealRequest;
}

export function createReveal() {
  let wanted: RevealRequest | undefined;
  const { subscribe, tell } = listenerSet();
  return {
    /** Sends the list of `thread`'s channel to its row: at once, or when that list is drawn. */
    to(thread: RevealRequest): void {
      wanted = thread;
      tell();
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
    subscribe,
  };
}

export type Reveal = ReturnType<typeof createReveal>;
