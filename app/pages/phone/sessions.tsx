/**
 * The sessions as the phone lists them, on the sessions screen (`requests/board/`'s groups): a row
 * opens the thread and has no buttons, so that a command is read in full before it is allowed.
 */
import { BoardBlank, NONE_NOTE } from "../requests/board/blank.tsx";
import { OPEN_GROUPS } from "../requests/board/board.ts";
import { detailWords, isBold, isPill, type Row } from "../requests/board/rows.ts";
import { useBoard, useListing, useTimeWords } from "../requests/board/sessions.ts";
import { Counting } from "../shared/components/counting.tsx";
import { Dot } from "../shared/components/dot.tsx";
import { Pill } from "../shared/components/pill.tsx";
import { PhoneFold } from "../shared/icons.tsx";
import { DONE_ROWS } from "../shared/reading/history.ts";
import { usePresence } from "../shared/use-presence.ts";
import { NavBar } from "./parts.tsx";
import "../shared/components/spinner.css";
import type { Phone } from "./state.ts";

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

function Time({ row }: { row: Row }) {
  const words = useTimeWords(row);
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
        <bdi className="phone-session-title pd-one-line" data-bold={isBold(row) || undefined}>
          {row.title}
        </bdi>
        <bdi className="phone-session-where pd-one-line">{where}</bdi>
        {detail && (
          <bdi
            className="phone-session-detail pd-one-line"
            data-mono={row.detail?.monospaced || undefined}
          >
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
  const presence = usePresence(phone.link);
  const board = useBoard(phone, presence);
  const online = presence.light === "connected";
  const { look, blank, filling, counting, asking, done } = useListing(phone, board, online);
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
        <div className="phone-cards pd-surface">{rows.map(draw)}</div>
      </section>
    );
  return (
    <>
      <NavBar title="Sessions" sub={counting ? <Counting /> : board.summary} onBack={phone.back} />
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
            {done.listed && (
              <section>
                <button
                  type="button"
                  className="phone-fold phone-heading"
                  aria-expanded={done.shown > 0}
                  onClick={done.toggle}
                >
                  <PhoneFold open={done.shown > 0} className="phone-glyph" size={12} />
                  Done
                </button>
                {done.shown > 0 && (
                  <>
                    <div className="phone-cards pd-surface">{done.rows.map(draw)}</div>
                    {done.more && <More asking={asking} onMore={done.grow} />}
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
