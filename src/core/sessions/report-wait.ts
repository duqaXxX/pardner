/**
 * The wait for the report of a background task, and what a session keeps for it: the replies whose
 * tasks outlived their turn, the end lines not yet said, the task ends whose notification has not
 * come, and the wait for the turn the agent starts to report them. It also reads a background
 * task's events: what each records and writes, and the reply that holds the task.
 *
 * Its fields are private: the session asks it, and changes it through its steps.
 */
import type { SessionEvent } from "../../agent/seam.ts";
import type { Reply } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import { LoopReply } from "../reply/loop-card.ts";
import type { HookFailed, TaskEvent, TurnEnded, TurnRenderer } from "../reply/renderer.ts";
import * as texts from "../texts.ts";
import { INJECTED_TURN_WAIT, TASK_REPLIES_KEPT } from "./constants.ts";
import { type EndLine, inReply, saidByLine, writeEndLines, writeEnds } from "./end-lines.ts";
import { logger, type Place, type StatusChange } from "./place.ts";
import type { TaskBook } from "./task-book.ts";
import { Cancelled, Event, live, Task } from "./tasks.ts";

/** What the report wait needs back of its session. */
export interface ReportHost {
  /** The renderer of the running turn's reply, undefined with no turn running. */
  readonly activeRenderer: () => TurnRenderer | undefined;
  readonly showThreadStatus: () => void;
  /** The reply `renderer` writes. */
  readonly reply: (renderer: TurnRenderer) => Reply;
  /** Keep `reply` until its end has reached the chat, when `landed` says it has not. */
  readonly trackLanding: (landed: boolean, reply: Reply) => void;
  readonly reactDoneIfIdle: (
    signal?: AbortSignal,
    change?: Omit<StatusChange, "signal">,
  ) => Promise<void>;
  /** A prompt is owed a turn; `certain` counts only those sure to get one. */
  readonly promptOwed: (options: { readonly certain?: boolean }) => boolean;
  /** A prompt sent is still owed its turn (`PromptQueue.anyOwed`). */
  readonly anyOwed: () => boolean;
  /** A new reply, which writes nothing until there is something to show. */
  readonly newReply: () => Reply;
  readonly newRenderer: (reply: Reply) => TurnRenderer;
  /** The work writes into `reply`, which is told of its end. */
  readonly worksIn: (reply: Reply) => void;
  /** Arm or cancel the idle close. */
  readonly idleTimerCheck: () => void;
  readonly closedFlag: () => boolean;
}

/** What a task event reads of its task before anything of it is deleted. */
export interface TaskFacts {
  readonly stopped: boolean;
  readonly waiting: boolean;
}

/** The facts of an event that is no task's. */
export const NO_TASK: TaskFacts = { stopped: false, waiting: false };

/** What the first half of a task's event leaves: the write to wait for, and its facts. */
export interface SaidEnd {
  readonly write: Promise<unknown> | null;
  /** Null when the event is over once the write is done. */
  readonly facts: TaskFacts | null;
}

export class ReportWait {
  private readonly place: Place;
  private readonly book: TaskBook;
  private readonly host: ReportHost;

  // `expireUnreported`'s own timers only: this session's alone, so `close` can cancel them.
  private readonly expiring = new Set<Task>();
  /** Task events and hook failures that arrived between turns, shown in the next turn's reply. */
  private held: (TaskEvent | HookFailed)[] = [];
  // Tasks that outlived their turn, and the reply whose line each one keeps up to date, for
  // as long as the agent's process lives: an agent can report more than once.
  private readonly taskReplies = new Map<string, TurnRenderer>();
  /**
   * End lines of agents with no card that ended while a message waited for its turn, each with
   * its task id. That message's reply says them; when a cut drops every message that waited, the
   * drop writes them where their tasks started (`dropCutPrompts`).
   */
  private endedAhead: Array<readonly [taskId: string, line: EndLine]> = [];
  // Ended tasks not yet opened into a report turn's reply: (task id, its formatted end line).
  // The task id finds the reply that started it (the report renders there when that reply is
  // the last thing in the thread).
  private ended: Array<readonly [taskId: string, line: EndLine]> = [];
  // The end lines the turn that has just begun reports, set aside when the agent starts it. A
  // task that ends after that start is told to the agent in a later turn, and the terminal
  // prints its line there (measured 2026-10-14, Claude Code 2.1.296: of two agents ending 0.3 s
  // apart, the second was notified after the first report turn began, and that turn knew of
  // the first alone).
  private opening: Array<readonly [taskId: string, line: EndLine]> | null = null;
  // Tasks whose end arrived without their notification yet, by the clock time it arrived: the
  // notification starts the turn that reports them. The CLI can suppress it (SDK
  // TaskUpdatedMessage docstring), so a stop waits for it only INJECTED_TURN_WAIT.
  private readonly unreported = new Map<string, number>();
  // Tasks `/stop` ended. Claude Code starts no turn to report such a task: its notification
  // stays queued (measured twice on 2026-09-27, Claude Code 2.1.283), so none is awaited.
  private readonly stopped = new Set<string>();
  // The end lines of agents the owner's `/stop` ended that no reply was open to say: the answer to
  // that `/stop` carries them (`takeStopEnds`). Cleared when the next stop begins.
  private stopEnds: string[] = [];
  // The replies already logged as ended with no report under them: `closeOut` sets its flag
  // after an await, so two timers waking together would log one reply twice.
  private readonly endedUnreported = new WeakSet<TurnRenderer>();
  // Clear while a background notification's own turn is expected or running: the owner's
  // next prompt waits, so the two replies never share a thread.
  private readonly settled = new Event();
  private injectedExpected = false;
  // Task ends whose line is being written, before their report turn is expected (`notified`).
  private endsWriting = 0;
  // A report turn was awaited when a prompt's own turn started in its place: it is awaited
  // again once that turn ends (`settle`).
  private reportDue = false;
  // Tasks that ended inside a running turn, by the reply that shows them, whose notification
  // that turn has not taken (`notification_folded`). One still standing when the turn ends is
  // reported in a turn the agent opens by itself: its reply rests with no turn-end message
  // until that turn renders into it, or `INJECTED_TURN_WAIT` passes (`expectUnfoldedReports`).
  // Empty for an agent that does not declare `foldedNotifications`, which counts such a task as
  // reported by the turn it ended in. `end` is what the report of a command says of its end when
  // it lands in another reply than the line's (`EndLine.said`), null for any other task.
  private readonly unfolded = new Map<
    string,
    { readonly reply: TurnRenderer; readonly end: EndLine | null }
  >();
  /**
   * The replies that rest while the session waits on a task of another reply (`stillOwed`):
   * they own no task, so `taskReplies` does not hold them, and `restingLast` still must find them.
   */
  private readonly resting = new Set<TurnRenderer>();
  // A task's notification arrived with no turn running and no report turn has started since:
  // the agent has a report to make (`whoseTurn`).
  private notificationWaits = false;
  // The task the agent said its next turn reports (`report_started`): that turn is no prompt's,
  // and it renders in the reply that started the task when that is the last thing in the thread,
  // whether or not the task's end came yet.
  private reportOf: string | null = null;
  private expiry: Task | null = null;
  // A report turn was given up on since the last turn started: a turn that comes may be that
  // report arriving late, and is not taken for a run.
  private reportGivenUp = false;

  constructor(place: Place, book: TaskBook, host: ReportHost) {
    this.place = place;
    this.book = book;
    this.host = host;
    this.settled.set();
  }

  /**
   * Whether a task can outlive its turn, the agent reporting it in a turn of its own
   * (`backgroundTasks`): without it no report is awaited and no task is stopped.
   */
  private get background(): boolean {
    return this.place.deps.agent.capabilities.backgroundTasks;
  }

  /**
   * A task ended less than INJECTED_TURN_WAIT ago and the notification that makes the agent
   * report it has not come yet.
   */
  get reporting(): boolean {
    const now = this.place.deps.clock.time();
    return [...this.unreported.values()].some((ended) => this.youngerThanWait(ended, now));
  }

  /**
   * Whether a task that ended at `ended` still waits for its notification at `now`: past
   * INJECTED_TURN_WAIT none is counted on.
   */
  private youngerThanWait(ended: number, now: number): boolean {
    return now - ended < INJECTED_TURN_WAIT;
  }

  /**
   * The owner's next prompt need not wait for a report's turn. A report can be `expected` all the
   * same (a move to a terminal whose ending line the chat was slow to take), so a reader that must
   * not miss one asks both.
   */
  get atRest(): boolean {
    return this.settled.isSet;
  }

  /** The wait for `atRest`: the event's own promise, so that no step comes before what follows. */
  untilRest(signal: AbortSignal): Promise<void> {
    return this.settled.wait(signal);
  }

  /**
   * A report turn is expected and has not started: for a task that ended while no turn ran, for
   * one that ended inside a turn that did not take its notification (`expectUnfoldedReports`), or
   * for a report that a prompt's turn put off (`settle`).
   */
  get expected(): boolean {
    return this.injectedExpected;
  }

  /** A report turn is still to come, or the line of an end is being written before it is expected. */
  get due(): boolean {
    return this.injectedExpected || this.reportDue || this.endsWriting > 0;
  }

  /** A report is expected, or the wait for one is under way: it may still render into a reply. */
  private get reportAhead(): boolean {
    return this.expected || !this.atRest;
  }

  /**
   * No report was given up on or is expected, the agent named no task and no end or event waits
   * for a reply, so a turn that starts with no prompt may be a scheduled run. Not the opposite of
   * `due`: it does not read `reportDue`, `endsWriting`, `unfolded` or `unreported`.
   */
  get nothingDue(): boolean {
    return (
      !this.reportGivenUp &&
      !this.injectedExpected &&
      this.reportOf === null &&
      this.ended.length === 0 &&
      this.opening === null &&
      this.held.length === 0 &&
      this.endedAhead.length === 0
    );
  }

  /** The agent named the task its next turn reports: that turn is no prompt's. */
  get reportNamed(): boolean {
    return this.reportOf !== null;
  }

  /** A task's notification came with no turn running, and no report turn has started since. */
  get noticeWaits(): boolean {
    return this.notificationWaits;
  }

  /** Whether `/stop` ended the task: no report of it is awaited. */
  isStopped(taskId: string): boolean {
    return this.stopped.has(taskId);
  }

  /** The ends told and not yet reported, those set aside for the turn that began first. */
  private endsTold(): Array<readonly [taskId: string, line: EndLine]> {
    return [...(this.opening ?? []), ...this.ended];
  }

  /** The replies whose tasks outlived their turn, each once. */
  replies(): ReadonlySet<TurnRenderer> {
    return new Set(this.taskReplies.values());
  }

  /** The replies tracked, then those of `unfolded`: one reply may come more than once. */
  private trackedAndUnfolded(): TurnRenderer[] {
    return [...this.taskReplies.values(), ...[...this.unfolded.values()].map(({ reply }) => reply)];
  }

  /** The reply that holds a task, or else one that still shows it. */
  private replyShowing(taskId: string): TurnRenderer | null {
    return this.taskReplies.get(taskId) ?? this.showing(taskId);
  }

  /** The reply a task's line is in, else the running turn's; null with neither. */
  private lineReply(taskId: string): TurnRenderer | null {
    return this.taskReplies.get(taskId) ?? this.host.activeRenderer() ?? null;
  }

  /** The tasks whose report is still to come or being written (`Origins` keeps their senders). */
  owedTasks(): string[] {
    const now = this.place.deps.clock.time();
    const unreported = [...this.unreported].filter(([, ended]) => this.youngerThanWait(ended, now));
    return [
      ...[...unreported, ...this.unfolded, ...this.endsTold(), ...this.endedAhead].map(
        ([id]) => id,
      ),
      ...this.held.flatMap((event) => ("taskId" in event ? [event.taskId] : [])),
      ...(this.reportOf === null ? [] : [this.reportOf]),
    ];
  }

  /** The timers of the wait, as they are now: a caller awaits them while the set empties. */
  timers(): readonly Task[] {
    const timers = [...this.expiring];
    return this.expiry === null ? timers : [this.expiry, ...timers];
  }

  /** The tasks a stop ends: none with an agent that runs none past its turn. */
  toStop(): string[] {
    return this.background ? this.runningTaskIds() : [];
  }

  /**
   * A reply still tracked that shows `taskId` though the task is not its to wait for: a
   * task that ended inside the turn that started it is tracked nowhere (`closeReply` records the
   * ones that outlive the turn), and its reply stays open only for another task of that turn.
   */
  private showing(taskId: string): TurnRenderer | null {
    for (const reply of this.taskReplies.values()) {
      if (reply.shows(taskId)) return reply;
    }
    return null;
  }

  /**
   * Keeps a failure for the next reply. The same failure again is kept as the one already held
   * (its words once, counted by the reply), and past `HOOK_HELD` the rest are dropped.
   */
  holdFailure(event: HookFailed): void {
    const failures = this.held.filter((held): held is HookFailed => held.type === "hook_failed");
    if (failures.length >= texts.HOOK_HELD) return;
    const same = failures.find(
      (held) =>
        held.hook === event.hook && held.callId === event.callId && held.text === event.text,
    );
    this.held.push(same ?? event);
  }

  /**
   * The reply that holds the root of the call this task event's task belongs to, when a call
   * inside another call started it. Null when no tracked reply can tell (a restart dropped
   * it): the task is then treated as any other, since a top-level task of a call no reply holds
   * looks the same.
   */
  private nestingReply(event: TaskEvent): TurnRenderer | null {
    const replies = new Set(this.replies());
    const running = this.host.activeRenderer();
    if (running !== undefined) replies.add(running);
    for (const reply of replies) if (reply.nests(event)) return reply;
    return null;
  }

  /** The tracked reply that holds the call `callId`, or null when none does. */
  originOf(callId: string): TurnRenderer | null {
    for (const reply of this.taskReplies.values()) if (reply.owns(callId)) return reply;
    return null;
  }

  /** The tasks that outlived their turn and still run, each with the reply that keeps its line. */
  private runningReplies(): Map<string, TurnRenderer> {
    return new Map(
      [...this.taskReplies].filter(([taskId, reply]) => reply.backgroundTasks.includes(taskId)),
    );
  }

  /** The tasks still running: those that `outlived` their turn, and the running turn's. */
  runningTaskIds(options: { readonly outlived?: boolean } = {}): string[] {
    const outlived = [...this.runningReplies().keys()];
    if (options.outlived) return outlived;
    // What runs in the background, as the terminal counts it: a command the turn is still
    // waiting for shows on its own line and is no shell left running.
    const current = this.host.activeRenderer()?.backgroundTasks ?? [];
    return [...new Set([...outlived, ...current])];
  }

  /**
   * `1 shell · 2 agents`, or empty when no task outlived its turn. `awaitedOnly` leaves out
   * the tasks a stop does not wait for (`TaskBook.mayHaveOrderedRestart`).
   */
  runningKindsOf(options: { readonly awaitedOnly?: boolean } = {}): string {
    const running = this.runningTaskIds({ outlived: true });
    return this.book.kindsOf(options.awaitedOnly ? this.book.awaited(running) : running);
  }

  private showRunning(): void {
    this.host.showThreadStatus(); // the activity line follows the same tasks (it never counts them)
    this.sendRunning(this.runningReplies());
  }

  /** Draw the list of what still runs, `running`, under the thread's last reply at rest. */
  private sendRunning(running: ReadonlyMap<string, TurnRenderer>): void {
    // With no member the list is not built.
    this.place.thread.showRunning?.(this.book.runningList(running));
  }

  /** The line of a task's end, titled as the reply that holds the task shows it when the task has no description. */
  private endLine(event: Extract<TaskEvent, { type: "task_ended" }>): EndLine {
    const { taskId } = event;
    return this.book.endedLine(
      event,
      () => this.taskReplies.get(taskId)?.taskTitle(taskId) ?? null,
    );
  }

  /**
   * The first half of a task's event: whose task it is, what is read of it before anything is
   * deleted, and the line of its end. No facts for a task of a call inside another call.
   */
  sayEnd(event: TaskEvent): SaidEnd {
    this.book.follow(event);
    const inner = this.nestingReply(event);
    if (inner !== null) {
      // A task of a call inside another call (a long command a subagent runs) is that call's
      // root's work: the agent reports it to the subagent, so no turn follows it. None of
      // what a task of the conversation sets up (its record, its end line, a wait for its
      // report, a held event) applies; the reply keeps the event off its cards.
      return { write: inner.feed(event), facts: null };
    }
    if (event.type === "task_started") {
      // A subagent that goes on keeps its id: a stop of the run before is not of this one.
      this.stopped.delete(event.taskId);
      this.book.start(event);
    }
    const stopped = this.stopped.has(event.taskId);
    const owned = this.book.owned(event.taskId);
    // A subagent that ends while its own background work runs is not done: neither of its end
    // events reaches its line, which stays running until its final end.
    const waiting = this.book.endsWaiting(event);
    const facts: TaskFacts = { stopped, waiting };
    if (
      event.type === "task_ended" &&
      this.endsBetweenTurns(event, stopped) &&
      !this.host.anyOwed() &&
      !owned &&
      this.background
    ) {
      const line = this.endLine(event);
      const origin = this.taskReplies.get(event.taskId);
      // The loop card draws no line (`LoopReply.task`), so a task of a scheduled run has none to close.
      const lined =
        !waiting &&
        origin?.inBackground(event.taskId) === true &&
        !origin.lineless(event.taskId) &&
        !(this.host.reply(origin) instanceof LoopReply);
      // The line of a command (or any task that is not an agent) says how it ended (`Done` or
      // `Failed`, with the time), so its end text would say it twice. The end stays in the list,
      // with no words: it names the reply the report goes into and tells a report turn from a
      // scheduled run. A report that lands in another reply than the line's has the words back
      // (`inReply`): the line is out of sight there. A task with no line to close (a quiet one, one a restart left running) and
      // one that was stopped, which its line does not say, keep the text.
      // A task whose record `TASKS_KEPT` dropped has no kind to tell an agent from a command by:
      // its end text stays.
      const lineSays = lined && this.book.lineSaysEnd(event);
      this.ended.push([
        event.taskId,
        lineSays && origin !== undefined ? saidByLine(line, origin) : line,
      ]);
    }
    if (event.type === "task_ended" && !stopped && !owned) {
      // A task in the background that ends while a turn runs. With no line to close, its end is
      // said where the conversation is, as the terminal prints `Agent "..." finished` among the
      // turn's calls (captured 2026-10-13 on Claude Code 2.1.296); one that ends with a message
      // of the owner's already waiting says it in that message's reply. A task with a line
      // closes it, and what an agent said back is the row where it ended, a card.
      const writing = this.host.activeRenderer() ?? null;
      const reply = this.lineReply(event.taskId);
      const lineless = reply?.lineless(event.taskId) === true;
      const lined = !lineless && reply?.inBackground(event.taskId) === true;
      // An agent a call waits for ends before its call's result: its line is the call's and,
      // closed, says neither the count of its calls nor its time, so the end line does.
      const waits = !lineless && reply?.waitedAgent(event.taskId) === true;
      if (reply !== null && (lineless || lined || waits)) {
        // The line of a command says its end, so the words come only with a report that lands in
        // another reply than the line's (`inReply`, #186).
        const says =
          !lineless && !waiting && this.book.lineSaysEnd(event)
            ? saidByLine(this.endLine(event), reply)
            : null;
        // No report turn follows an agent the call waited for: its end is said in its own turn.
        const folds =
          !waits &&
          writing !== null &&
          event.foldNamed &&
          this.place.deps.agent.capabilities.foldedNotifications;
        if (folds) this.unfolded.set(event.taskId, { reply, end: says });
        if (lineless || waiting) {
          if (writing !== null) {
            return { write: writeEndLines(writing, [this.endLine(event)]), facts };
          }
          if (this.host.anyOwed()) this.endedAhead.push([event.taskId, this.endLine(event)]);
        } else if (says !== null) {
          // Taken by the turn that runs, or reported by a turn to come (`notification_folded`,
          // `openingTarget`): a turn that does not fold the notification reports it here.
          if (writing !== null && !folds) {
            return { write: writeEndLines(writing, [inReply(says, writing)]), facts };
          }
          // No turn runs and a message of the owner's waits: its reply says the end.
          if (writing === null && this.host.anyOwed()) this.endedAhead.push([event.taskId, says]);
        } else {
          // An agent's end is a line of its own where the conversation is, whichever reply holds
          // the line that closes, with the agent's words as the card under it.
          const end = this.endLine(event);
          if (this.book.isAgent(event.taskId)) {
            if (writing !== null) return { write: writeEndLines(writing, [end]), facts };
            if (this.host.anyOwed()) this.endedAhead.push([event.taskId, end]);
          }
        }
      }
    }
    if (event.type === "task_ended" && stopped && !owned && this.book.isAgent(event.taskId)) {
      // An agent the owner's `/stop` stopped says its end too, where the conversation is: in the
      // reply still open, else in the answer to the stop, whichever of the notification and the
      // stopped turn's result comes first. No report turn follows it, so nothing else keeps it
      // (the line's own `Stopped` stays).
      const writing = this.host.activeRenderer() ?? null;
      const reply = this.lineReply(event.taskId);
      if (reply?.inBackground(event.taskId) === true || reply?.waitedAgent(event.taskId) === true) {
        const end = this.endLine(event);
        if (writing !== null) return { write: writeEndLines(writing, [end]), facts };
        this.stopEnds.push(end.text);
      }
    }
    return { write: null, facts };
  }

  /**
   * The second half: what is recorded and deleted of the task, and the reply that holds it, on
   * whose line alone the event then shows.
   */
  endTask(event: TaskEvent, { stopped, waiting }: TaskFacts): TurnRenderer | undefined {
    if (
      event.type === "task_updated" &&
      event.terminal &&
      this.background &&
      !this.unreported.has(event.taskId) &&
      !stopped
    ) {
      this.unreported.set(event.taskId, this.place.deps.clock.time());
      // The CLI can suppress the notification altogether (SDK TaskUpdatedMessage docstring);
      // nothing else rechecks this reply once the wait that holds it passes, so this
      // schedules that recheck itself.
      const taskId = event.taskId;
      const expiry: Task = new Task((waiting) => this.expireUnreported(taskId, waiting));
      this.expiring.add(expiry);
      expiry.settled().then(() => this.expiring.delete(expiry));
    }
    if (event.type === "task_ended") {
      if (this.endsBetweenTurns(event, stopped) && this.background) this.notificationWaits = true;
      this.unreported.delete(event.taskId);
      this.stopped.delete(event.taskId);
      this.book.ended(event, waiting);
    }
    return this.taskReplies.get(event.taskId);
  }

  /** The end of a task, not stopped, with no turn running. */
  private endsBetweenTurns(event: TaskEvent, stopped: boolean): boolean {
    return this.host.activeRenderer() === undefined && event.type === "task_ended" && !stopped;
  }

  /**
   * The reply that holds a task is about to be fed its event. A task that outlived its turn shows
   * only on its own line, wherever it started: an end between turns is written there before its
   * report is expected (`fedHolder`), and the report is `due` meanwhile. Answers what
   * `feedOver` takes.
   */
  feedBegins(event: TaskEvent, stopped: boolean): boolean {
    const ending = this.endsBetweenTurns(event, stopped);
    if (ending) this.endsWriting += 1;
    return ending;
  }

  /** The feed `feedBegins` was told of is over, however it ended. */
  feedOver(ending: boolean): void {
    if (ending) this.endsWriting -= 1;
  }

  /**
   * What follows the feed of the reply that holds a task: the report it awaits and the list of
   * what runs. True when that reply is to be closed. Called in the stretch the feed ends in.
   */
  fedHolder(event: TaskEvent, holder: TurnRenderer, stopped: boolean): boolean {
    // The report turn is expected before the chat is told that the task no longer runs, and
    // after `holder` is fed: a prompt sent during it carries the report.
    if (this.endsBetweenTurns(event, stopped)) this.notified();
    this.showRunning();
    // The task that just ended may have been the last thing keeping this reply's stream
    // open; `notified` above, if it fired, already re-armed the wait.
    const owed = this.stillOwed(holder) || this.reportAhead;
    // A task promoted out of a subagent's call sits here while its turn still runs: that
    // turn's own `closeReply` ends the reply, with the turn-end message, as `sweepClosedOut` also
    // leaves it to.
    const writing = this.host.activeRenderer() ?? null;
    return !owed && holder !== writing;
  }

  /** What follows the feed of a reply to an event of one of its calls. */
  fedCall(event: SessionEvent, origin: TurnRenderer): void {
    this.adoptPromoted(origin);
    if (event.type === "task_started") {
      this.taskReplies.set(event.taskId, origin);
      this.showRunning();
    }
  }

  /** What follows the feed of the running turn's reply. */
  fedTurn(event: SessionEvent, renderer: TurnRenderer): void {
    this.adoptPromoted(renderer);
    // A call's end can leave its task running in the background, which the list then counts.
    if (event.type === "call_ended" && renderer.backgroundTasks.length > 0) this.showRunning();
  }

  /** Redraws the list when the subagent whose step `event` changed shows on it. */
  followStep(event: SessionEvent): void {
    const taskId = this.book.step(event);
    if (taskId === null) return;
    const running = this.runningReplies();
    if (running.has(taskId)) this.sendRunning(running);
  }

  /**
   * Tasks that just outlived the nested call that started them are ordinary background tasks
   * from now on: recorded and counted as one that outlived its turn.
   */
  private adoptPromoted(renderer: TurnRenderer): void {
    const promoted = renderer.takePromoted();
    for (const started of promoted) {
      this.book.promoted(started);
      this.taskReplies.set(started.taskId, renderer);
    }
    if (promoted.length > 0) this.showRunning();
  }

  /**
   * Whether a turn's end is all there is of a turn the agent started and nothing waits to be
   * said with it: no step taken, no text, no task's end line with words (a command's, which its
   * line says, has none), no held task event, no notice.
   * The seam defines it (`turn_ended.steps`, `startedBy`); Claude Code gives a task's
   * notification such a turn once the task's report was handed back (measured 2026-10-10,
   * `subagent-handback.jsonl`). With an end line or a held event waiting, the turn is the
   * report that says them.
   */
  saidNothing(event: TurnEnded): boolean {
    return (
      event.startedBy === "agent" &&
      event.steps === 0 &&
      !event.finalText &&
      event.ending === "done" &&
      this.endsTold().every(([, line]) => line.text === "" && line.card === null) &&
      this.held.length === 0
    );
  }

  /** A stop begins: the end lines left for the answer to an earlier one are not its own. */
  stopBegins(): void {
    this.stopEnds = [];
  }

  /** Draw `taskId` as stopped in the reply that keeps its line, when there is one. */
  drawCut(taskId: string): void {
    this.lineReply(taskId)?.cutTask(taskId);
  }

  /** `/stop` ends `taskId`: it counts as stopped, no report of it is awaited, its line is cut. (sync) */
  cutTask(taskId: string): void {
    this.awaitNoReport(taskId);
    this.drawCut(taskId);
  }

  /** The owner stopped the thread: the tasks whose report is due count as stopped, and none is awaited. */
  dropReports(): void {
    for (const taskId of this.unreported.keys()) this.awaitNoReport(taskId);
  }

  private awaitNoReport(taskId: string): void {
    this.stopped.add(taskId);
    this.unreported.delete(taskId);
  }

  /**
   * A stop is about to close the agent's process: what is told of these tasks from here on is told
   * of stopped ones.
   */
  markStopped(taskIds: readonly string[]): void {
    for (const taskId of taskIds) this.stopped.add(taskId);
  }

  /**
   * The running turn and the process are given up: no report is expected or put off, no
   * notification waits, and none is waited for of the tasks that ended inside the turn
   * (`unfolded`). The ends already told stay until `stopTaskReplies`. `expiry` runs on, and finds
   * nothing expected.
   */
  forgetWait(): void {
    this.injectedExpected = false;
    this.reportDue = false;
    this.notificationWaits = false;
    this.unfolded.clear();
  }

  /**
   * The agent's process was closed by a stop: what a report, or a task's notification still on its
   * way, would have ended ends now, as when none comes. The timers of the tasks are cancelled; the
   * wait's own (`expiry`) only when a report was expected, and with none one already inside
   * `reportNotComing` may still run. A resumed process's word on such a task is not shown, as for
   * a stopped one. Answers the promise of `reportNotComing` when a report was expected, and null
   * with none: the caller then sweeps.
   */
  giveUp(): Promise<void> | null {
    this.dropReports();
    for (const expiry of this.expiring) expiry.cancel();
    this.notificationWaits = false;
    if (!this.expected) return null;
    this.expiry?.cancel();
    // The end these draw is the owner's `/stop`: he is not told of it.
    return this.reportNotComing(undefined, { byOwner: true });
  }

  /** The end lines of the agents `stop()` ended that no reply was open to say, once: the answer to the stop says them. */
  takeStopEnds(): string[] {
    const ends = this.stopEnds;
    this.stopEnds = [];
    return ends;
  }

  /**
   * No report is waited for of the tasks that ended inside a turn: the turn did not end well, or
   * the reports of all of them open now, or are given up on (`openingTarget`, which
   * `reportNotComing` calls too when none comes).
   */
  dropUnfolded(): void {
    this.unfolded.clear();
  }

  /**
   * Close the reply of `renderer`, tracked for the tasks still running in it. It ends at once
   * unless a task or a report is still owed to it (`stillOwed`): it then rests with no turn-end
   * message. `force` ends it whatever it is owed: a stop, an error or a restart never waits.
   */
  async closeReply(
    renderer: TurnRenderer,
    options: { readonly force?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<void> {
    for (const taskId of renderer.runningTasks) this.taskReplies.set(taskId, renderer);
    // Forgetting one whose reply has not ended yet would strand it exactly as a joint report
    // turn can: `stillOwed`, and the sweep that acts on it, both read this map.
    const ended = [...this.taskReplies]
      .filter(([taskId, reply]) => !reply.runningTasks.includes(taskId) && reply.closedOut)
      .map(([taskId]) => taskId);
    const kept = this.place.deps.taskRepliesKept ?? TASK_REPLIES_KEPT;
    for (const taskId of ended.slice(0, Math.max(0, this.taskReplies.size - kept))) {
      this.taskReplies.delete(taskId);
    }
    // Before the close, so the reply's last write already carries the list.
    this.showRunning();
    await renderer.close(options.signal);
    if (options.force || !this.stillOwed(renderer)) {
      this.host.trackLanding(await renderer.closeOut(options.signal), this.host.reply(renderer));
    } else {
      // Still owed a report: the reply rests, its stream stopped with no turn-end message, so that the
      // list of what still runs shows under it.
      this.host.reply(renderer).rest();
      this.resting.add(renderer);
    }
  }

  /**
   * The agent's process is going away with its tasks: no reply keeps showing one, and none is
   * left waiting on an end that will now never come. Each ends at once, with whatever turn-end message
   * its own turn already decided.
   */
  async stopTaskReplies(): Promise<void> {
    this.book.clear();
    const renderers = this.replies();
    this.taskReplies.clear();
    this.resting.clear();
    this.ended = [];
    this.opening = null;
    this.endedAhead = [];
    this.unreported.clear();
    this.notificationWaits = false;
    this.unfolded.clear();
    this.stopped.clear();
    for (const renderer of renderers) {
      await renderer.stopRunning().catch(() => {});
    }
    // Before closeOut: the list must already read empty, or the reply that holds it would end
    // with a stale card.
    this.showRunning();
    for (const renderer of renderers) {
      try {
        this.host.trackLanding(await renderer.closeOut(), this.host.reply(renderer));
      } catch {
        // the others still end
      }
    }
    // The cards `stopRunning` just ended, and the list above, only debounce: a caller closing
    // everything down cannot wait a whole debounce for them.
    for (const renderer of renderers) {
      await this.host
        .reply(renderer)
        .settle()
        .catch(() => {});
    }
  }

  /**
   * Whether one of `renderer`'s own tasks still keeps its reply's stream open: one still runs,
   * or ended with its end line still to be said, or ended less than INJECTED_TURN_WAIT ago with
   * no notification yet (its report, if any, not in yet). The CLI can suppress the notification altogether (SDK TaskUpdatedMessage
   * docstring), so past that wait this stops counting it: `expireUnreported` rechecks then,
   * since nothing else would.
   */
  private stillOwed(renderer: TurnRenderer): boolean {
    if (this.owesItself(renderer)) return true;
    // The thread's last reply also waits while a reply above it does: that reply is no longer
    // last, so its report renders here (`restingLast`), and closing this one out now would
    // leave the report a reply of its own. The expiry (`expireUnreported`) and the sweep end
    // such a wait when no report comes.
    if (!this.host.reply(renderer).last) return false;
    for (const other of new Set(this.trackedAndUnfolded())) {
      if (other !== renderer && !other.closedOut && this.owesItself(other)) return true;
    }
    return false;
  }

  /** Whether one of `renderer`'s own tasks keeps it open (`stillOwed` says which). */
  private owesItself(renderer: TurnRenderer): boolean {
    if (renderer.runningTasks.length > 0) return true;
    // An end line not yet said belongs to a turn to come, or to the wait for one: the reply
    // that started its task stays open to take it.
    for (const [taskId] of this.endsTold()) {
      if (this.taskReplies.get(taskId) === renderer) return true;
    }
    // A task that ended inside a turn without that turn taking its notification: the report
    // turn is due and renders into this reply.
    for (const { reply } of this.unfolded.values()) if (reply === renderer) return true;
    const now = this.place.deps.clock.time();
    for (const [taskId, ended] of this.unreported) {
      if (this.youngerThanWait(ended, now) && this.taskReplies.get(taskId) === renderer) {
        return true;
      }
    }
    return false;
  }

  /**
   * A report turn renders into one reply only (the first of the tasks it covers that is the
   * last thing in the thread, `openingTarget`) when several end together, so every other reply
   * whose own tasks also finished is checked here instead, since nothing else rechecks it once
   * the wait that deferred it lifts. `options.unreported` says that no report followed (the
   * notification never came): a reply closed out then with a message of the owner's or of another
   * reply below it is logged. Only while nothing is still expected or running session-wide:
   * `closeReply` already handles the renderer whose own turn or report just ended, and a
   * currently active one is skipped outright, whatever it reads: its own turn has not closed it
   * yet, so nothing here is its call to make.
   */
  async sweepClosedOut(
    signal?: AbortSignal,
    options: { readonly unreported?: boolean } = {},
  ): Promise<void> {
    const active = this.host.activeRenderer() ?? null;
    for (const renderer of this.replies()) {
      if (this.reportAhead) {
        return; // a notification arrived meanwhile: its report may render into this reply
      }
      if (renderer !== active && !this.stillOwed(renderer)) {
        const reply = this.host.reply(renderer);
        // Read before the close: closing it out changes what the thread shows below it.
        if (
          options.unreported &&
          !renderer.closedOut &&
          !this.endedUnreported.has(renderer) &&
          !reply.last
        ) {
          this.endedUnreported.add(renderer);
          logger.info(`a reply ended with no report under it in ${this.place.where}`);
        }
        this.host.trackLanding(await renderer.closeOut(signal), reply);
      }
    }
  }

  /**
   * Give up waiting on a task's notification after INJECTED_TURN_WAIT (the CLI can suppress
   * it) and sweep for whatever that frees.
   */
  private async expireUnreported(taskId: string, signal: AbortSignal): Promise<void> {
    await this.place.deps.clock.sleep(INJECTED_TURN_WAIT, signal);
    this.unreported.delete(taskId);
    this.book.expired(taskId);
    await this.sweepClosedOut(signal, { unreported: true });
    await this.host.reactDoneIfIdle(signal);
  }

  /**
   * With no prompt of the owner's left to say them, the end lines kept for a dropped message are
   * taken out of `endedAhead`: those whose task has a reply to write into (by an edit that
   * notifies nobody) grouped by reply, and the others, whose reply is gone or closed out, for the
   * note of the drop. Both empty while a prompt still waits: its reply says the lines.
   */
  partitionEndedAhead(): [Map<TurnRenderer, EndLine[]>, EndLine[]] {
    const inPlace = new Map<TurnRenderer, EndLine[]>();
    const stranded: EndLine[] = [];
    if (this.host.promptOwed({ certain: true }) || this.endedAhead.length === 0)
      return [inPlace, stranded];
    const ahead = this.endedAhead;
    this.endedAhead = [];
    for (const [taskId, line] of ahead) {
      const reply = this.replyShowing(taskId);
      if (reply === null || reply.closedOut) stranded.push(line);
      else inPlace.set(reply, [...(inPlace.get(reply) ?? []), line]);
    }
    return [inPlace, stranded];
  }

  /** Write `lines` into their replies, then end the ones that rest, as `reportNotComing` does. */
  async writeInPlace(
    inPlace: ReadonlyMap<TurnRenderer, readonly EndLine[]>,
    signal?: AbortSignal,
  ): Promise<void> {
    if (inPlace.size === 0) return;
    for (const [reply, lines] of inPlace) {
      try {
        await writeEndLines(reply, lines);
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        logger.warning(`could not write an end line in ${this.place.where}: ${errorName(error)}`);
      }
    }
    await this.sweepClosedOut(live(signal), { unreported: true });
  }

  /**
   * The running turn took the notification of `taskId`: its words report the end, in the reply
   * it renders into. The promise of the write that puts back what a command's line said, or null
   * with nothing to write.
   */
  folded(taskId: string): Promise<void> | null {
    const folded = this.unfolded.get(taskId);
    this.unfolded.delete(taskId);
    const writing = this.host.activeRenderer() ?? null;
    if (folded?.end && writing !== null) {
      return writeEndLines(writing, [inReply(folded.end, writing)]);
    }
    return null;
  }

  /**
   * The agent said its next turn reports `taskId`. It says so with no turn running, right before
   * that turn: inside a running turn it names no turn to come.
   */
  nameReport(taskId: string): void {
    if (this.host.activeRenderer() === undefined) this.reportOf = taskId;
  }

  /**
   * A turn of the agent's own begins: the ends told so far are the ones it reports. Not with a
   * prompt owed, whose turn takes them (`openPrompt`), nor with ends already set aside.
   */
  turnAnnounced(): void {
    if (!this.host.anyOwed() && this.opening === null && this.ended.length > 0) {
      this.opening = this.ended;
      this.ended = [];
    }
  }

  /**
   * A task's event with no turn running, kept for the next reply; not with an agent whose tasks do
   * not outlive their turn. The end of one not stopped makes its report expected, before the
   * thread's status is shown: no line of the task's says it, so the wait is what changed.
   */
  holdTask(event: TaskEvent, stopped: boolean): void {
    if (!this.background) return;
    this.held.push(event);
    if (this.endsBetweenTurns(event, stopped)) {
      this.notified();
      this.host.showThreadStatus();
    }
  }

  /**
   * The turn that starts is a prompt's, taken while a report may be expected: that report is
   * awaited again once the turn ends (`takeReportDue`). Read before `turnStarts` lowers it.
   */
  promptFirst(): void {
    this.reportDue = this.expected;
  }

  /**
   * A turn starts: no report is given up on since, and none is expected any more. `blocks` for a
   * turn the owner's next prompt waits for: one with no prompt, of an agent that takes none into a
   * running turn. The timer of the wait is cancelled and stays in its field.
   */
  turnStarts(blocks: boolean): void {
    this.reportGivenUp = false;
    if (blocks) this.settled.clear();
    this.injectedExpected = false;
    this.expiry?.cancel();
  }

  /** A report's turn opens: no notification waits any more. Answers what opens it, and where. */
  openReport(): ReturnType<ReportWait["openingTarget"]> {
    this.notificationWaits = false;
    return this.openingTarget();
  }

  /**
   * The turn of a prompt opens: what the agent named is not the next turn. The agent takes into
   * this turn the notifications of the ends told and not reported, and the terminal prints their
   * lines before its answer: they are written as it opens (`writeAhead`).
   */
  openPrompt(): void {
    this.reportOf = null;
    const unsaid = this.endsTold();
    this.opening = null;
    this.ended = [];
    this.endedAhead.unshift(...unsaid);
  }

  /**
   * Write into `renderer`, the turn that begins, the end lines kept for it. Those of commands sit
   * in other replies, so the words their lines said there come back (`inReply`, #186). Not
   * `async`: it answers the promise of the write itself, with no wait added.
   */
  writeAhead(renderer: TurnRenderer): Promise<void> {
    const ahead = this.endedAhead;
    this.endedAhead = [];
    return writeEndLines(
      renderer,
      ahead.map(([, line]) => inReply(line, renderer)),
    );
  }

  /** The task events and hook failures kept for the next reply, once. */
  takeHeldEvents(): (TaskEvent | HookFailed)[] {
    const held = this.held;
    this.held = [];
    return held;
  }

  /** Whether a report was put off when the prompt's turn that ends started (`promptFirst`), once. */
  takeReportDue(): boolean {
    const due = this.reportDue;
    this.reportDue = false;
    return due;
  }

  /** The owner's next prompt need not wait any more. A report expected stays expected. */
  rest(): void {
    this.settled.set();
  }

  /** Not while another report is awaited: `set` wakes its waiters even if it is cleared next. */
  private restUnlessExpected(): void {
    if (!this.expected) this.rest();
  }

  /**
   * The turn is over. An end told after it had begun is reported in a turn to come, which nothing
   * waits for yet, since the turn's start cancelled the wait.
   */
  turnOver(): void {
    if (this.ended.length > 0) this.notified();
  }

  /**
   * The ends the turn that begins reports: those set aside when it began, when it began with any.
   * Not `endsTold`, which adds those told since.
   */
  private endsOfTurn(): Array<readonly [taskId: string, line: EndLine]> {
    return this.opening ?? this.ended;
  }

  /**
   * What opens a report of the agent's own turn (the end of each task it reports), and the
   * reply of the first of those tasks (then of the task the agent named) that is still tracked,
   * not ended and the last thing in the thread: the report renders there. When none is (a
   * restart or an idle close dropped it, it already ended because a notification later than
   * INJECTED_TURN_WAIT let `expireUnreported` end it first, or something sits below it), the
   * report renders into the thread's last reply if it is at rest (`restingLast`). Null when that
   * fails too: the report then gets a reply of its own at the bottom, rather than an edit of a
   * reply that ended and will not notify again or one the owner has scrolled past. The text is null when
   * no end line opens the report: the SDK says nothing of what woke a turn with none (a
   * Monitor's event), and a report the agent named the task of needs none.
   */
  private openingTarget(): readonly [
    ends: readonly EndLine[],
    target: TurnRenderer | null,
    aside: boolean,
  ] {
    // A task that ended since this turn began waits for the turn that reports it.
    const lines = this.endsOfTurn();
    if (this.opening === null) this.ended = [];
    this.opening = null;
    // The task the agent named for this turn, when no end line names one: a subagent's
    // hand-back can come before its task's end, or after an end that came inside a turn.
    const reported = this.reportOf;
    this.reportOf = null;
    // The report belongs at the bottom of the thread: only a reply that is still the last thing
    // in it takes the report in; one with a message of the owner's or of another reply below
    // it would hide the report above them. So does a run's loop card, for the report of a task
    // the run started: that report is the run's answer, rewritten on the card with no push (#49).
    const candidates = [
      ...lines.map(([taskId]) => taskId),
      ...this.unfolded.keys(),
      ...(reported === null ? [] : [reported]),
    ];
    let target: TurnRenderer | null = null;
    for (const taskId of candidates) {
      const reply = this.unfolded.get(taskId)?.reply ?? this.replyShowing(taskId);
      if (reply === null || reply.closedOut) continue;
      const shown = this.host.reply(reply);
      if (shown instanceof LoopReply ? shown.newest : shown.last) {
        target = reply;
        break;
      }
    }
    // None of those replies qualifies (or the turn names no task, a Monitor's event): the
    // report goes where the owner is looking, into the last reply when it is at rest.
    target ??= this.restingLast();
    // The tasks that ended inside a turn are reported now, or given up on.
    // The end a command's line says, of a task that ended inside a turn that did not take its
    // notification: the words only when the report lands in another reply than the line's.
    const ended = [...this.unfolded.values()].flatMap(({ end }) =>
      end ? [inReply(end, target)] : [],
    );
    this.dropUnfolded();
    const ends = [
      ...lines.map(([, line]) => inReply(line, target)),
      ...ended.filter(({ text }) => text !== ""),
    ];
    // End lines are lines about the work.
    return [ends, target, ends.length > 0];
  }

  /**
   * The thread's last reply when it is at rest: its turn ended, it still owes a task or a
   * report (tracked, not ended) and nothing sits below it. A report no reply of its own tasks
   * can take renders there, as the terminal prints everything in order, instead of opening a
   * message and a push of its own. Null when the last thing in the thread is a message of the
   * owner's or a reply that has ended.
   */
  private restingLast(): TurnRenderer | null {
    for (const reply of this.resting) if (reply.closedOut) this.resting.delete(reply);
    const tracked = new Set([...this.trackedAndUnfolded(), ...this.resting]);
    for (const reply of tracked) {
      if (!reply.closedOut && this.host.reply(reply).last) return reply;
    }
    return null;
  }

  /**
   * The turn the agent started and that did nothing has ended: no reply is opened for it, and
   * what waited on a report turn stops waiting, as at the end of one (`startTurn`, `settle`).
   */
  async nothingReported(signal?: AbortSignal): Promise<void> {
    // It settles the ends it was opened for, and only when it names none the oldest of those a
    // turn left unreported: the others still have their report to come, and the wait for it
    // starts again.
    const named = this.endsTold().map(([taskId]) => taskId);
    if (this.reportOf !== null) named.push(this.reportOf);
    const [oldest] = this.unfolded.keys();
    for (const taskId of named.length > 0 || oldest === undefined ? named : [oldest]) {
      this.unfolded.delete(taskId);
    }
    this.reportOf = null;
    this.injectedExpected = false;
    this.expiry?.cancel();
    this.expiry = null;
    this.notificationWaits = false;
    // What it reported had no words (`saidNothing`): a command's end its line says.
    this.opening = null;
    this.ended = [];
    this.expectUnfoldedReports();
    this.restUnlessExpected();
    this.host.showThreadStatus();
    // A reply that waited only for this report has nothing more coming.
    await this.sweepClosedOut(live(signal));
    await this.host.reactDoneIfIdle(signal);
  }

  /**
   * A task ended while no turn runs. The agent starts a turn to report it, unless an owner
   * prompt already sits in its queue: that turn comes first and carries the report (measured
   * 2026-09-24, Claude Code 2.1.280), and no turn of its own follows.
   */
  private notified(): void {
    if (this.background && !this.host.anyOwed()) this.expectInjectedTurn();
  }

  /** A report turn is expected: the owner's next prompt waits for it, or for its wait to run out. */
  expectInjectedTurn(): void {
    this.injectedExpected = true;
    this.settled.clear();
    if (this.expiry === null || this.expiry.done) this.armExpiry();
  }

  /** A new timer of the wait, which gives the report up when no turn came (`expireInjectedTurn`). */
  private armExpiry(): void {
    this.expiry = new Task((signal) => this.expireInjectedTurn(signal));
  }

  private async expireInjectedTurn(signal: AbortSignal): Promise<void> {
    await this.place.deps.clock.sleep(INJECTED_TURN_WAIT, signal);
    if (!this.expected || this.host.activeRenderer() !== undefined) return;
    logger.warning(`no turn followed a task notification in ${this.place.where}`);
    await this.reportNotComing(signal);
  }

  /**
   * The report turn a task notification made the session expect will not come: say the end
   * lines it would have carried where they belong, and end the replies that waited on it.
   */
  private async reportNotComing(
    signal?: AbortSignal,
    change: Omit<StatusChange, "signal"> = {},
  ): Promise<void> {
    this.injectedExpected = false;
    this.reportGivenUp = true;
    const held = this.takeHeldEvents();
    // An end line waits to be said: of a task with no card (a command or an agent in the
    // background), nothing else in the reply says that it ended.
    const pending = this.endsOfTurn();
    const unsaid = pending.map(([, line]) => line);
    const said = unsaid.length > 0;
    // The reply that holds the first of those tasks, whatever sits below it.
    const [first] = pending;
    const holder = first === undefined ? null : this.replyShowing(first[0]);
    const [ends, target, aside] = this.openingTarget();
    try {
      if (held.length > 0) {
        const renderer = target ?? this.host.newRenderer(this.host.newReply());
        await this.standalone(held, ends, aside, renderer, signal);
      } else if (said && target !== null && ends.length > 0) {
        // Into the reply that started the task, which the sweep below then ends. A reply that
        // is no longer the last thing in the thread gets no line: none is posted for it.
        await writeEndLines(target, ends);
      } else if (said && this.host.promptOwed({ certain: true })) {
        // A message of the owner's waits below that reply: its own reply says the line.
        this.endedAhead.push(...pending);
      } else if (said && holder !== null && !holder.closedOut) {
        // Something sits below that reply and nothing is coming: the line is written where the
        // task started, by an edit that notifies nobody, as its card ended in place before.
        await writeEndLines(holder, unsaid);
      }
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      logger.warning(
        `could not post a background update in ${this.place.where}: ${errorName(error)}`,
      );
    } finally {
      // A notification that arrived while this wrote is expected on a wait of its own, armed
      // below: `expectInjectedTurn` found this task still running and started none, and it
      // cleared `settled`, which stays so. (`startTurn` cancelling this task leaves
      // `injectedExpected` false.)
      this.restUnlessExpected();
      try {
        // Catches `target` (nothing more coming for it either, when `held` was empty) and any
        // other reply a joint report turn left stranded, since a report only ever renders into
        // one reply, the first of the tasks it covers that is the last thing in the thread.
        // A standalone update was posted for `held`: something sits under the replies it left.
        await this.sweepClosedOut(live(signal), { unreported: held.length === 0 });
        await this.host.reactDoneIfIdle(live(signal), change);
      } finally {
        // (sync) Whatever the sweep did: a notification that arrived during its own writes is
        // waiting on a timer this task alone can arm, since nothing awaits between here and its
        // end. None once the session is closed: `close` has cancelled this task and a timer
        // made now would outlive `cancelTasks`.
        if (this.expected && !this.host.closedFlag()) this.armExpiry();
        // Runs outside `read`'s loop (its own INJECTED_TURN_WAIT timer), so nothing else
        // re-checks idleness for this transition: it may need to arm the timer itself.
        this.host.idleTimerCheck();
      }
    }
  }

  /**
   * The turn the CLI never started to report an ended task, on its own reply (usually the one
   * that started the task, `renderer`; `expireInjectedTurn` resolves it).
   */
  private async standalone(
    events: readonly (TaskEvent | HookFailed)[],
    ends: readonly EndLine[],
    aside: boolean,
    renderer: TurnRenderer,
    signal?: AbortSignal,
  ): Promise<void> {
    this.host.worksIn(this.host.reply(renderer));
    await writeEnds(renderer, ends, (text) => renderer.feedOpening(text, aside));
    for (const event of events) await renderer.feed(event);
    await this.closeReply(renderer, { signal });
  }

  /**
   * A turn ended with a task that ended inside it and whose notification it did not take
   * (`unfolded`): the agent opens a turn of its own to report it, as for a task that ends between
   * turns, and the wait for that turn is the same one (`expectInjectedTurn`).
   */
  expectUnfoldedReports(): void {
    if (this.unfolded.size === 0) return;
    // Tracked as a reply a task outlived its turn in: the sweep that closes it out, if no report
    // turn comes, reads this map.
    for (const [taskId, { reply }] of this.unfolded) this.taskReplies.set(taskId, reply);
    this.notificationWaits = true;
    this.notified();
  }
}
