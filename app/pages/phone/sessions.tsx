/**
 * The sessions as the phone lists them, on the sessions screen (`requests/board/`'s groups): a row
 * opens the thread and has no buttons, so that a command is read in full before it is allowed.
 */
import { useMemo, useSyncExternalStore } from "react";
import { BoardBlank, NONE_NOTE, useBoardBlank } from "../requests/board/blank.tsx";
import { type Board, buildBoard, OPEN_GROUPS, rowLooks } from "../requests/board/board.ts";
import { useClock } from "../requests/board/clock.ts";
import { detailWords, isBold, isPill, type Row, timeWords } from "../requests/board/rows.ts";
import { useShownDone } from "../requests/board/shown-done.ts";
import { Counting } from "../shared/components/counting.tsx";
import { Dot } from "../shared/components/dot.tsx";
import { Pill } from "../shared/components/pill.tsx";
import { listedChannels } from "../shared/reading/derived.ts";
import { DONE_ROWS } from "../shared/reading/history.ts";
import { isComing, isFilling } from "../shared/reading/store.ts";
import { usePresence } from "../shared/use-presence.ts";
import { Glyph, NavBar } from "./parts.tsx";
import "../shared/components/spinner.css";
import type { Phone } from "./state.ts";

/** The board of the listed channels, built again when what it reads changes. */
export function useBoard(phone: Phone): Board {
  const { reading, history } = useSyncExternalStore(
    phone.reading.subscribe,
    phone.reading.snapshot,
  );
  const outboxes = useSyncExternalStore(
    phone.link.subscribe,
    () => phone.link.get().channels?.outboxes,
  );
  const marked = useSyncExternalStore(phone.marks.subscribe, phone.marks.get);
  const presence = usePresence(phone.link);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the marks' snapshot says they changed
  return useMemo(
    () =>
      buildBoard({
        reading,
        history,
        marks: phone.marks,
        presence,
        outboxes,
      }),
    [reading, history, outboxes, marked, presence, phone],
  );
}

/** What a list of `board`'s sessions reads beside it: whether it stands empty, and whether older sessions can be asked for. */
function useListing(phone: Phone, board: Board) {
  const { reading, history } = useSyncExternalStore(
    phone.reading.subscribe,
    phone.reading.snapshot,
  );
  const online = useSyncExternalStore(
    phone.link.subscribe,
    () => phone.link.get().light === "connected",
  );
  const { pages } = phone.reading;
  const channels = useMemo(() => listedChannels(reading), [reading]);
  const blank = useBoardBlank({ board, channels, history, pages, online });
  const more = pages?.boardHasMore(board.horizonChannel, channels) ?? false;
  const filling = isFilling(history, online);
  return { reading, history, pages, blank, more, filling };
}

/** `Show 20 more`, with the spinner while older sessions are read. */
function More({ asking, onMore }: { asking: boolean; onMore(): void }) {
  return (
    <div className="phone-more">
      <button type="button" className="phone-link" onClick={onMore}>
        Show {DONE_ROWS} more
      </button>
      {asking && <span className="pd-spinner" role="img" aria-label="Loading older sessions" />}
    </div>
  );
}

const tone = (row: Row) =>
  row.group === "waiting" ? "waiting" : row.chip === "Interrupted" ? "bad" : "neutral";

/** The row's time, which a running turn counts by the second. */
function Time({ row }: { row: Row }) {
  const now = useClock(row.time.is === "turn" ? 1000 : 60_000);
  const words = timeWords(row.time, now);
  return words ? <span className="phone-session-time">{words}</span> : null;
}

/** A session row's mark: it waits, it runs, or its unread dot. */
export function Mark({ row }: { row: Row }) {
  if (row.group === "waiting")
    return (
      <span className="phone-mark">
        <Dot waiting label="Waiting for you" />
      </span>
    );
  if (row.group === "running")
    return (
      <span className="phone-mark" aria-hidden="true">
        <span className="pd-spinner" />
      </span>
    );
  return <span className="phone-mark">{row.unread && <Dot label="Unread reply" />}</span>;
}

/** One session: its title, where it is, its last line and its state. `where` names the channel and the bot. */
export function SessionRow({ row, where, onOpen }: { row: Row; where: string; onOpen(): void }) {
  const detail = row.detail && detailWords(row.detail).join(" ");
  const chip = isPill(row.chip) ? row.chip : undefined;
  return (
    <button type="button" className="phone-session" data-thread={row.thread} onClick={onOpen}>
      <Mark row={row} />
      <span className="phone-session-text">
        <bdi className="phone-session-title" data-bold={isBold(row) || undefined}>
          {row.title}
        </bdi>
        <bdi className="phone-session-where">{where}</bdi>
        {detail && (
          <bdi className="phone-session-detail" data-mono={row.detail?.monospaced || undefined}>
            {detail}
          </bdi>
        )}
        {chip && (
          <span className="phone-session-state">
            <Pill tone={tone(row)}>{chip}</Pill>
          </span>
        )}
      </span>
      <Time row={row} />
    </button>
  );
}

const openThread = (phone: Phone, row: Row) => () =>
  phone.open({ is: "thread", channel: row.channel, root: row.thread });

/** The sessions of every channel, grouped as the desktop's board, `Done` folded until pressed. */
export function SessionsScreen({ phone }: { phone: Phone }) {
  const board = useBoard(phone);
  const { reading, history, pages, blank, more, filling } = useListing(phone, board);
  const look = useMemo(() => rowLooks(reading), [reading]);
  const [shownDone, setShownDone] = useShownDone(pages, board.lacksFloor);
  const draw = (row: Row) => {
    const { path, channel, bot } = look(row);
    return (
      <SessionRow
        key={row.place}
        row={row}
        where={`${[...path, channel].join(" \u203a ")} \u00b7 ${bot}`}
        onOpen={openThread(phone, row)}
      />
    );
  };
  const group = (title: string, rows: readonly Row[]) =>
    rows.length > 0 && (
      <section key={title}>
        <h2 className="phone-heading">{title}</h2>
        <div className="phone-cards">{rows.map(draw)}</div>
      </section>
    );
  return (
    <>
      <NavBar
        title="Sessions"
        sub={isComing(history) ? <Counting /> : board.summary}
        onBack={phone.back}
      />
      <div className="phone-body scroll">
        {blank ? (
          <BoardBlank state={blank}>
            <p>{NONE_NOTE}</p>
          </BoardBlank>
        ) : (
          <>
            {OPEN_GROUPS.map(({ group: of, title }) => group(title, board[of]))}
            {filling && (
              <div className="phone-filling">
                <span className="pd-spinner" role="img" aria-label="Loading sessions" />
              </div>
            )}
            {(board.done.length > 0 || more) && (
              <section>
                <button
                  type="button"
                  className="phone-fold phone-heading"
                  aria-expanded={shownDone > 0}
                  onClick={() => setShownDone(shownDone > 0 ? 0 : DONE_ROWS)}
                >
                  <Glyph d={shownDone > 0 ? "M3 6l5 5 5-5" : "M6 3l5 5-5 5"} size={12} />
                  Done
                </button>
                {shownDone > 0 && (
                  <>
                    <div className="phone-cards">{board.done.slice(0, shownDone).map(draw)}</div>
                    {(board.done.length > shownDone || more) && (
                      <More
                        asking={history.boardAsking}
                        onMore={() => setShownDone(shownDone + DONE_ROWS)}
                      />
                    )}
                  </>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </>
  );
}
