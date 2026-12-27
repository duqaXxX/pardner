/**
 * The opening of a result (design 4.4, first design 2.5): the channel's pages load down to the message, its row comes to the top of the
 * list and is marked for 1.4 s. A result of a thread loads the thread whole and opens it in the side column at the row of the hit, which the column's own list brings to its top and marks, or raises the thread's own window (#115) there;
 * one of a typed word's thread opens in the conversation, at the word's block. A hit the page does not draw opens at the nearest drawn row before it, with no mark. One opening runs at a time; it ends when a newer one starts,
 * when the channel on screen changes, when the search closes (U4 cr3), when the results list is shown again and when the reader scrolls, presses or types before the row lands, and what it asked of the list goes with it. No DOM here: the window gives the rows, the history and
 * the reveal.
 */
import type { WorkState } from "../../../../src/protocol/fields.ts";
import { MAX_WORDS, type OutboxItem } from "../../../host-interface.ts";
import { hiddenByState } from "../../conversation/state-filter.ts";
import type { Reveal, RevealedRow, RevealRequest } from "../../shared/column/reveal.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import { messageAt } from "../../shared/reading/derived.ts";
import { drawnPositions, type Reach } from "../../shared/reading/drawn.ts";
import { type Hex, type Ref, refOfKey } from "../../shared/reading/ids.ts";
import type { Clock } from "./clock.ts";
import type { Opening } from "./results.ts";
import type { ThreadPlace, ThreadWay } from "./thread-place.ts";

/** How long the message stays marked. */
export const MARK_MS = 1400;
/** The class a marked row carries. */
export const MARK_CLASS = "pd-found";

/** A row of the channel's list. */
export interface Drawn {
  readonly position: number;
  /** The row's `data-row`. */
  readonly key: string;
}

/** The rows `channel` draws with its pages at `reach`, oldest first, each by its key: not those the conversation keeps for the person alone (unread, open, own window), so that a hit on one loads the pages down to it. */
export const drawnRows = (channel: Channel, reach: Reach): Drawn[] =>
  drawnPositions(channel, reach).flatMap((position) => {
    const message = messageAt(channel, position);
    return message ? [{ position, key: message.key }] : [];
  });

/** `drawnRows` as the column's filter leaves them: a `Done` thread held and hidden has no row. */
export const columnRows = (
  channel: Channel,
  reach: Reach,
  shown: readonly WorkState[],
  outbox: readonly OutboxItem[] | undefined,
): Drawn[] =>
  drawnRows(channel, reach).filter(
    (row) => !hiddenByState(channel.threads.get(row.key), channel, shown, outbox),
  );

export interface OpeningDeps {
  /** The history's `loadChannel`: pages until `settled` holds or the first message is held. It cannot be cancelled but by `settled`. */
  loadChannel(channel: Hex, settled: () => boolean): Promise<boolean>;
  /** The rows the column draws now, its filter applied (`columnRows`). */
  column(channel: Hex): readonly Drawn[];
  /** The rows of the channel read with its `Done` threads, which `loadChannel` loads, oldest first. */
  rows(channel: Hex): readonly Drawn[];
  /** Where the channel's pages with `Done` stand: every message at or above it is held. None before its first page. */
  floor(channel: Hex): number | undefined;
  /** The channel the centre column shows: none on an overview or with nothing chosen. */
  shown(): Hex | undefined;
  /** Whether no result was opened after `opening` (`ResultsStore.isLatest`). */
  isLatest(opening: Opening): boolean;
  /** Whether the search is open: closing it ends an opening. */
  isOpen(): boolean;
  /** Whether the results list is shown: `← Results` brings it back over the channel and ends an opening. */
  isListed(): boolean;
  /** Tells `give` of the reader's wheel, press or key until the returned function is called: the opening that waits for its row gives up on it, as `useChannelReveal` does. */
  onInput(give: () => void): () => void;
  reveal: Pick<Reveal, "to" | "cancel">;
  /** The thread of a result that lies in one. */
  thread: {
    /** The history's `loadThread`: pages until the thread's first message is held. It cannot be cancelled. */
    load(channel: Hex, root: Ref): Promise<boolean>;
    /** How the thread the reading holds opens the result (`threadWay`); none when it holds no such thread. */
    way(opening: Opening): ThreadWay | undefined;
    /**
     * Opens the thread in the side column, which takes `request` for its own list. True when the thread's own window took it instead
     * (#115), at `place`'s row.
     */
    open(
      channel: Hex,
      key: string,
      request: RevealRequest | undefined,
      place: ThreadPlace | undefined,
    ): boolean | undefined;
    /** Lets `request` go if the column has not taken it. */
    cancel(request: RevealRequest): void;
  };
  clock: Clock;
}

export interface OpeningController {
  /** Carries out `opening` for a channel the column shows. A new one ends the one that runs. */
  run(opening: Opening): Promise<void>;
  /** The window or the search changed: an opening that no longer holds ends, and its request and its mark go. */
  refresh(): void;
  /** Ends the opening that runs. */
  end(): void;
}

/**
 * Whether the pages hold what the opening needs: the message's own row, or, for a message the channel does not draw, a row from the held run of messages before it. A page also
 * brings the older roots its replies name, so a row older than the floor says nothing of the messages between it and the floor (U4 cr4).
 */
function holds(rows: readonly Drawn[], floor: number | undefined, position: number): boolean {
  if (rows.some((row) => row.position === position)) return true;
  return (
    floor !== undefined && rows.some((row) => row.position >= floor && row.position < position)
  );
}

/** The row a message opens at: its own, or the nearest before it, or, with none before, the first after it. */
function placeOf(
  rows: readonly Drawn[],
  position: number,
): { key: string; exact: boolean } | undefined {
  const own = rows.find((row) => row.position === position);
  if (own) return { key: own.key, exact: true };
  let near: Drawn | undefined;
  for (const row of rows)
    if (row.position < position && (!near || row.position > near.position)) near = row;
  if (!near) for (const row of rows) if (!near || row.position < near.position) near = row;
  return near && { key: near.key, exact: false };
}

/**
 * Marks `row` as the hit for `MARK_MS`, after which `over` is told. The call it returns takes the mark off at once: a column's opening that
 * ends, and a thread's window that goes to another row (#115).
 */
export function markRow(row: RevealedRow, clock: Clock, over?: () => void): () => void {
  // The class taken off, put back after a layout, starts the animation again: the same result opened twice within the mark's time.
  void row.offsetWidth;
  row.classList.add(MARK_CLASS);
  const cancel = clock.after(MARK_MS, () => {
    row.classList.remove(MARK_CLASS);
    over?.();
  });
  return () => {
    cancel();
    row.classList.remove(MARK_CLASS);
  };
}

/** One opening as it runs: its request to the list and what it marked. */
interface Run {
  readonly opening: Opening;
  readonly channel: Hex;
  request?: RevealRequest;
  /** Whether `request` was asked of the side column's list and not the conversation's. */
  inColumn?: boolean;
  /** Stops listening to the reader's input. */
  unlisten?: () => void;
  unmark?: () => void;
}

export function createOpening(deps: OpeningDeps): OpeningController {
  let current: Run | undefined;

  const alive = (run: Run): boolean =>
    current === run &&
    deps.isLatest(run.opening) &&
    deps.isOpen() &&
    !deps.isListed() &&
    deps.shown() === run.channel;

  function end(run: Run | undefined): void {
    if (!run) return;
    if (current === run) current = undefined;
    run.unlisten?.();
    if (run.request) (run.inColumn ? deps.thread.cancel : deps.reveal.cancel)(run.request);
    run.unmark?.();
  }

  /** The query as a request carries it: a thread's window takes no more than `MAX_WORDS` of it. */
  const searched = (run: Run): string => run.opening.query.slice(0, MAX_WORDS);

  /** The request for `place`'s row of a list: told when the row lands, which marks it when it holds the hit itself. */
  function requestFor(
    run: Run,
    place: { key: string; exact: boolean; unfold?: string },
  ): RevealRequest {
    return {
      channel: run.channel,
      root: place.key,
      ...(place.unfold !== undefined && { unfold: place.unfold }),
      ...(place.exact && { words: searched(run) }),
      landed: (row) => {
        run.request = undefined;
        run.unlisten?.();
        if (!alive(run)) return end(run);
        if (place.exact) run.unmark = markRow(row, deps.clock, () => end(run));
        else end(run);
      },
    };
  }

  /** Loads the channel's pages down to `position` and brings its row, or the nearest, to the top of the conversation. */
  async function inChannel(run: Run, position: number): Promise<void> {
    const { channel } = run;
    // A row the column draws already asks no page, and the rows with `Done` may not hold it (channel view paging design, V6).
    const own = deps.column(channel).find((row) => row.position === position);
    if (!own) {
      const settled = () => !alive(run) || holds(deps.rows(channel), deps.floor(channel), position);
      await deps.loadChannel(channel, settled);
      // Nothing is asked of the list or marked after the wait for a run that ended meanwhile (U4 cr3).
      if (!alive(run)) return end(run);
    }
    const place = own ? { key: own.key, exact: true } : placeOf(deps.rows(channel), position);
    if (!place) return end(run);
    run.request = requestFor(run, place);
    deps.reveal.to(run.request);
  }

  /** Loads the thread whole and opens it where it belongs: in the side column, or for a typed word in the conversation. */
  async function inThread(run: Run, key: string): Promise<void> {
    const root = refOfKey(key);
    if (!root) return end(run);
    await deps.thread.load(run.channel, root);
    // The load cannot be cancelled: whoever left, chose another result or closed the search meanwhile is not pulled back (U4 cr3).
    if (!alive(run)) return end(run);
    const way = deps.thread.way(run.opening);
    if (!way) return end(run);
    if (way.is === "word") return inChannel(run, way.position);
    const row = way.place;
    if (row) {
      run.request = requestFor(run, {
        key: row.unfold ?? row.row,
        exact: row.exact,
        ...(row.unfold !== undefined && { unfold: row.unfold }),
      });
      run.inColumn = true;
    }
    const at = row?.exact ? { ...row, words: searched(run) } : row;
    const taken = deps.thread.open(run.channel, key, run.request, at);
    if (taken || !row) end(run);
  }

  return {
    async run(opening) {
      end(current);
      const { thread, position } = opening.result;
      const run: Run = { opening, channel: opening.result.channel };
      current = run;
      // The click that opened the result was before this run: only an input from now on gives it up. Once the row lands the list's own hold listens.
      run.unlisten = deps.onInput(() => end(run));
      await (thread === undefined ? inChannel(run, position) : inThread(run, thread));
    },
    refresh() {
      if (current && !alive(current)) end(current);
    },
    end() {
      end(current);
    },
  };
}
