/**
 * A thread's summary under the message that opened it: one button of the bot's mark, the dot of an unread reply, the replies, the session's
 * title, the last reply and the state word. The title is the bot's text, drawn as `shownSessionTitle` marks it.
 */
import { Avatar } from "../shared/avatar.tsx";
import { Pill } from "../shared/components/pill.tsx";
import {
  lastReplyWords,
  OFFLINE_STATE,
  replies,
  repliesWords,
  shownSessionTitle,
  statePill,
} from "../shared/reading/naming.ts";
import { type Thread, threadState } from "../shared/reading/thread.ts";
import type { Sender } from "../shared/rows/sender.ts";
import { spokenSummary } from "./model.ts";

export function Summary({
  thread,
  bot,
  away,
  open,
  unread,
  onOpen,
}: {
  thread: Thread;
  /** The session's bot; a thread between people has none, and so no state to write. */
  bot: Sender | undefined;
  /** The session runs and its bot is offline (`runsAway`). */
  away: boolean;
  /** The thread is the open one. */
  open: boolean;
  /** The session has a reply not read. */
  unread: boolean;
  onOpen(): void;
}) {
  const title = shownSessionTitle(thread);
  const last = lastReplyWords(thread);
  const state = threadState(thread);
  const word = bot && (away ? OFFLINE_STATE : statePill(state));
  return (
    <button
      type="button"
      className="pd-summary"
      aria-label={spokenSummary(thread, bot?.name, away, unread)}
      aria-current={open || undefined}
      onClick={onOpen}
    >
      {bot && <Avatar name={bot.name} pictures={bot.pictures} bot size={18} />}
      {unread && <span className="pd-summary-unread" />}
      <span className="pd-summary-replies">{repliesWords(replies(thread))}</span>
      {title !== undefined && <bdi className="pd-summary-title">{title}</bdi>}
      {last !== undefined && <span className="pd-summary-last">{last}</span>}
      {word !== undefined && (
        <Pill tone={state === "waiting" ? "waiting" : away ? "neutral" : "good"}>
          {state === "waiting" && <span className="pd-summary-dot" />}
          {word}
        </Pill>
      )}
    </button>
  );
}
