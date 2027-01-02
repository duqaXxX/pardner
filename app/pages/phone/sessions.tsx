/**
 * The sessions as the phone lists them, on the sessions screen (`requests/board/`'s groups, by channel under
 * their headings): a row opens the thread and has no buttons, so that a command is read in full before it is
 * allowed.
 */
import { detailWords } from "../../../src/notification/request-detail.ts";
import { BoardBlank, NONE_NOTE } from "../requests/board/blank.tsx";
import { OPEN_GROUPS } from "../requests/board/board.ts";
import { HeadingWords, RowBot } from "../requests/board/heading.tsx";
import { isBold, isPill, type Row, workOf } from "../requests/board/rows.ts";
import { type Section, useBoard, useListing, useTimeWords } from "../requests/board/sessions.ts";
import { Counting } from "../shared/components/counting.tsx";
import { Pill } from "../shared/components/pill.tsx";
import { ThreadSign } from "../shared/components/thread-sign.tsx";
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
  row.group === "waiting" ? "wait" : row.chip === "Interrupted" ? "bad" : "neutral";

/** The row's time, after its bot where the heading names none. */
function Time({ row, bot }: { row: Row; bot: string | undefined }) {
  const words = useTimeWords(row);
  return words || bot !== undefined ? (
    <span className="phone-session-time">
      {bot !== undefined && <RowBot bot={bot} />}
      {words}
    </span>
  ) : null;
}

/** A session row's mark: the sign a thread's tab draws, with no status, under the phone's words. */
export function Mark({ row }: { row: Row }) {
  const waits = row.group === "waiting";
  const runs = row.group === "running";
  return (
    <span className="phone-mark" aria-hidden={runs || undefined}>
      <ThreadSign
        mark={waits ? "waiting" : row.unread ? "unread" : undefined}
        work={runs ? workOf(row.chip) : undefined}
        words={{ waiting: "Waiting for you", unread: "Unread reply" }}
      />
    </span>
  );
}

/** One session: its title, its last line and its state, under its channel's heading; `bot` where the heading names none. */
function SessionRow({ row, bot, onOpen }: { row: Row; bot: string | undefined; onOpen(): void }) {
  const detail = row.detail && detailWords(row.detail).join(" ");
  const chip = isPill(row.chip) ? row.chip : undefined;
  return (
    <button type="button" className="phone-session" data-thread={row.thread} onClick={onOpen}>
      <Mark row={row} />
      <span className="phone-session-text">
        <bdi className="phone-session-title pd-one-line" data-bold={isBold(row) || undefined}>
          {row.title}
        </bdi>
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
      <Time row={row} bot={bot} />
    </button>
  );
}

/** A channel's heading in a group, as the desktop's board has it: one that folds is a button. */
function Heading({ section, counting }: { section: Section; counting: boolean }) {
  const { fold } = section;
  const words = <HeadingWords section={section} counting={counting} />;
  return (
    <h3 className="phone-place">
      {fold ? (
        <button
          type="button"
          className="phone-place-line"
          aria-expanded={!fold.shut}
          onClick={fold.toggle}
        >
          <PhoneFold open={!fold.shut} className="phone-glyph" size={12} />
          {words}
        </button>
      ) : (
        <span className="phone-place-line">
          <span className="phone-place-gap" />
          {words}
        </span>
      )}
    </h3>
  );
}

const openThread = (phone: Phone, row: Row) => () =>
  phone.open({ is: "thread", channel: row.channel, root: row.thread });

/** The sessions of every channel, grouped as the desktop's board, `Done` folded until pressed. */
export function SessionsScreen({ phone }: { phone: Phone }) {
  const presence = usePresence(phone.link);
  const board = useBoard(phone, presence);
  const online = presence.light === "connected";
  const { sections, blank, unread, filling, counting, asking, done } = useListing(
    phone,
    board,
    online,
  );
  const channels = (shown: readonly Section[]) =>
    shown.map((section) => (
      <div className="phone-channelrows" data-of={section.channel} key={section.channel}>
        <Heading section={section} counting={counting} />
        <div className="phone-cards pd-surface">
          {section.rows.map((row) => (
            <SessionRow
              key={row.place}
              row={row}
              bot={section.botOf(row)}
              onOpen={openThread(phone, row)}
            />
          ))}
        </div>
      </div>
    ));
  return (
    <>
      <NavBar title="Sessions" sub={counting ? <Counting /> : board.summary} onBack={phone.back} />
      <div className="phone-body scroll">
        {blank ? (
          <BoardBlank state={blank} unread={unread}>
            <p>{NONE_NOTE}</p>
          </BoardBlank>
        ) : (
          <>
            {OPEN_GROUPS.map(
              ({ group, title }) =>
                board[group].length > 0 && (
                  <section data-group={group} key={group}>
                    <h2 className="phone-heading">{title}</h2>
                    {channels(sections(group, board[group]))}
                  </section>
                ),
            )}
            {filling && (
              <div className="phone-filling">
                <span className="pd-spinner" role="img" aria-label="Loading sessions" />
              </div>
            )}
            {done.listed && (
              <section data-group="done">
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
                    {channels(sections("done", done.rows))}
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
