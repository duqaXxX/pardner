/**
 * A thread's summary under the message that opened it: one button of the bot's mark, the dot of an unread reply, the replies, the last reply
 * and the state word; in a window that opens a task's line, `Running` is a button of its own beside it, with its list (`running.tsx`). The
 * session's title is not drawn here: the message above is drawn as it (`titled.tsx`). A screen reader hears it, as the name of the thread
 * the button opens. The picture of a bot with a description opens its card: a button of its own laid over the picture, beside the line's
 * button, since a button holds none. Every line stands in the same wrapper, so that its button is not made anew, and keeps the keyboard's
 * focus, when a description arrives or goes.
 */
import { useId } from "react";
import { Avatar } from "../shared/avatar.tsx";
import { Dot } from "../shared/components/dot.tsx";
import { Pill } from "../shared/components/pill.tsx";
import {
  dividerWords,
  lastReplyWords,
  OFFLINE_STATE,
  replies,
  statePill,
} from "../shared/reading/naming.ts";
import { type Thread, threadState, type WorkLine } from "../shared/reading/thread.ts";
import type { Sender } from "../shared/rows/sender.ts";
import { cardText, WhoCard, WhoMark } from "../shared/rows/who-card.tsx";
import { spokenSummary } from "./model.ts";
import { Running } from "./running.tsx";

export function Summary({
  thread,
  bot,
  away,
  open,
  unread,
  folder,
  onOpen,
  onTask,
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
  /** The folder the channel is bound to for the session's bot. */
  folder: string | undefined;
  onOpen(): void;
  /** Opens the thread at a task's line; without it `Running` is a word of the summary alone. */
  onTask?: ((line: WorkLine) => void) | undefined;
}) {
  const last = lastReplyWords(thread);
  const state = threadState(thread);
  const word = bot && (away ? OFFLINE_STATE : statePill(state));
  const lists = bot && !away && state === "running" ? onTask : undefined;
  const id = useId();
  const card = bot && cardText(bot.bot, bot.description);
  // None for a thread where only tools have run.
  const count = dividerWords(replies(thread));
  return (
    <>
      <div className="pd-summary-line">
        <button
          type="button"
          className="pd-summary"
          aria-label={spokenSummary(thread, bot?.name, away, unread)}
          aria-current={open || undefined}
          onClick={onOpen}
        >
          {bot && <Avatar name={bot.markName} pictures={bot.pictures} bot size={18} />}
          {unread && <Dot />}
          {count !== undefined && <span className="pd-summary-replies">{count}</span>}
          {last !== undefined && <span className="pd-summary-last">{last}</span>}
          {word !== undefined && !lists && (
            <Pill tone={state === "waiting" ? "wait" : away ? "neutral" : "running"}>
              {state === "waiting" && <Dot waiting />}
              {word}
            </Pill>
          )}
        </button>
        {bot && card !== undefined && (
          <>
            {/* The keyboard and a screen reader meet the line's button alone. */}
            <WhoMark id={id} />
            <WhoCard
              id={id}
              name={bot.name}
              markName={bot.markName}
              pictures={bot.pictures}
              description={card}
            />
          </>
        )}
      </div>
      {lists && <Running thread={thread} folder={folder} onOpen={onOpen} onTask={lists} />}
    </>
  );
}
