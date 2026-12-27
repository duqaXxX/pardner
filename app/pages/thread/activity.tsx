/**
 * The session's activity above the composer while it runs or waits: the bot, the step that runs and its time, the list of the tasks
 * that run, and at the right Stop, which the composer's part sends (`StopButton`). Where the row is narrow the step, its time and the
 * tasks take a line of their own under the bot. The names are the bot's text: they reach the page as React children. The iPhone app's
 * row has no step and no time, and its words open the list.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { elapsed } from "../../../src/text.ts";
import type { Stopper } from "../composer/view/composers.ts";
import { StopButton } from "../composer/view/stop-button.tsx";
import { runningTurnStart } from "../requests/board/rows.ts";
import { Avatar } from "../shared/avatar.tsx";
import { TaskRow } from "../shared/components/task-row.tsx";
import { useNow } from "../shared/now.ts";
import { type BotsPresence, runsAway } from "../shared/presence.ts";
import { openTasks } from "../shared/reading/derived.ts";
import { type Hex, refKey } from "../shared/reading/ids.ts";
import {
  activityWords,
  bareSenderName,
  botPictures,
  OFFLINE_STATE,
  runningWords,
  senderName,
  taskCount,
  taskWords,
} from "../shared/reading/naming.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { threadState, type WorkLine } from "../shared/reading/thread.ts";
import { useReadingValue } from "../shared/reading/use-reading.ts";
import { currentStep } from "./step.ts";
import "./activity.css";

/** The button that opens the list of the tasks that run, and the list: the platform's popover. `now` counts its times while it is open. */
function Tasks({
  children,
  tasks,
  now,
  onOpen,
  onTask,
}: {
  children: ReactNode;
  tasks: readonly WorkLine[];
  now: number;
  onOpen(open: boolean): void;
  onTask(line: WorkLine): void;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  // A list taken off the page while open sends no `toggle`: it is open no more.
  useEffect(() => () => onOpen(false), [onOpen]);
  return (
    <>
      <button type="button" className="pd-activity-open" popoverTarget={id}>
        {children}
      </button>
      <div
        id={id}
        ref={list}
        popover="auto"
        className="pd-tasks scroll"
        onToggle={(event) => onOpen(event.newState === "open")}
      >
        {tasks.map((line) => (
          <TaskRow
            key={refKey(line.ref)}
            {...taskWords(line.fields)}
            time={runningWords(line.fields.startedAt, now)}
            onClick={() => {
              list.current?.hidePopover();
              onTask(line);
            }}
          />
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
  phone = false,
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
  /** The iPhone app's row. */
  phone?: boolean;
}) {
  const thread = useReadingValue(store, (reading) =>
    reading.channels.get(channel)?.threads.get(key),
  );
  const bot = thread?.bot;
  const name = useReadingValue(store, (reading) =>
    bot === undefined ? "" : senderName(bot, reading),
  );
  const markName = useReadingValue(store, (reading) =>
    bot === undefined ? "" : bareSenderName(bot, reading),
  );
  // The first two of the bot's pictures, each a value of its own: `botPictures` makes its list anew at each call.
  const first = useReadingValue(store, (reading) =>
    bot === undefined ? undefined : botPictures(bot, reading)[0],
  );
  const second = useReadingValue(store, (reading) =>
    bot === undefined ? undefined : botPictures(bot, reading)[1],
  );
  const [listOpen, setListOpen] = useState(false);
  const tasks = thread ? openTasks(thread) : [];
  const state = thread ? threadState(thread) : "idle";
  const away = thread !== undefined && runsAway(thread, presence);
  // What runs and since when, of the desktop's row: none while the session waits, or while nothing is known of it.
  const timed = !phone && state === "running" && !away ? thread : undefined;
  const step = timed && currentStep(timed);
  const since = step?.since ?? (timed && runningTurnStart(timed));
  // The list goes with the last task, and with it whether it was open.
  const listed = !away && tasks.length > 0;
  const now = useNow(since !== undefined || (listed && listOpen) ? 1000 : undefined);
  const words = activityWords(state, phone ? tasks.length : 0);
  if (!thread || bot === undefined || words === undefined) return null;
  const said = away ? OFFLINE_STATE : (step?.words ?? words);
  const list = (children: ReactNode) => (
    <Tasks tasks={tasks} now={now} onOpen={setListOpen} onTask={onTask}>
      {children}
    </Tasks>
  );
  const row = (
    <div className="pd-activity" data-away={away || undefined} data-steps={!phone || undefined}>
      <Avatar
        name={markName}
        pictures={[first, second].filter((picture) => picture !== undefined)}
        bot
        size={20}
      />
      <bdi className="pd-activity-name pd-one-line">{name}</bdi>
      {phone ? (
        listed ? (
          list(<span className="pd-activity-words">{said}</span>)
        ) : (
          <span className="pd-activity-words">{said}</span>
        )
      ) : (
        <div className="pd-activity-doing">
          <span className="pd-activity-words pd-one-line" title={said}>
            {said}
          </span>
          {since !== undefined && (
            <span className="pd-activity-time">{`\u00b7 ${elapsed(now - since)}`}</span>
          )}
          {listed && (
            <>
              <span className="pd-activity-dot">{"\u00b7"}</span>
              {list(
                <>
                  {taskCount(tasks.length)}
                  <span aria-hidden="true"> ▾</span>
                </>,
              )}
            </>
          )}
        </div>
      )}
      {!away && (
        <StopButton stop={stop} channel={channel} thread={key} className="pd-activity-stop">
          <span className="pd-activity-stop-mark" aria-hidden="true" />
          Stop
        </StopButton>
      )}
    </div>
  );
  // The desktop's row is measured by the box around it, which decides its lines.
  return phone ? row : <div className="pd-activity-box">{row}</div>;
}
