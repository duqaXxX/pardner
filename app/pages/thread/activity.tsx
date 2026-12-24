/**
 * The session's activity above the composer while it runs or waits: the bot, what it does,
 * the list of the tasks that run behind those words, and Stop, which the composer's part sends (`StopButton`). The names are the bot's text: they
 * reach the page as React children.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { Stopper } from "../composer/view/composers.ts";
import { StopButton } from "../composer/view/stop-button.tsx";
import { Avatar } from "../shared/avatar.tsx";
import { type BotsPresence, runsAway } from "../shared/presence.ts";
import { openLines } from "../shared/reading/derived.ts";
import { type Hex, refKey } from "../shared/reading/ids.ts";
import {
  activityWords,
  botPictures,
  OFFLINE_STATE,
  runningWords,
  senderName,
  taskName,
} from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { threadState, type WorkLine } from "../shared/reading/thread.ts";
import { useNow } from "../shared/rows/call.tsx";
import "./activity.css";

/** One value of the reading, drawn again only when that value is another object: another thread's change draws nothing here. */
const useHeld = <T,>(store: ReadingStore, pick: (reading: ReadingState) => T): T =>
  useSyncExternalStore(store.subscribe, () => pick(store.snapshot().reading));

/** The words, and the list of the tasks behind them: the platform's popover, whose clock runs while it is open. */
function Tasks({
  words,
  tasks,
  onTask,
}: {
  words: string;
  tasks: readonly WorkLine[];
  onTask(line: WorkLine): void;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const now = useNow(open);
  // The platform does not take the list's Escape: the frame would see it and close the panel too. In the capture phase on the document,
  // since a press on a spot of the list that takes no focus leaves the focus on the body.
  useEffect(() => {
    const keyed = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !list.current?.matches(":popover-open")) return;
      event.preventDefault();
      list.current.hidePopover();
    };
    document.addEventListener("keydown", keyed, true);
    return () => document.removeEventListener("keydown", keyed, true);
  }, []);
  return (
    <>
      <button type="button" className="pd-activity-open" popoverTarget={id}>
        <span className="pd-activity-words">{words}</span>
      </button>
      <div
        id={id}
        ref={list}
        popover="auto"
        className="pd-tasks scroll"
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        {tasks.map((line) => (
          <button
            key={refKey(line.ref)}
            type="button"
            className="pd-task"
            onClick={() => {
              list.current?.hidePopover();
              onTask(line);
            }}
          >
            <bdi className="pd-task-name">{taskName(line.fields)}</bdi>
            <span className="pd-task-time">{runningWords(line.fields.startedAt, now)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * The row at the column's foot while the session runs or waits, with its task list; nothing otherwise. A session that runs while its bot is
 * offline says so, with no list and no Stop: the bot would not answer it.
 */
export function ThreadActivity({
  store,
  channel,
  thread: key,
  presence,
  stop,
  onTask,
}: {
  store: ReadingStore;
  channel: Hex;
  /** The key of the thread's opening message. */
  thread: string;
  presence: BotsPresence;
  /** What Stop sends through (the composer's part); without it Stop is drawn off. */
  stop?: Stopper | undefined;
  /** A task of the list is chosen: its line is to be brought into view. */
  onTask(line: WorkLine): void;
}) {
  const thread = useHeld(store, (reading) => reading.channels.get(channel)?.threads.get(key));
  const bot = thread?.bot;
  const name = useHeld(store, (reading) => (bot === undefined ? "" : senderName(bot, reading)));
  // The first two of the bot's pictures, each a value of its own: `botPictures` makes its list anew at each call.
  const first = useHeld(store, (reading) =>
    bot === undefined ? undefined : botPictures(bot, reading)[0],
  );
  const second = useHeld(store, (reading) =>
    bot === undefined ? undefined : botPictures(bot, reading)[1],
  );
  if (!thread || bot === undefined) return null;
  const tasks = openLines(thread).filter((line) => line.fields.task);
  const words = activityWords(threadState(thread), tasks.length);
  if (words === undefined) return null;
  const away = runsAway(thread, presence);
  return (
    <div className="pd-activity" data-away={away || undefined}>
      <Avatar
        name={name}
        pictures={[first, second].filter((picture) => picture !== undefined)}
        bot
        size={20}
      />
      <bdi className="pd-activity-name">{name}</bdi>
      {/* The list goes with the last task, and with it whether it was open. */}
      {away || tasks.length === 0 ? (
        <span className="pd-activity-words">{away ? OFFLINE_STATE : words}</span>
      ) : (
        <Tasks words={words} tasks={tasks} onTask={onTask} />
      )}
      {!away && (
        <StopButton stop={stop} channel={channel} thread={key} className="pd-activity-stop">
          <span className="pd-activity-stop-mark" aria-hidden="true" />
          Stop
        </StopButton>
      )}
    </div>
  );
}
