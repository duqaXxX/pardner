/**
 * The sessions board's views: the header, the groups of rows, `Done`'s fold and its `Show 20 more`, and the empty board. The rows are the board model's (`board.ts`); the answers they press are the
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
import type { HostApi } from "../../../host-interface.ts";
import type { Stopper } from "../../composer/view/composers.ts";
import { useFirstGo } from "../../shared/column/first-go.ts";
import { Counting } from "../../shared/components/counting.tsx";
import type { BotsPresence } from "../../shared/presence.ts";
import { listedChannels } from "../../shared/reading/derived.ts";
import { DONE_ROWS } from "../../shared/reading/history.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { channelName } from "../../shared/reading/naming.ts";
import { isComing, type ReadingStore } from "../../shared/reading/store.ts";
import { type StateSources, StateTag, threadStatus } from "../../shared/state/control.tsx";
import { Chevron } from "../../sidebar/icons.tsx";
import type { Answers } from "../cards/store.ts";
import { buildBoard, moved, rowLooks, visible } from "./board.ts";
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
  const summary = useMemo(() => buildBoard(snapshot).summary, [snapshot]);
  const counting = isComing(snapshot.history);
  return (
    <div className="pd-board-header">
      <h1>Sessions</h1>
      <span className="pd-board-summary">{counting ? <Counting /> : summary}</span>
    </div>
  );
}

/** What the board draws from and what a press on a row does. */
export interface BoardProps {
  store: ReadingStore;
  answers: Answers;
  /** What a row's Stop sends through (the composer's part). */
  stop?: Stopper | undefined;
  /** What a row's state is shown and written through, and what pops its menu. */
  states: StateSources;
  menu: Pick<HostApi, "popMenu">;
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

/** The sessions board: the rows of each group, `Done` folded until pressed, or the empty board; a spinner until its first go ends. */
export function SessionsBoard({
  store,
  answers,
  stop,
  states,
  menu,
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
  const outboxes = useSyncExternalStore(
    states.link.subscribe,
    () => states.link.get().channels?.outboxes,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a mark that rose is a new `markState`
  const board = useMemo(
    () =>
      buildBoard({
        reading,
        history,
        marks,
        presence,
        outboxes,
        ...(onScreen && { drawn: onScreen }),
      }),
    [reading, history, marks, markState, onScreen, presence, outboxes],
  );
  const channels = useMemo(() => listedChannels(reading), [reading]);
  const look = useMemo(() => rowLooks(reading), [reading]);
  const more = pages?.boardHasMore(board.horizonChannel, channels) ?? false;
  const reads = pages?.readsFirstPages(channels) ?? false;
  const loading = useFirstGo("board", {
    loaded: history.loaded,
    online,
    ended: !pages || history.stopped || history.boardOpened,
  });

  /** The rows of `Done` shown, none while it is folded: folded again each time the board is shown anew. */
  const [shownDone, setShownDone] = useState(0);
  // Asked again when a channel listed meanwhile takes the floor away: its first page is read for `Done` to show.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the floor lost is what asks again
  useEffect(() => {
    if (!pages || shownDone === 0) return;
    pages.wantDone(shownDone);
    return () => pages.wantDone(0);
  }, [pages, shownDone, board.lacksFloor]);
  const [picked, setPicked] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const rows = visible(board, shownDone);
  // The open groups fill as the link holds the threads not done: until then their counts are not known.
  const filling = !history.stated && !history.stopped && online;
  const counting = isComing(history);
  const places = rows.map((row) => row.place);
  // Empty while the spinner or the empty board stands, as drawn.
  const answersHeld = useHold(loading ? [] : board.waiting);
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
  // A row that moves to another group is drawn anew: the control the keyboard was on is gone, and the list takes it back. Asked while
  // drawing, when the rows of before are still on the page: a keyboard that was elsewhere, or on nothing, stays there.
  const held = list.current?.contains(document.activeElement) ?? false;
  useEffect(() => {
    if (held && document.activeElement === document.body) takeKeys();
  });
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

  const blank = rows.length === 0 && board.done.length === 0;
  if (loading || (blank && (reads || filling || counting || !more))) {
    return (
      <div className="pd-board pd-board-blank">
        {loading || reads || filling || counting ? (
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
      </div>
    );
  }

  const popStatus = async ({ channel, thread }: Row) => {
    const statuses = threadStatus(store, states);
    const entry = statuses.entry(channel, thread);
    if (!entry) return;
    const choice = await menu.popMenu({ items: [entry] }).catch(() => null);
    statuses.pick(channel, thread, choice);
  };

  let drawn = 0;
  const drawRow = (row: Row) => (
    <SessionRow
      key={row.place}
      row={row}
      compact={chosen !== undefined}
      selected={selected === row.place}
      look={look(row)}
      answers={answers}
      stop={stop}
      held={answersHeld}
      // Mounted without the status word for the refusal of a pick, which only it says and acknowledges: removing it leaves a refused pick unsaid.
      note={
        <StateTag
          store={store}
          sources={states}
          channel={row.channel}
          thread={row.thread}
          status={false}
        />
      }
      onMenu={() => void popStatus(row)}
      onOpen={() => {
        takeKeys();
        setPicked(undefined);
        onOpen(row);
      }}
      onChannel={() => onChannel(row)}
      onKeys={takeKeys}
    />
  );
  const group = (title: string, shownRows: readonly Row[]) => {
    if (shownRows.length === 0) return null;
    const firstOf = drawn++ === 0;
    return (
      <section className="pd-board-group" key={title}>
        <h2 className="pd-board-heading" data-first={firstOf || undefined}>
          {title}
          {counting ? <Counting /> : <span className="pd-board-count">{shownRows.length}</span>}
        </h2>
        <div className="pd-board-rows">{shownRows.map(drawRow)}</div>
      </section>
    );
  };
  const open = shownDone > 0;
  const spinner = <span className="pd-spinner" role="img" aria-label="Loading older sessions" />;
  const done = () => {
    if (board.done.length === 0 && !more) return null;
    const firstOf = drawn++ === 0;
    return (
      <section className="pd-board-group">
        <h2 className="pd-board-heading" data-first={firstOf || undefined}>
          <button
            type="button"
            className="pd-board-fold"
            aria-expanded={open}
            onClick={() => setShownDone(open ? 0 : DONE_ROWS)}
          >
            <Chevron folded={!open} />
            Done
          </button>
        </h2>
        {open && (
          <>
            <div className="pd-board-rows">{board.done.slice(0, shownDone).map(drawRow)}</div>
            {board.done.length > shownDone || more ? (
              <div className="pd-board-more">
                <button
                  type="button"
                  className="pd-board-link"
                  onClick={() => setShownDone(shownDone + DONE_ROWS)}
                >
                  Show {DONE_ROWS} more
                </button>
                {history.boardAsking && spinner}
              </div>
            ) : null}
          </>
        )}
      </section>
    );
  };
  return (
    <div className="pd-board">
      {/* A list that scrolls is a focus target of its own: the keys are not the rows' ancestor's. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the list holds the keyboard of the board, which is no control */}
      <div className="pd-board-list scroll" ref={list} tabIndex={-1} onKeyDown={keyed}>
        <div className="pd-board-content">
          {group("Waiting for you", board.waiting)}
          {group("Running", board.running)}
          {group("To verify", board.verify)}
          {group("To publish", board.publish)}
          {group("Active", board.active)}
          {filling && (
            <div className="pd-board-filling">
              <span className="pd-spinner" role="img" aria-label="Loading sessions" />
            </div>
          )}
          {done()}
        </div>
      </div>
    </div>
  );
}
