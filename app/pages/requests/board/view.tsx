/**
 * The sessions board's views: the header, the groups of rows under their channels' headings, `Done`'s fold and its `Show 20 more`, and
 * the empty board. The rows are the board model's (`board.ts`); the answers they press are the window's answer store's, the same the
 * thread's cards press. The keyboard is the list's: the arrows move the band over the rows and the headings that fold, Return opens the
 * band's row or folds its heading, and Escape is the window's (it closes the panel, not the board).
 */
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HostApi } from "../../../host-interface.ts";
import type { Stopper } from "../../composer/view/composers.ts";
import { Counting } from "../../shared/components/counting.tsx";
import { OverviewHeader } from "../../shared/components/overview-header.tsx";
import { SideChevron } from "../../shared/icons.tsx";
import type { BotsPresence } from "../../shared/presence.ts";
import { DONE_ROWS } from "../../shared/reading/history.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { channelName } from "../../shared/reading/naming.ts";
import { isComing, type ReadingStore } from "../../shared/reading/store.ts";
import { type StateSources, StateTag, threadStatus } from "../../shared/state/control.tsx";
import type { Answers } from "../cards/store.ts";
import { BoardBlank, NONE_NOTE } from "./blank.tsx";
import { buildBoard, moved, OPEN_GROUPS } from "./board.ts";
import type { Folds } from "./folds.ts";
import { HeadingWords } from "./heading.tsx";
import { useHold } from "./hold.ts";
import type { ReadMarks } from "./read-marks.ts";
import { SessionRow } from "./row.tsx";
import type { Row } from "./rows.ts";
import { type Section, useBoard, useListing } from "./sessions.ts";
import "../../shared/components/spinner.css";
import "../../thread/list.css";
import "./board.css";

/** The header over the board, as high as a channel's: `Sessions` and the summary, which the reading alone decides. */
export function BoardHeader({ store }: { store: ReadingStore }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
  const summary = useMemo(() => buildBoard(snapshot).summary, [snapshot]);
  const counting = isComing(snapshot.history);
  return (
    <OverviewHeader className="pd-board-header" name="Sessions">
      <span className="pd-board-summary">{counting ? <Counting /> : summary}</span>
    </OverviewHeader>
  );
}

/** A channel's heading in a group, round its words (`heading.tsx`). One that folds is a button as wide as the list. */
function Heading({
  section,
  counting,
  selected,
  onPress,
  onToggle,
}: {
  section: Section;
  counting: boolean;
  /** The band. */
  selected: boolean;
  /** The pointer goes down on it. */
  onPress(event: PointerEvent): void;
  onToggle(): void;
}) {
  const { key, fold } = section;
  const words = <HeadingWords section={section} counting={counting} />;
  return (
    <h3 className="pd-board-place">
      {fold ? (
        <button
          type="button"
          className="pd-board-place-line"
          aria-expanded={!fold.shut}
          data-stop={key}
          data-selected={selected || undefined}
          onPointerDown={onPress}
          onClick={onToggle}
        >
          <SideChevron folded={fold.shut} />
          {words}
        </button>
      ) : (
        <span className="pd-board-place-line">
          <span className="pd-board-place-gap" />
          {words}
        </span>
      )}
    </h3>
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
  /** The channels the owner folded or opened. */
  folds: Folds;
  /** The `placeKey` of the thread the right column is on: its row is the band and stays in sight under a fold, and the rows are compact while it is open. */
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
  onShow(channel: Hex): void;
}

/** What the band can stand on: a row, or a heading that folds. */
type Stop = { key: string; row: Row } | { key: string; toggle(): void };

/** The stops of `sections`, top to bottom: what is folded away is none. */
const stopsOf = (sections: readonly Section[]): Stop[] =>
  sections.flatMap(({ key, fold, rows }) => [
    ...(fold ? [{ key, toggle: fold.toggle }] : []),
    ...rows.map((row) => ({ key: row.place, row })),
  ]);

/** The sessions board: the rows of each group, `Done` folded until pressed, or the empty board; a spinner until its first go ends. */
export function SessionsBoard({
  store,
  answers,
  stop,
  states,
  menu,
  marks,
  folds,
  chosen,
  onScreen,
  presence,
  online,
  first,
  onOpen,
  onShow,
}: BoardProps) {
  const sources = { reading: store, link: states.link, marks, folds };
  const board = useBoard(sources, presence, onScreen);
  const { reading, sections, blank, unread, filling, counting, asking, done } = useListing(
    sources,
    board,
    online,
    chosen,
  );
  const [picked, setPicked] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const groups = OPEN_GROUPS.map(({ group, title }) => ({
    group,
    title,
    count: board[group].length,
    sections: sections(group, board[group]),
  }));
  const doneSections = sections("done", done.rows);
  const stops = stopsOf([...groups.flatMap((group) => group.sections), ...doneSections]);
  const places = stops.map((stop) => stop.key);
  // Empty while the spinner or the empty board stands, as drawn.
  const answersHeld = useHold(blank === "loading" ? [] : board.waiting);
  // A row or a heading the arrows moved to that leaves the screen is no selection: the band goes back to the panel's thread.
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
  const lists = !blank && stops.length > 0;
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
    const stop = CSS.escape(picked);
    list.current
      ?.querySelector(`[data-place="${stop}"], [data-stop="${stop}"]`)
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
      // A focused button of a row or a heading presses itself: Return here is the band's.
      const stop = stops.find((candidate) => candidate.key === picked);
      if (!stop) return;
      event.preventDefault();
      if ("toggle" in stop) {
        stop.toggle();
        return;
      }
      setPicked(undefined);
      onOpen(stop.row);
    }
  };

  if (blank) {
    return (
      <BoardBlank state={blank} unread={unread}>
        <p>{NONE_NOTE}</p>
        {first !== undefined && (
          <button type="button" className="pd-board-go" onClick={() => onShow(first)}>
            Go to <bdi>{channelName(first, reading)}</bdi>
          </button>
        )}
      </BoardBlank>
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
  const drawRow = (row: Row, { botOf }: Section) => (
    <SessionRow
      key={row.place}
      row={row}
      place={{ grouped: true, bot: botOf(row) }}
      compact={chosen !== undefined}
      selected={selected === row.place}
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
      onKeys={takeKeys}
    />
  );
  // A press on a heading focuses nothing and the list takes the keyboard, as a press on a row's button does.
  const pressHeading = (event: PointerEvent) => {
    event.preventDefault();
    takeKeys();
  };
  const channels = (shown: readonly Section[]) =>
    shown.map((section) => (
      <div className="pd-board-channelrows" data-of={section.channel} key={section.channel}>
        <Heading
          section={section}
          counting={counting}
          selected={selected === section.key}
          onPress={pressHeading}
          onToggle={() => {
            setPicked(undefined);
            section.fold?.toggle();
          }}
        />
        <div className="pd-board-rows">{section.rows.map((row) => drawRow(row, section))}</div>
      </div>
    ));
  const open = done.shown > 0;
  const spinner = <span className="pd-spinner" role="img" aria-label="Loading older sessions" />;
  const doneGroup = () => {
    if (!done.listed) return null;
    const firstOf = drawn++ === 0;
    return (
      <section className="pd-board-group" data-group="done">
        <h2 className="pd-board-heading" data-first={firstOf || undefined}>
          <button
            type="button"
            className="pd-board-fold"
            aria-expanded={open}
            onClick={done.toggle}
          >
            <SideChevron folded={!open} />
            Done
          </button>
        </h2>
        {open && (
          <>
            {channels(doneSections)}
            {done.more ? (
              <div className="pd-board-more">
                <button type="button" className="pd-board-link" onClick={done.grow}>
                  Show {DONE_ROWS} more
                </button>
                {asking && spinner}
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
          {groups.map(({ group, title, count, sections }) => {
            if (count === 0) return null;
            const firstOf = drawn++ === 0;
            return (
              <section className="pd-board-group" data-group={group} key={group}>
                <h2 className="pd-board-heading" data-first={firstOf || undefined}>
                  {title}
                  {counting ? <Counting /> : <span className="pd-board-count">{count}</span>}
                </h2>
                {channels(sections)}
              </section>
            );
          })}
          {filling && (
            <div className="pd-board-filling">
              <span className="pd-spinner" role="img" aria-label="Loading sessions" />
            </div>
          )}
          {doneGroup()}
        </div>
      </div>
    </div>
  );
}
