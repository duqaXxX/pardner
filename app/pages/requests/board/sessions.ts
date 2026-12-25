/**
 * What the desktop's sessions board and the iPhone's list of sessions read of their stores: the board, what stands beside its rows, the
 * fold of `Done` with its asking from the history, and a row's time. Each screen draws its own.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useNow } from "../../shared/now.ts";
import type { BotsPresence } from "../../shared/presence.ts";
import { listedChannels } from "../../shared/reading/derived.ts";
import { DONE_ROWS, type History } from "../../shared/reading/history.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { isComing, isFilling, type ReadingStore } from "../../shared/reading/store.ts";
import type { StateSources } from "../../shared/state/control.tsx";
import { useBoardBlank } from "./blank.tsx";
import { type Board, buildBoard, rowLooks } from "./board.ts";
import type { ReadMarks } from "./read-marks.ts";
import { type Row, timeWords } from "./rows.ts";

/** The stores a list of sessions is read from. */
export interface BoardSources {
  readonly reading: ReadingStore;
  /** The link's messages on their way: a state picked here stands before it is read back. */
  readonly link: StateSources["link"];
  readonly marks: ReadMarks;
}

/** The board of the listed channels, built again when what it reads changes. `drawn`: the place on screen, which is read. */
export function useBoard(
  { reading: store, link, marks }: BoardSources,
  presence: BotsPresence,
  drawn?: string,
): Board {
  const { reading, history } = useSyncExternalStore(store.subscribe, store.snapshot);
  const markState = useSyncExternalStore(marks.subscribe, marks.get);
  const outboxes = useSyncExternalStore(link.subscribe, () => link.get().channels?.outboxes);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a mark that rose is a new `markState`
  return useMemo(
    () => buildBoard({ reading, history, marks, presence, outboxes, ...(drawn && { drawn }) }),
    [reading, history, marks, markState, drawn, presence, outboxes],
  );
}

/**
 * The rows of `Done` asked for, none while it is folded (folded again each time the list is shown anew), and the setter of that
 * count. Asked again when a channel listed meanwhile takes the floor away (`lacksFloor`): its first page is read for `Done` to show.
 */
function useShownDone(pages: History | undefined, lacksFloor: boolean) {
  const [shownDone, setShownDone] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the floor lost is what asks again
  useEffect(() => {
    if (!pages || shownDone === 0) return;
    pages.wantDone(shownDone);
    return () => pages.wantDone(0);
  }, [pages, shownDone, lacksFloor]);
  return [shownDone, setShownDone] as const;
}

/** What a list draws beside the board's rows. */
interface Listing {
  readonly reading: ReadingState;
  readonly look: ReturnType<typeof rowLooks>;
  readonly blank: "loading" | "none" | undefined;
  /** The first pages are on their way. */
  readonly filling: boolean;
  /** A thread is on its way: the counts may lack it. */
  readonly counting: boolean;
  /** Older sessions are being read. */
  readonly asking: boolean;
  readonly done: {
    /** The rows of `Done` asked for, none while it is folded. */
    readonly shown: number;
    readonly rows: readonly Row[];
    /** Whether the group stands. */
    readonly listed: boolean;
    /** Whether `Show 20 more` stands. */
    readonly more: boolean;
    toggle(): void;
    grow(): void;
  };
}

/** What a list of `board` draws beside its rows: whether it stands empty, more to read, and the fold of `Done`. */
export function useListing(
  { reading: store }: BoardSources,
  board: Board,
  online: boolean,
): Listing {
  const { reading, history } = useSyncExternalStore(store.subscribe, store.snapshot);
  const { pages } = store;
  const channels = useMemo(() => listedChannels(reading), [reading]);
  const look = useMemo(() => rowLooks(reading), [reading]);
  const blank = useBoardBlank({ board, channels, history, pages, online });
  const [shown, setShown] = useShownDone(pages, board.lacksFloor);
  const older = pages?.boardHasMore(board.horizonChannel, channels) ?? false;
  return {
    reading,
    look,
    blank,
    filling: isFilling(history, online),
    counting: isComing(history),
    asking: history.boardAsking,
    done: {
      shown,
      rows: board.done.slice(0, shown),
      listed: board.done.length > 0 || older,
      more: shown > 0 && (board.done.length > shown || older),
      toggle: () => setShown(shown > 0 ? 0 : DONE_ROWS),
      grow: () => setShown(shown + DONE_ROWS),
    },
  };
}

/** The row's time in words: by the second for a running turn, else by the minute. None for a turn with no start. */
export function useTimeWords(row: Row): string | undefined {
  const now = useNow(row.time.is === "turn" ? 1000 : 60_000);
  return timeWords(row.time, now);
}
