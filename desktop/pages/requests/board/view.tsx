/**
 * The sessions board's views: the header, the four groups of rows, `Show more`, the
 * end row that asks the older pages, and the empty board. The rows are the board model's (`board.ts`); the answers they press are the
 * window's answer store's, the same the thread's cards press. The keyboard is the list's: the arrows move the band, Return opens its row,
 * and Escape is the window's (it closes the panel, not the board).
 */
import {
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Stopper } from "../../composer/view/composers.ts";
import { useFirstGo } from "../../shared/column/first-go.ts";
import type { BotsPresence } from "../../shared/presence.ts";
import type { History } from "../../shared/reading/history.ts";
import { ENDED_FIRST } from "../../shared/reading/history.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { channelName } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import type { Answers } from "../cards/store.ts";
import {
  buildBoard,
  endedCount,
  listedChannels,
  moved,
  regrouped,
  rowLooks,
  showMoreWords,
  visible,
} from "./board.ts";
import { useClock } from "./clock.ts";
import { useHold } from "./hold.ts";
import type { ReadMarks } from "./read-marks.ts";
import { SessionRow } from "./row.tsx";
import type { Row } from "./rows.ts";
import "../../shared/components/spinner.css";
import "../../thread/list.css";
import "./board.css";

/** The header over the board, as high as a channel's: `Sessions` and the summary. */
export function BoardHeader({ store }: { store: ReadingStore }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
  const summary = useMemo(() => buildBoard({ ...snapshot, now: Date.now() }).summary, [snapshot]);
  return (
    <div className="pd-board-header">
      <h1>Sessions</h1>
      <span className="pd-board-summary">{summary}</span>
    </div>
  );
}

/**
 * The end of the ended group: a spinner while a board go runs, and, while it is in view, the history is told, which asks the next go. Made
 * again when the sessions loaded grow or a channel is listed or unlisted, so that a row still in view asks once more.
 */
function EndRow({
  pages,
  channels,
  shown,
  asking,
  hidden,
}: {
  pages: History;
  channels: readonly Hex[];
  shown: number;
  asking: boolean;
  hidden: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const listed = channels.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `shown` and `listed` are when to watch anew
  useEffect(() => {
    let shows = false;
    const seen = new IntersectionObserver((entries) => {
      const now = entries.at(-1)?.isIntersecting ?? false;
      if (now === shows) return;
      shows = now;
      if (now) pages.reachedBoardEnd(shown);
      else pages.leftBoardEnd();
    });
    seen.observe(row.current as HTMLDivElement);
    return () => {
      seen.disconnect();
      if (shows) pages.leftBoardEnd();
    };
  }, [pages, shown, listed]);
  return (
    <div ref={row} className="pd-board-end" data-hidden={hidden || undefined}>
      {asking && !hidden && (
        <span className="pd-spinner" role="img" aria-label="Loading older sessions" />
      )}
    </div>
  );
}

/** What the board draws from and what a press on a row does. */
export interface BoardProps {
  store: ReadingStore;
  answers: Answers;
  /** What a row's Stop sends through (the composer's part). */
  stop?: Stopper | undefined;
  marks: ReadMarks;
  /** The `placeKey` of the thread the right column is on: its row is the band, and the rows are compact while it is open. */
  chosen: string | undefined;
  /** The `placeKey` of the thread on screen: its row shows no dot. None under a panel or a card, where the thread is not read. */
  onScreen: string | undefined;
  /** Who is there: a running row of a bot that is offline says so. */
  presence: BotsPresence;
  /** The link is connected: without it no go ends, and the board draws what it holds. */
  online: boolean;
  /** The channel the sidebar lists first, which the empty board offers to go to. */
  first: Hex | undefined;
  onOpen(row: Row): void;
  /** `#channel` on a row. */
  onChannel(row: Row): void;
  onShow(channel: Hex): void;
}

/** The sessions board: the header, the rows of the four groups, the folded ended rows and their end row, or the empty board; a spinner until its first go ends. */
export function SessionsBoard({
  store,
  answers,
  stop,
  marks,
  chosen,
  onScreen,
  presence,
  online,
  first,
  onOpen,
  onChannel,
  onShow,
}: BoardProps) {
  const { reading, history } = useSyncExternalStore(store.subscribe, store.snapshot);
  const markState = useSyncExternalStore(marks.subscribe, marks.get);
  const pages = store.pages;
  const clock = useClock(60_000);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a mark that rose is a new `markState`
  const built = useMemo(
    () =>
      buildBoard({
        reading,
        history,
        now: Date.now(),
        marks,
        presence,
        ...(onScreen && { drawn: onScreen }),
      }),
    [reading, history, marks, markState, onScreen, presence],
  );
  // Recent's rows move to Ended with time, with no message: the minute's clock regroups them.
  const board = useMemo(() => regrouped(built, clock), [built, clock]);
  const channels = useMemo(() => listedChannels(reading), [reading]);
  const look = useMemo(() => rowLooks(reading), [reading]);
  const more = pages?.boardHasMore(board.horizonChannel, channels) ?? false;
  const reads = pages?.readsFirstPages(channels) ?? false;
  const loading = useFirstGo("board", {
    loaded: history.loaded,
    online,
    ended: !pages || history.stopped || history.boardOpened,
  });

  const [showsAll, setShowsAll] = useState(false);
  const [picked, setPicked] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const rows = visible(board, showsAll);
  const places = rows.map((row) => row.place);
  // Empty while the spinner or the empty board stands, as drawn.
  const held = useHold(loading ? [] : board.waiting);
  // A row the arrows moved to that leaves the screen is no selection: the band goes back to the panel's thread.
  if (picked !== undefined && !places.includes(picked)) setPicked(undefined);
  const selected = picked ?? chosen;

  /** The list holds the keyboard, unless a field does: the arrows work from the first look, and a text typed keeps its keys. */
  const takeKeys = () => {
    const active = document.activeElement;
    if (active?.matches("input, textarea, select, [contenteditable]")) return;
    list.current?.focus({ preventScroll: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: `takeKeys` reads the page, and is the same for each render
  useEffect(() => {
    setPicked(undefined);
    if (chosen === undefined) takeKeys();
  }, [chosen]);
  // Also when the list appears, after the spinner or the empty board: it was not there to take them. It takes them
  // from nothing, from the board and from the sidebar's entry that shows it: a button elsewhere, in the panel, keeps them.
  const lists = !loading && rows.length > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `lists` is when to take them
  useEffect(() => {
    const active = document.activeElement;
    if (active === document.body || active?.closest('.pd-board, [data-nav="board:"]')) takeKeys();
  }, [lists]);
  useEffect(() => {
    if (picked === undefined) return;
    list.current
      ?.querySelector(`[data-place="${CSS.escape(picked)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  const keyed = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return;
    // A key typed in a row's popover is the card's, and a field's is its own.
    if (target.closest("[popover], input, textarea, select, [contenteditable]")) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const next = moved(selected, event.key === "ArrowDown" ? 1 : -1, places);
      if (next === undefined) return;
      event.preventDefault();
      setPicked(next);
    } else if (event.key === "Enter" && target === event.currentTarget && picked !== undefined) {
      // A focused button of a row presses itself: Return here is the band's.
      const row = rows.find((candidate) => candidate.place === picked);
      if (!row) return;
      event.preventDefault();
      setPicked(undefined);
      onOpen(row);
    }
  };

  const end = pages && (
    <EndRow
      pages={pages}
      channels={channels}
      shown={board.recent.length + board.ended.length}
      asking={history.boardAsking}
      hidden={false}
    />
  );
  if (loading || rows.length === 0) {
    return (
      <div className="pd-board pd-board-blank">
        {loading || reads ? (
          <span className="pd-spinner" role="img" aria-label="Loading sessions" />
        ) : (
          <div className="pd-board-none">
            <svg viewBox="0 0 16 16" width="30" height="30" aria-hidden="true">
              <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1" />
            </svg>
            <h2>No sessions yet</h2>
            <p>
              Mention a bot in any channel to start one. Sessions from every channel that are
              running or waiting for you show up here.
            </p>
            {first !== undefined && (
              <button type="button" className="pd-board-go" onClick={() => onShow(first)}>
                Go to <bdi>{channelName(first, reading)}</bdi>
              </button>
            )}
          </div>
        )}
        {pages && (
          <EndRow
            pages={pages}
            channels={channels}
            shown={0}
            asking={history.boardAsking}
            hidden={loading || reads}
          />
        )}
      </div>
    );
  }

  let drawn = 0;
  const group = (title: string, shownRows: readonly Row[], count: number | undefined) => {
    if (shownRows.length === 0) return null;
    const firstOf = drawn++ === 0;
    return (
      <section className="pd-board-group" key={title}>
        <h2 className="pd-board-heading" data-first={firstOf || undefined}>
          {title}
          {count !== undefined && <span className="pd-board-count">{count}</span>}
        </h2>
        <div className="pd-board-rows">
          {shownRows.map((row) => (
            <SessionRow
              key={row.place}
              row={row}
              compact={chosen !== undefined}
              selected={selected === row.place}
              look={look(row)}
              answers={answers}
              stop={stop}
              held={held}
              onOpen={() => {
                takeKeys();
                setPicked(undefined);
                onOpen(row);
              }}
              onChannel={() => onChannel(row)}
              onKeys={takeKeys}
            />
          ))}
        </div>
      </section>
    );
  };
  const words = showMoreWords(board, more);
  return (
    <div className="pd-board">
      {/* A list that scrolls is a focus target of its own: the keys are not the rows' ancestor's. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the list holds the keyboard of the board, which is no control */}
      <div className="pd-board-list scroll" ref={list} tabIndex={-1} onKeyDown={keyed}>
        <div className="pd-board-content">
          {group("Waiting for you", board.waiting, board.waiting.length)}
          {group("Running", board.running, board.running.length)}
          {group("Recent", board.recent, board.recentCount)}
          {group(
            "Ended",
            showsAll ? board.ended : board.ended.slice(0, ENDED_FIRST),
            endedCount(board, more),
          )}
          {!showsAll && words !== undefined && (
            <div className="pd-board-more">
              <button type="button" className="pd-board-link" onClick={() => setShowsAll(true)}>
                {words}
              </button>
              {history.boardAsking && (
                <span className="pd-spinner" role="img" aria-label="Loading older sessions" />
              )}
            </div>
          )}
          {/* Before the click no end row stands: scrolling to the end of ten rows would load pages for rows nobody asked to see. */}
          {(showsAll || board.endedHidden === 0) && end}
        </div>
      </div>
    </div>
  );
}
