/**
 * Turn an agent's session events into what the owner sees: text as it is written, one line per
 * tool call or background task, and a line per notice of the daemon's (a task's end, a message
 * between agents, a resume) for a reply that draws them as steps. Generic over the events: no
 * branch names a tool, so a tool the agent adds tomorrow renders with no change here. The few
 * tools the terminal shows in words of its own live in `previews`, which falls back to this
 * generic view for any other.
 *
 * The events are the agent seam's (`SessionEvent`). What the SDK's stream repeats or leaves
 * unsaid is settled before they get here, by the back end: a text arrives once, as pieces or
 * whole, and a call's result arrives as its text and as what it did to a file.
 */
import type { Question, SessionEvent, TaskKind, TaskOutcome } from "../../agent/seam.ts";
import type {
  HookFailure,
  MessageId,
  Preview,
  ReplySink,
  StepKind,
  TaskUpdate,
} from "../../chat/seam.ts";
import { monotonicClock } from "../../clock.ts";
import * as texts from "../texts.ts";
import { formatTokens } from "../turn-end.ts";
import {
  agentHead,
  callStart,
  detailed,
  endedCall,
  keptResult,
  line,
  OUTPUT_LIMIT,
  saidOutput,
  worded,
} from "./call-line.ts";
import { answered, type Previews, resuming } from "./previews.ts";
import {
  BACKGROUND,
  cutAt,
  cutStart,
  fenced,
  oneLine,
  quoted,
  STOPPED,
  splitLines,
  TITLE_LIMIT,
} from "./words.ts";

export const CHILD_LINES = 10;

type FoldWords = NonNullable<TaskUpdate["fold"]>;

/** A line of the daemon's own about the work, finished when written (`TurnRenderer.feedStep`). */
export interface NoticeStep {
  readonly title: string;
  readonly output: string | null;
  readonly status: "complete" | "error";
  readonly kind?: StepKind;
  readonly fold: FoldWords;
  /** Words to read (a message), whose `output` is its body. */
  readonly message?: boolean;
}

/** A subagent's type and the task it was given, as the head of its launch row writes them. */
export function agentNamed(agentType: string, description: string): string {
  return description === "" ? agentType : `${agentType}(${description})`;
}

/** The end of a subagent whose report is its one row: the row's title, and its time and calls. */
export interface EndedReport {
  readonly title: string;
  readonly details: string | null;
}

/** The kind and the words of a message between agents, as a step or as a card. */
const MESSAGE_WORDS = { kind: "message", fold: texts.MESSAGES_RECEIVED } as const;

/**
 * The words and the kind of a task's end, by its kind and outcome: the session's end step and the
 * line of a task no call holds read them. `waiting` is a subagent whose own work still runs.
 */
export function endWords(
  kind: TaskKind,
  status: TaskOutcome,
  waiting = false,
): Pick<NoticeStep, "kind" | "fold"> {
  const stopped = terminalStatus(status)[1] !== null;
  if (kind === "subagent") {
    const fold = waiting
      ? texts.AGENTS_WAITING
      : stopped
        ? texts.AGENTS_STOPPED
        : texts.AGENTS_FINISHED;
    return { kind: "agent", fold };
  }
  if (kind === "command") {
    return { kind: "shell", fold: stopped ? texts.COMMANDS_STOPPED : texts.COMMANDS_FINISHED };
  }
  return { fold: texts.TASKS_FINISHED };
}

/** The reply the renderer writes: the chat seam's `ReplySink`. The turn-end message is not its concern. */
export type Sink = ReplySink;

type EventOf<T extends SessionEvent["type"]> = Extract<SessionEvent, { type: T }>;
export type TaskStarted = EventOf<"task_started">;
export type TurnEnded = EventOf<"turn_ended">;
export type HookFailed = EventOf<"hook_failed">;
/** An event of a task's life. */
export type TaskEvent = EventOf<"task_started" | "task_progress" | "task_updated" | "task_ended">;

/** A task's line as an agent's (`agentHead`), or with no agent for a line that is none. */
function taskHead(event: TaskStarted, agent: boolean): Partial<TaskUpdate> {
  if (!agent) return { agent: null };
  const { description: name, agentType: type, effort, run } = event;
  return agentHead({ name, type, effort, run });
}

export function formatDuration(seconds: number): string {
  const whole = Math.trunc(seconds);
  if (whole < 60) return `${whole}s`;
  if (whole < 3600) return `${Math.floor(whole / 60)}m ${whole % 60}s`;
  return `${Math.floor(whole / 3600)}h ${Math.floor((whole % 3600) / 60)}m`;
}

/**
 * The terminal's account of what the stop hooks said at a turn's end: `Ran 3 stop hooks`, then
 * why one stopped the session, `⎿ Stop hook error: <words>` for each refusal and
 * `⎿ Stop hook feedback: <words>` for each added context. Every line of the words goes under the
 * first and is shown as the hook wrote it (`asWritten`, the chat's own); a blank line stays blank.
 */
export function stopHookLines(
  said: EventOf<"stop_hooks_ran">,
  asWritten: (text: string) => string,
): string {
  const lines = (template: string, field: string, words: string): string[] =>
    splitLines(words).map((line, at) => {
      if (at === 0) return texts.fill(template, { [field]: asWritten(line) });
      return line.trim() === "" ? "" : texts.fill(texts.STOP_HOOK_MORE, { line: asWritten(line) });
    });
  const { hooks, stopReason, errors, context } = said;
  return [
    texts.fill(texts.STOP_HOOKS_RAN, { n: hooks, hooks: hooks === 1 ? "hook" : "hooks" }),
    ...(stopReason === null ? [] : lines(texts.STOP_HOOK_STOPPED, "reason", stopReason)),
    ...errors.flatMap((error) => lines(texts.STOP_HOOK_ERROR, "error", error)),
    ...context.flatMap((words) => lines(texts.STOP_HOOK_FEEDBACK, "context", words)),
  ].join("\n");
}

/**
 * The line of an achieved goal, as the terminal prints it: `✔ Goal achieved (37s · 2 turns ·
 * 3.4k tokens)`, with the counts the agent gave.
 */
export function goalAchievedLine(
  turns: number | null,
  durationMs: number | null,
  tokens: number | null,
): string {
  const counts = [
    ...(durationMs === null ? [] : [formatDuration(durationMs / 1000)]),
    ...(turns === null ? [] : [`${turns} ${turns === 1 ? "turn" : "turns"}`]),
    ...(tokens === null ? [] : [`${formatTokens(tokens)} tokens`]),
  ];
  return counts.length === 0
    ? texts.GOAL_ACHIEVED
    : texts.fill(texts.GOAL_ACHIEVED_COUNTS, { counts: counts.join(" · ") });
}

/**
 * How a task's end opens the agent's report of it: the notification's own summary, as the
 * terminal prints it (`Agent "..." finished · 10s`), with the duration when there is one, after
 * the ✓ or ✗ of its status unless `marked` is false (a line that claims no end), and the count of
 * the calls the agent made when it made some.
 */
export function endedLine(
  summary: string,
  status: TaskOutcome,
  durationMs: number | null,
  marked = true,
  calls: number | null = null,
): string {
  const said = marked ? `${status === "failed" ? "✗" : "✓"} ${summary}` : summary;
  const parts = [
    said,
    ...(durationMs === null ? [] : [formatDuration(durationMs / 1000)]),
    ...(calls === null || calls <= 0 ? [] : [`${calls} ${calls === 1 ? "call" : "calls"}`]),
  ];
  return parts.join(" · ");
}

/** How a line closes for a task's outcome: its status, and the word of a stopped one. */
export function terminalStatus(
  status: TaskOutcome,
): [status: NoticeStep["status"], output: string | null] {
  if (status === "failed") return ["error", null];
  if (status === "stopped" || status === "killed") return ["complete", STOPPED];
  return ["complete", null];
}

/**
 * `rows` with one more failure: the same failure again counts instead of adding a row, and what
 * passes `HOOK_ROWS` distinct ones is counted in a last row, which a row of no text (an overflow
 * row carried over from a line) adds its count to. A row that does not change is the same object.
 */
function grouped(rows: readonly HookFailure[], row: HookFailure): HookFailure[] {
  const shown = rows.filter((each) => each.text !== "");
  let more = rows.find((each) => each.text === "")?.count ?? 0;
  const same = shown.findIndex((each) => each.title === row.title && each.text === row.text);
  if (row.text === "") more += row.count;
  else if (same >= 0) shown[same] = { ...row, count: (shown[same]?.count ?? 0) + row.count };
  else if (shown.length < texts.HOOK_ROWS) shown.push(row);
  else more += row.count;
  if (more === 0) return shown;
  const count = String(more);
  const rest = {
    title: texts.fill(texts.HOOK_FAILED_MORE, { count }),
    line: "",
    text: "",
    count: more,
  };
  return [...shown, rest];
}

export class TurnRenderer {
  // The turn was cut outside the agent's stream with its calls stopped (`feedEnding`).
  #callsStopped = false;
  // The owner asked to stop this turn: a call the agent then ends in error was cut, not failed.
  #stopAsked = false;
  // Tasks the core ended itself (a stop), whose lines read as cut where the agent's own `TaskStop` reads as done.
  readonly #cut = new Set<string>();
  readonly #sink: Sink;
  /** The session's folder, which previews name paths from. */
  readonly #cwd: string | null;
  /** The names the texts that name the agent or the chat take. */
  readonly #names: texts.Names;
  /** The agent's tools the terminal shows in words of its own. */
  readonly #previews: Previews;
  readonly #lines = new Map<string, TaskUpdate>();
  /** The calls that run a command, until they end: a failed one says its last line too. */
  readonly #commandCalls = new Set<string>();
  /** The lines the sink has been given: a held call's line is in `#lines` before it is drawn. */
  readonly #drawn = new Set<string>();
  readonly #rootOf = new Map<string, string>();
  readonly #children = new Map<string, string[]>();
  readonly #lineOfTask = new Map<string, string>();
  // Tasks started and not yet ended (task id -> line id). Only the lifecycle events say this
  // reliably: a subagent can move to the background without a second `task_started`.
  readonly #running = new Map<string, string>();
  /** Lines of tasks no call started (a command's). */
  readonly #commands = new Set<string>();
  /** Tasks shown on a command's line, not on their own. */
  readonly #nested = new Set<string>();
  // Tasks a call inside another call started (a long command a subagent runs), held aside
  // while that call is open: the root's work, shown on its card through `#child`. A task
  // that ends before its call's result stays here, dropped; one still running at the result
  // outlives its call and leaves (`#outlived`). Kept after the end, so a later event of a
  // dropped one (a `task_updated` after its notification) still finds it.
  readonly #inside = new Set<string>();
  /** The held-aside tasks not yet ended. */
  readonly #aside = new Map<string, TaskStarted>();
  /** Nested calls whose result arrived. */
  readonly #closedCalls = new Set<string>();
  /** Calls of a tool that starts agents, kept from the sink until their task says how it runs. */
  readonly #undecided = new Set<string>();
  // Calls whose line is a background task's, kept, and lines of tasks in the background no call of
  // this reply started: none of their own. What an agent does under such a call counts in its
  // line's `calls` and writes nothing more, as in the terminal.
  readonly #launched = new Set<string>();
  /** Tasks whose call has not ended: in the foreground, as far as the reply knows. */
  readonly #waited = new Set<string>();
  /** A line of the daemon's was written into the reply. */
  #wroteLine = false;
  /** What kind of task each one is, as it said when it started. */
  readonly #kinds = new Map<string, TaskStarted["kind"]>();
  // Commands in the background no call of this reply holds (a subagent's, one left from before a
  // restart): no line of their own. Each shows in the list of what still runs and by its end line.
  readonly #quiet = new Set<string>();
  // A line of the daemon's inside the reply (a task's end) is the last thing
  // written. It ends with no break of its own, since a card that follows needs none and a chat
  // may draw the empty lines; text that follows is set a paragraph apart.
  #breakOwed = false;
  /** `takePromoted`'s, not yet taken. */
  #promoted: TaskStarted[] = [];
  /** A question's answers, until its call ends. */
  readonly #answers = new Map<string, Preview>();
  #wroteText = false;
  /** The open compaction's line, or null; `#compactions` numbers them, so each is a line of its own. */
  #compaction: string | null = null;
  #compactions = 0;
  /** Whether the chat shows a text as it is written; without it a text is held until it ends. */
  readonly #streaming: boolean;
  /** The pieces of the text being written, not yet handed to the sink (`streaming` off). */
  #held = "";
  /** The agent's text is the last thing in the reply, no card since. */
  #afterText = false;
  /** The text that just started follows text directly. */
  #breakDue = false;
  /** The end of the last turn fed here, or null: how it ended and its last text. */
  result: TurnEnded | null = null;
  authFailed = false;
  /** The category of the last message the agent wrote itself about a failure, if any. */
  error: string | null = null;
  #closedOut = false;
  /** The failures no line of this reply shows, each drawn as a card of its own (`#hookCard`). */
  #hookCards: HookFailure[] = [];

  /** Whether the session saw a task start before this reply did (an agent a message continues). */
  readonly #startedBefore: (taskId: string) => boolean;
  /** The name of a model by its id, for the model an agent ran on. */
  readonly #modelName: (id: string) => string;
  /** Whether the session saw the task start in an earlier reply and it has ended since. */
  readonly #endedBefore: (taskId: string) => boolean;
  readonly #agentOf: (taskId: string) => readonly [type: string, description: string] | null;
  /** Seconds on the clock the chat compares `TaskUpdate.startedAt` with. */
  readonly #now: () => number;
  /** Text the agent passed on from elsewhere, made to show as written in the reply's Markdown. */
  readonly #asWritten: (text: string) => string;
  /** Whether a request is open for the call: its line starts `pending`. */
  readonly #asked: (callId: string) => boolean;
  /** The chat shows a call's images with its line (`lineImages`). */
  readonly #lineImages: boolean;
  /** The calls the terminal times (their line carries `startedAt` when they run). */
  readonly #clocked = new Set<string>();
  // Calls that continue an agent that has ended: a line of words and no card, kept by id with the
  // tool's name so that a call that fails can still say why, on its step where the reply draws steps
  // and else on a card.
  readonly #resumed = new Map<
    string,
    { readonly tool: string; readonly line: TaskUpdate; readonly failedTitle?: string }
  >();
  /** Calls the owner refused, until they end. */
  readonly #denied = new Set<string>();
  /** The daemon's steps written, which number their ids. */
  #steps = 0;

  constructor(
    sink: Sink,
    names: texts.Names,
    previews: Previews,
    cwd: string | null = null,
    streaming = true,
    startedBefore: (taskId: string) => boolean = () => false,
    modelName: (id: string) => string = (id) => id,
    endedBefore: (taskId: string) => boolean = () => false,
    now: () => number = () => monotonicClock.time(),
    asWritten: (text: string) => string = (text) => text,
    asked: (callId: string) => boolean = () => false,
    lineImages = false,
    agentOf: (taskId: string) => readonly [type: string, description: string] | null = () => null,
  ) {
    this.#sink = sink;
    this.#names = names;
    this.#previews = previews;
    this.#cwd = cwd;
    this.#streaming = streaming;
    this.#startedBefore = startedBefore;
    this.#modelName = modelName;
    this.#endedBefore = endedBefore;
    this.#now = now;
    this.#asWritten = asWritten;
    this.#asked = asked;
    this.#lineImages = lineImages;
    this.#agentOf = agentOf;
  }

  /** One event of the session into the reply. An event that shows nothing is left out. */
  async feed(event: SessionEvent): Promise<void> {
    switch (event.type) {
      case "text_started":
        // Two texts with no card between them (a goal's inner turns, a Stop hook that
        // continues the turn) would run together: the break waits for the first piece, so a
        // text that stays empty adds none.
        await this.#handOver(); // the text before this one has ended
        this.#breakDue = this.#afterText;
        break;
      case "text_delta": {
        const broken = this.#breakDue;
        this.#breakDue = false;
        await this.#text(broken ? `\n\n${event.text}` : event.text, { piece: true });
        break;
      }
      case "message_ended":
        if (event.parentCallId === null) await this.#handOver();
        break;
      case "text":
        // Text that came whole is a command's own output (`Goal set: …` before a goal's first
        // inner turn): like a text that follows another, it needs a break only when text is
        // the last thing written.
        await this.#text((this.#afterText ? "\n\n" : "") + event.text);
        break;
      case "agent_error":
        await this.#failed(event);
        break;
      case "model_refused":
        await this.#refused(event);
        break;
      case "peer_message":
        // Markdown another session's agent wrote: a step whose body is the message, or, for a
        // reply with no steps, text drawn as the agent's own is, so its formatting lives. The
        // chat keeps any mention in a reply from notifying.
        await this.#message(
          texts.PEER_MESSAGE_TITLE,
          event.text,
          texts.fill(texts.PEER_MESSAGE, { text: quoted(event.text) }),
        );
        break;
      case "subagent_message":
        // A line in the reply already open. As text it is quoted, so that markup it opens (a code
        // fence) cannot swallow the lines after it; the chat keeps any mention from notifying.
        await this.#message(
          texts.fill(texts.MESSAGE_FROM, { name: event.from }),
          event.text,
          texts.fill(texts.SUBAGENT_MESSAGE, { name: event.from, text: quoted(event.text) }),
        );
        break;
      case "call_started":
        await this.#callStarted(event);
        break;
      case "call_ended":
        await this.#callEnded(event);
        break;
      case "task_started":
        await this.#taskStarted(event);
        break;
      case "task_progress": {
        // A task with no line of its own writes nothing: its call's line, if it had one, is
        // an ended call's.
        const lineId = this.#lineOfTask.get(event.taskId) ?? "";
        // A background agent's steps are not shown while it works: its line keeps its details.
        const entry =
          this.lineless(event.taskId) || this.#launched.has(lineId)
            ? undefined
            : this.#lines.get(lineId);
        // A timed call's details are its command line, which its run's card lists: never replaced
        // by progress (no recording has a progress for a foreground command, `sdk.d.ts` 0.3.310
        // names one only for agents and MCP tasks).
        if (entry !== undefined && !(entry.startedAt !== null && !entry.task)) {
          await this.#set({ ...entry, details: oneLine(event.description, OUTPUT_LIMIT) });
        }
        break;
      }
      case "task_ended":
        await this.#taskEnded(event.taskId, event.status, event.summary);
        break;
      case "task_updated":
        if (event.terminal && event.status !== null) {
          await this.#taskEnded(event.taskId, event.status, null);
        }
        break;
      case "hook_failed":
        await this.#hookFailed(event);
        break;
      case "compaction_started":
        await this.#compactionStarted();
        break;
      case "compacted":
        await this.#compacted(event.tokensBefore, event.tokensAfter);
        break;
      case "goal_changed": {
        // A set or cleared goal is said by the command's own text.
        const goal = event.goal;
        if (goal.state === "not_met") await this.feedLine(texts.GOAL_NOT_MET);
        if (goal.state === "achieved") {
          await this.feedLine(goalAchievedLine(goal.turns, goal.durationMs, goal.tokens));
        }
        break;
      }
      case "stop_hooks_ran":
        // A line of the reply as a launch line is, not an aside: an aside is drawn on one line
        // with no markdown, and these are several lines with a bold count.
        await this.#line(stopHookLines(event, this.#asWritten));
        break;
      case "turn_ended":
        this.result = event;
        if (!this.#wroteText && event.finalText) {
          await this.#text(event.finalText);
        } else if (!this.#wroteText && this.error !== null) {
          await this.#text(
            texts.fill(texts.named(texts.ERROR_REPLY, this.#names), { error: this.error }),
            { notice: true },
          );
        }
        break;
      default:
        break;
    }
  }

  /** Ids of the tasks that outlive the turn; a later task event fed here updates them. */
  get runningTasks(): string[] {
    return [...this.#running.keys()];
  }

  /**
   * The running tasks that are in the background: every one but a task whose call still waits
   * for it (a long command in the foreground, a subagent the call waits for), which the reply
   * shows on that call's line.
   */
  get backgroundTasks(): string[] {
    return this.runningTasks.filter((taskId) => !this.#waited.has(taskId));
  }

  /** The title of the last line drawn as running in the foreground, or null with none. */
  get runningCall(): string | null {
    let title: string | null = null;
    for (const [id, line] of this.#lines) {
      if (line.status === "in_progress" && !line.background && this.#drawn.has(id)) {
        title = line.title;
      }
    }
    return title;
  }

  /** The line title of a task this reply shows, running or ended. */
  taskTitle(taskId: string): string | null {
    return this.#lines.get(this.#lineOfTask.get(taskId) ?? "")?.title ?? null;
  }

  /** Whether this reply shows that task, running or ended: on a line, or as a launch line. */
  shows(taskId: string): boolean {
    const id = this.#lineOfTask.get(taskId);
    return (
      id !== undefined && (this.#quiet.has(taskId) || this.#lines.has(id) || this.#launched.has(id))
    );
  }

  /** Whether this reply shows that task as work in the background, on a line or with none. */
  inBackground(taskId: string): boolean {
    return this.#quiet.has(taskId) || this.#launched.has(this.#lineOfTask.get(taskId) ?? "");
  }

  /**
   * Whether this reply shows that task as an agent on a line of its own that is not in the
   * background: one a call waited for, ended or not (its task ends before its call's result).
   */
  waitedAgent(taskId: string): boolean {
    const id = this.#lineOfTask.get(taskId) ?? "";
    const line = this.#lines.get(id);
    return line !== undefined && line.agent !== null && !this.#launched.has(id);
  }

  /**
   * Whether this reply shows that task with no line of its own (a task in the background no
   * call of this reply holds): nothing here says its end, which is said in words.
   */
  lineless(taskId: string): boolean {
    const id = this.#lineOfTask.get(taskId) ?? "";
    return this.#quiet.has(taskId) || (this.#launched.has(id) && !this.#lines.has(id));
  }

  /**
   * Whether this task event is of a task held aside or dropped as the work of a call inside
   * another call, a call whose root this reply holds: the agent reports such a task to the
   * subagent, not to the conversation. False for a call this reply never saw, for a task that
   * started after its call's result, and for one that outlived its call.
   */
  nests(event: TaskEvent): boolean {
    if (event.type === "task_started") {
      const call = event.callId;
      return call !== null && this.#rootOf.has(call) && !this.#closedCalls.has(call);
    }
    return this.#inside.has(event.taskId);
  }

  /**
   * The tasks that outlived the nested call that started them since the last call: each is now
   * an ordinary task of this reply (a line, a running task), which `ReportWait` records as it
   * does any task it saw start.
   */
  takePromoted(): TaskStarted[] {
    const promoted = this.#promoted;
    this.#promoted = [];
    return promoted;
  }

  /**
   * Keep a question's answers for the line of its call, which shows them once the call ends.
   * False when this reply has no line of its own for that call (one asked inside a subagent
   * shows on the subagent's line) or there is no answer to show: the caller keeps the answers
   * elsewhere.
   */
  answered(
    callId: string,
    questions: readonly Pick<Question, "text">[],
    answers: Readonly<Record<string, string | readonly string[]>>,
  ): boolean {
    const shown = answered(questions, answers, this.#names);
    if (shown === null || !this.#lines.has(callId)) return false;
    this.#answers.set(callId, shown);
    return true;
  }

  /** Whether this reply holds the line of that call, or of the subagent it runs in. */
  owns(callId: string): boolean {
    return this.#lines.has(callId) || this.#rootOf.has(callId) || this.#launched.has(callId);
  }

  /**
   * End the turn's own part of the reply: every open line is closed, except a task still
   * running, whose line stays open until its own end arrives through `feed` or `stopRunning`.
   * Does not end the reply; the caller follows with `closeOut` once it knows nothing more is
   * coming, which can be after more than one call here (a background task's own report turn
   * closes the same reply again).
   */
  async close(signal?: AbortSignal): Promise<void> {
    const interrupted =
      this.#callsStopped || (this.result !== null && this.result.ending === "interrupted");
    await this.#handOver();
    if (
      !this.#wroteText &&
      !this.#wroteLine &&
      this.#lines.size === 0 &&
      this.#launched.size === 0
    ) {
      // A command that prints nothing (a local one, say) still gets a visible answer.
      await this.#text(interrupted ? texts.STOPPED : texts.named(texts.NO_OUTPUT, this.#names), {
        notice: true,
      });
    }
    const running = new Set(this.#carded().map(([, lineId]) => lineId));
    const closing: TaskUpdate[] = [];
    for (const entry of this.#lines.values()) {
      if (running.has(entry.id)) {
        closing.push({
          ...entry,
          status: "in_progress",
          details: BACKGROUND,
          background: true,
          task: true,
        });
      } else if (entry.id === this.#compaction) {
        // A compaction still open when the turn ended on its own failed: `complete` would read as done.
        closing.push({
          ...entry,
          status: this.#stopAsked || !interrupted ? "error" : "complete",
          output: interrupted || this.#stopAsked ? STOPPED : null,
        });
      } else if (entry.status === "pending" || entry.status === "in_progress") {
        // Only the owner's stop is a failure to draw: `/terminal` moves the turn, which goes on.
        closing.push({
          ...entry,
          status: this.#stopAsked ? "error" : "complete",
          output: interrupted || this.#stopAsked ? STOPPED : entry.output,
        });
      }
    }
    const written = closing.map((entry) => worded(this.#previews, entry));
    for (const entry of written) this.#lines.set(entry.id, entry);
    this.#compaction = null;
    // A later turn of the same reply (a report) is not the stop's.
    this.#stopAsked = false;
    await this.#sink.finish(written, signal);
  }

  /** The owner asked to stop the turn: a call the agent ends in error from now on reads `Stopped`. */
  stopAsked(): void {
    this.#stopAsked = true;
  }

  /** The owner refused the call: its line, when it ends in error, says so. */
  deny(callId: string): void {
    this.#denied.add(callId);
  }

  /** The core ends this task itself (a stop): its line reads as cut, not as the agent's own end of it. */
  cutTask(taskId: string): void {
    this.#cut.add(taskId);
  }

  /** Whether this reply has already ended. */
  get closedOut(): boolean {
    return this.#closedOut;
  }

  /**
   * End the reply; call after `close`. True when it ended in the chat. A second call is a no-op
   * of the sink's.
   */
  async closeOut(signal?: AbortSignal): Promise<boolean> {
    await this.#handOver();
    this.#closedOut = true;
    return this.#sink.closeOut(signal);
  }

  get sink(): Sink {
    return this.#sink;
  }

  /** The agent's process is gone and its tasks with it: close their lines as stopped. */
  async stopRunning(): Promise<void> {
    for (const taskId of [...this.#running.keys()]) {
      await this.#taskEnded(taskId, "stopped", null);
    }
  }

  /**
   * A note before what follows it: usually the daemon's own line, before the agent's reply even
   * starts. It is not the agent's text, so a local command's result still shows after it. A
   * report turn feeds one into an already-written reply instead (the one that started the task
   * it reports): a blank line still separates it from what is there, as a paragraph break would.
   */
  async feedNotice(text: string, aside = false): Promise<void> {
    const prefix = this.#wroteText || this.#lines.size > 0 || this.#breakOwed ? "\n\n" : "";
    this.#afterText = false;
    this.#breakOwed = false;
    await this.#handOver();
    await this.#sink.text(`${prefix}${text}\n\n`, { notice: true, ending: false, aside });
  }

  /**
   * What opens a turn the agent starts on its own: the end lines of the tasks it reports. A
   * note as `feedNotice` writes one, and the reply's content: a turn that then says nothing has
   * said this, and gets no line about an answer with no text.
   */
  async feedOpening(text: string, aside = false): Promise<void> {
    await this.feedNotice(text, aside);
    this.#wroteLine = true;
  }

  /**
   * A line of the daemon's among what the reply holds: a task's end, said where the turn is.
   * A paragraph apart from what is before it, and from the text that follows.
   */
  async feedLine(text: string): Promise<void> {
    await this.#line(text, true);
  }

  /**
   * A card of the daemon's, closed with `title` and open with `body`: what a subagent said back,
   * as the terminal's `ctrl+o` opens it. A task's card, which a chat does not fold among the
   * calls; `id` keeps it one card through the reply's rewrites, `agent` is the task the agent
   * was given and `agentType` its type, which says a newer bot wrote the card. `ended` is the
   * time and calls of a card that is also the agent's end: it then counts among the agents.
   */
  async feedCard(
    id: string,
    title: string,
    body: string,
    agent: string | null,
    agentType: string,
    ended?: EndedReport,
  ): Promise<void> {
    await this.#set(
      line(id, title, "complete", {
        output: body,
        task: true,
        message: true,
        agent,
        agentType,
        ...(ended === undefined ? MESSAGE_WORDS : { kind: "agent", fold: texts.AGENTS_FINISHED }),
        ...(ended?.details != null && { details: ended.details }),
      }),
    );
    this.#wroteLine = true;
  }

  /** Whether the reply draws the daemon's notices as lines of their own (`ReplySink.step`). */
  get drawsSteps(): boolean {
    return this.#sink.step !== undefined;
  }

  /**
   * A line of the daemon's own about the work (a task's end), for a reply that `drawsSteps`.
   * Never kept in `#lines`, `#drawn` or `#rootOf`, which are the calls' and their tasks': a step
   * kept under a call's id would be rewritten at the call's end and reopened by `close`.
   */
  async feedStep(step: NoticeStep): Promise<void> {
    await this.#newStep(this.#stepLine(step));
  }

  /** A step's line: no tool's name and no agent, a task's line so that no chat draws it as a call. */
  #stepLine(step: NoticeStep, id?: string): TaskUpdate {
    if (id === undefined) this.#steps += 1;
    const { title, output, status, kind, fold, message = false } = step;
    return line(id ?? `step:${this.#steps}`, title, status, {
      output,
      task: true,
      message,
      step: true,
      fold,
      ...(kind !== undefined && { kind }),
    });
  }

  /** A step the reply does not hold yet, which stands after what it holds. */
  async #newStep(update: TaskUpdate): Promise<void> {
    this.#afterText = false;
    await this.#drawStep(update);
  }

  async #drawStep(update: TaskUpdate): Promise<void> {
    await this.#handOver();
    this.#wroteLine = true;
    await this.#sink.step?.(update);
  }

  /** A message between agents: a step where the reply draws them, `text` otherwise. */
  async #message(title: string, body: string, text: string): Promise<void> {
    if (!this.drawsSteps) return this.#line(text);
    await this.feedStep({
      title: oneLine(title, TITLE_LIMIT),
      output: body || null,
      status: "complete",
      ...MESSAGE_WORDS,
      message: true,
    });
  }

  /**
   * A hook of the owner's failed: a row under the line that shows its call (a call inside an agent
   * shows on the agent's head), kept undrawn while the sink holds the line, and drawn with it. A
   * failure with no such line (no call named, a call of an earlier reply, a call that ended as a
   * record) is a card of the reply.
   */
  async #hookFailed(event: HookFailed): Promise<void> {
    const failure = {
      title: texts.fill(texts.HOOK_FAILED, { name: event.hook }),
      line: cutAt(event.line, texts.HOOK_LINE_LIMIT),
      // The end: a hook's text is a traceback or a log, and its error is the last line.
      text: cutStart(event.text, texts.MESSAGE_LIMIT),
      count: 1,
    };
    const id = event.callId === null ? "" : (this.#rootOf.get(event.callId) ?? event.callId);
    const entry = this.#lines.get(id);
    if (entry === undefined || entry.preview?.record === true) {
      await this.#hookCard(failure);
      return;
    }
    const update = { ...entry, hookFailures: grouped(entry.hookFailures ?? [], failure) };
    if (this.#drawn.has(id)) await this.#set(update);
    else this.#lines.set(id, update);
  }

  /** The thread's own failures, as cards under the reply's lines: one card per distinct failure, `×N` in its title. */
  async #hookCard(failure: HookFailure): Promise<void> {
    const before = this.#hookCards;
    this.#hookCards = grouped(before, failure);
    for (const [at, now] of this.#hookCards.entries()) {
      if (now === before[at]) continue;
      const title = now.count > 1 && now.text !== "" ? `${now.title} ×${now.count}` : now.title;
      await this.#set(
        line(`hook-${at}`, title, "error", {
          task: true,
          message: true,
          ...(now.text !== "" && { output: fenced(now.text) }),
        }),
      );
    }
    this.#wroteLine = true;
  }

  /** `aside`: a line about the work, which a chat may draw smaller (a task's end). */
  async #line(text: string, aside = false): Promise<void> {
    const apart = this.#breakOwed || this.#wroteText || this.#lines.size > 0 || this.#wroteLine;
    this.#afterText = false;
    await this.#handOver();
    await this.#sink.text(`${apart ? "\n\n" : ""}${text}`, {
      notice: true,
      ending: false,
      aside,
    });
    this.#breakOwed = true;
    this.#wroteLine = true;
  }

  /** The running tasks that have a line of their own, each with its line's id. */
  #carded(): [taskId: string, lineId: string][] {
    return [...this.#running].filter(([taskId]) => !this.#quiet.has(taskId));
  }

  /** A note of the daemon's after what the reply holds: what was not sent, what a restart dropped. */
  async feedError(
    text: string,
    options: { readonly answers?: readonly MessageId[] } = {},
  ): Promise<void> {
    await this.#text(`\n\n${text}`, { notice: true, ...options });
  }

  /**
   * The turn was cut short outside the agent's stream (the process died, the session closed):
   * say so in the reply, as the line on how it ended.
   */
  async feedEnding(text: string, options: { readonly callsStopped?: boolean } = {}): Promise<void> {
    // A call the end cut is drawn stopped, as an interrupt draws it, not as ended well.
    if (options.callsStopped) this.#callsStopped = true;
    await this.#text(`\n\n${text}`, { notice: true, ending: true });
  }

  /**
   * The agent compacts the conversation: a line of the reply, running until `compacted`. The id's
   * prefix is the core's, never an agent's call id. A second start while one is open is the same one.
   */
  async #compactionStarted(): Promise<void> {
    if (this.#compaction !== null) return;
    this.#compactions += 1;
    this.#compaction = `compaction:${this.#compactions}`;
    await this.#set(
      line(this.#compaction, texts.COMPACTING, "in_progress", { startedAt: this.#now() }),
    );
  }

  /** The agent compacted the conversation, on request or on its own: its line says by how much. */
  async #compacted(before: number | null, after: number | null): Promise<void> {
    const details =
      before !== null && after !== null
        ? texts.fill(texts.COMPACTED_TOKENS, {
            before: formatTokens(before),
            after: formatTokens(after),
          })
        : null;
    // A compaction whose start this turn did not see gets a line of its own.
    const open = this.#compaction === null ? undefined : this.#lines.get(this.#compaction);
    this.#compaction = null;
    if (open === undefined) {
      this.#compactions += 1;
      await this.#set(
        line(`compaction:${this.#compactions}`, texts.COMPACTED, "complete", { details }),
      );
    } else {
      await this.#set({ ...open, title: texts.COMPACTED, status: "complete", details });
    }
  }

  /**
   * The model refused: the agent's own words as a quoted warning, or a sentence built from the
   * fields when it gave none. What the refused attempt wrote is already in the reply, which only
   * appends: it stays, and a line after the warning says it was retracted.
   */
  async #refused(event: EventOf<"model_refused">): Promise<void> {
    const model = this.#modelName(event.originalModel);
    const said =
      event.text !== ""
        ? event.text
        : texts.fill(texts.REFUSED_NO_FALLBACK, {
            model,
            category: event.category === null ? "" : ` (${event.category})`,
          });
    const parts = [quoted(`${texts.REFUSED_MARK}${said}`)];
    if (event.retracted) parts.push(quoted(texts.fill(texts.REFUSED_RETRACTED, { model })));
    await this.#line(parts.join("\n>\n"));
  }

  async #failed(event: EventOf<"agent_error">): Promise<void> {
    if (event.parentCallId !== null) {
      // A subagent's own failed request (recorded: `subagent-api-error.jsonl`): like every
      // other text of a subagent it stays out of the reply, whose turn may well go on and
      // succeed. Its words go under the card of the call that started the subagent, the
      // outermost one when subagents nest, so the failure shows whether or not a task event
      // of that subagent ever reaches this reply.
      await this.#childNote(event.parentCallId, event.text);
      return;
    }
    if (event.kind === "authentication") {
      this.authFailed = true;
      const failed = this.#names.login === null ? texts.AUTH_FAILED_NO_LOGIN : texts.AUTH_FAILED;
      await this.#text(texts.named(failed, this.#names), { notice: true });
      return;
    }
    // The agent wrote this message itself: its words name the failure and what to do next, as
    // the terminal shows them. With no words here the turn's end speaks: it repeats them, and
    // `feed` falls back to the category.
    this.error = event.category;
    if (event.text !== "") {
      await this.#text((this.#wroteText ? "\n\n" : "") + event.text, { notice: true });
    }
  }

  async #callStarted(event: EventOf<"call_started">): Promise<void> {
    const { title, fields } = callStart(this.#previews, event);
    const parent = event.parentCallId;
    const root = parent === null ? null : (this.#rootOf.get(parent) ?? parent);
    // The detail's input is on the line from here: every later writing of it carries it.
    const { detail } = fields;
    const opened = detail === undefined ? {} : { detail };
    if (root !== null && (this.#lines.has(root) || this.#launched.has(root))) {
      this.#rootOf.set(event.callId, root);
      await this.#child(root, title);
    } else if (this.#continues(event)) {
      // The terminal draws no line for a message to an agent it knows: it writes under the agent
      // that it resumes. The task that starts again under this call finds no card (`#taskStarted`).
      const task = this.#previews.continued(event.toolName, event.input) as string;
      const words = resuming(task);
      if (this.drawsSteps) {
        const agent = this.#agentOf(task);
        // Under the call's id, so that a call that fails edits this step.
        const drawn = this.#stepLine(
          {
            title:
              agent === null
                ? words
                : texts.fill(texts.AGENT_RESUMED, { agent: agentNamed(...agent) }),
            output: null,
            status: "complete",
            kind: "agent",
            fold: texts.AGENTS_RESUMED,
          },
          event.callId,
        );
        const step = { ...drawn, ...opened, ...(agent !== null && { agentType: agent[0] }) };
        const failedTitle =
          agent === null
            ? undefined
            : texts.fill(texts.AGENT_RESUMING, { agent: agentNamed(...agent) });
        this.#resumed.set(event.callId, {
          tool: event.toolName,
          line: step,
          ...(failedTitle !== undefined && { failedTitle }),
        });
        await this.#newStep(step);
      } else {
        const card = line(event.callId, title, "in_progress", { name: event.toolName, ...opened });
        this.#resumed.set(event.callId, { tool: event.toolName, line: card });
        await this.feedLine(words);
      }
    } else if (this.#previews.holds(event.toolName)) {
      // Kept from the sink until it ends: what shows it then is its preview with no card (a
      // question's record, once answered), or a card that says why it failed. An approval has a
      // message of its own. A call that starts an agent is kept until its task starts
      // (`#taskStarted`).
      const launcher = this.#previews.launches(event.toolName);
      if (launcher) this.#undecided.add(event.callId);
      // A launcher's line keeps its start: it is the work's, once its task runs.
      this.#lines.set(
        event.callId,
        line(event.callId, title, "in_progress", {
          name: event.toolName,
          startedAt: launcher ? this.#now() : null,
          ...fields,
        }),
      );
      this.#afterText = false;
    } else {
      const timed = this.#timed(event);
      if (timed.startedAt !== undefined) this.#clocked.add(event.callId);
      // A call that asks the owner first waits: no timer until it runs (`release`).
      if (this.#asked(event.callId)) {
        await this.#set(
          line(event.callId, title, "pending", { ...timed, ...fields, startedAt: null }),
        );
      } else {
        await this.#set(line(event.callId, title, "in_progress", { ...timed, ...fields }));
      }
    }
  }

  /**
   * A request for the call is about to be shown: its line, when drawn and running, waits. A line
   * not drawn (held, a subagent's, another reply's) is left alone. No `await` comes between the
   * status read and the sink's write, so `close` sees the line before or after both.
   */
  hold(callId: string): Promise<void> {
    const entry = this.#lines.get(callId);
    if (entry === undefined || !this.#drawn.has(callId) || entry.task) return Promise.resolve();
    if (entry.status !== "in_progress") return Promise.resolve();
    const waiting = { ...entry, status: "pending" as const, startedAt: null };
    this.#lines.set(callId, waiting);
    return this.#sink.task(waiting);
  }

  /**
   * The owner allowed the call: its line runs, with the timer started now when the terminal times
   * the call. Written before the agent has the decision, so the call's end comes after it.
   */
  release(callId: string): Promise<void> {
    const entry = this.#lines.get(callId);
    if (entry === undefined || entry.status !== "pending") return Promise.resolve();
    const running = {
      ...entry,
      status: "in_progress" as const,
      startedAt: this.#clocked.has(callId) ? this.#now() : null,
    };
    this.#lines.set(callId, running);
    return this.#sink.task(running);
  }

  /**
   * Whether the call continues an agent that has ended, which is the case the terminal was seen
   * to word (2026-10-16); a message to one that still runs keeps its card.
   */
  #continues(event: EventOf<"call_started">): boolean {
    const task = this.#previews.continued(event.toolName, event.input);
    if (task === null) return false;
    return this.#lineOfTask.has(task) ? !this.#running.has(task) : this.#endedBefore(task);
  }

  /**
   * A call's fields: its name, and for a call the terminal times, when it began and its command.
   */
  #timed(event: EventOf<"call_started">): Partial<TaskUpdate> {
    const command = this.#previews.commandLine(event.toolName, event.input);
    if (command === null) return { name: event.toolName };
    this.#commandCalls.add(event.callId);
    return { name: event.toolName, details: command, startedAt: this.#now() };
  }

  async #callEnded(event: EventOf<"call_ended">): Promise<void> {
    const command = this.#commandCalls.delete(event.callId);
    await this.#outlived(event.callId);
    const denied: Pick<TaskUpdate, "denied"> =
      this.#denied.delete(event.callId) && event.isError ? { denied: true } : {};
    const entry = this.#lines.get(event.callId);
    if (entry === undefined) {
      const resumed = this.#resumed.get(event.callId);
      if (resumed !== undefined && event.isError) {
        // The words were drawn; a call that failed says why: on its step, edited where it is, or
        // else on a card, as any failed call does.
        const failed = {
          ...resumed.line,
          ...(resumed.failedTitle !== undefined && { title: resumed.failedTitle }),
          ...denied,
          ...detailed(
            resumed.line.detail,
            keptResult(this.#previews, resumed.tool, event, this.#stopAsked),
          ),
          status: "error" as const,
          output: saidOutput(event, command, this.#stopAsked),
        };
        if (this.drawsSteps) await this.#drawStep(failed);
        else await this.#set(failed);
      }
      return;
    }
    // The head of an agent names the model it ran on, whatever the session's.
    const model =
      event.model !== null && this.#previews.launches(entry.name)
        ? { model: this.#modelName(event.model) }
        : {};
    this.#undecided.delete(event.callId); // no task came: the call shows as any other
    // The call waits for no task any more: one still running is in the background from here.
    const waited = new Set<string>();
    for (const [taskId, lineId] of this.#running) {
      if (lineId === entry.id && this.#waited.delete(taskId)) waited.add(taskId);
    }
    let moved = false;
    let outliving = this.#carded()
      .filter(([, lineId]) => lineId === entry.id)
      .map(([taskId]) => taskId);
    if (
      outliving.length > 0 &&
      outliving.every((id) => waited.has(id) && this.#kinds.get(id) === "command")
    ) {
      // A command the call waited for, left running in the background: its call has ended like
      // any other, and is counted so. The command goes on with no line of its own.
      for (const taskId of outliving) this.#quiet.add(taskId);
      outliving = [];
      moved = true;
    }
    // The result of a call whose task went to the background is a launch text or names a path of the
    // bot's machine: no step keeps it, also when the call ends like any other. The agent says so on
    // the result, whatever order its events came in; a command seen still running here and `#launched`
    // cover a result that says nothing.
    const background = moved || event.background === true || this.#launched.has(entry.id);
    if (outliving.length > 0) {
      // The call only launched a task, which is still running: it outlives the call, so its
      // line becomes a task's line and stays open. The call's result is no output of the work
      // (it names a path of the bot's machine): the line keeps none, unless the owner's stop cut
      // the call. A task that ends before its call's result (a long command in the foreground)
      // never gets here.
      const cut = event.isError && this.#stopAsked;
      await this.#set({
        ...entry,
        ...model,
        details: BACKGROUND,
        background: true,
        task: true,
        status: cut ? "error" : entry.status,
        output: cut ? STOPPED : null,
      });
    } else if (entry.output === STOPPED) {
      // Its task already ended as stopped; the result that follows only reports the rejection
      // (recorded: `interrupt.jsonl`, CLI 2.1.283), and must not replace the line's `Stopped`
      // with the agent's words. Its step says `Stopped` as its result.
      if (!background && this.#previews.keepsResult(entry.name) === "all") {
        await this.#set({ ...entry, ...detailed(entry.detail, STOPPED) });
      }
    } else {
      const kept = this.#answers.get(event.callId) ?? null;
      this.#answers.delete(event.callId);
      // A call that ends as a record has no head to carry a row: its failures are cards.
      const { detail: opened, ...held } = entry;
      const { hookFailures = [], ...rest } = held;
      const ended = endedCall(this.#previews, entry.name, opened, event, {
        cwd: this.#cwd,
        command,
        background,
        stopped: this.#stopAsked,
        answer: kept,
      });
      const record = ended.preview?.record === true;
      await this.#set({
        ...(record ? rest : held),
        ...model,
        ...denied,
        ...(background && { background: true as const }),
        ...ended,
      });
      if (record) for (const failure of hookFailures) await this.#hookCard(failure);
    }
    // The line's end is set: the images follow it, for a call of the turn's own (a subagent's calls fold into
    // its line), to a chat that shows them (E2 3.1). The bytes are the chat's alone.
    if (this.#lineImages && event.images.length > 0 && event.parentCallId === null)
      await this.#sink.image?.(entry.id, event.images);
  }

  async #taskStarted(event: TaskStarted): Promise<void> {
    this.#kinds.set(event.taskId, event.kind);
    if (this.nests(event)) {
      // The agent starts a task for a long command a subagent runs in the foreground of its
      // own context (recorded: `subagent-nested-command.jsonl`, CLI 2.1.286). The call already
      // shows on its root's card (`#child`): one work, one line, unless the task outlives the
      // call (`#outlived`).
      this.#inside.add(event.taskId);
      this.#aside.set(event.taskId, event);
      return;
    }
    // An id held aside before, starting again after its call closed, is an ordinary task now:
    // its later events must reach it, or its end would never close its line.
    this.#inside.delete(event.taskId);
    const call = event.callId;
    if (call !== null && this.#resumed.has(call)) {
      // The agent a message continues runs again: no card and no launch line, as the terminal
      // draws none. It is bound to the message's call, a line nothing draws, so that the card
      // it first had (an agent the call waited for) is never reopened by this reply's close.
      this.#launched.add(call);
      this.#bind(event.taskId, call);
      return;
    }
    if (call !== null && this.#launched.has(call)) {
      // The agent of a call whose line is kept starts again, under that call (recorded:
      // `subagent-nested-background.jsonl`, where the end of a command it left running wakes
      // it): running once more, and no second line.
      this.#bind(event.taskId, call);
      return;
    }
    const held = call !== null && this.#undecided.delete(call) ? this.#lines.get(call) : undefined;
    // A task that started before, here or in an earlier reply, and starts again under another
    // call (an agent a message continues) is that call's work, with no second launch line: a
    // resumed task keeps its id (SDK 0.3.300, `SDKTaskStartedMessage.run_id`).
    const known = this.#lineOfTask.has(event.taskId) || this.#startedBefore(event.taskId);
    const line = call === null ? undefined : this.#lines.get(call);
    const agent = event.kind === "subagent" ? event.description : null;
    if (line !== undefined && event.background === true && !known) {
      await this.#launch(event, line, held !== undefined);
      return;
    }
    // An agent the call waits for: its card, from here on, with no clock (only the work of a task
    // in the background keeps its call's start).
    if (held !== undefined) {
      await this.#set({ ...held, ...taskHead(event, agent !== null), startedAt: null });
    }
    if (call !== null && this.#lines.has(call)) {
      // A call's task: the agent starts one for a long command in the foreground too
      // (recorded: `interrupt.jsonl`, CLI 2.1.283). The line stays the call's until the call's
      // result arrives with the task still running (`#callEnded`).
      this.#bind(event.taskId, call);
      this.#waited.add(event.taskId);
      return;
    }
    const command = [...this.#running.values()].reverse().find((id) => this.#commands.has(id));
    if (call !== null && command !== undefined && !this.#rootOf.has(call)) {
      // Started by a call this reply never saw while a command's task runs: an agent inside
      // that command (a forked skill typed as a command streams none of its own calls,
      // recorded: `skill-fork-command.jsonl`, CLI 2.1.283). It shows on the command's line, as
      // a subagent's calls show on the subagent's: one work, one line.
      this.#nested.add(event.taskId);
      await this.#child(command, oneLine(event.description, TITLE_LIMIT));
      return;
    }
    await this.#openLine(event);
  }

  /**
   * A task a call of this reply started in the background, whatever its kind: the call's line
   * stays and becomes the task's (`details` says it runs in the background), as the terminal
   * writes one line under the call. A call held until its task said how it runs (one that
   * starts an agent) is written now, with the task it was given. The task runs for this reply,
   * which the list of what still runs reads.
   */
  async #launch(event: TaskStarted, line: TaskUpdate, held: boolean): Promise<void> {
    const call = line.id;
    this.#bind(event.taskId, call);
    this.#launched.add(call);
    // The mark is kept on a line already written too: its next writing carries it.
    if (!held) {
      this.#lines.set(call, { ...line, background: true });
      return;
    }
    await this.#set({
      ...line,
      status: "in_progress",
      details: BACKGROUND,
      background: true,
      task: true,
      ...taskHead(event, event.kind === "subagent"),
    });
  }

  /** The task runs for this reply, on that line or under that call. */
  #bind(taskId: string, lineId: string): void {
    this.#lineOfTask.set(taskId, lineId);
    this.#running.set(taskId, lineId);
  }

  async #openLine(event: TaskStarted): Promise<void> {
    const lineId = `task-${event.taskId}`;
    this.#bind(event.taskId, lineId);
    if (event.background === true) {
      // A task in the background whose call this reply does not hold: an agent that started
      // again once the reply of its call had ended (recorded:
      // `subagent-nested-background-mid-turn.jsonl`), or a task a subagent started. No line of
      // its own, which belongs to its call.
      this.#launched.add(lineId);
      return;
    }
    if (event.kind === "command") {
      // A command no call of this reply holds: one a subagent left running, or one started
      // before a restart. No card, as for any command in the background.
      this.#quiet.add(event.taskId);
      return;
    }
    if (event.callId === null) this.#commands.add(lineId);
    const title = oneLine(event.description, TITLE_LIMIT);
    const name = event.taskType ?? "task";
    await this.#set(
      line(lineId, title, "in_progress", {
        name,
        task: true,
        // A call this reply does not hold: the work goes on apart from it. With no call, it is
        // the running command's own (a forked skill), which waits for it.
        ...(event.callId !== null && { background: true as const }),
        // A forked skill typed as a command is the command's line: no agent.
        ...taskHead(event, event.kind === "subagent" && event.callId !== null),
        // Its words from the start, as any line: a task's type names no tool. The end's replace them.
        ...(event.kind === "subagent" && { kind: "agent" as const, fold: texts.AGENTS_STARTED }),
      }),
    );
  }

  /**
   * A nested call's result: a task it started that is still running outlives it (recorded:
   * `subagent-nested-background.jsonl`, CLI 2.1.286, where the result comes first), and from
   * here is an ordinary background task, as for a call at the top level (`#callEnded`).
   */
  async #outlived(call: string): Promise<void> {
    if (!this.#rootOf.has(call)) return;
    this.#closedCalls.add(call);
    for (const [taskId, started] of [...this.#aside]) {
      if (started.callId === call) {
        this.#aside.delete(taskId);
        this.#inside.delete(taskId);
        // Queued before the line is written: a write that fails must not leave a running
        // task the session never adopts.
        this.#promoted.push(started);
        await this.#openLine(started);
      }
    }
  }

  async #taskEnded(taskId: string, status: TaskOutcome, summary: string | null): Promise<void> {
    if (this.#inside.has(taskId)) {
      this.#aside.delete(taskId); // dropped: it ended before its call's result
      return;
    }
    if (this.#nested.has(taskId)) {
      this.#nested.delete(taskId); // the command's own end closes its line
      return;
    }
    this.#running.delete(taskId);
    this.#waited.delete(taskId);
    const lineId = this.#lineOfTask.get(taskId) ?? `task-${taskId}`;
    // A task with no line of its own: its end is the session's end line.
    if (this.#quiet.has(taskId) || (!this.#lines.has(lineId) && this.#launched.has(lineId))) return;
    const entry =
      this.#lines.get(lineId) ??
      line(lineId, oneLine(summary || taskId, TITLE_LIMIT), "in_progress", {
        name: "task",
        task: true,
        // No `step`: a summary can be a command's bare description, which needs its end's words.
      });
    const [final, stopped] = terminalStatus(status);
    // A line no call holds is worded by its task, not by a tool. An agent's stands for the agent
    // it was given, whose end the session says (`endWords`).
    const words =
      lineId !== `task-${taskId}`
        ? {}
        : entry.agent !== null
          ? { kind: "agent" as const, fold: texts.AGENTS_STARTED }
          : endWords(this.#kinds.get(taskId) ?? "other", status);
    await this.#set({
      ...entry,
      ...words,
      status: stopped !== null && (this.#cut.has(taskId) || this.#stopAsked) ? "error" : final,
      // The command line of a timed call that is still a call's card is the card's content, which
      // a run lists once it has ended (a provider that folds a run of calls); any other details were progress.
      details: entry.startedAt !== null && !entry.task ? entry.details : null,
      output: stopped ?? (summary ? oneLine(summary, OUTPUT_LIMIT) : null),
    });
  }

  async #child(root: string, said: string): Promise<void> {
    const entry = this.#lines.get(root);
    if (entry === undefined) return;
    // A call that runs calls of its own (a subagent) keeps its line once it ends, whether it
    // ran in the foreground or not: the nested calls are its work, not one more call. A
    // background agent's line only counts them: its steps are not shown while it works.
    const details = this.#launched.has(root) ? entry.details : this.#under(root, said);
    await this.#noted(root, { ...entry, details, task: true, calls: entry.calls + 1 });
  }

  /** A change to a card from under it: kept, not sent, while the card's call is still held. */
  async #noted(root: string, update: TaskUpdate): Promise<void> {
    if (this.#undecided.has(root)) this.#lines.set(root, update);
    else await this.#set(update);
  }

  /**
   * What a subagent's error message says, as a nested line of its card: not one more call, so
   * the count stays.
   */
  async #childNote(parent: string, words: string): Promise<void> {
    const root = this.#rootOf.get(parent) ?? parent;
    const entry = this.#lines.get(root);
    if (entry === undefined || words === "" || this.#launched.has(root)) return;
    const details = this.#under(root, oneLine(words, 200));
    await this.#noted(root, { ...entry, details, task: true });
  }

  /** The nested lines of a card with `said` added: its last `CHILD_LINES`. */
  #under(root: string, said: string): string {
    const lines = [...(this.#children.get(root) ?? []), said].slice(-CHILD_LINES);
    this.#children.set(root, lines);
    return lines.join("\n");
  }

  async #set(raw: TaskUpdate): Promise<void> {
    const update = worded(this.#previews, raw);
    if (!this.#lines.has(update.id)) {
      // Only a new line puts a card after the text. A line that changes does so where its card
      // sits, and the text stays the last thing in the reply.
      this.#afterText = false;
    }
    this.#lines.set(update.id, update);
    // A card that changes where it sits (a command's call ending under its own launch line)
    // leaves the line of the daemon's last, and its break still owed.
    if (!this.#drawn.has(update.id)) this.#breakOwed = false;
    await this.#handOver();
    this.#drawn.add(update.id);
    await this.#sink.task(update);
  }

  /**
   * Hand the sink the text held since it began, whole: before anything else the sink is given,
   * so it lands in its place. Nothing is held when the chat shows a text as it is written.
   */
  async #handOver(): Promise<void> {
    if (this.#held === "") return;
    const text = this.#held;
    this.#held = "";
    await this.#sink.text(text, { notice: false, ending: false });
  }

  /** `piece`: the next piece of a text being written, which a chat with no streaming waits to have whole. */
  async #text(
    markdown: string,
    options: {
      notice?: boolean;
      ending?: boolean;
      piece?: boolean;
      answers?: readonly MessageId[];
    } = {},
  ): Promise<void> {
    if (markdown === "") return;
    const { notice = false, ending = false, piece = false, answers = [] } = options;
    if (this.#breakOwed && !markdown.startsWith("\n")) markdown = `\n\n${markdown}`;
    this.#breakOwed = false;
    this.#wroteText = true;
    this.#afterText = !notice; // a notice ends with its own break
    if (piece && !this.#streaming) {
      this.#held += markdown;
      return;
    }
    await this.#handOver();
    await this.#sink.text(markdown, { notice, ending, ...(answers.length > 0 && { answers }) });
  }
}
