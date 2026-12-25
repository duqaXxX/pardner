import type { ReactNode } from "react";
import "./task-row.css";

/**
 * A row of a list of what a session runs, the foot's (`thread/activity.tsx`) and `Running`'s (`conversation/running.tsx`): the name, the
 * task an agent was given, and the time. The list gives each its place.
 */
export function TaskRow({
  name,
  task,
  time,
  onClick,
}: {
  name?: string | undefined;
  task?: ReactNode;
  time?: string | undefined;
  onClick(): void;
}) {
  return (
    <button type="button" className="pd-task" onClick={onClick}>
      {name !== undefined && <bdi className="pd-task-name">{name}</bdi>}
      {task ? <bdi className="pd-task-task">{task}</bdi> : null}
      {time !== undefined && <span className="pd-task-time">{time}</span>}
    </button>
  );
}
