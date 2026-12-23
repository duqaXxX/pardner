/**
 * What the column under the bot's avatar holds beside one row of a thread (#608): the mark of what the owner should look at, and a
 * text's time, which shows while the pointer is over the row. The line through the turn is the row's own (`turn-column.css`).
 */
import { Dot } from "../shared/components/dot.tsx";
import "../shared/components/spinner.css";
import { bareTime, dateTime } from "../shared/reading/naming.ts";
import { Mark } from "../shared/rows/call.tsx";
import "./turn-column.css";

/** What a row's mark says: a failed step of a stretch, a request that waits for the owner, the running step. */
export type RowMark = "failed" | "waiting" | "running";

/**
 * The row's mark. A failed stretch's row and a waiting one's say the same in words, so theirs is hidden from a screen reader; a running
 * row says no word of it, so its mark is named.
 */
export const TurnMark = ({ mark }: { mark: RowMark }) =>
  mark === "running" ? (
    <span className="pd-turn-mark" data-mark={mark} role="img" aria-label="Running">
      <span className="pd-spinner" />
    </span>
  ) : (
    <span className="pd-turn-mark" data-mark={mark} aria-hidden="true">
      {mark === "failed" ? <Mark mark="failed" /> : <Dot waiting />}
    </span>
  );

/**
 * When a text of the bot, `text`, was sent, `at` in milliseconds, with no day period; the tooltip says the date and the time whole.
 * Nothing for a text of no words (a segment of line ends alone).
 */
export const TurnText = ({ at, text }: { at: number; text: string }) =>
  text === "" ? null : (
    <div className="pd-turn-text">
      <span className="pd-turn-time" title={dateTime(at)}>
        {bareTime(at)}
      </span>
    </div>
  );
