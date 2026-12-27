/**
 * The `Running` pill of a session's summary as a button of its own, which opens the thread, with the list of what the session runs: the
 * platform's interest invoker (`interestfor` on a `hint` popover), so that the delay, the pointer's way to the rows, the keyboard and
 * Escape are the platform's. The names and the step are the bot's text: they reach the page as React children. Only a window that opens a
 * task's line draws it (the Mac's): the iPhone has no pointer to rest.
 */
import { useRef, useState } from "react";
import { elapsed } from "../../../src/text.ts";
import { DetailWords } from "../requests/board/detail.tsx";
import { runningDetail } from "../requests/board/rows.ts";
import { Pill } from "../shared/components/pill.tsx";
import { TaskRow } from "../shared/components/task-row.tsx";
import { useNow } from "../shared/now.ts";
import { usePopoverNames } from "../shared/popover-names.ts";
import { openTasks } from "../shared/reading/derived.ts";
import { refKey } from "../shared/reading/ids.ts";
import { activityWords, sessionName, statePill, taskWords } from "../shared/reading/naming.ts";
import type { Thread, WorkLine } from "../shared/reading/thread.ts";

// React's types do not name HTML's interest invoker yet (@types/react 19.3.4).
declare module "react" {
  interface ButtonHTMLAttributes<T> {
    interestfor?: string | undefined;
  }
}

/** What the newest call does, else that the session works. */
function Step({ thread, folder }: { thread: Thread; folder: string | undefined }) {
  const detail = runningDetail(thread, folder);
  return detail ? <DetailWords detail={detail} block="pd-task" /> : activityWords("running", 0);
}

export function Running({
  thread,
  folder,
  onOpen,
  onTask,
}: {
  thread: Thread;
  /** The folder the channel is bound to for the session's bot, which a step's path is written under. */
  folder: string | undefined;
  onOpen(): void;
  /** A task of the list is chosen: its thread is to open at its line. */
  onTask(line: WorkLine): void;
}) {
  const { id, anchor } = usePopoverNames("running");
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const now = useNow(open ? 1000 : undefined);
  const tasks = openTasks(thread);
  const chosen = (go: () => void) => () => {
    list.current?.hidePopover();
    go();
  };
  return (
    <>
      <button
        type="button"
        className="pd-running"
        aria-label={`${statePill("running")}, ${sessionName(thread)}`}
        interestfor={id}
        style={{ anchorName: anchor }}
        onClick={onOpen}
      >
        <Pill tone="running">{statePill("running")}</Pill>
      </button>
      <div
        id={id}
        ref={list}
        popover="hint"
        className="pd-tasks pd-running-list scroll"
        style={{ positionAnchor: anchor }}
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        {tasks.length === 0 ? (
          <TaskRow task={<Step thread={thread} folder={folder} />} onClick={chosen(onOpen)} />
        ) : (
          tasks.map((line) => {
            const { startedAt } = line.fields;
            return (
              <TaskRow
                key={refKey(line.ref)}
                {...taskWords(line.fields)}
                time={startedAt === undefined ? undefined : elapsed(now - startedAt)}
                onClick={chosen(() => onTask(line))}
              />
            );
          })
        )}
      </div>
    </>
  );
}
