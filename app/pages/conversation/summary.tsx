/**
 * A thread's summary under the message that opened it: one button of the bot's mark, the dot of an unread reply, the replies, the last reply
 * and the state word. The session's title is not drawn here: the message above is drawn as it (`titled.tsx`). A screen reader hears it, as
 * the name of the thread the button opens.
 */
import { Avatar } from "../shared/avatar.tsx";
import { Dot } from "../shared/components/dot.tsx";
import { Pill } from "../shared/components/pill.tsx";
import {
  lastReplyWords,
  OFFLINE_STATE,
  replies,
  repliesWords,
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
      {bot && <Avatar name={bot.markName} pictures={bot.pictures} bot size={18} />}
      {unread && <Dot />}
      <span className="pd-summary-replies">{repliesWords(replies(thread))}</span>
      {last !== undefined && <span className="pd-summary-last">{last}</span>}
      {word !== undefined && (
        <Pill tone={state === "waiting" ? "waiting" : away ? "neutral" : "good"}>
          {state === "waiting" && <Dot waiting />}
          {word}
        </Pill>
      )}
    </button>
  );
}
