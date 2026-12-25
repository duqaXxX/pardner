/**
 * The tasks and agents of one session: the background commands and subagents the agent said it
 * started, and what is kept of each.
 *
 * For one session the book holds each task's record, how many times it started, the calls and the
 * step of each subagent, which task a subagent started, the words and the cards a subagent's end
 * showed, the tasks ignored for a capability the agent does not declare, those a stop does not
 * wait for, and the subagent runs, and it alone writes these: `ReportWait` tells it what happened
 * to a task, and the session asks it what it knows. A close and a process put aside end the runs
 * themselves (`agentRuns.endAll`): a close before it clears the book, a process put aside with no
 * clear that follows for sure. The replies that hold a task are `ReportWait`'s, handed in where the
 * book needs them.
 */
import type { SessionEvent, TaskKind } from "../../agent/seam.ts";
import type { RunningAgent, RunningList } from "../../chat/seam.ts";
import { taskTitle } from "../reply/call-line.ts";
import {
  agentNamed,
  endedLine,
  endWords,
  type NoticeStep,
  type TaskEvent,
  type TaskStarted,
  type TurnRenderer,
  terminalStatus,
} from "../reply/renderer.ts";
import { cutAt, oneLine, TITLE_LIMIT } from "../reply/words.ts";
import * as texts from "../texts.ts";
import { AgentRuns } from "./agent-runs.ts";
import { FAILURE_LIMIT, SUMMARY_IS_END_LINE, TASK_WORDS, TASKS_KEPT } from "./constants.ts";
import type { EndLine } from "./end-lines.ts";
import type { Place } from "./place.ts";

type TaskEnded = Extract<SessionEvent, { type: "task_ended" }>;

/** Whether `task` says the task is over: its notification, or the terminal update that comes before it. */
const saysOver = (
  task: TaskEvent,
): task is
  | TaskEnded
  | (Extract<TaskEvent, { type: "task_updated" }> & { readonly terminal: true }) =>
  task.type === "task_ended" || (task.type === "task_updated" && task.terminal);

/** A subagent as its rows name it: its type, the generic word when it has none, and its task. */
const namedAgent = (agentType: string | null, description: string) =>
  [agentType ?? TASK_WORDS.subagent[1], oneLine(description, 120)] as const;

/** What the list shows of a subagent: when it started, its latest call and how many it made. */
interface Step {
  readonly since: number;
  readonly words: string | null;
  readonly calls: number;
}

/** The words a task's end carries as its own, trimmed; null when it has none. */
function ownWords(event: TaskEnded): string | null {
  return event.report?.trim() || null;
}

export class TaskBook {
  private readonly place: Place;
  // Tasks a subagent started and left running (a command in the background). Their end is told
  // to the subagent, which reports it: the terminal prints no line for it in the conversation
  // (captured 2026-10-14, Claude Code 2.1.296), and neither does a reply.
  private readonly ownedBySubagent = new Set<string>();
  /** The running tasks a subagent started (`parentTaskId`), each with that subagent's task id. */
  private readonly parents = new Map<string, string>();
  /** The words each waiting subagent's message showed, so that its final end does not repeat them. */
  private readonly messages = new Map<string, string>();
  /** The cards of subagents' words made so far: each gets an id of its own. */
  private cardsMade = 0;
  // Each task's type and description, for the list of what still runs and the task's end line.
  private readonly tasks = new Map<
    string,
    readonly [kind: TaskKind, description: string, agentType: string | null]
  >();
  // A subagent's tasks by the call that started them, and the step each is at: when it started,
  // the call it made last as the thread words it, and how many calls it has made. They follow
  // `tasks`: an entry goes with its task's end and with the task a cap drops.
  private readonly agentCalls = new Map<string, string>();
  private readonly steps = new Map<string, Step>();
  private readonly runs: AgentRuns;
  // How many times each task started, kept past its end: a resumed task keeps its id (SDK
  // 0.3.300, `SDKTaskStartedMessage.run_id`), and nothing else says it is one. A reply asks
  // here, so that an agent a message continues gets no second launch line. A subagent's type
  // and task go with the count: the step that says it was resumed names it.
  private readonly starts = new Map<
    string,
    readonly [times: number, agent: readonly [type: string, description: string] | null]
  >();
  // Set when a stop begins while this session has a turn running. The signal names no sender,
  // and the session that sent it has its turn running then; a background task it starts from
  // that point is often its own wait for the new process, which cannot end before this one
  // exits. Those tasks are not waited for: the shutdown ends them with the agent's
  // process. "After" means read after: a task the turn started just before the signal, whose
  // start event the reader had not reached yet, counts as started after it. A single
  // background command that sends the signal and then waits started before it, and is still
  // waited for.
  private mayHaveOrderedRestart = false;
  private readonly afterRestart = new Set<string>();
  // Tasks whose start the agent had no capability for, by the capability: their later events
  // are ignored with them.
  private readonly refusedTasks = new Map<string, string>();

  constructor(place: Place) {
    this.place = place;
    this.runs = new AgentRuns(place.deps.tasksKept ?? TASKS_KEPT);
  }

  /** The subagent runs of this session, for the views that follow them. */
  get agentRuns(): AgentRuns {
    return this.runs;
  }

  /** Set by a stop for a session with a turn running (`mayHaveOrderedRestart`). */
  orderedRestart(may: boolean): void {
    this.mayHaveOrderedRestart = may;
  }

  /**
   * Why a task's event is ignored: the capability the agent does not declare for its task, told
   * at the task's start and kept to its end; null for a task that is taken.
   */
  refused(event: TaskEvent): string | null {
    const declared = this.place.deps.agent.capabilities;
    switch (event.type) {
      case "task_started": {
        const needs = event.kind === "subagent" ? "subagents" : "backgroundTasks";
        if (declared[needs]) return null;
        this.refusedTasks.set(event.taskId, needs);
        return needs;
      }
      case "task_progress":
      case "task_updated":
        return this.refusedTasks.get(event.taskId) ?? null;
      case "task_ended": {
        const refused = this.refusedTasks.get(event.taskId) ?? null;
        this.refusedTasks.delete(event.taskId);
        return refused;
      }
    }
  }

  /** Whether the book holds the task's record. */
  knows(taskId: string): boolean {
    return this.tasks.has(taskId);
  }

  /** Whether the task is a subagent the book holds the record of. */
  isAgent(taskId: string): boolean {
    return this.tasks.get(taskId)?.[0] === "subagent";
  }

  /** Whether a subagent started the task: its end is told to that subagent. */
  owned(taskId: string): boolean {
    return this.ownedBySubagent.has(taskId);
  }

  /** What every event of a task says of the work of its parent and of its run. */
  follow(task: TaskEvent): void {
    this.trackOwnWork(task);
    this.followRun(task);
  }

  /** Records a task the agent says it started, and whether it is a subagent's own. */
  start(event: TaskStarted): void {
    // A task whose parent is a subagent this session knows is that subagent's, even when its
    // call is one this process never saw: a subagent continued after a restart still names
    // its first call, and its task. Asked before the record, whose cap may drop the parent.
    if (this.knownParent(event) !== null) this.ownedBySubagent.add(event.taskId);
    this.recordTask(event);
  }

  /** Records a task that outlived the nested call that started it: a subagent's own. */
  promoted(started: TaskStarted): void {
    this.recordTask(started);
    this.ownedBySubagent.add(started.taskId);
  }

  /**
   * The end of a task, once its line is said (`endedLine`): no subagent owns it any more, what
   * the line showed is noted, and its record goes. A subagent that waits on its own work
   * (`waiting`) keeps its record: the list still names it.
   */
  ended(event: TaskEnded, waiting: boolean): void {
    this.ownedBySubagent.delete(event.taskId);
    this.noteMessage(event);
    // The record outlives the terminal task_updated: the end line is read from it at the
    // task_ended that follows (recorded order). A task whose notification never comes goes with
    // the process.
    if (!waiting) {
      this.tasks.delete(event.taskId);
      this.forgetSteps(event.taskId);
    }
  }

  /**
   * Whether `task` says completed a subagent whose own background work still runs: it is not
   * done, and resumes once that work ends, so neither of its end events ends it.
   */
  endsWaiting(task: TaskEvent): boolean {
    return saysOver(task) && task.status === "completed" && this.waitsOnOwnWork(task.taskId);
  }

  /** The end that should have followed a task's `task_updated` is given up. */
  expired(taskId: string): void {
    this.runs.expired(taskId);
  }

  /**
   * The agent's process is going away with its tasks: its runs end and what is kept of each task
   * goes. The starts stay, since a resumed task keeps its id, as do the count of the cards, so
   * that no id is given twice, and the tasks a stop does not wait for.
   */
  clear(): void {
    this.runs.endAll();
    this.tasks.clear();
    this.agentCalls.clear();
    this.steps.clear();
    this.ownedBySubagent.clear();
    this.parents.clear();
    this.messages.clear();
    this.refusedTasks.clear();
  }

  /** Whether the task started more than once: a reply draws it as resumed. */
  resumed(taskId: string): boolean {
    return (this.starts.get(taskId)?.[0] ?? 0) > 1;
  }

  /** Whether the task started before and is not held now: a message to it resumes it. */
  endedBefore(taskId: string): boolean {
    return this.starts.has(taskId) && !this.tasks.has(taskId);
  }

  /** The type and the task of a subagent that started; null for any other task. */
  startedAgent(taskId: string): readonly [type: string, description: string] | null {
    return this.starts.get(taskId)?.[1] ?? null;
  }

  /** `taskIds` with the tasks a stop does not wait for left out (`mayHaveOrderedRestart`). */
  awaited(taskIds: readonly string[]): string[] {
    return taskIds.filter((taskId) => !this.afterRestart.has(taskId));
  }

  /**
   * Keeps which running tasks a subagent started (`parentTaskId`), before a nested one is handed
   * to its subagent's card: a command the subagent runs is that call's work, and still the work
   * the subagent waits on. A task that ended is none, notification or not (SDK docstring: the
   * notification can be suppressed).
   */
  private trackOwnWork(task: TaskEvent): void {
    if (task.type === "task_started") {
      const parent = this.knownParent(task);
      if (parent !== null) this.parents.set(task.taskId, parent);
    } else if (saysOver(task)) {
      this.parents.delete(task.taskId);
    }
  }

  /** The subagent that started `task`; an unknown parent counts as none (`sdk.d.ts` 0.3.300). */
  private knownParent({ parentTaskId }: TaskStarted): string | null {
    return parentTaskId !== null && this.tasks.has(parentTaskId) ? parentTaskId : null;
  }

  /**
   * The words a subagent's end shows as its message, or null: a report it sent stands at once,
   * what it said last only once nothing of its own runs, and the same words are not shown twice
   * for one task (the agent repeats a report it sent with its final end). Reads only:
   * `noteMessage` records what was shown, once the end is told.
   */
  private messageOf(event: TaskEnded, kind: TaskKind): string | null {
    const report = ownWords(event);
    if (kind !== "subagent" || report === null) return null;
    if (!event.reportSent && this.waitsOnOwnWork(event.taskId)) return null;
    return this.messages.get(event.taskId) === report ? null : report;
  }

  /** After a subagent's end was told: what it showed is not shown again; a final end forgets. */
  private noteMessage(event: TaskEnded): void {
    const [kind] = this.tasks.get(event.taskId) ?? ["other"];
    const report = this.messageOf(event, kind);
    if (report !== null) this.messages.set(event.taskId, report);
    if (!this.waitsOnOwnWork(event.taskId)) this.messages.delete(event.taskId);
  }

  /** Whether a task the subagent `taskId` started still runs. */
  private waitsOnOwnWork(taskId: string): boolean {
    for (const parent of this.parents.values()) if (parent === taskId) return true;
    return false;
  }

  /** A subagent's run starts and ends by the rule of its line: a wait for its own work is no end. */
  private followRun(task: TaskEvent): void {
    if (task.type === "task_started") {
      if (task.run !== undefined) this.runs.started(task.taskId, task.run);
      return;
    }
    if (!saysOver(task)) return;
    if (this.endsWaiting(task)) {
      this.runs.waiting(task.taskId);
    } else if (task.type === "task_ended") {
      this.runs.ended(task.taskId, task.status, ownWords(task));
    } else if (task.status !== null) {
      this.runs.updated(task.taskId, task.status);
    }
  }

  private recordTask(event: TaskStarted): void {
    this.tasks.set(event.taskId, [event.kind, event.description, event.agentType]);
    // Only the list of what still runs reads a subagent's calls: kept for a chat that draws it.
    if (event.kind === "subagent" && event.callId !== null && this.place.thread.showRunning) {
      this.agentCalls.set(event.callId, event.taskId);
      // A resumed subagent runs again from its latest start, its calls counted anew.
      this.steps.set(event.taskId, { since: this.place.deps.clock.time(), words: null, calls: 0 });
    }
    if (this.mayHaveOrderedRestart) this.afterRestart.add(event.taskId);
    const starts = (this.starts.get(event.taskId)?.[0] ?? 0) + 1;
    this.starts.delete(event.taskId); // the latest start is the newest entry
    const agent = event.kind === "subagent" ? namedAgent(event.agentType, event.description) : null;
    this.starts.set(event.taskId, [starts, agent]);
    const kept = this.place.deps.tasksKept ?? TASKS_KEPT;
    for (const known of [this.tasks, this.starts]) {
      for (const taskId of known.keys()) {
        if (known.size <= kept) break;
        known.delete(taskId);
      }
    }
    for (const taskId of [...this.steps.keys(), ...this.agentCalls.values()]) {
      if (!this.tasks.has(taskId)) this.forgetSteps(taskId);
    }
  }

  /** Drops what is kept of a subagent's calls. */
  private forgetSteps(taskId: string): void {
    this.steps.delete(taskId);
    for (const [callId, owner] of this.agentCalls) {
      if (owner === taskId) this.agentCalls.delete(callId);
    }
  }

  /** Whether the line of a command (any task but an agent) that ended says how it ended. */
  lineSaysEnd(event: TaskEnded): boolean {
    const record = this.tasks.get(event.taskId);
    return (
      record !== undefined &&
      record[0] !== "subagent" &&
      (event.status === "completed" || event.status === "failed")
    );
  }

  /**
   * The terminal's line for a task's end: a command's own summary, or `Agent "..." finished`
   * from the task's description, plus the duration when the task reports one. An agent that
   * failed says why, as the terminal's line does (`Agent "..." failed: <reason>`, captured
   * 2026-10-13 on Claude Code 2.1.296): its summary is the reason then, not a report. A
   * subagent's words come as a card under the line (`messageOf`). `shownTitle` is the task's title
   * in the reply that holds it, asked only for a task with no description.
   */
  endedLine(event: TaskEnded, shownTitle: () => string | null): EndLine {
    const [kind, description, agentType] = this.tasks.get(event.taskId) ?? ["other", "", null];
    const name = TASK_WORDS[kind][1];
    let text: string;
    let marked = true;
    let waiting = false;
    let reason: string | null = null;
    const label = oneLine(description || shownTitle() || event.taskId, 120);
    if (SUMMARY_IS_END_LINE.has(kind) && event.summary) {
      text = oneLine(event.summary, 200);
    } else {
      if (kind === "subagent" && this.endsWaiting(event)) {
        // A subagent whose own background work still runs is not done: it resumes once that
        // work ends, and the terminal says so, with its usual mark for every line (the
        // notification's summary is a note for Claude). No ✓, which would claim an end.
        text = `${name} "${label}" ${texts.AGENT_WAITING}`;
        marked = false;
        waiting = true;
      } else {
        const outcome = event.status === "completed" ? "finished" : event.status;
        text = `${name} "${label}" ${outcome}`;
        if (kind === "subagent" && event.status === "failed" && event.summary) {
          reason = oneLine(event.summary, FAILURE_LIMIT);
        }
      }
    }
    const calls = kind === "subagent" ? event.calls : null;
    const said = reason === null ? text : `${text}: ${reason}`;
    const line = endedLine(said, event.status, event.durationMs, marked, calls);
    // A step's mark says how it ended, and its body why it failed: its title holds neither. A
    // stopped command's summary is its bare description, which says no end, so its step names it.
    const [status, stopped] = terminalStatus(event.status);
    const bare = stopped && SUMMARY_IS_END_LINE.has(kind);
    const titled = bare ? `${name} "${label}" ${event.status}` : text;
    const step: NoticeStep = {
      title: endedLine(titled, event.status, event.durationMs, false, calls),
      output: reason || null,
      status,
      ...endWords(kind, event.status, waiting),
    };
    const report = this.messageOf(event, kind);
    if (report === null) return { text: line, card: null, step };
    const body = cutAt(report, texts.MESSAGE_LIMIT);
    this.cardsMade += 1;
    const title = texts.fill(texts.MESSAGE_FROM, {
      name: agentType === null ? name : `@${agentType}`,
    });
    // A completed agent's report is its end: one row where the reply draws steps.
    const ended =
      event.status === "completed" && !waiting
        ? {
            title: texts.fill(texts.REPORT_FROM, {
              agent: agentNamed(...namedAgent(agentType, description)),
            }),
            details: endedLine("", event.status, event.durationMs, false, calls).trim() || null,
          }
        : undefined;
    return {
      text: line,
      step,
      card: {
        id: `message-${this.cardsMade}`,
        agent: description || null,
        agentType: agentType ?? name,
        title,
        body,
        ...(ended !== undefined && { ended }),
      },
    };
  }

  /** `taskIds` counted by kind: `1 shell · 2 agents`, or empty for none. */
  kindsOf(taskIds: readonly string[]): string {
    const counts = new Map<string, number>();
    for (const taskId of taskIds) {
      const counted = TASK_WORDS[this.tasks.get(taskId)?.[0] ?? "other"][0];
      counts.set(counted, (counts.get(counted) ?? 0) + 1);
    }
    return [...counts].map(([kind, n]) => `${n} ${kind}${n > 1 ? "s" : ""}`).join(" · ");
  }

  /**
   * Keeps the step of each subagent up to date from the calls it starts, which arrive while it
   * runs and after its turn has ended: a call whose parent is the call that started the
   * subagent. A call nested deeper has the nested agent's call as parent and is none of this
   * subagent's. Answers the subagent whose step changed, or null.
   */
  step(event: SessionEvent): string | null {
    if ((event.type === "call_started" || event.type === "call_ended") && event.run !== undefined) {
      this.runs.stepped(event.run);
    }
    if (this.place.thread.showRunning === undefined) return null; // the rest is for the list alone
    if (event.type !== "call_started" || event.parentCallId === null) return null;
    const taskId = this.agentCalls.get(event.parentCallId);
    const before = taskId === undefined ? undefined : this.steps.get(taskId);
    if (taskId === undefined || before === undefined) return null;
    const words =
      this.place.previews.described(event.toolName, event.input) ??
      taskTitle(event.toolName, event.input, event.verb);
    this.steps.set(taskId, {
      ...before,
      words: oneLine(words, TITLE_LIMIT),
      calls: before.calls + 1,
    });
    return taskId;
  }

  /**
   * What the chat draws above the turn-end message under the thread's last reply at rest: `2 agents · 1
   * shell still running` and a line per task, in the order they started. Null when none runs.
   * `shown` holds the tasks that still run, each with the reply that keeps its line.
   */
  runningList(shown: ReadonlyMap<string, TurnRenderer>): RunningList | null {
    const counts = this.kindsOf([...shown.keys()]);
    if (!counts) return null;
    const order = [...this.tasks.keys()];
    const rank = (taskId: string): number => {
      const at = order.indexOf(taskId);
      return at === -1 ? Number.POSITIVE_INFINITY : at;
    };
    const lines = [...shown]
      .sort(([a], [b]) => rank(a) - rank(b))
      .map(([taskId, renderer]) => {
        const [kind, description, agentType] = this.tasks.get(taskId) ?? ["other", "", null];
        const agent = kind === "subagent" ? this.agentOf(taskId) : null;
        let label: string;
        if (description && kind === "subagent") {
          // The terminal's row: the agent's type, then what it does.
          if (agentType !== null) {
            const type = oneLine(agentType, TITLE_LIMIT / 2);
            const text = `${type}  ${oneLine(description, TITLE_LIMIT - Array.from(type).length - 2)}`;
            return { text, agent };
          }
          label = `${TASK_WORDS.subagent[1]}: ${description}`;
        } else if (description) {
          label = description;
        } else {
          label = renderer.taskTitle(taskId) || taskId;
        }
        return { text: oneLine(label, TITLE_LIMIT), agent };
      });
    return { title: texts.fill(texts.STILL_RUNNING, { counts }), lines };
  }

  /** A subagent as the list shows it; null before its first call. */
  private agentOf(taskId: string): RunningAgent | null {
    const step = this.steps.get(taskId);
    if (step?.words === undefined || step.words === null) return null;
    return { since: step.since, calls: step.calls, step: step.words };
  }
}
