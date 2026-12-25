/**
 * The events an agent tells of a background task, and the wait for a session to read them. A test
 * names in `extra` the fields that matter to it.
 */
import type { SessionEvent } from "../../src/agent/seam.ts";
import { settledTurn } from "./settle.ts";

type TaskStarted = Extract<SessionEvent, { type: "task_started" }>;
type TaskEnded = Extract<SessionEvent, { type: "task_ended" }>;

export const taskStarted = (taskId: string, extra: Partial<TaskStarted> = {}): TaskStarted => ({
  type: "task_started",
  taskId,
  kind: "other",
  taskType: null,
  description: `${taskId} work`,
  callId: null,
  agentType: null,
  effort: null,
  background: true,
  parentTaskId: null,
  ...extra,
});

export const taskEnded = (taskId: string, extra: Partial<TaskEnded> = {}): TaskEnded => ({
  type: "task_ended",
  taskId,
  status: "completed",
  summary: "",
  durationMs: null,
  calls: null,
  callId: null,
  report: null,
  reportSent: false,
  foldNamed: false,
  ...extra,
});

/** Turns of the daemon for a session to read what its agent said, fewer once `until` holds. */
export async function settle(until: () => boolean = () => false): Promise<void> {
  for (let round = 0; round < 40 && !until(); round += 1) await settledTurn();
}
