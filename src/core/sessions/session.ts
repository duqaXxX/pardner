/**
 * One agent session per chat thread: its agent process, its queue of turns, and the reader that
 * turns the agent's events into replies.
 *
 * The session knows neither library. It starts its agent through the agent seam
 * (`AgentBackend.start`) and reads `SessionEvent`s; it writes its thread through the chat seam
 * (`ThreadChat`). What it keeps in `state.json` for crash repair it writes itself through
 * `StateStore`: the root's status when it asks for one, a request once the chat has named its
 * message, and a reply's open message when the reply says it changed.
 *
 * How waits and cancels are made. One convention, used everywhere in this folder:
 *
 * 1. Concurrent work is a `Task` (`tasks.ts`): the worker that sends one prompt at a time, the
 *    reader that follows the agent's events, and the timers (`expireInjectedTurn`,
 *    `expireUnreported`, `closeWhenIdle`). A `Task` starts on the next turn of the event loop,
 *    never inside the call that made it, and the waiters of an `Event` wake on the next turn
 *    too: the code that made them ready reaches a real wait first, and this class sets state
 *    right after creating a task and right after releasing a turn (`Turn.done` is set before
 *    the turn stops being the active one). `cancel()` aborts the task's `AbortSignal` with
 *    `Cancelled`.
 * 2. Every wait a cancel could interrupt takes that signal: `Event.wait`, `Mutex.acquire`,
 *    `Queue.get`, `Clock.sleep` (every pause goes through the injected clock), the wait for
 *    the agent's next event, and, through `cancellable`, the wait for a call that cannot be
 *    cut. The wait then rejects with `Cancelled`, which unwinds through the same `try` and
 *    `finally` blocks as any error. A catch-all rethrows `Cancelled` first.
 * 3. A call that has begun is never cut: a write to the chat (the rule of the chat's sink), the
 *    agent's start, a git call. The signal only releases whoever waited for it. Where the
 *    result of such a call would be lost, an explicit cleanup picks it up: a session whose
 *    start was given up is closed when the start returns (`connect`).
 * 4. An aborted signal stays aborted, so a wait in a `finally` that ran after the cancel would
 *    be interrupted at once. A `finally` therefore hands on `live(signal)`, which is no signal
 *    at all once it has aborted.
 * 5. What a cancelled task leaves to clean up is explicit state plus an explicit call: the
 *    request handlers of a closing session are resolved by `Approvals.denyAll` and awaited
 *    (`OwnerRequests.settleRequests`).
 * 6. Where nothing may happen between a check and an act, the stretch is synchronous and
 *    marked `(sync)` with the reason. JavaScript yields at every `await`, also on a call that
 *    never waits: so around a call that only looks asynchronous (making a reply, showing the
 *    running list) there is no `await` at all, and a turn is made the active one before its
 *    first write.
 * 7. The root's status is asked for at once and not awaited (`react`): the chat makes the
 *    changes in the order they were asked.
 *
 * Its parts, each in a file of its own; a part that is a class alone changes its state:
 * `end-lines.ts`, what a task's end says and how a reply writes it; `meter.ts`, the model,
 * effort, context and usage limits the session runs with, and the turn-end message's values;
 * `prompt-queue.ts`, one prompt's life, from the queue to its turn; `restart-marks.ts`, what a stop keeps of the thread's work for the next start;
 * `owner-requests.ts`, the approvals, questions and plans put to the owner; `task-book.ts`, the
 * tasks and agents of the session; `report-wait.ts`, the wait for a background task's report;
 * `permission-modes.ts`, bypass and plan; `place.ts`, the values that never change, which the
 * parts share.
 */
import type {
  AgentSession,
  AgentState,
  ClosedReport,
  CommandInfo,
  DaemonActions,
  ForeignTurn,
  ForeignTurns,
  LoadedContext,
  ModelInfo,
  PermissionAnswer,
  PermissionMode,
  PromptContent,
  QuestionAnswer,
  Repository,
  SavedMessage,
  ScheduledJob,
  SessionEvent,
  ShellMode,
  ShellRun,
} from "../../agent/seam.ts";
import { ResumeRefused } from "../../agent/seam.ts";
import type {
  Activity,
  MessageId,
  Reply,
  RootStatus,
  SessionStatus,
  ThreadChat,
  ThreadRef,
  ThreadSettings,
  TurnEndFields,
} from "../../chat/seam.ts";
import { blank, strip } from "../../text.ts";
import { errorName } from "../../values.ts";
import { commandWord, settingWord } from "../commands.ts";
import type { Pending } from "../hold.ts";
import { versionedName } from "../models.ts";
import { resolvePath } from "../paths.ts";
import { LoopReply } from "../reply/loop-card.ts";
import { Previews } from "../reply/previews.ts";
import { type TaskEvent, type TurnEnded, TurnRenderer } from "../reply/renderer.ts";
import { type Choice, DEFAULT, DEFAULT_CHOICE, type StartChoice, withModes } from "../setup.ts";
import { printedBy, runShell, shellHead } from "../shell.ts";
import type { RestartMark } from "../state.ts";
import { endsWork } from "../status.ts";
import * as texts from "../texts.ts";
import { formatStatusFields } from "../turn-end.ts";
import type { WorkRecorder } from "../work/recorder.ts";
import type { AgentRuns } from "./agent-runs.ts";
import {
  IDLE_CLOSE_SECONDS,
  INJECTED_TURN_WAIT,
  LOOPS_BELIEVED_SECONDS,
  PROCESS_EXITED,
  STOP_TAIL_WAIT,
  TASK_EVENTS,
  TURN_EVENTS,
} from "./constants.ts";
import type { SessionDeps } from "./deps.ts";
import { checkDirectory, terminalLine, trustedBy, untrustedNotice } from "./directory.ts";
import { type EndLine, writeEnds } from "./end-lines.ts";
import {
  DirectoryUnavailable,
  DirectoryUntrusted,
  SessionClosed,
  SessionGone,
  StartsBlocked,
} from "./errors.ts";
import { cadenceOf, promptOf } from "./loops.ts";
import { SessionMeter } from "./meter.ts";
import { type Origins, originsOf } from "./origins.ts";
import { OwnerRequests } from "./owner-requests.ts";
import {
  type Asked,
  type AskOptions,
  type Chosen,
  type ModeValues,
  PermissionModes,
} from "./permission-modes.ts";
import { logger, type Place, type StatusChange } from "./place.ts";
import { PromptQueue } from "./prompt-queue.ts";
import { quoted } from "./quote.ts";
import { NO_TASK, ReportWait } from "./report-wait.ts";
import { type RestartHeld, RestartMarks } from "./restart-marks.ts";
import { type RunningStep, RunningSteps } from "./running-step.ts";
import { shareFile } from "./share.ts";
import { TaskBook } from "./task-book.ts";
import { Cancelled, cancellable, Event, live, Mutex, Task } from "./tasks.ts";
import { ThreadTitle } from "./title.ts";
import { type ActiveTurn, notSent, owners, Turn, takenNote } from "./turn.ts";

/** What an agent reported it could not save as a client closed. */
type Unsaved = NonNullable<ClosedReport["unsaved"]>;

/**
 * What the events of the session and of its agent leave of one: "over" ends it, "on" sends it to
 * the task's halves and the turn, a Promise is the call it ends with.
 */
type StateEnd = "over" | "on" | Promise<unknown>;

/** How `startTurn` is to open the turn an event begins. */
interface Opening {
  readonly worded: boolean;
  readonly run: boolean;
  readonly cutShaped: boolean;
}

function isTaskEvent(event: SessionEvent): event is TaskEvent {
  return TASK_EVENTS.has(event.type);
}

/**
 * The call an event belongs to: the one a subagent's event runs under, or the one that started
 * a task. Either leads to the reply holding that call when a background subagent works on after
 * its turn.
 */
function callOf(event: SessionEvent): string | null {
  if (event.type === "hook_failed") return event.callId;
  if ("parentCallId" in event) return event.parentCallId;
  if ("callId" in event && isTaskEvent(event)) return event.callId;
  return null;
}

export class ThreadSession {
  readonly channelId: string;
  readonly threadId: string;
  readonly directory: string;
  // Resolved once here, not by `SessionManager.workingIn` on every live session for every
  // message (`directory` never changes after this object is built: a rebind only takes effect
  // for a thread not open yet).
  private readonly resolved: string;
  private readonly deps: SessionDeps;
  // The session's title on the root, asked for at each turn's end and, until it is settled, at each message's.
  private readonly title: ThreadTitle;
  // One status on the session's root message, which `threadId` always is, and the line under
  // the thread's last message: both are the chat's to draw.
  private readonly thread: ThreadChat;
  // Set by `stop()` while it denies pending approvals, and by `read` while it settles the
  // requests of a lost process, so `OwnerRequests.askOwner`'s own finally does not race its
  // closing ✅ (or the ❌) back to working; `finish` and `abandon` clear it, once that turn's own
  // tail ends, whichever way.
  private interrupting = false;
  /** Set once the turn `stop()` interrupted has closed its reply (`stopLanded`). */
  private stopTail: Event | null = null;
  /** Stops the owner's shell command while it runs (`/stop`); null when none runs. */
  private shellStop: AbortController | null = null;
  // True from an ❌ (`setStatus`) until new work starts (`submit`, `startTurn`), so a standing ❌ is
  // never mistaken for idle-and-done. What the chat shows cannot serve this alone: it only
  // changes once the chat has answered, which a quick turn can easily outrun.
  private errorStanding = false;
  // The reply the session's latest work wrote into (a turn, a report, a standalone update), while
  // the turn-end message of its end is owed: cleared only once the chat says the turn-end message landed under it.
  // A prompt that could not start wrote no work, and is never named here.
  private turnEndOwedTo: Reply | null = null;
  // When the work now going began, on the `now` clock: the owner's prompt, or the first turn the
  // agent opened by itself. The session's end takes it (`takeWork`). Memory only.
  private workStartedAt: number | null = null;
  // The work the session's end took, while no turn-end message of it has landed under its reply.
  // The sink keeps the first line it is given, but an abort during the read leaves it none: the
  // forced end that follows reads the turn-end message again and must say the same duration and
  // end time.
  private workOwed: TurnEndFields["work"] = null;
  // A prompt of the owner's is in the work now going and its end is not told yet
  // (`ThreadChat.workEnded`). The owner ending the work takes it back.
  private endOwed = false;
  private client: AgentSession | null = null;
  private reader: Task | null = null;
  private worker: Task | null = null;
  /** The prompts not over yet: queued, in the worker's hands and sent. */
  private readonly prompts: PromptQueue;
  /** The approvals, questions and plans open in this thread, waiting on the owner. */
  private readonly requests: OwnerRequests;
  /**
   * True from the moment a turn's end notes were read until the next turn starts: a note pushed
   * to `endNotes` after that has no reply left to end, so `drop` posts it.
   */
  private endNotesRead = false;
  /**
   * The stop asked is a removal's (#771): the session then closes and says nothing, so what it ends
   * unsent is said at once, and as because of the removal.
   */
  private removal = false;
  /** The tasks and agents of this session, and what is kept of each. */
  private readonly book: TaskBook;
  /** The wait for the report of a background task, and the replies it may render into. */
  private readonly reports: ReportWait;
  // The timers of the cut prompts (`expectCutPrompts`), this session's alone, so that `close` and a
  // process closed with its tasks can cancel them. What the session only starts and never waits on
  // (a usage refresh, the root's status) is not kept: a usage refresh shares one probe across every
  // session, and is never cancelled.
  private readonly cutTimers = new Set<Task>();
  private readonly recorder: WorkRecorder;
  /**
   * How many turns of new work started (`startTurn`, for a turn that is neither a stop's tail nor
   * a run): tells `expectCutPrompts` whether work started after a cut, whoever started it. A
   * status written is no work: a hold writes waiting and its cancel working.
   */
  private workStarts = 0;
  private active: ActiveTurn | null = null;
  private readonly connectLock = new Mutex();
  /** What clients reported they could not save, kept until `announceUnsaved` posts it. */
  private readonly unsavedReports: Unsaved[] = [];
  /** The clients whose report was kept: a client is reported once. */
  private readonly reportedClients = new WeakSet<AgentSession>();
  /** Set once close starts: no client starts after it, and no word stores a setting. */
  private closedFlag = false;
  // The predecessor this object replaced at its key (the manager evicts a closed session as
  // soon as closing starts, not once it finishes). Awaited once, inside the connect lock,
  // before this session's own first connect: the agent's process needs real time to flush
  // after EOF, and a resume of the same session id must not start while that is in flight.
  private predecessor: Event | null;
  // Set once close() (or the SessionGone branch) has fully finished: the predecessor signal
  // above, for whoever replaces this session next, and what `closeAll` waits on.
  readonly doneClosing = new Event();
  // Set by the manager that created this session; called once, right when `doneClosing` is
  // set, so a session nobody ever looks up again does not sit in the manager's map forever.
  onClosed: (() => void) | null = null;
  // The starts a caller gave up (its signal aborted) with the process still launching, each as
  // the promise of its disconnect. `close` waits for them before `doneClosing`: the seam's
  // `start` takes no signal, so the process can only be closed once it is there.
  private readonly abandoned = new Set<Promise<void>>();
  /** The reply each renderer writes, as the session holds it. */
  private readonly replyOf = new WeakMap<TurnRenderer, Reply>();
  // Replies whose end did not land: no checkmark until the one retry does, a cross if it
  // fails too. Each is settled once more when the session closes.
  private readonly unlanded = new Set<Reply>();
  // What the running turn's reply says when it ends: how many queued messages a restart
  // dropped, since they get no reply of their own.
  private endNotes: string[] = [];
  /** The owner's messages the end notes answer (`takenNote`). */
  private takenIds: MessageId[] = [];
  // True from the start of a process that resumes a session until its first turn. Such a process
  // tells first of the tasks the session before it lost ("didn't finish before the previous
  // session ended", measured 2026-10-18, Claude Code 2.1.302, as the cut of `/stop` or of a forced
  // restart leaves them) and ends an empty turn; an event for a task this daemon never saw is
  // dropped then, so neither shows nor is awaited as a report.
  private resumedAtStart = false;
  // Set while no turn is active; `idleUnderLock` waits on it for a turn the agent opened.
  private readonly noTurn = new Event();
  // Clear while a channel `/stop` owes the goal's drop (`oweGoalDrop`): no prompt reaches the
  // agent until `payGoal` has run, or a close has settled the debt (`settleGoalDebt`).
  private readonly goalCleared = new Event();
  private goalDrop: Task | null = null;
  // The prompts whose replay arrived with no turn running, in order: the turn that starts next
  // is the first one's own and takes the others in (`acknowledge`, `whoseTurn`).
  private announced: Turn[] = [];
  // Set by a `/stop` that found prompts sent and no turn: the turn that starts next is not
  // covered by the stop's own status (`ActiveTurn.afterStop`).
  private stopInGap = false;
  // Set by a `/stop` that found no open turn (its end is under way, or it waits on the owner)
  // with prompts sent: the next prompt turn is the one the stop cuts, and its calls read so.
  private stopAtBoundary = false;
  /** The agent said it is compacting the conversation and has not said it ended. */
  private compacting = false;
  /** What the agent last said it is doing (`state_changed`); null before it said anything. */
  private agentState: AgentState | null = null;
  /** Whose messages made the thread work (#771), the manager's: it outlives this object. */
  private readonly origins: Origins;
  /** The background tasks the agent last said live (`tasks_live`), of this process. */
  private liveTasks: readonly string[] = [];
  /** A turn that ended under `Working…`, not stopped, whose end, ✅ and turn-end message are being drawn. */
  private turnEnding = false;
  // Armed while idle with nothing pending; any turn, task event, approval or question cancels
  // it, and being idle with nothing pending again (re)starts it.
  private idleExpiry: Task | null = null;
  commands: CommandInfo[] = [];
  /** The subagent runs of this session, for the views that follow them. */
  get agentRuns(): AgentRuns {
    return this.book.agentRuns;
  }
  /** The bypass and plan modes of this session, and the line owed on a plan that ended. */
  private readonly modes: PermissionModes;
  /** The model, the effort and the usage limits this session runs with. */
  private readonly meter: SessionMeter;
  /** The agent's own model list, for a thread's start. */
  get models(): readonly ModelInfo[] {
    return this.meter.models;
  }
  // A prompt was ever queued on this object; with no stored session id it tells a thread that
  // never ran a turn from one whose first turn is still starting.
  private submitted = false;
  /** `applyChoice` changed something that `forgetSetup` has not undone. */
  private setupApplied = false;
  /**
   * What the thread starts with, taken from its first prompt's `start`, else from the channel's
   * defaults when that prompt arrives. Kept until that prompt is queued: a hold's Cancel or a stop before it drops the
   * client (`forgetSetup`) but not the choice, which the next message applies again.
   */
  startChoice: StartChoice | null = null;
  /**
   * While a start is under way: the choice the session held as it began (null: it follows the
   * channel's defaults) and the switches the words named since. The start reads its choice as these
   * switches laid over that one, so that a switch no word named still follows the channel.
   */
  private starting: { readonly base: StartChoice | null; readonly named: ModeValues } | null = null;
  /** The `/model` and `/effort` words waiting for the session to be idle: a stop drops them. */
  private readonly settingWaits = new Set<AbortController>();
  /** The read of the model on its way, of `client`, for all who wait on it. */
  private modelRead: { readonly client: AgentSession; readonly done: Promise<void> } | null = null;
  /** Held while the thread's start connects and applies, so a `/bypass-permissions` typed meanwhile acts after it. */
  private readonly setupLock = new Mutex();
  /** `applyChoice` is running: a model command may be in flight in the agent. */
  private applying = false;
  /** The thread is being forgotten: a start still connecting applies nothing (`interruptStart`). */
  private startEnded = false;
  /** The client the modes are ending: its reader takes the end of its events as a death. */
  private ending: AgentSession | null = null;
  /** The mode the agent itself started in. */
  get nativeMode(): string {
    return this.modes.nativeMode;
  }
  /** The permission mode the client runs in now. */
  get mode(): string {
    return this.modes.mode;
  }
  cliVersion: string | null = null;
  // The condition of the goal the agent last said is set (`goal_changed`), null once it is
  // achieved or cleared. Memory only, handed to the object that replaces this one after a close
  // (`SessionManager.session`): a goal set before a restart is not known until its next check,
  // since a resumed agent says nothing of it before then (measured 2026-10-20).
  goal: string | null = null;
  // The last message this session's own process saved (`message_saved`): what another process,
  // a terminal, wrote after it is shown in the thread and resumed into (`flows/terminal.ts`).
  // Memory only, handed on after a close as `goal` is; after a restart nothing is known, and
  // the session resumes from the record, which holds whatever a terminal wrote.
  saved: SavedMessage | null = null;
  // `/terminal` cut a turn here: what the terminal wrote before any typed prompt is that turn
  // going on, and only then is it shown as such (`takeForeignTurns`). Handed on after a close.
  movedMidTurn = false;
  // The jobs the agent last listed (`scheduled_jobs`) and when, on the clock of `deps.clock`.
  // Memory only (invariant 3): a resumed agent lists them again at its first turn's end.
  private jobs: readonly ScheduledJob[] = [];
  private jobsListedAt = 0;
  // The runs the loop card has shown since it was posted; zero when it has not been. Memory
  // only: after a restart the card and the count start fresh.
  private loopRuns = 0;
  // A prompt was replayed while no turn ran, since the last turn started: the turn that comes
  // is an owner's, whatever the list of jobs says (`opensRun`).
  private promptReplayed = false;
  // Where the session works as its hooks last reported (`cwd` follows a `cd` and a worktree;
  // Stop and PostToolUse measured 2026-09-27 on 2.1.283); null until then: `directory`.
  workingDirectory: string | null = null;
  /** Set when the daemon stops: the turns already sent finish, no other one starts. */
  draining = false;
  /**
   * Set while an install replaces pardner's own copy: this session starts no agent process
   * (`ensureConnected`) and no usage probe, and one already connected goes on.
   */
  startsBlocked = false;
  // Whether this stop has said, in a message, which background tasks it waits for: only where
  // the thread's activity line cannot (`showRestartWait`).
  private toldWaiting = false;
  /** The message `showRestartWait` posted, for the close to withdraw; null with none or once withdrawn. */
  private restartWaitNotice: MessageId | null = null;
  // The status asked of the chat last (`setStatus`): a stop that begins while it is `working`
  // shows the root as restarting (`rootStatus`).
  private lastStatus: SessionStatus | null = null;
  /** What a stop keeps of this thread's work for the next start, and what is owed of it. */
  private readonly marks: RestartMarks;
  /** Set by a close that cuts a marked thread: its agent's process is gone. */
  private cutProcessEnded: Event | null = null;
  /** The names the texts of this session take from its agent and its chat. */
  private readonly names: texts.Names;
  /** The agent's tools the terminal shows in words of its own. */
  private readonly previews: Previews;
  /** Whether a guess at the next prompt is outdated by a prompt on its way; the manager's. */
  private readonly promptOnItsWay: (ref: ThreadRef) => boolean;
  /** The turns of the daemon's own prompts, until they end. */
  private readonly unasked = new Set<Turn>();
  private readonly modelsSeen: ((models: readonly ModelInfo[]) => void) | undefined;

  constructor(
    channelId: string,
    threadId: string,
    directory: string,
    deps: SessionDeps,
    options: {
      readonly predecessor?: Event | null;
      /** True once the manager is closed: a stop has begun. */
      readonly stopped?: () => boolean;
      /** Whether a prompt of the owner's is on its way in a thread: an agent's guess then belongs to the turn before. */
      readonly promptOnItsWay: (ref: ThreadRef) => boolean;
      /** What the thread's restart mark still owes. */
      readonly held: RestartHeld;
      /** The thread's senders, the same for every session object of the thread. */
      readonly origins: Origins;
      /** Records what the thread's shell commands did on git; the manager's. */
      readonly recorder: WorkRecorder;
      /** Told the agent's model list at each connect that brings one. */
      readonly modelsSeen?: (models: readonly ModelInfo[]) => void;
    },
  ) {
    this.channelId = channelId;
    this.threadId = threadId;
    this.directory = directory;
    this.resolved = resolvePath(directory);
    this.deps = deps;
    this.title = new ThreadTitle(deps, channelId, threadId, directory, options.stopped);
    this.names = texts.namesOf(deps.agent, deps.chat);
    this.previews = new Previews(deps.agent.tools);
    this.steps = new RunningSteps(this.previews, () => this.now());
    this.thread = deps.chat.thread({ channel: channelId, thread: threadId });
    this.recorder = options.recorder;
    const place: Place = {
      deps,
      channelId,
      threadId,
      directory,
      names: this.names,
      where: this.where,
      ref: this.ref,
      thread: this.thread,
      previews: this.previews,
      now: () => this.now(),
    };
    this.meter = new SessionMeter(place, {
      client: () => this.client,
      closedFlag: () => this.closedFlag,
      startsBlocked: () => this.startsBlocked,
      updatingElsewhere: () => this.updatingElsewhere(),
      busy: () => this.busy,
      workingDirectory: () => this.workingDirectory,
      runningKindsOf: () => this.reports.runningKindsOf(),
      bypassInForce: () => this.modes.bypassInForce,
      planning: () => this.modes.planning,
      knownSettings: (ran) => this.knownSettings(ran),
    });
    this.prompts = new PromptQueue();
    this.marks = new RestartMarks(
      place,
      {
        closedFlag: () => this.closedFlag,
        restartMark: () => this.restartMark(),
        planMark: () => this.modes.planMark,
        bypassAfterPlan: () => this.modes.bypassAfterPlan,
        markGivenUp: () => this.modes.markGivenUp(),
        tellPlanLoss: () => this.tellPlanLoss(),
        knownSettings: () => this.knownSettings(),
      },
      options.held,
    );
    this.requests = new OwnerRequests(place, {
      closedFlag: () => this.closedFlag,
      cutProcessEnded: () => this.cutProcessEnded,
      interrupting: () => this.interrupting,
      activeRenderer: () => this.activeRenderer,
      planning: () => this.modes.planning,
      bypassAfterPlan: () => this.modes.bypassAfterPlan,
      chosenPlan: () => this.modes.chosenPlan,
      planAnswer: (decision, chosen, signal) => this.modes.answerPlan(decision, chosen, signal),
      react: (state) => this.react(state),
      reactWaitingOrWorking: () => this.reactWaitingOrWorking(),
      idleTimerCheck: () => this.idleTimerCheck(),
    });
    this.book = new TaskBook(place);
    this.reports = new ReportWait(place, this.book, {
      activeRenderer: () => this.activeRenderer,
      showThreadStatus: () => this.showThreadStatus(),
      reply: (renderer) => this.reply(renderer),
      trackLanding: (landed, reply) => this.trackLanding(landed, reply),
      reactDoneIfIdle: (signal, change) => this.reactDoneIfIdle(signal, change),
      promptOwed: (options) => this.promptOwed(options),
      anyOwed: () => this.prompts.anyOwed,
      newReply: () => this.newReply(),
      newRenderer: (reply) => this.newRenderer(reply),
      worksIn: (reply) => this.worksIn(reply),
      idleTimerCheck: () => this.idleTimerCheck(),
      closedFlag: () => this.closedFlag,
    });
    this.modes = new PermissionModes(place, {
      client: () => (this.client === this.ending ? null : this.client),
      closedFlag: () => this.closedFlag,
      endClient: (client) => {
        this.ending = client;
        void this.disconnect(client, false);
      },
      ensureConnected: () => this.ensureConnected(),
      lockSetup: (signal) => this.lockSetup(signal),
      settle: () => this.settleModes(),
      beforeStart: () => this.beforeStart,
      keptMark: () => this.marks.keptMark,
      chose: (values) => {
        this.marks.markChosen(values);
        this.keepChoice(values);
      },
      planOpen: () => this.requests.planOpen,
      changed: () => this.showSettings(),
      knownSettings: (ran) => this.knownSettings(ran),
      lastRan: () => this.meter.lastRan,
      modelBeforePlan: (signal) => this.modelBeforePlan(signal),
    });
    this.predecessor = options.predecessor ?? null;
    this.origins = options.origins;
    this.promptOnItsWay = options.promptOnItsWay;
    this.modelsSeen = options.modelsSeen;
    this.noTurn.set();
    this.goalCleared.set();
  }

  private get where(): string {
    return `${this.channelId}/${this.threadId}`;
  }

  private get ref(): ThreadRef {
    return { channel: this.channelId, thread: this.threadId };
  }

  /**
   * Waits for an idle session and takes the connect lock with it still idle; the caller releases.
   * The lock is taken after the wait, not during it: a turn that runs needs the process.
   */
  private async idleUnderLock(signal: AbortSignal): Promise<() => void> {
    for (;;) {
      await this.untilIdle(signal);
      const release = await this.connectLock.acquire(signal);
      if (this.isIdle()) return release;
      release();
    }
  }

  /**
   * Nothing runs, nothing is sent and none is expected (a task's notification is). A change of the
   * settings, a goal's clear and a command of the agent's wait for this.
   */
  private isIdle(): boolean {
    return this.active === null && this.prompts.pending.length === 0 && this.reports.atRest;
  }

  /** Waits, cancellable, until `isIdle` may hold; the caller re-checks it where it matters. */
  private async untilIdle(signal: AbortSignal): Promise<void> {
    while (!this.isIdle()) {
      await this.noTurn.wait(signal);
      await this.reports.untilRest(signal);
      await Promise.all(this.prompts.pending.map((turn) => turn.done.wait(signal)));
    }
  }

  /** The prompt runs one of the agent's own commands (`AgentWords.commandPrefix`). */
  private isCommand(prompt: Turn["prompt"]): boolean {
    return (
      typeof prompt === "string" && strip(prompt).startsWith(this.deps.agent.words.commandPrefix)
    );
  }

  /** The prompt asks no work of the agent: an upkeep command of its, or one that sets the session. */
  private endsNoWork(prompt: Turn["prompt"]): boolean {
    if (!this.isCommand(prompt)) return false;
    const { words } = this.deps.agent;
    const typed = commandWord(strip(prompt as string).slice(words.commandPrefix.length));
    const word = typed.toLowerCase();
    return words.upkeep.includes(word) || settingWord(word, words) !== null;
  }

  /** Whether the chat shows a status on the thread's root (`rootStatus`). */
  private get reacts(): boolean {
    return this.deps.chat.capabilities.rootStatus;
  }

  /** The owner's last word on bypass in this thread; null never chosen. */
  get bypassChoice(): boolean | null {
    return this.modes.bypassChoice;
  }

  /** Whether this thread runs in bypass. */
  get bypass(): boolean {
    return this.modes.bypass;
  }

  /** Whether bypass is in force. */
  get bypassInForce(): boolean {
    return this.modes.bypassInForce;
  }

  /**
   * `directory`, resolved once at construction and kept (`SessionManager.workingIn` reads this
   * across sessions, instead of resolving every live session's folder on every message).
   */
  get resolvedDirectory(): string {
    return this.resolved;
  }

  get busy(): boolean {
    return this.active !== null || this.prompts.sent.length > 0;
  }

  /** An approval or a question is open in this thread, waiting on the owner's answer. */
  get waitingForOwner(): boolean {
    return this.requests.waitingForOwner;
  }

  /** What both `/status` say of it: a session where only a background task runs is working, not at rest. */
  get doing(): "waiting" | "working" | "idle" {
    if (this.waitingForOwner) return "waiting";
    return this.busy || this.runningKinds !== "" ? "working" : "idle";
  }

  /** Working or waiting for the owner. */
  get inUse(): boolean {
    return this.waitingForOwner || !this.idle;
  }

  /**
   * `inUse` with the owner's same-folder hold left out (`HOLD_MARKER`): a turn,
   * an approval or an agent question still count. What a deleted first message may
   * cancel (`SessionManager.holdGone`).
   */
  get inUseBesidesHold(): boolean {
    return this.requests.openBesidesHold || !this.idle;
  }

  /** Whether the owner chose `Send here` for the terminal `id`: stored, so a restart keeps it. */
  terminalAllowed(id: string): boolean {
    return (
      this.deps.state.thread(this.channelId, this.threadId)?.terminalsAllowed.includes(id) ?? false
    );
  }

  /** Store `ids` as the terminals the owner allowed, replacing the earlier ones. */
  allowTerminals(ids: readonly string[]): void {
    this.deps.state.setTerminalsAllowed(this.channelId, this.threadId, ids);
  }

  /**
   * Whether the agent works in this thread beyond what a prompt's own turn says: a background task
   * lives, whatever prompts come and go, a report of one is awaited or its end is being written,
   * or a turn the agent started itself (a scheduled run, the report of a task) runs. Nothing is
   * worked on without a process, whatever flag a path left set. The chat tells its app of such a
   * thread, and a `false` between a task's end and its report would hide the report. `Stop` and
   * `/terminal` ask the same, so whatever names the thread they end.
   */
  get workingAside(): boolean {
    if (this.closedFlag) return false;
    // A prompt with no message of the owner's shows nowhere else as work, from its submit on.
    if ([...this.unasked].some((turn) => !turn.done.isSet)) return true;
    if (this.backgroundAtWork()) return true;
    return this.client !== null && this.active !== null && this.active.turn === null;
  }

  /**
   * A background task that lives, or a report of one still due or its end being written: what
   * `workingAside` and `restartMark` both ask. None without a process, whatever a path left set.
   * `cut`, for a restart mark: a task the owner stopped is no work, though the agent has not said
   * yet that it ended, and the wait for a report counts for an agent that says which tasks live too.
   */
  private backgroundAtWork(cut = false): boolean {
    if (this.client === null) return false;
    // An agent that does not say which tasks live is read from its tasks' own events.
    const declared = this.deps.agent.capabilities.declaredTasks;
    const tasks = declared ? this.liveTasks : this.reports.runningTaskIds({ outlived: true });
    if (tasks.some((taskId) => !(cut && this.reports.isStopped(taskId)))) return true;
    // `unfolded` is not read: a path that does not clear it would name the thread for good.
    if (this.reports.due) return true;
    return (cut || !declared) && this.reports.reporting;
  }

  // The `workingAside` the chat was last told of: the channel's state is poked when it changes.
  private workingAsideTold = false;

  private readonly steps: RunningSteps;
  // The `runningStep` the chat was last told of, poked the same way.
  private runningStepTold: RunningStep | null = null;

  /** The file a write call of the thread is on, and since when (`RunningSteps`); null for none. */
  get runningStep(): RunningStep | null {
    return this.closedFlag ? null : this.steps.current;
  }

  /**
   * Tells the chat that this channel's state may have changed, when whether the thread works aside, or the step it runs, is
   * another than the last told.
   */
  private stateChanged(): void {
    const working = this.workingAside;
    const step = this.runningStep;
    if (working === this.workingAsideTold && step === this.runningStepTold) return;
    this.workingAsideTold = working;
    this.runningStepTold = step;
    this.deps.chat.botState?.channelChanged(this.channelId, false);
  }

  /**
   * What the thread's activity line says, empty for nothing, and the same after the app's
   * name. `Working…` while a prompt of the owner's is owed its answer (`promptOwed`), however
   * long its turn takes, and while the agent says it works (`state_changed`): a
   * turn it starts to report a task, from before that turn's first event, and the wait for a
   * subagent it left in the background, and from a turn's end until its ✅ and
   * turn-end message are drawn (`turnEnding`), so the line gives way to the turn-end message. With neither the
   * line nor the list of what still runs under the thread's last reply, the session has
   * ended. An agent that
   * declares no state shows the line for the owner's prompts alone. `Compacting conversation…`
   * while any turn compacts, in the terminal's words. The line never counts what
   * still runs: the list does. Nothing while an approval, a question or a hold
   * waits on the owner, while `/stop` winds a turn down, and once the session is closed. A
   * restart waiting on tasks says which.
   */
  private threadActivity(): Activity | null {
    if (this.closedFlag || this.waitingForOwner || this.interrupting) return null;
    if (this.compacting && (this.busy || this.promptOwed())) return { kind: "compacting" };
    if (this.promptOwed() || this.turnEnding) return { kind: "working" };
    const held = this.draining ? this.reports.runningKindsOf({ awaitedOnly: true }) : "";
    if (held) {
      // A stop that only background tasks hold: said here whatever the list shows, since
      // `/stop` is what ends the wait. It comes before the agent's own word, which says
      // `working` all through a subagent left in the background.
      return {
        kind: "restart-wait",
        counts: held,
        single: held.startsWith("1 ") && !held.includes(" · "),
      };
    }
    if (this.agentState === "working") return { kind: "working" };
    return null;
  }

  /**
   * A prompt of the owner's has no finished answer: it is queued, taken by the worker, sent and
   * not yet started, or its turn runs. A prompt leaves `sent` when its turn starts, in the step
   * that sets `active`, so neither alone covers it; `active.turn` is null for a turn the agent
   * started itself.
   */
  private promptOwed({ certain = false } = {}): boolean {
    return (
      this.prompts.toSend ||
      (certain ? this.prompts.anyOwed : this.prompts.sent.length > 0) ||
      this.active?.turn != null
    );
  }

  /**
   * Bring the thread's activity line to `threadActivity`, after anything that can change it: it
   * never waits on the chat.
   */
  private showThreadStatus(): void {
    this.stateChanged(); // what this shows follows what `workingAside` reads
    if (!this.deps.chat.capabilities.activityLine) return;
    this.thread.showActivity?.(this.threadActivity());
  }

  /**
   * The settings as they are now, to a chat that keeps them beside the thread, after a mode the
   * agent reported or a `set` of the chat's: display only, so it never waits on the chat, and nothing while no model is
   * known (a line leaves out what it does not know).
   */
  showSettings(): void {
    const settings = this.knownSettings();
    if (settings === undefined || this.thread.settingsChanged === undefined) return;
    this.thread.settingsChanged(settings).catch((error: unknown) => {
      logger.warning(`could not write the settings of ${this.where}: ${errorName(error)}`);
    });
  }

  /**
   * `1 shell · 2 agents`, the tasks that outlived their turn and still run; empty when none
   * does. The channel-level `/status` shows this beside a session's own state.
   */
  get runningKinds(): string {
    return this.reports.runningKindsOf();
  }

  /**
   * The jobs the agent has scheduled and the session still believes in: its last list, unless
   * it is older than the agent keeps a job (`LOOPS_BELIEVED_SECONDS`). The list comes with the
   * `scheduled_jobs` event of an agent that declares `scheduledJobs`, is kept in memory only,
   * and `/status` shows it.
   */
  get scheduledJobs(): readonly ScheduledJob[] {
    const stale = this.deps.clock.time() - this.jobsListedAt >= LOOPS_BELIEVED_SECONDS;
    return stale ? [] : this.jobs;
  }

  /**
   * Nothing running, sent, taken or queued, no report of a task awaited, and no background task
   * still working: the session can be closed without a loss (closing it ends its agent process).
   * `bind` waits for every thread of a channel to be idle before it stores a new folder.
   */
  get idle(): boolean {
    return this.quiet({ awaitedOnly: false });
  }

  /**
   * `idle` as a stop reads it: a background task started after the stop began, in a session
   * that may have sent the signal (`TaskBook.mayHaveOrderedRestart`), does not count.
   */
  get restartReady(): boolean {
    return this.quiet({ awaitedOnly: true });
  }

  /** Nothing here holds a restart: the thread is ready for one, and no report of a task is due. */
  get restartFree(): boolean {
    return this.restartReady && !this.reports.reporting;
  }

  /**
   * What a stop still waits for in this thread, in words the owner can act on; empty when the
   * thread does not hold it (`SessionManager.drain` reads `restartFree` too).
   */
  get restartHold(): string {
    if (this.restartFree) return "";
    if (this.waitingForOwner) return texts.RESTART_HOLD_OWNER;
    const held = this.reports.runningKindsOf({ awaitedOnly: true });
    if (held) {
      if (!this.busy) return texts.fill(texts.RESTART_HOLD_TASKS, { counts: held });
    } else if (!this.busy && this.reports.reporting) {
      return texts.RESTART_HOLD_REPORT;
    }
    return texts.RESTART_HOLD_TURN;
  }

  /** The owner's messages a restart would drop: those not sent, and those sent with no turn begun. */
  get unsent(): number {
    return owners(this.undelivered(this.active, this.prompts.unsentTurns).dropped).length;
  }

  /**
   * The prompts no answer comes for if the process ends now: those sent whose turn has not begun,
   * a cut turn's unanswered one, and `more`, those not sent. The ones the running turn of `active`
   * took into it are `takenIn` and not dropped. `abandon` drops them, a removal's close names them
   * first, and `unsent` counts them before.
   */
  private undelivered(
    active: ActiveTurn | null,
    more: readonly Turn[],
  ): { readonly takenIn: readonly Turn[]; readonly dropped: readonly Turn[] } {
    const ended = active?.cut ? active : null;
    const released = ended?.released ?? [];
    const unanswered = ended?.unanswered ?? null;
    // A cut turn's are in `released`: the agent took them, and `abandon` notes them as taken.
    const takenIn =
      active !== null && !active.cut ? active.taken.filter((turn) => turn !== active.turn) : [];
    const dropped = [
      ...(unanswered === null ? [] : [unanswered]),
      ...this.prompts.sent.filter(
        (turn) => !released.includes(turn) && !takenIn.includes(turn) && turn !== unanswered,
      ),
      ...more,
    ];
    return { takenIn, dropped };
  }

  /** The renderer of the running turn's reply, undefined with none. */
  private get activeRenderer(): TurnRenderer | undefined {
    return this.active?.renderer;
  }

  /** The title of the call the running turn waits on, or null with none. */
  get runningCall(): string | null {
    return this.active?.renderer.runningCall ?? null;
  }

  private quiet(options: { readonly awaitedOnly: boolean }): boolean {
    return (
      !this.busy &&
      !this.reports.runningKindsOf(options) &&
      !this.prompts.toSend &&
      this.reports.atRest
    );
  }

  /**
   * Closing has started (`close()`'s first line, a shutdown, the idle close, or the SessionGone
   * branch of `ensureConnected`); the teardown itself may still be running. The manager
   * discards this object rather than hand it out again, from its next lookup; `doneClosing`
   * says when the teardown is over.
   */
  get closed(): boolean {
    return this.closedFlag;
  }

  /** Whether the agent's process is up: what a message needs to be sent without starting one. */
  get connected(): boolean {
    return this.client !== null;
  }

  /**
   * Cancel or (re)arm the idle-close timer for the state right now. The manager calls this
   * wherever a session is handed out (`get`/`open`), synchronously, before any await a caller
   * might do on the way to its own `submit`: otherwise the timer could still fire, and close
   * the session, in the gap between the lookup and the turn actually being queued.
   */
  touch(): void {
    this.idleTimerCheck();
  }

  /**
   * Mark this thread's "send anyway?" question as waiting on the owner, the same way an
   * approval does (`waitingForOwner` covers both, so the idle-close timer stays off and the
   * root shows ✋, including through any report turn a background task starts while held:
   * `startTurn` reacts waiting, not working, whenever `waitingForOwner` is true). At most one
   * hold is ever open on a thread at once, so a caller of this always pairs it with one
   * `holdEnd`. `react` would otherwise read waiting as "no error stands": a hold is not new
   * work, so a standing ❌ must outlive it (Cancel restores it; Continue's own `submit` clears
   * it, same as any new work).
   */
  holdStart(): void {
    const standing = this.errorStanding;
    this.requests.hold();
    this.idleTimerCheck();
    this.react("waiting");
    this.errorStanding = standing;
  }

  /**
   * Undo `holdStart`. `continued`: Continue was chosen, so the status is left alone (the
   * `submit()` right after this returns reacts ⏳ on its own); otherwise (Cancel, `/stop`, a
   * drain) the root reflects the session's live state now, not a snapshot from when the hold
   * started (a report turn during the hold can have changed it in the meantime). `gone`: the held
   * message or its thread was deleted, the owner's act, so no end of work is told him.
   */
  async holdEnd(options: { readonly continued: boolean; readonly gone?: boolean }): Promise<void> {
    this.requests.release();
    this.idleTimerCheck();
    if (options.gone) this.endOwed = false;
    if (!options.continued) await this.reactAfterHold();
  }

  /**
   * The status a hold not continued restores: none for a thread that never ran a turn (read
   * from the stored session id: an idle close or a restart hands the thread a fresh object
   * with its history intact, so "no client" alone is not "never ran"); otherwise ❌ when an
   * error stands (`holdStart` kept it standing through the hold; this is what restores it,
   * since `holdStart`'s own waiting status already overwrote whatever ❌ was showing), ✅
   * through `reactDoneIfIdle` when idle and no error stands, ⏳ or ✋ (whichever this thread
   * still holds) otherwise.
   */
  private async reactAfterHold(): Promise<void> {
    const stored = this.deps.state.thread(this.channelId, this.threadId);
    if (stored === null || stored.sessionId === null) {
      await this.setStatus(null);
      return;
    }
    // A status he was told of already, or one that ends with his own click: he is not told.
    if (this.errorStanding) {
      this.react("error", { byOwner: true });
      // An error that came under the hold could not end the work, and nothing else looks again.
      this.tellWorkEnded();
    } else if (this.idle) await this.reactDoneIfIdle(undefined, { byOwner: true });
    else this.reactWaitingOrWorking();
  }

  /**
   * A Continue whose `submit()` never ran: `holdEnd({ continued: true })` already dropped the
   * hold and left the ✋ standing, betting on that `submit()` to show ⏳ right after; a caller
   * that instead exits without ever calling it (the manager draining, or `ensureConnected`
   * rejecting) must restore the status itself, or the ✋ stands forever. `error`: ❌, the same
   * a turn that reached the queue and then failed this way gets; otherwise whatever a Cancel
   * would show.
   */
  async reactHoldAbandoned(options: { readonly error: boolean }): Promise<void> {
    if (options.error) {
      this.reactError();
      return;
    }
    await this.reactAfterHold();
  }

  /**
   * Cancel a hold open in this thread, as the owner's own Cancel would: `SessionManager.drain`
   * and `moveToTerminal` call this, and `stop()` cancels one of its own (a drain, unlike an
   * approval or a question, never leaves a hold open: nobody could still be typing a reply to a
   * question that names a session about to close). The button message is removed here, silently;
   * whoever waits on the hold tells the owner `Not sent.` once it wakes. Null with no hold open:
   * nothing to await.
   */
  cancelHold(): Promise<void> | null {
    const pending = this.deps.holds.cancel(this.channelId, this.threadId);
    return pending === null ? null : this.requests.deleteRequest(pending.messageId);
  }

  /**
   * End every queued turn's reply with `line`, and release whoever waits on them: the turns a
   * thread whose session is gone could not start.
   */
  async failQueued(line: string): Promise<void> {
    for (const turn of this.prompts.drain()) {
      try {
        await this.fail(turn, line);
      } catch {
        // one reply that cannot be ended must not keep the others waiting
      }
    }
  }

  /**
   * A restart will never send the queued turns: release whoever waits on them. They get no
   * reply of their own; one note names them, at the end of the running turn's reply, or, with
   * nothing running, as a message of its own. `error` reacts ❌ (a restart drain dropping a
   * queued turn): a plain `close()` never needs it here, since its own cut-short check already
   * reacts once for the whole close.
   */
  async dropQueued(options: { readonly error?: boolean } = {}): Promise<void> {
    await this.drop(this.prompts.takeQueued(), texts.BECAUSE_RESTARTED, options);
  }

  /**
   * `drop` for a stop: a note that cannot be posted is logged (no content) and never turns the
   * stop, or the worker's turn, into a failure.
   */
  private async dropStopped(turns: readonly Turn[], lines: readonly EndLine[] = []): Promise<void> {
    try {
      await this.drop(turns, this.stoppedBecause(turns), { lines });
    } catch (error) {
      logger.warning(`could not post the note of a stop in ${this.where}: ${errorName(error)}`);
    }
  }

  /** Why a stop keeps `turns` from the agent, as a note of unsent prompts words it. */
  private stoppedBecause(turns: readonly Turn[]): string {
    return this.byRemoval(turns) ? texts.BECAUSE_REMOVED : texts.BECAUSE_OWNER_STOPPED;
  }

  private byRemoval(turns: readonly Turn[]): boolean {
    return this.removal || turns.some((turn) => turn.senderRemoved);
  }

  /** Release `turns` that will never be sent, and say so once: see `dropQueued`. */
  private async drop(
    turns: readonly Turn[],
    because: string,
    options: { readonly error?: boolean; readonly lines?: readonly EndLine[] } = {},
  ): Promise<void> {
    if (turns.length === 0) return;
    const named = owners(turns);
    try {
      if (named.length === 0) return;
      if (options.error) this.reactError();
      // End lines with no reply left to say them ride on the note, as plain text: a note holds no
      // card, and an end that is a card alone has no text to ride.
      const texts = (options.lines ?? []).map((end) => end.text).filter((text) => text !== "");
      const note = [notSent(named, because), ...texts].join("\n");
      // A removal's close drops the notes a reply still holds.
      if (this.busy && !this.endNotesRead && !this.removal) this.endNotes.push(note);
      else await this.post(note);
    } finally {
      for (const turn of turns) turn.end();
      this.showThreadStatus();
    }
    // With nothing else running, no other end follows.
    if (options.error) this.tellWorkEnded();
  }

  /**
   * A prompt that failed before it could be queued (the agent did not start): its work ends on
   * the error line the thread got. `prompt` is what would have been sent.
   */
  promptFailed(prompt: PromptContent): void {
    // A prompt that asks no work owes no end of its own; one owed before it may still be told.
    if (!this.endsNoWork(prompt)) this.endOwed = true;
    this.tellWorkEnded();
  }

  /**
   * Tells the chat the work has ended, once, when the session has nothing left to run, and takes
   * the work then, told or not: the next one is timed from its own start.
   */
  private tellWorkEnded(): void {
    if (!this.sessionEnded()) return;
    // `endWork` reads the start before `takeWork` clears it.
    if (this.endOwed) void this.endWork();
    this.takeWork();
  }

  /**
   * Told in the check phase after this one: a turn's `done` wakes its waiters there (`Event.set`,
   * queued first), so the chat has each prompt's `handled` before it is told the work ended. An app
   * that reads no mark takes the turn-end message that follows the answer for that end.
   */
  private endWork(): Promise<void> {
    this.endOwed = false;
    const started = this.workStartedAt;
    const durationMs = started === null ? null : Math.max(0, this.now() - started);
    return new Promise((resolve) => {
      setImmediate(() => resolve(this.thread.workEnded?.(durationMs)));
    });
  }

  /** End note: the agent took `count` prompts into the turn, and the reply answers them. */
  private noteTaken(prompts: readonly Turn[]): void {
    const own = owners(prompts);
    if (own.length === 0) return;
    this.endNotes.push(takenNote(own.length, this.names));
    for (const { messageId } of prompts) if (messageId !== null) this.takenIds.push(messageId);
  }

  /** Say, at the end of the reply that just ran, what a restart dropped meanwhile. */
  private async feedEndNotes(renderer: TurnRenderer): Promise<void> {
    // A note pushed while one is fed (a stop landing meanwhile) is fed in the same pass.
    while (this.endNotes.length > 0) {
      const notes = this.endNotes;
      this.endNotes = [];
      for (const note of notes) await renderer.feedError(note, { answers: this.takenIds });
    }
    // (sync) Right after the last check: from here `drop` posts its note itself.
    this.endNotesRead = true;
    this.takenIds = [];
  }

  /**
   * Queue a prompt; its reply starts when the agent has something to show, not before.
   * Rejects with `SessionClosed` if the session closed (an idle close, most likely) between
   * the caller's lookup and this call; the caller retries once, against a freshly looked-up
   * session. An aborted `signal` (the owner stopped the prompt on its way) queues nothing and
   * rejects with its reason; the one check runs before the prompt is queued, and nothing is
   * awaited between the two, so no stop or close can land in between.
   */
  async submit(
    prompt: PromptContent,
    shell: string | null = null,
    signal?: AbortSignal,
    messageId: MessageId | null = null,
    replyFor: MessageId | null = messageId,
    /**
     * Set for a prompt of the daemon's own (a restart's), which no message
     * of the owner's stands for; `restart`: the messages whose prompts it takes up and answers.
     */
    own: {
      readonly restart?: readonly MessageId[];
      /** With `restart`: the senders its mark kept. */
      readonly origins?: readonly string[];
    } | null = null,
  ): Promise<Turn> {
    signal?.throwIfAborted();
    if (this.closedFlag) throw new SessionClosed();
    this.workStartedAt ??= this.now();
    this.submitted = true;
    // A restart's prompt counts from its turn (`startTurn`): one that never runs leaves the work
    // cut, and ends none.
    if (own?.restart === undefined && !this.endsNoWork(prompt)) this.endOwed = true;
    // (sync) from here to the end: the prompt is queued in the same step it arrived in, ahead of
    // whatever the reader had not read yet, and the worker made and the idle timer read with
    // nothing in between.
    const turn = new Turn(prompt, this.newReply(replyFor ?? undefined), shell, messageId, replyFor);
    turn.origins = own?.origins ?? originsOf(this.deps.chat, replyFor);
    this.origins.wrote(turn.origins);
    if (own?.restart !== undefined) turn.restart = { prompts: own.restart, answer: null };
    this.prompts.put(turn);
    for (const earlier of this.unasked) if (earlier.done.isSet) this.unasked.delete(earlier);
    if (own !== null) {
      this.unasked.add(turn);
      this.stateChanged();
    }
    // Only a queued prompt uses the start's choice up: one refused by a close leaves it for the
    // thread's next session.
    if (this.startChoice !== null) {
      this.meter.chose(this.startChoice.model);
    }
    this.startChoice = null;
    // A submitted turn is working, unless an approval or question already open in this
    // thread still holds it (that state stands until it is answered). New work, so any
    // standing ❌ ends here.
    if (!this.waitingForOwner) {
      this.errorStanding = false;
      this.react("working");
    }
    if (this.worker === null || this.worker.done) {
      this.worker = new Task((signal) => this.work(signal));
    }
    this.idleTimerCheck(); // a queued turn is not idle
    return turn;
  }

  /**
   * The live client, started when there is none. `signal` is the calling task's: a cancel
   * leaves the wait, and a start it gave up is closed when it returns.
   */
  async ensureConnected(signal?: AbortSignal): Promise<AgentSession> {
    const release = await this.connectLock.acquire(signal);
    try {
      return await this.connectHeld(signal);
    } finally {
      release();
    }
  }

  /** `ensureConnected` for a caller that holds the connect lock. */
  private async connectHeld(signal?: AbortSignal): Promise<AgentSession> {
    if (this.closedFlag) throw new SessionClosed();
    if (this.client !== null && this.client !== this.ending) return this.client;
    // The reader of the process before this one may still be ending (it withdraws the
    // requests that process left, then releases its turns): a process started now would have
    // its turn released by that reader, which ends whatever turn is active when it gets there.
    // Nothing that reader awaits takes this lock, and a reader that has finished settles at once.
    if (this.reader !== null) await cancellable(this.reader.settled(), signal);
    if (this.predecessor !== null) {
      // The agent process this thread had before may still be exiting: it needs time to
      // flush the session file after EOF, and starting with the same id to resume before that
      // is done would race it. The Python SDK needed up to about 20 seconds; with the
      // TypeScript SDK 0.3.296 `close()` resolved in 282 ms and a resume of the same id right
      // after it worked (measured 2026-10-10). The wait stays, since it costs nothing then.
      await this.predecessor.wait(signal);
      this.predecessor = null;
    }
    await cancellable(
      checkDirectory(this.directory, trustedBy(this.deps.agent), this.names, (text) =>
        this.deps.chat.code(text, "notice"),
      ),
      signal,
    );
    // Another process updating pardner (another instance on the copy, or the terminal's
    // `pardner update`) replaces the copy this process would start from.
    if (await cancellable(this.updatingElsewhere(), signal)) throw new StartsBlocked();
    // After the last await before `connect`: a level the owner set meanwhile is the one the
    // process starts with.
    const stored = this.deps.state.thread(this.channelId, this.threadId);
    const sessionId = stored?.sessionId ?? null;
    const effort = stored?.effort ?? null;
    let client: AgentSession;
    // (sync) With the call of `connect` that starts the process: a block raised meanwhile
    // (an install began) must not be passed by a start that checked before it.
    if (this.startsBlocked) throw new StartsBlocked();
    try {
      client = await this.connect(sessionId, effort, signal);
    } catch (error) {
      if (!(error instanceof ResumeRefused) || sessionId === null) throw error;
      // The stored session is gone (its transcript was deleted): the thread cannot continue.
      // Its entry stays (the messages remain in the chat, and a transcript that comes back is
      // resumed by the next start). The session ends itself here, so no later turn (already
      // queued, or the next one taken by the worker) starts a second, unrecorded session in
      // its place: it fails the same way instead.
      logger.warning(`could not resume the stored session in ${this.where}`);
      this.closedFlag = true;
      // No client was ever connected in this branch (`connect` rejected): nothing to wait
      // on, so the "fully closed" signal fires at once, same as `close()`'s tail.
      this.doneClosing.set();
      this.onClosed?.();
      this.idleTimerCheck(); // cancels any armed timer; closed now, so none rearms
      const worker = this.worker;
      if (worker !== null && worker.signal !== signal) {
        // Called directly (`/status`, `/bypass-permissions`), not from this session's own worker: an
        // idle worker left blocked on the queue (most likely on this very connect lock,
        // still held here) would never learn to stop otherwise. It is cancelled and awaited
        // first, and its taken turn (if any) rescued only once it is confirmed stopped:
        // cancelling it while it still held a turn, with nothing rescuing that turn, left
        // that reply saying "writing" forever. When the worker IS the caller (the common
        // case: this branch runs inside the worker's own call), its own catch up the stack
        // already fails the taken turn itself; failing it again here too would double the
        // reply's text.
        worker.cancel();
        await worker.settled();
        const taken = this.prompts.letGo();
        if (taken !== null) {
          try {
            await this.fail(taken, texts.named(texts.SESSION_GONE, this.names), { error: true });
          } catch {
            // the queued ones below are still told
          }
        }
      }
      await this.failQueued(texts.named(texts.SESSION_GONE, this.names));
      this.tellWorkEnded();
      await this.marks.dropMark();
      throw new SessionGone(this.names, { cause: error });
    }
    // A process started: the owner may have trusted the repository since the channel's folder was checked.
    this.recorder.repositoriesChanged(this.channelId);
    let reported: PermissionMode | null;
    try {
      const info = await cancellable(client.info(), signal);
      const offered = this.deps.agent.capabilities;
      this.commands = offered.commands ? [...info.commands] : [];
      this.meter.offered(info);
      // The chat's profile writer batches the account and the models told in this tick into one write.
      this.deps.login.reported(info);
      if (this.meter.models.length > 0) {
        this.modelsSeen?.(this.meter.models);
        this.deps.chat.agentModels?.(this.meter.models);
      }
      reported = info.permissionMode;
    } catch (error) {
      // A client nobody holds would leave its agent process running.
      await this.disconnect(client, false);
      await this.announceUnsaved();
      throw error;
    }
    this.client = client;
    this.liveTasks = [];
    this.resumedAtStart = sessionId !== null;
    this.meter.connected(effort);
    this.modes.connected(reported);
    this.workingDirectory = null; // the new process starts in the bound folder
    this.reader = new Task((reading) => this.read(client, reading));
    this.idleTimerCheck(); // a daemon word (`/status`, say) connects with no turn
    this.settleModes(); // the connect itself sends no mode
    return client;
  }

  /** Whether the session runs in the agent's plan mode. */
  get planning(): boolean {
    return this.modes.planning;
  }

  /** At a stop: tells the thread of a plan mode that will end with this process. */
  tellPlanLoss(): Promise<boolean> {
    return this.modes.tellPlanLoss();
  }

  /** Whether bypass waits for the plan's approval. */
  get bypassAfterPlan(): boolean {
    return this.modes.bypassAfterPlan;
  }

  /**
   * `/plan`, `/bypass-permissions` or the switches of a `set` (`PermissionModes.ask`). A `/stop`
   * ends what still waits to be given: `stopped`.
   */
  async ask(
    values: ModeValues,
    { signal, between }: AskOptions = {},
  ): Promise<Asked & { readonly stopped?: true }> {
    return this.untilStopped(
      async (stop) => {
        const either = signal === undefined ? stop : AbortSignal.any([signal, stop]);
        const asked = await this.modes.ask(values, { signal: either, between });
        // The line and the answer of this word say the settings, which need the model.
        const read = asked.beforeStart ? null : this.knowModel(either);
        if (read !== null) await read;
        return asked;
      },
      () => ({ stopped: true as const }),
    );
  }

  /**
   * `work` with the signal a `/stop` aborts (`settingWaits`); where the stop ended a wait of it,
   * what `stopped` answers.
   */
  private async untilStopped<T, S>(
    work: (stop: AbortSignal) => Promise<T>,
    stopped: () => S | Promise<S>,
  ): Promise<T | S> {
    const wait = new AbortController();
    this.settingWaits.add(wait);
    try {
      return await work(wait.signal);
    } catch (error) {
      // Only the wait's own cancel: another failure may follow a change.
      if (wait.signal.aborted && error === wait.signal.reason) return stopped();
      throw error;
    } finally {
      this.settingWaits.delete(wait);
    }
  }

  /**
   * What the thread would start with: the choice kept for it, else what the channel sets its next
   * thread to.
   */
  wantedStart(): StartChoice {
    const channel = this.deps.state.channel(this.channelId)?.defaults;
    const starting = this.starting;
    if (starting === null) return this.startChoice ?? channel ?? DEFAULT_CHOICE;
    return withModes(starting.base ?? channel ?? DEFAULT_CHOICE, starting.named);
  }

  /** A switch the owner chose goes into the start choice too, kept until the session is stored. */
  private keepChoice(values: ModeValues): void {
    const { state } = this.deps;
    const thread = state.thread(this.channelId, this.threadId);
    if (thread === null || thread.sessionId !== null) return;
    if (this.starting !== null) {
      this.starting = { ...this.starting, named: { ...this.starting.named, ...values } };
    }
    const kept = withModes(this.startChoice ?? thread.start ?? this.wantedStart(), values);
    // A queued prompt used the start's choice up: the entry alone keeps it, for the session built
    // after a restart.
    if (!this.submitted) this.startChoice = kept;
    state.setStart(this.channelId, this.threadId, kept);
  }

  /**
   * The setup lock, asked for here alone: a mode call a `/stop` marked that still holds it has its
   * process ended, so that the lock is freed as soon as something needs it, also while that stop
   * still waits.
   */
  private lockSetup(signal?: AbortSignal): Promise<() => void> {
    this.modes.abandonCall();
    return this.setupLock.acquire(signal);
  }

  /**
   * Reads the model of a live process where none is known: a session built again lost it, and
   * neither a line nor a `set`'s answer says settings without one. Under no lock, so that a read
   * that never answers holds no other word. `signal` (a `/stop`, a removal) ends the wait and is
   * not thrown, since what was asked is made all the same. Null where there is nothing to read.
   */
  private knowModel(signal?: AbortSignal): Promise<void> | null {
    const client = this.client;
    if (client === null || client === this.ending || this.meter.runs().model !== null) return null;
    let read = this.modelRead;
    if (read?.client !== client) {
      read = { client, done: this.meter.learnModel(client) };
      this.modelRead = read;
      const over = read;
      void read.done.finally(() => {
        if (this.modelRead === over) this.modelRead = null;
      });
    }
    return cancellable(read.done, signal).catch((error: unknown) => {
      if (!signal?.aborted) throw error;
    });
  }

  /** `knowModel` where plan is still to be sent. */
  private modelBeforePlan(signal?: AbortSignal): Promise<void> | null {
    return this.modes.planUnsent ? this.knowModel(signal) : null;
  }

  /** `PermissionModes.reconcile` under the setup lock, not waited for. */
  private settleModes(): void {
    // Taken before the lock, which nothing holds for a read.
    const read = this.modelBeforePlan();
    void (async () => {
      if (read !== null) await read;
      const release = await this.lockSetup();
      try {
        await this.modes.reconcile();
      } finally {
        release();
      }
    })().catch((error: unknown) => {
      if (error instanceof SessionClosed) return;
      logger.warning(`could not set a permission mode in ${this.where}: ${errorName(error)}`);
    });
  }

  /** `beforeStart`, once a start under way has finished. */
  private async stillBeforeStart(): Promise<boolean> {
    const release = await this.lockSetup();
    const early = this.beforeStart;
    release();
    return early;
  }

  /**
   * What the thread runs with, as the app selects by it (session settings design 3.5): the
   * model and the effort by value, the mode in force, and the stored bypass switch, which `mode`
   * hides while plan runs; `runs` names the mode in force where the agent has a word for it. `ran`: the full id of the model the agent last reported, which names
   * the model of a session whose own choice a close or a restart lost. The model reads `default`
   * where nothing says which runs (`knownSettings` tells).
   */
  settings(ran?: string | null): ThreadSettings {
    const { model, effort } = this.meter.runs(ran);
    // The agent's word for the mode in force, which tells the owner what Normal runs as.
    const runs = this.deps.agent.capabilities.permissionModes.names?.[this.modes.mode];
    return {
      model: model ?? DEFAULT,
      effort: effort ?? DEFAULT,
      mode: this.modes.planning ? "plan" : this.modes.bypassInForce ? "bypass" : "normal",
      bypass: this.modes.bypassSwitch,
      ...(this.modes.planning && !this.modes.planLost && { planStays: true as const }),
      ...(runs !== undefined && { runs }),
    };
  }

  /** What `/model` and `/effort` are judged against: `settings` with the switches left out. */
  ownSettings(): Choice {
    const { bypass: _on, planStays: _stays, runs: _runs, ...own } = this.settings();
    return own;
  }

  /** `settings`, or undefined while nothing says which model runs: a line leaves out what it does not know. */
  knownSettings(ran?: string | null): ThreadSettings | undefined {
    return this.meter.runs(ran).model !== null ? this.settings(ran) : undefined;
  }

  /**
   * `/model` or `/effort` typed in the thread: `decide` is given the settings once the session is
   * idle and connected, and `known` whether it says which model runs (`knownSettings`), and returns
   * what to set or the sentence that refuses the word, so that a word queued behind another is
   * judged against what the other left. It sets what changed on the
   * live session under the connect lock, since the seam's `setModel` wants an idle session and an
   * interrupt during it closes the session. A turn that runs is waited for; a stop before the
   * change is made drops it (`stopped`). `before-start`: the thread has no session yet, so
   * nothing is changed.
   */
  async changeSettings(
    kind: "model" | "effort",
    decide: (current: Choice, known: boolean) => Choice | string,
  ): Promise<"done" | "stopped" | "before-start" | { readonly refused: string }> {
    if (await this.stillBeforeStart()) return "before-start";
    return this.untilStopped(
      async (stop) => {
        for (;;) {
          const client = await this.ensureConnected();
          const release = await this.idleUnderLock(stop);
          // A close while waiting leaves the client this was to change: connect again.
          if (this.client !== client) {
            release();
            continue;
          }
          try {
            await this.meter.learnModel(client, stop);
            const next = decide(this.ownSettings(), this.knownSettings() !== undefined);
            if (typeof next === "string") return { refused: next };
            await this.meter.applySettings(client, kind, next);
          } finally {
            release();
          }
          return "done" as const;
        }
      },
      () => "stopped" as const,
    );
  }

  /**
   * No turn was ever queued in this thread: its next message is a first prompt, which starts the
   * session again (after a stop or a hold's Cancel, nothing was sent).
   */
  get neverRan(): boolean {
    const stored = this.deps.state.thread(this.channelId, this.threadId);
    return !this.submitted && (stored === null || stored.sessionId === null);
  }

  /**
   * No first prompt was sent and no start applied: a thread whose start was undone (a hold's
   * Cancel, a stop), which a word typed now cannot switch; its next message starts it again.
   */
  get beforeStart(): boolean {
    return this.neverRan && !this.setupApplied;
  }

  /**
   * A thread's start: `prepare` (what comes before the choice: the connect, the choice itself),
   * then the choice applied, all under the setup lock, so a `/bypass-permissions` or `/plan` typed
   * while the session connects waits for the start as it does while the choice is applied. The
   * modes of `wanted`, which need no model list, are taken before the lock is asked for, so such a
   * word writes its off at once. `prepare` reads the choice again after the connect, and each
   * switch no word chose meanwhile follows it. An aborted `signal` (the owner stopped the prompt) applies
   * nothing and rejects with its reason, the choice kept for the next prompt. The agent's own
   * failure leaves the choice the thread had before, an off said meanwhile included: a later
   * change of the channel's defaults is read again.
   */
  async start(
    wanted: () => Pick<StartChoice, "mode" | "bypass">,
    prepare: () => Promise<StartChoice>,
    signal?: AbortSignal,
  ): Promise<void> {
    const before = this.startChoice;
    // What an earlier, unsent start left in the process and the thread's entry.
    const left = this.setupLeft;
    // (sync) Marked and its takes written before the wait.
    this.setupApplied = true;
    const at = this.modes.startChoosing(wanted());
    this.starting = { base: before, named: {} };
    let applying = false;
    const release = await this.lockSetup();
    try {
      if (left) await this.dropSetup();
      this.startChoice = await prepare();
      // So that a restart before the session is stored starts with what is started with now.
      if (Object.keys(this.starting.named).length > 0) {
        this.deps.state.setStart(this.channelId, this.threadId, this.startChoice);
      }
      signal?.throwIfAborted();
      if (this.startEnded) throw new SessionClosed();
      applying = true;
      await this.applyChoice(this.startChoice, at);
    } catch (error) {
      // A failure before `applyChoice`, which undoes its own.
      if (!applying) {
        this.setupApplied = false;
        this.modes.resetWish();
      }
      // A close is the thread's own to carry on with (the next session starts again with the
      // choice), and a stop keeps what the prompt chose.
      if (!(error instanceof SessionClosed) && signal?.aborted !== true) {
        const off = this.startChoice?.bypass === false;
        this.starting = null;
        this.startChoice = before;
        if (off) this.startChoice = withModes(this.wantedStart(), { bypass: false });
      }
      throw error;
    } finally {
      this.starting = null;
      release();
    }
  }

  /**
   * End the start of a thread being forgotten: the model command of one applying its choice is
   * interrupted, as a stop does, and one still connecting applies nothing once it has connected
   * (else its model command, which may never answer, would hold the setup lock for good).
   */
  async interruptStart(): Promise<void> {
    this.startEnded = true;
    // An interrupt ends no mode call, and a forgotten thread's process has nothing to keep.
    this.modes.markCall();
    this.modes.abandonCall();
    const client = this.client;
    if (this.applying && client !== null) await this.interruptApplied(client);
  }

  /** Resolves once no start is under way (the setup lock is free). */
  async startSettled(): Promise<void> {
    (await this.lockSetup())();
  }

  /**
   * Apply what the thread starts with, before its first prompt. The effort is written from the
   * choice whatever state.json held (a restart can have left one; the words are refused before
   * the start). An effort the live client does not run at is set on it when the back end can
   * (`liveEffort`), and goes through a fresh client when it cannot (no prompt has been sent, so no
   * session is lost); then the model on the live client, then the modes (`startModes`): `normal`
   * applies and stores none, so the owner's own settings decide. Plan is session only, like
   * `/plan` (measured to make the first turn run in plan, SDK 0.3.332, 2026-11-30). With plan and
   * bypass after it, bypass is never set at the start. Measured 2026-09-30 (CLI 2.1.285): a model
   * set on the live session survives a resume and leaves the owner's own default alone, so the
   * daemon does not store the model. A failure undoes what was applied (`forgetSetup`) and goes
   * on. The caller holds the setup lock, which a word waits on (`start`).
   */
  private async applyChoice(choice: StartChoice, at: Chosen): Promise<void> {
    this.applying = true;
    const effort = choice.effort === DEFAULT ? null : choice.effort;
    try {
      this.deps.state.setEffort(this.channelId, this.threadId, effort);
      let client = await this.ensureConnected();
      if (!this.meter.runsAt(effort)) {
        if (this.deps.agent.capabilities.liveEffort && client.setEffort !== undefined) {
          await this.meter.changeEffort(client.setEffort.bind(client), effort);
        } else client = await this.reconnect();
      }
      if (choice.model !== DEFAULT && this.deps.agent.capabilities.models) {
        await client.setModel(choice.model);
      }
      await this.modes.startModes(choice, at);
    } catch (error) {
      try {
        await this.forgetSetup();
      } catch (undo) {
        logger.warning(`could not undo a failed setup in ${this.where}: ${errorName(undo)}`);
      }
      throw error;
    } finally {
      this.applying = false;
    }
  }

  /**
   * Undo a thread's start whose message was not sent (a failure, a stop, a hold's Cancel, or a restart
   * that kept what it wrote): the stored effort and bypass go back to never chosen, and the
   * client is dropped, since it carries the effort, the model and the mode, which the next
   * connect rebuilds. A no-op for a thread that ran a turn (its choices are the owner's) and
   * when there is nothing to undo.
   */
  async forgetSetup(): Promise<void> {
    if (!this.setupLeft) return;
    this.setupApplied = false;
    // First, so that a write that fails after it leaves no mode asked.
    this.modes.resetWish();
    await this.dropSetup();
  }

  /** Whether a start whose message was not sent left something of its choice behind. */
  private get setupLeft(): boolean {
    const stored = this.deps.state.thread(this.channelId, this.threadId);
    const left = stored !== null && (stored.effort !== null || stored.bypass !== null);
    return this.neverRan && (this.setupApplied || left);
  }

  /** The effort and the client of a start that is not to stand: the next connect reads anew. */
  private async dropSetup(): Promise<void> {
    this.deps.state.setEffort(this.channelId, this.threadId, null);
    // The process has saved nothing worth a notice before the first turn, and a wait would
    // add its exit to every new thread's start. Dropping it loses no plan: the next message
    // applies the start's choice again.
    await this.dropClient(false, "none");
  }

  /**
   * Close the live client and connect again, so `ensureConnected` starts it from state as it
   * is now: the way to a new effort for a back end that cannot change it live.
   */
  private async reconnect(): Promise<AgentSession> {
    // No loss: `applyChoice` sets the start's modes on the new client.
    await this.dropClient(true, "none");
    return this.ensureConnected();
  }

  /**
   * Before the owner's message reaches the session: the turns another process, a terminal,
   * wrote after the last message this session saved. When something was, the live process,
   * which never sees it, is closed, so the next connect resumes the record with it (a process
   * that loaded the session before would branch it, measured 2026-10-27). Not while a turn or
   * background work runs here, which the close would cut: the turns are still shown. Empty
   * when the agent cannot tell, or nothing was written.
   */
  async takeForeignTurns(): Promise<readonly ForeignTurn[]> {
    const { agent } = this.deps;
    const saved = this.saved;
    const sessionId = this.deps.state.thread(this.channelId, this.threadId)?.sessionId ?? null;
    if (!agent.capabilities.foreignTurns || agent.turnsAfter === undefined) return [];
    if (saved === null || sessionId === null || this.busy) return [];
    let found: ForeignTurns;
    try {
      found = await agent.turnsAfter(this.directory, sessionId, saved);
    } catch (error) {
      logger.warning(`could not read what a terminal wrote in ${this.where}: ${errorName(error)}`);
      return [];
    }
    if (!found.changed) return [];
    if (found.last !== null) this.saved = found.last;
    const turns = this.shownTurns(found);
    this.movedMidTurn = false;
    // Decided under the connect lock, after the read: a turn the agent opened by itself
    // meanwhile (a report, a loop's run) is never cut, and no start runs beside the close.
    const release = await this.connectLock.acquire();
    try {
      if (this.client !== null && this.idle && !this.reports.expected && !this.reports.reporting) {
        // No wait: the terminal already uses the same session id.
        await this.dropClientLocked(false);
      }
    } finally {
      release();
    }
    await this.announceUnsaved();
    return turns;
  }

  /**
   * A turn going on with no typed prompt is shown only after a move cut one: anything else with
   * no prompt before it is this process's own, saved late.
   */
  private shownTurns(found: ForeignTurns): readonly ForeignTurn[] {
    return this.movedMidTurn ? found.turns : found.turns.filter((turn) => turn.prompt !== null);
  }

  /**
   * What runs here in the background (`1 shell · 2 agents`) while a terminal wrote turns this
   * process never saw: sending beside it would branch the session, and `takeForeignTurns` does
   * not cut the work to resume. Empty when nothing runs, a turn runs here, nothing was written,
   * or the agent cannot tell. Reads only: the record's place is not moved.
   */
  async writtenBesideWork(): Promise<string> {
    const { agent } = this.deps;
    const running = this.runningKinds;
    const saved = this.saved;
    const sessionId = this.deps.state.thread(this.channelId, this.threadId)?.sessionId ?? null;
    if (running === "" || this.busy || this.client === null) return "";
    if (!agent.capabilities.foreignTurns || agent.turnsAfter === undefined) return "";
    if (saved === null || sessionId === null) return "";
    let found: ForeignTurns;
    try {
      found = await agent.turnsAfter(this.directory, sessionId, saved);
    } catch (error) {
      logger.warning(`could not read what a terminal wrote in ${this.where}: ${errorName(error)}`);
      return "";
    }
    return found.changed && this.shownTurns(found).length > 0 ? running : "";
  }

  /**
   * The owner chose to stop the background work so his message reaches what a terminal wrote:
   * the work ends with the process, drawn as `/stop` draws it, and the next connect resumes the
   * record. The ✅ is the owner's own act, as a `/stop`'s: the sweep after the ends would
   * otherwise tell him of an end he made. Nothing when a turn started here meanwhile: the
   * caller waits for its end and looks again.
   */
  async stopForTerminal(): Promise<void> {
    const client = this.client;
    if (client === null || this.busy) return;
    const tasks = this.reports.toStop();
    if (tasks.length > 0 && (await this.endWithProcess(client, tasks))) {
      this.react("done", { byOwner: true });
    }
  }

  /**
   * Under the `/status` line that opens the session in the terminal: what writing there now
   * would split, while a turn or background work runs here (two processes on one session
   * branch it, measured 2026-10-27).
   */
  private terminalWarnings(): string[] {
    const warnings: string[] = [];
    if (this.busy) {
      warnings.push(
        this.deps.agent.words.terminalContinue === null
          ? texts.STATUS_TERMINAL_TURN
          : texts.STATUS_TERMINAL_TURN_MOVE,
      );
    }
    const running = this.reports.runningKindsOf();
    if (running) warnings.push(texts.fill(texts.STATUS_TERMINAL_BACKGROUND, { counts: running }));
    return warnings;
  }

  private async dropClient(awaitExit: boolean, tellPlanLoss: boolean | "none"): Promise<void> {
    const release = await this.connectLock.acquire();
    try {
      await this.dropClientLocked(awaitExit, tellPlanLoss);
    } finally {
      release();
    }
    await this.announceUnsaved();
  }

  /**
   * `dropClient` for a caller that holds the connect lock. What the agent reports it could not
   * save, and a plan mode that ended with the client (`tellPlanLoss`), are kept: the caller posts
   * them with `announceUnsaved` once it let go of the lock. `none`: a start drops its own client,
   * and nothing is lost.
   */
  private async dropClientLocked(
    awaitExit: boolean,
    tellPlanLoss: boolean | "none" = true,
  ): Promise<void> {
    this.settleGoalDebt();
    const reader = this.reader;
    this.reader = null;
    const client = this.client;
    this.client = null;
    if (client !== null) {
      if (tellPlanLoss === "none") this.modes.dropped();
      else this.modes.lost(tellPlanLoss);
    }
    // No process is left to work on anything, and nothing promises that an `abandon` follows.
    if (client !== null) this.agentRuns.endAll();
    this.showThreadStatus();
    if (reader !== null) {
      reader.cancel();
      await reader.settled();
    }
    if (client !== null) await this.disconnect(client, awaitExit);
  }

  /**
   * During a stop: bring the thread's activity line up to date. Once only background tasks are
   * left it says which ones the restart waits for (`threadActivity`), since only the owner knows
   * whether a task (a dev server, a watcher) ever ends. A line and not a message: a message
   * would notify, and would stay in the thread after the restart. Where the chat draws no
   * activity line (it declares none, or refuses this app one), a message says it, once: a
   * restart that waits without a word is worse than one notification.
   */
  async showRestartWait(): Promise<void> {
    this.showThreadStatus();
    // No call when the root already shows it. A ❌ shown with ⏳ kept in the state (a reply that
    // never landed) stands.
    if (this.reacts && this.lastStatus === "working" && !this.errorStanding) {
      this.thread.showStatus?.(this.rootStatus("working"))?.catch(() => {});
    }
    // Only a drawn activity line says it: a chat with none, or one refused it, gets the message.
    if (this.deps.chat.capabilities.activityLine && this.thread.activityRefused !== true) return;
    if (this.toldWaiting || this.busy) return;
    const held = this.reports.runningKindsOf({ awaitedOnly: true });
    if (held) {
      this.toldWaiting = true;
      this.restartWaitNotice = await this.thread.withdrawableNotice(
        texts.fill(texts.RESTART_WAITS_MESSAGE, { counts: held }),
      );
    }
  }

  /**
   * The restart's wait ends with the session's close: the notice that said what the stop waited
   * for no longer holds, so it is withdrawn, once. On the relay the withdrawal is queued here and
   * reaches the relay at the next start, so a stop with no restart keeps the notice until the
   * bot starts again. Memory only: a crash leaves it standing.
   */
  private async withdrawRestartWait(): Promise<void> {
    const notice = this.restartWaitNotice;
    if (notice === null) return;
    this.restartWaitNotice = null;
    await this.thread.withdraw(notice).catch(() => false);
  }

  /**
   * The thread as this session writes it. What a flow posts through it, outside the session,
   * counts as written here: the chat sets the activity line again.
   */
  get threadChat(): ThreadChat {
    return this.thread;
  }

  /**
   * A message of the app's was posted in this thread outside the session: the chat clears a
   * thread's activity line when the app replies, so it is set again.
   */
  threadWritten(): void {
    this.thread.written();
  }

  /**
   * Interrupt the running turn, deny its pending approvals and stop this thread's background
   * tasks. Every turn of this session not yet sent to the agent is dropped with a note: the
   * queued ones, and the one the worker has taken while the process starts. A hold open in this
   * thread is always cancelled too, silently (whoever waits on it tells the owner `Not sent.`
   * once it wakes). A mode call that has not answered is marked: its process is ended at once when
   * the stop undoes a start, else only when something needs the setup lock (`lockSetup`), so a
   * call that answers keeps its process. Null when the only effects were a hold cancelled or turns
   * dropped: the
   * owner already reads `Not sent.` or the note, and a further notice would only repeat it.
   */
  async stop({ removal = false }: { readonly removal?: boolean } = {}): Promise<boolean | null> {
    // (sync) The mode call out as the stop begins is the only one it may abandon.
    this.modes.markCall();
    this.removal = removal;
    this.reports.stopBegins();
    for (const wait of this.settingWaits) wait.abort(new Cancelled());
    // (sync) With no hold open, nothing waits between the call and the lines below.
    const hold = this.deps.holds.cancel(this.channelId, this.threadId);
    const { caught, queued, dropping } = this.dropUnsent();
    // Stopped work is the owner's act: its end is not told him, here or at a later check.
    if (hold !== null || caught !== null || queued.length > 0) this.endOwed = false;
    let stopped: boolean | null;
    try {
      stopped = await this.stopWork(hold);
    } finally {
      await dropping;
    }
    if (stopped !== false || (queued.length === 0 && caught === null)) return stopped;
    // Only submitted turns were dropped. A taken one is dropped by the worker, which then ends
    // the root; the queued ones end it here, as a stopped shell does.
    await this.reactDoneIfIdle(undefined, { byOwner: true });
    return null;
  }

  private async stopWork(hold: Pending | null): Promise<boolean | null> {
    const held = hold !== null;
    if (hold !== null) await this.requests.deleteRequest(hold.messageId);
    // A shell command of the owner's that runs is stopped like a turn, and the rest still stops.
    const shell = this.shellStop !== null;
    this.shellStop?.abort();
    if (shell) this.react("done", { byOwner: true });
    const client = this.client;
    if (client === null) return shell ? true : held ? null : false;
    const tasks = this.reports.toStop();
    // Tasks the agent says live and the core never saw start.
    const unseen = this.liveTasks.filter((taskId) => !tasks.includes(taskId));
    // Whatever names the thread as worked on is work to stop: a task that has just ended by
    // itself included, which leaves the agent about to open the turn that reports it (1.3 to
    // 1.8 s later, measured on Claude Code 2.1.302) and carry on from there.
    if (!this.busy && tasks.length === 0 && !this.workingAside) {
      // A start being applied may be inside the agent's own model command, a turn no reply
      // shows: the interrupt ends it, and the start then fails into `forgetSetup`; the stopped
      // prompt says `Not sent.` itself.
      // A thread never run, or one whose start the stop undoes, has nothing to keep in its
      // process: one that answers neither its mode call nor the interrupt would hold the thread.
      if (this.applying || this.neverRan) this.modes.abandonCall();
      if (this.applying) await this.interruptApplied(client);
      return shell ? true : held ? null : false;
    }
    // What the agent said it was doing is void once the owner stops it. It says `idle` only
    // after an interrupted turn's result (recorded 2026-10-14), and no recording holds what it
    // says after a task stopped with no turn running. Its next word counts again.
    this.agentState = null;
    this.endOwed = false;
    this.showThreadStatus();
    // Only background tasks, or the report of one, are left. Stopping them one by one makes the
    // agent open a turn of its own to react 1-2 s later and carry on; closing its
    // process ends them all for good, and the owner's next message resumes the session.
    for (const taskId of tasks) {
      this.reports.drawCut(taskId);
    }
    if (!this.busy && (await this.endWithProcess(client, tasks))) {
      this.react("done", { byOwner: true });
      return true;
    }
    // A denial `denyAll` triggers below resolves `askOwner`'s own wait, whose `finally`
    // would otherwise race this method's own closing ✅ back to working; this flag makes it
    // skip that instead. `finish` or `abandon` clears it once this turn's own tail ends.
    // With prompts sent and no turn yet, the next turn is not the one this stop cut (it may not
    // even exist): it reacts working as any turn does, and its end owes the root a ✅.
    // (An open request means a turn runs, whatever `active` says yet.)
    const gap =
      this.deps.agent.capabilities.promptDuringTurn &&
      this.active === null &&
      this.prompts.pending.length > 0 &&
      !this.waitingForOwner;
    if (gap) {
      this.stopInGap = true;
      // In the same stretch as the interrupt, before any prompt the owner writes after it: only
      // what the agent was sent before the interrupt can be cut with the turn.
      if (this.deps.agent.capabilities.declaredState) {
        this.prompts.markGap();
      }
    } else this.interrupting = true;
    const turn = this.active;
    // A turn whose result is in has its renderer closing: a stop then is the next turn's.
    if (turn !== null && !turn.ended) {
      turn.renderer.stopAsked();
    } else if (!gap && this.prompts.pending.length > 0) this.stopAtBoundary = true;
    this.stopTail = this.stopTail ?? new Event();
    for (const messageId of this.requests.denyAll()) await this.requests.deleteRequest(messageId);
    try {
      await client.interrupt();
    } catch (error) {
      // A query already closed refuses the request; the tasks below still stop.
      logger.warning(`could not interrupt ${this.where}: ${errorName(error)}`);
    }
    this.reports.dropReports();
    for (const taskId of [...tasks, ...unseen]) {
      this.reports.cutTask(taskId);
      try {
        await client.stopTask?.(taskId);
      } catch (error) {
        // it may have ended meanwhile; the others still stop
        logger.warning(`could not stop a task in ${this.where}: ${errorName(error)}`);
      }
    }
    // A stop the owner gave is not an error, and he is not told of it: he has just given it.
    // `react` clears `errorStanding`, so a later idle sweep shows the same ✅ and `setStatus`
    // drops the persisted ⏳. A turn that began meanwhile after a stop in the gap owns the root's
    // status now, and its end sets the ✅.
    if (!(gap && this.active !== null)) this.react("done", { byOwner: true });
    return true;
  }

  /**
   * (sync) Whether something of the senders `removed` is in the agent (#771): the running turn, a
   * prompt handed over and not begun, a task that runs or owes its report, or the job list. The
   * session is then stopped whole, since one task or one prompt of it cannot be stopped alone.
   */
  worksFor(removed: ReadonlySet<string>): boolean {
    return [
      this.origins.running,
      ...this.prompts.sent.map((turn) => turn.origins),
      this.origins.ofTasks(this.aliveTasks()),
      this.origins.jobs,
    ].some((senders) => [...senders].some((sender) => removed.has(sender)));
  }

  /**
   * (sync) Takes out the prompts not yet handed to the agent, for a stop or, with `theirs`, for a
   * removal, which takes those alone and says why (#771). With a turn in hand the worker names
   * the queued ones with it; with none they are said here (`dropping`).
   */
  private dropUnsent(theirs?: (turn: Turn) => boolean) {
    const { caught, queued } = this.prompts.catchUnsent(theirs);
    if (theirs !== undefined) {
      for (const turn of queued) turn.senderRemoved = true;
      if (caught !== null) caught.senderRemoved = true;
    }
    const dropping = caught === null ? this.dropStopped(queued) : Promise.resolve();
    return { caught, queued, dropping };
  }

  /**
   * (sync) Drops the prompts of the senders `removed` not yet handed to the agent, and stops a
   * shell command of theirs that runs: nothing else of the session is touched. Settles once that
   * command's stop was told; null when none ran, the only thing here that is stopped.
   */
  dropPromptsOf(removed: ReadonlySet<string>): Promise<void> | null {
    const { caught, queued, dropping } = this.dropUnsent((turn) =>
      turn.origins.some((sender) => removed.has(sender)),
    );
    if (caught === null && queued.length === 0) return null;
    const running = caught !== null && caught.shell !== null && this.shellStop !== null;
    if (running) {
      this.shellStop?.abort();
      if (this.active === null) this.react("done", { byOwner: true });
    }
    const done = dropping.then(() => this.reactDoneIfIdle(undefined, { byOwner: true }));
    if (running) return done;
    done.catch((error: unknown) => {
      logger.warning(`could not end a removal's drop in ${this.where}: ${errorName(error)}`);
    });
    return null;
  }

  private sentOrigins(): string[] {
    return this.prompts.sent.flatMap((turn) => turn.origins);
  }

  /** The tasks that run or still owe their report. None the agent said live outlives its process. */
  private aliveTasks(): string[] {
    const live = this.client === null ? [] : this.liveTasks;
    return [...live, ...this.reports.runningTaskIds(), ...this.reports.owedTasks()];
  }

  /**
   * What the live session has loaded (`loadedContext`), for `/memory` and `/skills`; its process
   * is started when it has none, as `/help` does for the commands. Called only with the
   * capability; a session that declares it and lacks the member is an error, never an empty list.
   */
  async loaded(): Promise<LoadedContext> {
    const client = await this.ensureConnected();
    if (client.loaded === undefined) throw new Error("the agent session lists nothing it loaded");
    return client.loaded();
  }

  /**
   * `/terminal`: close this session's process so a terminal takes the session up. A turn
   * running here is cut by the close without an interrupt, so the terminal continues it by
   * itself (the agent's `words.terminalContinue`); its reply ends with a line saying where it
   * went, and the messages queued behind it are not sent. Background work ends with the
   * process, drawn as `/stop` draws it. The session keeps its thread, id, bypass and effort:
   * the next message resumes it. `cut` when a turn was cut, `idle` otherwise.
   */
  async moveToTerminal(): Promise<"cut" | "idle"> {
    await this.marks.dropMark();
    this.endOwed = false; // the owner ends the work, one a hold kept untold included
    const removal = this.cancelHold();
    if (removal !== null) await removal;
    // Work on its way to the agent is work to cut too: a turn taken or queued, a start in
    // progress, a shell command of the owner's, whose end would start a process again.
    const sending = this.prompts.toSend || this.shellStop !== null;
    const client = this.client;
    if (!this.busy && !sending) {
      if (client === null) return "idle";
      const tasks = this.reports.toStop();
      // Also with no task left to draw the end of: a report still awaited goes with the process.
      const works = tasks.length > 0 || this.workingAside;
      if (works && (await this.endWithProcess(client, tasks))) {
        this.react("done", { byOwner: true });
        return "idle";
      }
      const release = await this.connectLock.acquire();
      try {
        if (this.idle) {
          await this.dropClientLocked(false);
          return "idle";
        }
      } finally {
        release();
        await this.announceUnsaved();
      }
    }
    // A turn that started while the idle path waited for the lock is cut too, and said so.
    const cut = this.busy;
    this.agentState = null;
    this.endOwed = false;
    const requests = this.requests.requestMessages();
    try {
      await this.endProcessThenSettle(requests, { awaitExit: false, tellPlanLoss: true });
      const unsent = this.prompts.takeUnsent();
      await this.abandon(cut ? texts.MOVED_TO_TERMINAL : texts.MOVED_BEFORE_SENT, {
        more: unsent,
        because: texts.BECAUSE_MOVED,
        callsStopped: true,
      });
      await this.leaveLoop().catch(() => {});
      if (cut) this.movedMidTurn = true;
    } finally {
      this.interrupting = false;
      this.react("done", { byOwner: true });
      this.idleTimerCheck();
    }
    return cut ? "cut" : "idle";
  }

  /**
   * Close the agent's process, which ends its background tasks (measured 2026-10-18, Claude
   * Code 2.1.302: none survives), and draw each task's end as the agent would report it. The
   * session keeps its thread, id, bypass and effort: `ensureConnected` resumes it. False, with
   * nothing done, when a turn started while this waited for the lock.
   */
  private async endWithProcess(client: AgentSession, tasks: readonly string[]): Promise<boolean> {
    // Held until the ends are drawn: a process resumed meanwhile would deliver its own word on
    // the lost tasks into the middle of them.
    const release = await this.connectLock.acquire();
    // The reader kept dispatching while the lock was taken: a report turn that started meanwhile
    // is a running turn, which the caller interrupts instead. From here to the reader's cancel in
    // `dropClientLocked` nothing awaits, so no turn can start in between.
    if (this.busy) {
      release();
      return false;
    }
    // Set once the `finally` below has taken the stop's read back: an answer after it would stay
    // and win over a newer one.
    let over = false;
    this.endOwed = false; // the owner ends the work
    try {
      this.reports.markStopped(tasks);
      // The turn-end message the stop draws names the model and the context. The read starts while the
      // process lives, and the close does not wait for it: a CLI that never answers a control
      // request would hold the lock for good, and the SDK rejects a request still pending when
      // the query closes (sdk.mjs 0.3.302). Used only if it answered before the process ended.
      let answered = false;
      void client.contextUsage().then(
        (usage) => {
          if (over) return;
          this.meter.closing(usage);
          answered = true;
        },
        () => {},
      );
      this.interrupting = true;
      await this.dropClientLocked(false);
      await this.leaveLoop().catch(() => {});
      // An approval a background agent waits on goes with the process, as in a stopped turn.
      for (const messageId of this.requests.denyAll()) await this.requests.deleteRequest(messageId);
      if (!answered) {
        this.meter.closing(null);
        logger.warning(`the context usage did not answer before the stop closed ${this.where}`);
      }
      for (const taskId of tasks) {
        await this.dispatch({
          type: "task_ended",
          taskId,
          status: "stopped",
          summary: "",
          durationMs: null,
          calls: null,
          callId: null,
          report: null,
          reportSent: false,
          foldNamed: false,
        });
      }
      // A report the agent was about to open, or a task's notification still on its way, went
      // with the process: what waited on them ends now, as when none comes. A
      // resumed process's word on such a task is not shown, as for a stopped one.
      for (const expiry of this.cutTimers) expiry.cancel();
      const notComing = this.reports.giveUp();
      if (notComing !== null) {
        await notComing;
      } else {
        // The end these draw is the owner's `/stop`: he is not told of it.
        await this.reports.sweepClosedOut(undefined, { unreported: true });
        await this.reactDoneIfIdle(undefined, { byOwner: true });
      }
    } finally {
      this.interrupting = false;
      over = true;
      this.meter.closing(null);
      release();
      await this.announceUnsaved();
    }
    this.idleTimerCheck();
    return true;
  }

  private async interruptApplied(client: AgentSession): Promise<void> {
    try {
      await client.interrupt();
    } catch (error) {
      logger.warning(`could not interrupt a start in ${this.where}: ${errorName(error)}`);
    }
  }

  /** The end lines of the agents `stop()` ended that no reply was open to say, once: the answer to the stop says them. */
  takeStopEnds(): string[] {
    return this.reports.takeStopEnds();
  }

  /**
   * Return once the reply `stop()` cut short has ended, so what is posted next sits under its
   * ending and its turn-end message. Waits at most STOP_TAIL_WAIT, and not at all when the stop
   * interrupted no turn (it stopped background tasks only).
   */
  async stopLanded(): Promise<void> {
    const tail = this.stopTail;
    if (tail === null || tail.isSet) return;
    const waiting = new AbortController();
    try {
      await Promise.race([
        tail.wait(waiting.signal),
        this.deps.clock.sleep(STOP_TAIL_WAIT, waiting.signal),
      ]);
    } finally {
      waiting.abort(new Cancelled()); // whichever of the two still waits leaves
    }
  }

  /**
   * A channel's stop ends the goals too, which a thread's stop leaves set, as the terminal's Esc
   * does (the maintainer, 2026-10-21). Called in the stop's synchronous start: from here no
   * prompt reaches the agent before the goal is dropped (`payGoal`), whatever the stop awaits.
   * The prompts sent before the stop still run, extended by the goal (docs/limits.md).
   */
  oweGoalDrop(): void {
    const client = this.client;
    if (
      client === null ||
      client.clearGoal === undefined ||
      !this.deps.agent.capabilities.goals ||
      !this.goalCleared.isSet
    ) {
      return;
    }
    this.goalCleared.clear();
    this.goalDrop = new Task((signal) => this.payGoal(client, signal));
  }

  /**
   * The channel stop's answer: returns once the goal is dropped when the session is idle after
   * the stop, and at once when a turn is still to run, which pays the debt when it ends.
   */
  async dropGoal(): Promise<void> {
    const drop = this.goalDrop;
    if (drop === null) return;
    await this.stopLanded();
    if (this.isIdle()) await drop.settled();
  }

  /**
   * Drops the goal of a session whose agent process is still open, on an idle session under the
   * connect lock: a command sent into a turn would hide its records. Whether
   * there was a goal is not asked: one set before a restart is not known here. A closed process
   * is not started again for it; the debt is settled and its goal resumes with the next message.
   */
  private async payGoal(client: AgentSession, signal: AbortSignal): Promise<void> {
    try {
      await this.stopLanded();
      const release = await this.idleUnderLock(signal);
      try {
        if (client.clearGoal === undefined || this.closed || this.client !== client) return;
        await cancellable(client.clearGoal(), signal);
        this.goal = null;
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        logger.warning(`could not drop the goal of ${this.where}: ${errorName(error)}`);
      } finally {
        release();
      }
    } finally {
      this.goalCleared.set();
    }
  }

  /** A closed process is not started again for the goal: the debt ends, the goal resumes later. */
  private settleGoalDebt(): void {
    this.goalDrop?.cancel();
    this.goalDrop = null;
    this.goalCleared.set();
  }

  private stopTailEnded(): void {
    const tail = this.stopTail;
    this.stopTail = null;
    tail?.set();
  }

  /**
   * The channel's directory, session and mode, then the turn-end message's values one per line, or why
   * the agent cannot start. Starts the client like `/help` does, since model and context come
   * from it.
   */
  async status(): Promise<string> {
    let data: TurnEndFields | null = null;
    let markedRepository: Repository | null = null;
    let unavailable: string[] = [];
    let gone = false;
    let usable = true;
    try {
      await this.ensureConnected();
      this.meter.refreshUsage();
      await this.meter.usageSettled();
      ({ fields: data, untrusted: markedRepository } = await this.meter.turnEndData(
        this.meter.sessionTokens,
      ));
    } catch (error) {
      // Not an answer to give: the word is refused as a message is, and nothing changed.
      if (error instanceof StartsBlocked) throw error;
      if (error instanceof DirectoryUnavailable) {
        unavailable = [error.message];
        usable = false;
      } else if (error instanceof SessionGone) {
        // This call is the one that found it gone: `ensureConnected` already closed the
        // session over it, which is not the race the check below guards against.
        unavailable = [error.message];
        gone = true;
      } else {
        // the status still answers, with what a prompt would get
        logger.warning(
          `could not read the turn-end message's values for the status in ${this.where}: ${errorName(error)}`,
        );
        unavailable = [
          texts.fill(texts.named(texts.ERROR_REPLY, this.names), { error: errorName(error) }),
        ];
      }
    }
    // Not with a folder no session can start in: that is what the owner acts on first.
    const untrusted = usable ? await this.untrustedLines(markedRepository) : [];
    // The agent's title is read with the turn-end message's values, before the check below: it is the last
    // await of this call, so a close that came while it ran is seen.
    const stored = this.deps.state.thread(this.channelId, this.threadId);
    const sessionId = stored?.sessionId ?? null;
    const title = sessionId ? await this.readTitle(sessionId) : null;
    // A title the turn's end missed (written a moment after it) reaches the root now too.
    if (title !== null) void this.title.refresh();
    // The daemon closed the session (shutdown, an idle close) while this call was reading it.
    if (this.closedFlag && !gone) throw new SessionClosed();
    const fields =
      data === null
        ? []
        : formatStatusFields(data, this.now(), (text) => this.deps.chat.code(text, "reference"));
    const here = this.workingDirectory;
    if (data !== null && here && here !== this.directory) {
      // The branch and the changes below describe this folder, not the thread's own.
      fields.unshift(
        texts.fill(texts.STATUS_WORKING, { directory: this.deps.chat.code(here, "reference") }),
      );
    }
    const running = this.reports.runningKindsOf();
    if (running) fields.push(texts.fill(texts.STATUS_BACKGROUND, { counts: running }));
    for (const job of this.scheduledJobs) {
      fields.push(
        texts.fill(texts.STATUS_LOOP, {
          cadence: this.deps.chat.code(cadenceOf(job), "reference"),
          prompt: this.deps.chat.escape(promptOf(job), "reference"),
        }),
      );
    }
    const activity = this.activity();
    const head = [
      texts.fill(texts.STATUS, {
        directory: this.deps.chat.code(this.directory, "reference"),
        session: sessionId || "new",
      }),
    ];
    // Left out with a folder the line above cannot use: its `cd` would fail there.
    const terminal = this.deps.agent.words.terminal;
    if (sessionId && usable && terminal !== null)
      head.push(
        terminalLine(terminal, this.directory, sessionId, (text) =>
          this.deps.chat.code(text, "reference"),
        ),
        ...this.terminalWarnings(),
      );
    if (title) {
      head.push(
        // On one line, as the root shows it: a title set from a pasted text may hold a break.
        texts.fill(texts.STATUS_TITLE, {
          title: this.deps.chat.escape(title.replace(/\s+/g, " ").trim(), "reference"),
        }),
      );
    }
    // A mode call under way is over before the mode is read.
    (await this.lockSetup())();
    const state = texts.fill(texts.named(texts.STATUS_STATE, this.names), {
      mode: this.modes.shownMode,
      // Only a turn's first event carries the version, never the start (measured).
      version: this.cliVersion || (this.client !== null ? texts.VERSION_PENDING : "not started"),
      activity,
    });
    // Last: a line after a quote would read as part of it. The root's text is the chat's own
    // markup, shown as it was written. A message past the chat's limit is split by the chat at
    // line breaks, and every line of the quote carries its mark.
    const prompt = stored?.rootPrompt
      ? [
          texts.fill(texts.STATUS_PROMPT, {
            quote: quoted(stored.rootPrompt, (piece) => this.deps.chat.escape(piece, "words")),
          }),
        ]
      : [];
    return [...head, state, ...fields, ...unavailable, ...untrusted, ...prompt].join("\n");
  }

  /** `doing` as a thread's `/status` says it: with the queue on a turn and on a request. */
  private activity(): string {
    const queued = this.prompts.queued;
    if (this.doing === "waiting") return texts.fill(texts.ACTIVITY_WAITING, { queued });
    if (this.busy) return texts.fill(texts.ACTIVITY_BUSY, { queued });
    return this.doing === "working" ? texts.DOING_WORKING : texts.DOING_IDLE;
  }

  /**
   * What tells the owner which repositories below the thread's folder still need the agent's
   * trust; nothing for an agent that keeps no record of trust.
   */
  private async untrustedLines(also: Repository | null): Promise<string[]> {
    try {
      return await untrustedNotice(
        this.deps.agent,
        this.directory,
        this.names,
        (text) => this.deps.chat.code(text, "reference"),
        also,
      );
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      // The status still answers, without the list.
      logger.warning(
        `could not look for repositories to trust in ${this.where}: ${errorName(error)}`,
      );
      return [];
    }
  }

  /**
   * The agent's title for the session, or null when it has none or cannot be read: `/status` then
   * leaves the line out and says nothing of it beyond a log line.
   */
  private async readTitle(sessionId: string): Promise<string | null> {
    try {
      return await this.title.read(sessionId);
    } catch (error) {
      logger.warning(`could not read the session's title for ${this.where}: ${errorName(error)}`);
      return null;
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** Whether another process of the machine is updating pardner (`SessionDeps.updating`). */
  private async updatingElsewhere(): Promise<boolean> {
    return (await this.deps.updating?.()) ?? false;
  }

  /**
   * Stop the session. The running reply ends with a line saying why, and one note names the
   * messages that were sent or queued and will never be answered, so no stream is left open.
   * `silent` (a deletion's close, deletion design 3.7) writes neither: the note quotes the prompts, and one of them
   * may be the deleted one. It still tells of a plan mode that ends here, which quotes nothing,
   * unless the thread is being `forgotten`.
   *
   * `doneClosing` always fires, from a `finally`: a step below failing must not leave a
   * rebuilt session's `ensureConnected` waiting on it forever, or `closeAll` hanging at
   * shutdown, or the manager's map holding a session nothing can ever evict.
   */
  async close(
    reason: string = texts.ENDED_SHUTDOWN,
    awaitExit = false,
    silent = false,
    forgotten = false,
    { removal = false }: { readonly removal?: boolean } = {},
  ): Promise<void> {
    if (removal) this.removal = true;
    // (sync) Read before anything below settles it back to idle. A close that cuts anything
    // short (a shutdown or a restart's drain, most likely: `busy` alone misses a queued or
    // taken turn and a task that outlived its own turn, which `idle` already accounts for)
    // gets ❌, unless the next start takes the work up again (`resumes`); the idle close, always called on an idle session, never does, and only finishes
    // a change of the status still on its way (`ThreadChat.settleStatus`).
    const cutShort = !this.idle;
    // at the end of a stop, a session whose only unfinished work is a background
    // task the stop does not wait for (`TaskBook.mayHaveOrderedRestart`) ended its turn well; the task
    // is most likely its own wait for the new process. ✅, as `/stop` would show.
    const onlySkipped = cutShort && this.draining && this.restartReady;
    // the one thing this close cut was the close of a reply whose turn had ended.
    // Its answer is whole: ✅, as that turn would have shown.
    let endedWell = false;
    // A thread this stop marked goes on at the next start (#632): nothing here says it ended.
    const resumes = !forgotten && !silent && this.marks.goesOn;
    if (resumes) this.cutProcessEnded = new Event();
    // (sync) With the line below: the modes' last write, made before a next session can exist,
    // and before anything is posted. A write that fails stops no close: `closeAll` waits on it.
    try {
      this.modes.lost(!forgotten);
    } catch (error) {
      logger.warning(
        `could not store the modes of ${this.where} as it closes: ${errorName(error)}`,
      );
    }
    this.closedFlag = true;
    // A deletion, or a stop that closes, is the owner's act; work a restart takes up again has
    // not ended.
    if (silent || forgotten || resumes) this.endOwed = false;
    // In the same step: from here a held window looks up the next session's runs, or none, and
    // asks these no more how a run ended.
    this.agentRuns.endAll();
    try {
      // A snapshot taken before any cancellation below, not `denyAll`'s own return list read
      // afterward: a request whose handler ends first has left `Approvals` by then, and its
      // message must go either way. Deleting each message here does not depend on the handler
      // ever seeing a decision.
      const requestsToDelete = this.requests.requestMessages();
      if (resumes) {
        await this.endProcessThenSettle(requestsToDelete, { awaitExit, tellPlanLoss: !forgotten });
      } else {
        // The worker may hold the connect lock while the agent starts: cancelled first.
        await this.cancelTasks();
        // A daemon word may be starting the client on its own. Its start finishes, then the
        // reader it started is cancelled and its client closed below: no process outlives the
        // session, and none resumes the session id the next one will resume.
        const release = await this.connectLock.acquire();
        try {
          await this.cancelTasks();
          // A start in flight at the close may have connected since: its mode goes too, before
          // `abandon` posts anything.
          if (this.client !== null) this.modes.lost(!forgotten);
        } finally {
          release();
        }
        await this.requests.settleRequests(requestsToDelete);
      }
      // A turn the worker took but had not sent yet is in no queue.
      let unsent = this.prompts.takeUnsent();
      // A removal's close says nothing and cancels the worker, which may not have ended what the
      // stop caught: ended here, with what the agent holds and has not begun. A restart's prompt is
      // left to `abandon`, which keeps it unanswered.
      if (removal) {
        const own = owners(this.undelivered(this.active, unsent).dropped);
        await this.endUnsent(own);
        unsent = unsent.filter((turn) => !own.includes(turn));
      }
      const line = resumes ? texts.CUT_FOR_RESTART : texts.fill(texts.ENDED, { reason });
      endedWell = await this.abandon(line, {
        more: unsent,
        because: texts.BECAUSE_SHUTDOWN,
        silent,
        resumes,
      });
      if (this.client !== null) {
        const client = this.client;
        this.client = null;
        this.settleGoalDebt();
        // The caller says whether the process may exit on its own: a shutdown keeps its time,
        // since launchd kills the job 60 s after `bootout`.
        await this.disconnect(client, awaitExit);
        await this.announceUnsaved();
      }
    } finally {
      if (this.predecessor !== null) {
        // This object's own predecessor may still be mid-teardown: `ensureConnected` never ran
        // here (this session closed with no turn ever submitted), so nothing else has waited
        // on it yet. `doneClosing` must never fire before it does, or a session built after
        // this one could resume the same id while an earlier one is still exiting (the chain,
        // not just the direct predecessor, must be honoured).
        await this.predecessor.wait();
        this.predecessor = null;
      }
      // Only now, with every task cancelled: a round trip to the chat must not hold those up.
      // A loop with runs shown is over with its session, however it closed.
      await this.leaveLoop().catch(() => {});
      // Before the chat's own close, which may end what a withdrawal needs. The relay only queues
      // it: the withdrawal reaches the relay at the next start.
      await this.withdrawRestartWait();
      await this.thread.close();
      // The last chance a change still only debounced gets, and the last chance of a reply
      // whose end failed and whose retry is still waiting: each reply once.
      let lost = false;
      const replies = this.openReplies();
      for (const reply of replies) {
        try {
          lost = !(await reply.settle()) || lost;
        } catch {
          lost = true;
        }
      }
      if ((onlySkipped || endedWell) && !lost) {
        await this.setStatus("done");
      } else if ((cutShort && !resumes) || lost) {
        // Awaited, not `react`. Before `doneClosing`/`onClosed`, not after: those let the
        // manager evict this session and hand the same root to a freshly built one right away,
        // whose own first status strips every other one: this ❌ must already be on the root
        // before that race can even start. An answer that never reached the chat keeps the
        // persisted status (below), so the next start's repair still says so.
        await this.setStatus("error", { unlanded: lost });
      } else if (this.reacts) {
        // a session reads idle as soon as its turn ends, while its reader may
        // still be between the two calls that move ⏳ to ✅, and `cancelTasks` above stops it
        // there. No call when the root already reads as asked. A 🔄 asked last goes back to ⏳:
        // the stop that waited is over, and the root must not say it after the restart.
        if (this.lastStatus === "working" && !this.errorStanding) {
          await this.thread.showStatus?.("working");
        } else await this.thread.settleStatus?.();
      }
      // Whatever this close cut is over, a reply that never landed included.
      if (this.endOwed) await this.endWork();
      // Crash repair: a graceful close is not what repair is for, whatever is
      // still live in the chat when it ends, so this thread's fields end up empty either way.
      // Best-effort: a failed write here must never skip `doneClosing`/`onClosed`.
      try {
        this.deps.state.clearRepair(this.channelId, this.threadId, { keepOpen: lost });
        if (lost) {
          this.deps.state.setStatusPending(this.channelId, this.threadId, "working", "error");
        }
      } catch (error) {
        logger.warning(
          `could not clear state.json's crash-repair fields for ${this.where}: ${errorName(error)}`,
        );
      }
      // A start the worker gave up may still be launching: its process is closed before
      // `doneClosing`, or a session built after this one could resume the same id meanwhile.
      // Waited for last, so the chat is settled while the agent is still coming up.
      await Promise.allSettled([...this.abandoned]);
      // Only now: the agent's process (if any) has had its chance to flush and exit, or
      // closing failed partway through and there is nothing left worth waiting for either way.
      this.doneClosing.set();
      this.onClosed?.();
    }
  }

  private async cancelTasks(): Promise<void> {
    // Every task is cancelled before any is awaited: a reader left running while the worker
    // stops could still end a turn and record its session after a rebind. The timers of the
    // report wait and of cut prompts go too: none should outlive the session, and a stray one
    // firing after would try to post a closing through one that is already gone.
    const tasks = [
      this.worker,
      this.reader,
      ...this.reports.timers(),
      this.idleExpiry,
      ...this.cutTimers,
    ].filter((task): task is Task => task !== null);
    for (const task of tasks) task.cancel();
    for (const task of tasks) await task.settled();
  }

  /**
   * Closes `client` and keeps what the agent reported it could not save, once per client; the
   * caller posts it with `announceUnsaved`, outside the connect lock. `awaitExit`: the agent may
   * let its process exit on its own first (`AgentSession.close`). Never throws.
   */
  private async disconnect(client: AgentSession, awaitExit: boolean): Promise<void> {
    try {
      const { unsaved } = await client.close({ awaitExit });
      if (unsaved !== null && !this.reportedClients.has(client)) {
        this.reportedClients.add(client);
        this.unsavedReports.push(unsaved);
      }
    } catch (error) {
      logger.warning(
        `could not close ${this.deps.agent.name} in ${this.where}: ${errorName(error)}`,
      );
    }
  }

  /**
   * Posts what a client that went away left to say: one notice per report `disconnect` kept, then
   * the line of a plan mode that ended with it. A failed post is logged, never thrown.
   */
  private async announceUnsaved(): Promise<void> {
    for (const unsaved of this.unsavedReports.splice(0)) {
      const cause = texts.UNSAVED_CAUSES[unsaved.cause];
      const text = unsaved.conversation
        ? texts.fill(texts.named(texts.UNSAVED_CONVERSATION, this.names), { cause }) +
          (unsaved.settings ? ` ${texts.UNSAVED_SETTINGS_TOO}` : "")
        : texts.fill(texts.named(texts.UNSAVED_SETTINGS, this.names), { cause });
      try {
        await this.post(text);
      } catch (error) {
        logger.warning(`could not post a notice in ${this.where}: ${errorName(error)}`);
      }
    }
    await this.modes.announcePlanLost();
  }

  private async connect(
    sessionId: string | null,
    effort: string | null,
    signal?: AbortSignal,
  ): Promise<AgentSession> {
    const valid = this.meter.storedEffort(effort);
    // What the session's shell commands get, so that their git is the thread's.
    const shellVariables = await cancellable(this.recorder.mark(this.ref), signal);
    // Of a client the session holds: one it let go of tells it nothing.
    let started: AgentSession | null = null;
    const moved = (mode: PermissionMode): void => {
      if (started === null || started !== this.client || started === this.ending) return;
      this.modes.moved(mode);
    };
    const starting = this.deps.agent.start(
      {
        folder: this.directory,
        resume: sessionId,
        model: null,
        // A model set by command survives a resume by itself (measured); the effort a command
        // set does not, so the daemon stores it per thread and passes it back here.
        effort: valid,
        ...(shellVariables !== null && { shellVariables }),
      },
      {
        permission: (request, signal) =>
          this.requests.answering(request, signal) as Promise<PermissionAnswer>,
        question: (request, signal) =>
          this.requests.answering(request, signal) as Promise<QuestionAnswer>,
      },
      this.daemonActions(),
      moved,
    );
    void starting.then(
      (client) => {
        started = client;
      },
      () => {},
    );
    try {
      return await cancellable(starting, signal);
    } catch (error) {
      if (signal?.aborted) {
        // The start goes on by itself: a process nobody holds is closed when it is there, and
        // `close` waits for that.
        const closing = starting.then(
          async (client) => {
            await this.disconnect(client, false);
            await this.announceUnsaved();
          },
          () => {},
        );
        this.abandoned.add(closing);
        closing.finally(() => this.abandoned.delete(closing));
      }
      throw error;
    }
  }

  /**
   * What the model may ask the daemon to do: only when the agent declares it, and a member only
   * when the chat can serve it. Undefined when no member is present, so no tool is offered empty.
   */
  private daemonActions(): DaemonActions | undefined {
    if (!this.deps.agent.capabilities.daemonActions) return undefined;
    const limit = this.deps.chat.fileLimit;
    const { share } = this.thread;
    if (!this.deps.chat.capabilities.fileUpload || limit === undefined || share === undefined) {
      return undefined;
    }
    const target = { share: share.bind(this.thread), written: () => this.thread.written() };
    return {
      // Read at the call: `folder_changed` moves the working folder.
      share: (path, signal) =>
        shareFile(
          this.directory,
          this.workingDirectory ?? this.directory,
          target,
          limit,
          path,
          signal,
          (text) => this.deps.chat.code(text, "notice"),
        ),
    };
  }

  /**
   * Cuts the turn by ending the agent's process, then settles the open requests: a live process
   * takes a denial for the owner's refusal, and whatever resumes the session would read one. The
   * worker waits on the cut turn (or holds the connect lock through a start) and the reader would
   * draw what the process still says: both go first. Cancelled again under the lock, as `close`
   * does: a start that finished meanwhile left a reader.
   */
  private async endProcessThenSettle(
    requests: readonly (MessageId | null)[],
    end: { readonly awaitExit: boolean; readonly tellPlanLoss: boolean },
  ): Promise<void> {
    // (sync) As a stop: no handler's `finally` shows working over the end that follows.
    this.interrupting = true;
    this.shellStop?.abort();
    try {
      await this.cancelTasks();
      const release = await this.connectLock.acquire();
      try {
        await this.cancelTasks();
        await this.dropClientLocked(end.awaitExit, end.tellPlanLoss);
      } finally {
        release();
        await this.announceUnsaved();
      }
    } finally {
      this.cutProcessEnded?.set();
    }
    await this.requests.settleRequests(requests);
  }

  private async work(signal: AbortSignal): Promise<void> {
    // Closed (the SessionGone branch of `ensureConnected`, most likely) ends the loop instead
    // of looping back to an empty queue nothing will ever fill again.
    // An agent that takes a prompt into a running turn is sent every prompt at once.
    const atOnce = this.deps.agent.capabilities.promptDuringTurn;
    while (!this.closedFlag) {
      const turn = await this.prompts.next(signal);
      // No `await` may come between the two lines: `stop()` relies on a turn out of the queue
      // being in the worker's hands.
      this.prompts.took(turn);
      try {
        // Before the connect, which would put the new process in the plan the mark keeps.
        if (turn.shell === null && turn.restart === null) await this.giveUpMark(turn, signal);
        await this.ensureConnected(signal);
        this.meter.refreshUsage();
        if (turn.shell !== null) {
          // A command runs only when nothing does, as the terminal runs one typed while busy;
          // a stop or a drain that comes meanwhile drops it below.
          // The debt first: the idle check must follow the clear, which a report turn may open into.
          await this.goalCleared.wait(signal);
          if (atOnce) await this.untilIdle(signal);
          // A drain that has begun runs no command; one that begins while it runs drops it below.
          if (this.draining) {
            await this.dropForDrain(turn);
            continue;
          }
          // The command has not started (`shellStarted`): a stop before it keeps it from running.
          if (this.prompts.stopped(turn)) {
            await this.endStopped(turn, signal);
            continue;
          }
          if (!(await this.runShell(turn, turn.shell, signal))) {
            this.prompts.letGo();
            // The stop that cut the command also dropped the messages queued behind it.
            const queued = this.prompts.takeCaught();
            await this.dropStopped(queued);
            // A removal stopped it alone: another's work whose end it held is told now.
            if (turn.senderRemoved) await this.reactDoneIfIdle(signal, { byOwner: true });
            this.idleTimerCheck();
            continue;
          }
          // Its output is a prompt that is not the mark's own, given up as for a message.
          await this.giveUpMark(turn, signal);
          // The run can take minutes: the process may have been lost meanwhile.
          await this.ensureConnected(signal);
        }
        if (!atOnce && !this.reports.atRest) await this.reports.untilRest(signal);
        // The agent runs a command after the turn, never folded into it, and its replay can come
        // after its own text (measured 2026-11-09): it waits like a `!`, and the checks below
        // follow the wait.
        // A channel stop's goal is dropped before any prompt after it reaches the agent.
        await this.goalCleared.wait(signal);
        if (atOnce && this.isCommand(turn.prompt)) await this.untilIdle(signal);
        // A stop or a drain during either wait starts no process for a turn it ends.
        if (this.draining) {
          await this.dropForDrain(turn);
          continue;
        }
        if (this.prompts.stopped(turn)) {
          await this.endStopped(turn, signal);
          continue;
        }
        if (!(await this.gate(turn, signal))) continue;
        this.marks.markSent(turn);
        // Nothing is sent behind a command until its turn has ended: its replay can come after
        // its own text (measured 2026-11-09), so a prompt sent now could take its turn.
        if (!atOnce || this.isCommand(turn.prompt)) await turn.done.wait(signal);
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        this.prompts.leave();
        if (this.prompts.stopped(turn)) {
          // A connect that failed under a turn the owner stopped is not an error to tell.
          await this.endStopped(turn, signal);
        } else if (
          error instanceof DirectoryUnavailable ||
          error instanceof SessionGone ||
          error instanceof SessionClosed ||
          error instanceof StartsBlocked
        ) {
          this.prompts.unsend(turn);
          await this.fail(turn, error.message, { error: true });
          // A resume prompt refused for good: the thread has said why.
          const forGood = error instanceof DirectoryUntrusted || error instanceof SessionGone;
          if (forGood && turn.restart !== null) await this.marks.dropMark();
          this.idleTimerCheck(); // a no-op if this also closed the session
        } else {
          // a failed turn must not stop this thread's queue
          logger.error(`turn failed in ${this.where}: ${errorName(error)}`);
          this.prompts.unsend(turn);
          await this.fail(
            turn,
            texts.fill(texts.named(texts.ERROR_REPLY, this.names), { error: errorName(error) }),
            {
              error: true,
            },
          );
          this.idleTimerCheck(); // the session stays alive; may need arming again
        }
        // The prompt that held the session's end back is gone: the turn-end message an earlier end owes
        // is drawn now, on the reply of that work (a prompt that never started is never named).
        await this.showTurnEndIfEnded(signal);
      }
    }
  }

  /**
   * A prompt that is not a restart mark's own gives the mark up, under the setup lock, so that a
   * plan the process is being put in is either taken or not yet asked. A `/stop` leaves the wait,
   * and neither it nor a drain gives anything up here.
   */
  private async giveUpMark(turn: Turn, signal: AbortSignal): Promise<void> {
    let dropping: Promise<unknown> = Promise.resolve();
    await this.untilStopped(
      async (stop) => {
        const release = await this.lockSetup(AbortSignal.any([signal, stop]));
        // (sync) A drain and a stop raise their flags before their first await.
        if (!this.draining && !this.prompts.stopped(turn)) dropping = this.marks.dropMark();
        release();
      },
      () => {},
    );
    await dropping;
  }

  /**
   * Sends `turn` once the process takes what was asked of it (`PermissionModes.reconcile`), under
   * the setup lock, so that no mode call is under way. False when the turn was dropped instead,
   * and ended here.
   */
  private async gate(turn: Turn, signal: AbortSignal): Promise<boolean> {
    // How often a process went, or was ended, before this turn could be sent.
    let gone = 0;
    for (;;) {
      // A drain or a stop starts no process for a turn it ends.
      if (this.draining) {
        await this.dropForDrain(turn);
        return false;
      }
      if (this.prompts.stopped(turn)) {
        await this.endStopped(turn, signal);
        return false;
      }
      const client = await this.ensureConnected(signal);
      // A `/stop` leaves the wait, also for a mode call that never answers. Undefined: once more.
      const sent = await this.untilStopped(
        async (stop) => {
          const either = AbortSignal.any([signal, stop]);
          let release = () => {};
          let reconciling: Promise<unknown> = Promise.resolve();
          try {
            release = await this.lockSetup(either);
            // (sync) From each check to what follows it: a drain and a stop raise their flags
            // before their first await.
            if (this.draining || this.prompts.stopped(turn)) return undefined;
            const live = () => this.client === client && this.ending !== client;
            let stuck: { readonly error: unknown } | null = null;
            if (live()) {
              const settling = this.modes.reconcile();
              reconciling = settling;
              stuck = await cancellable(settling, either);
            }
            // A resume prompt whose mark kept plan does not wait for another process: not
            // resumed.
            if (!live() && (turn.restart === null || this.marks.keptMark?.plan == null)) {
              if (++gone > 1) {
                throw stuck?.error ?? new Error("the process ended before the prompt");
              }
              return undefined;
            }
            if (this.draining || this.prompts.stopped(turn)) return undefined;
            // A resume prompt goes only while its mark stands, to a process in the plan mode the
            // mark kept.
            if (turn.restart !== null && !this.resumable(client)) return false;
            this.prompts.sending(turn);
            await cancellable(client.send({ id: turn.uuid, content: turn.prompt }), signal);
            return true;
          } finally {
            // The lock goes once no mode call of this turn is under way.
            void reconciling.then(release, release);
          }
        },
        () => undefined,
      );
      if (sent === undefined) continue;
      if (!sent) await this.endUnsentResume(turn, signal);
      return sent;
    }
  }

  /** Follow the client's events until they end; whatever ends them, release the thread. */
  private async read(client: AgentSession, signal: AbortSignal): Promise<void> {
    let reason = texts.named(PROCESS_EXITED, this.names);
    const events = client.events[Symbol.asyncIterator]();
    this.requests.readerStarted();
    try {
      for (;;) {
        const next = await cancellable(events.next(), signal);
        if (next.done) break;
        const event = next.value;
        if (event.type === "process_lost") {
          reason = event.reason;
          break;
        }
        try {
          await this.dispatch(event, signal);
        } catch (error) {
          if (error instanceof Cancelled) throw error;
          // one event that fails to render must not end it all
          logger.error(`could not render a message in ${this.where}: ${errorName(error)}`);
        }
        this.requests.noteCall(event);
        // A task event or a turn's own end (through `dispatch`) may leave the session idle
        // again, or may end it: re-armed or cancelled here either way.
        this.idleTimerCheck();
      }
    } catch (error) {
      if (error instanceof Cancelled) {
        // Whoever cancelled the reader closes the client: the events it still held are dropped.
        events.return?.().catch(() => {});
        throw error;
      }
      reason = errorName(error);
    }
    logger.error(`session reader stopped in ${this.where}: ${reason}`);
    // A request still waiting for a call's start is denied below (`settleRequests`).
    this.requests.readerEnded();
    if (this.client === client) {
      this.client = null;
      // (sync) Before anything below is posted.
      this.modes.lost();
    }
    this.settleGoalDebt();
    try {
      // Nobody is left to take an answer: the requests of the lost process go as `close` sends
      // them, with `interrupting` up so no handler's `finally` shows working again over the ❌
      // (`abandon` clears it). A request that waited is a loss: `abandon` may find nothing else.
      const requests = this.requests.requestMessages();
      if (requests.length > 0) this.reactError();
      this.interrupting = true;
      try {
        await this.requests.settleRequests(requests);
      } finally {
        // Whatever the chat did meanwhile, the turn is released.
        try {
          await this.abandon(
            texts.fill(texts.named(texts.ERROR_REPLY, this.names), { error: reason }),
            {
              error: true,
              because: texts.named(texts.BECAUSE_STOPPED, this.names),
            },
          );
        } finally {
          // After the run the process lost was in, whose card `abandon` closes: the loop's end
          // is the last message, and no card is posted below it.
          await this.leaveLoop().catch(() => {});
        }
      }
    } finally {
      await this.disconnect(client, false);
      await this.announceUnsaved();
      // The session stays alive (not closed): the next turn reconnects. `abandon` settles it
      // from outside this loop's own per-event check above, so it needs its own call.
      this.idleTimerCheck();
    }
  }

  /**
   * Whether `promptId` names a prompt this session sent and the agent took: it renders nothing
   * and starts no turn. One taken with no turn running comes right before the events of the
   * turn that prompt gets of its own. One that arrives inside a running turn means the agent
   * took the prompt into that turn, which then ends with one result for both (measured
   * 2026-10-06, CLI 2.1.286): `finish` releases it.
   *
   * The session never waits for a replay: the back end makes `prompt_taken` only of a record
   * whose uuid it sent, and an id that names no prompt still held as sent (in `sent`, or the
   * active turn's own) is ignored. A replay with no turn running names the prompt of the turn
   * that starts next (`whoseTurn`), whatever the session was waiting for. The worker sends one
   * prompt at a time unless the agent declares `promptDuringTurn`; a turn then takes in as many
   * as were sent.
   */
  private acknowledge(promptId: string): boolean {
    const active = this.active;
    const sent = [...this.prompts.sent, ...(active?.turn ? [active.turn] : [])];
    const turn = sent.find((candidate) => candidate.uuid === promptId);
    if (turn === undefined) return false;
    // A replay is proof the prompt runs: it is no longer in doubt, before its turn opens (a
    // compaction can come first, `auto-compact.jsonl`).
    this.prompts.replayed(turn);
    if (active === null) {
      if (!this.announced.includes(turn)) this.announced.push(turn);
    } else if (!active.taken.includes(turn)) {
      active.taken.push(turn);
      this.origins.folded(turn.origins);
    }
    return true;
  }

  /**
   * The capability `event` needs that the agent does not declare, or null. Such an event is
   * not shown or acted on: a back end that sends one is at fault.
   */
  private undeclared(event: SessionEvent): string | null {
    const declared = this.deps.agent.capabilities;
    if ("parentCallId" in event && event.parentCallId !== null) {
      return declared.subagents ? null : "subagents";
    }
    switch (event.type) {
      case "compaction_started":
      case "compaction_ended":
      case "compacted":
        return declared.compaction ? null : "compaction";
      case "report_started":
        return declared.backgroundTasks ? null : "backgroundTasks";
      case "notification_folded":
        return declared.backgroundTasks && declared.foldedNotifications
          ? null
          : "foldedNotifications";
      case "state_changed":
        return declared.declaredState ? null : "declaredState";
      case "tasks_live":
        return declared.backgroundTasks && declared.declaredTasks ? null : "declaredTasks";
      case "limits_changed":
        return declared.usageLimits ? null : "usageLimits";
      case "next_prompt":
        return declared.nextPrompts ? null : "nextPrompts";
      case "message_saved":
        return declared.foreignTurns ? null : "foreignTurns";
      case "model_changed":
        return declared.models ? null : "models";
      case "goal_changed":
        return declared.goals ? null : "goals";
      case "scheduled_jobs":
      case "scheduled_run_started":
        return declared.scheduledJobs ? null : "scheduledJobs";
      case "task_started":
      case "task_progress":
      case "task_updated":
      case "task_ended":
        return this.book.refused(event);
      default:
        return null;
    }
  }

  private async dispatch(event: SessionEvent, signal?: AbortSignal): Promise<void> {
    const missing = this.undeclared(event);
    if (missing !== null) {
      logger.warning(`ignored a ${event.type} event in ${this.where}: the agent has no ${missing}`);
      return;
    }
    this.recorder.note(this.ref, event, this.workingDirectory ?? this.resolved);
    if (this.steps.note(event)) this.stateChanged();
    // The families are plain steps and every wait is made here: an `await` of an async step, or of
    // an answer given at once, would hold what follows one microtask longer, long enough for a
    // `/stop` or a prompt to get in.
    const state = this.onState(event, signal);
    if (state === "over") return;
    if (state !== "on") {
      await state;
      return;
    }
    this.reports.followStep(event);
    const task = isTaskEvent(event) ? event : null;
    if (this.ofTaskBeforeResume(event, task)) return;
    if (task?.type === "task_started") {
      this.origins.taskStarts(task.taskId, task.parentTaskId, this.sentOrigins());
    }
    let facts = NO_TASK;
    if (task !== null) {
      const said = this.reports.sayEnd(task);
      if (said.write !== null) await said.write;
      if (said.facts === null) return;
      facts = said.facts;
      const holder = this.reports.endTask(task, facts);
      if (holder !== undefined) {
        const ending = this.reports.feedBegins(task, facts.stopped);
        try {
          if (!facts.waiting) await holder.feed(task);
        } finally {
          this.reports.feedOver(ending);
        }
        if (this.reports.fedHolder(task, holder, facts.stopped)) {
          this.trackLanding(await holder.closeOut(signal), this.reply(holder));
          this.showThreadStatus(); // the task's end may change what the line says
          // `/stop` already reacted ✅ itself; skipped so a stopped task's end does not show it
          // a second time. The turn-end message is the stop's end all the same.
          if (facts.stopped) await this.showTurnEndIfEnded(signal);
          else await this.reactDoneIfIdle(signal);
        }
        return;
      }
    }
    // What is left goes to the turn: fed to the reply of its call, or to the turn that runs or
    // opens.
    const call = callOf(event);
    const origin = call ? this.reports.originOf(call) : null;
    if (origin !== null) {
      this.onCall(event);
      if (!facts.waiting) await origin.feed(event);
      this.reports.fedCall(event, origin);
      return;
    }
    if (this.active === null) {
      const opening = this.offTurn(event, task, facts.stopped, signal);
      if (opening === null) return;
      if (opening instanceof Promise) {
        await opening;
        return;
      }
      await this.startTurn(opening.worded, opening.run, opening.cutShaped);
      // A report turn has no prompt behind it: only now does `threadActivity` read it.
      this.showThreadStatus();
    }
    const active = this.active;
    if (active === null) return; // abandoned while the turn's opening was written
    this.onTurn(event, active);
    if (!facts.waiting) await active.renderer.feed(event);
    this.reports.fedTurn(event, active.renderer);
    if (event.type !== "turn_ended") return;
    this.endTurn(event);
    // The turn stays active until its reply is closed: the turn-end message is read first, and a
    // drain that saw this thread idle meanwhile would exit before the reply's end, leaving
    // its stream open.
    let turnStopped = false;
    try {
      try {
        turnStopped = await this.finish(active, event, signal);
      } finally {
        const well = event.ending === "done";
        if (this.releaseTurn(active, turnStopped, well)) await this.marks.judgeMark();
      }
      const told = this.tellTurnEnd(active, turnStopped, signal);
      if (told !== null) await told;
      // The loop may have ended with this turn, the owner's or a run's.
      await this.endLoopIfOver();
    } finally {
      this.turnEnding = false;
      this.showThreadStatus();
      void this.title.refresh();
      if (!active.authFailed) this.meter.refreshUsageAfterTurn();
    }
  }

  /** The events of the session and of its agent: most end here, the others go on. */
  private onState(event: SessionEvent, signal?: AbortSignal): StateEnd {
    switch (event.type) {
      case "limits_changed":
        this.meter.limitsChanged();
        return "over";
      case "next_prompt":
        // Offered where the owner writes only while no turn runs and no prompt is owed or on its
        // way: else it belongs to a turn before.
        if (this.busy || this.promptOwed() || this.promptOnItsWay(this.ref)) {
          return "over";
        }
        if (this.deps.chat.capabilities.nextPromptHint) {
          return Promise.resolve(this.thread.suggestNext?.(event.text));
        }
        return "over";
      case "scheduled_run_started":
        // Said with no turn running, right before the run's first event: inside a running turn the
        // line would land in that turn's reply. A chat with the loop card shows the run there.
        if (
          this.active === null &&
          !this.deps.chat.capabilities.loopCard &&
          this.deps.chat.capabilities.scheduledRunLine
        ) {
          return Promise.resolve(this.thread.scheduledRun?.(this.now()));
        }
        return "over";
      case "prompt_taken":
        // Known or not (a prompt a guess already settled is no longer sent): the turn it
        // starts is the owner's.
        if (this.active === null) this.promptReplayed = true;
        if (this.acknowledge(event.promptId)) {
          return this.headTaken(event.promptId);
        }
        return "over";
      case "state_changed":
        // The state first, so the activity line does not read working beside the drop; a
        // repeated idle still ends the wait.
        if (event.state !== this.agentState) {
          this.agentState = event.state;
          this.showThreadStatus();
        }
        if (event.state === "idle") return this.endCutWait(signal);
        return "over";
      case "tasks_live":
        this.liveTasks = event.taskIds;
        this.showThreadStatus();
        return "over";
      case "report_started":
        this.reports.nameReport(event.taskId);
        return "over";
      case "notification_folded":
        return this.reports.folded(event.taskId) ?? "over";
      case "effort_observed":
        this.meter.effortObserved(event.level);
        return "over";
      case "effort_changed":
        this.meter.effortChanged(event.level);
        return "over";
      case "model_changed":
        this.meter.modelChanged(event.model, this.active !== null);
        return "over";
      case "folder_changed":
        this.workingDirectory = event.folder;
        return "over";
      case "message_saved":
        this.saved = event.message;
        return "over";
      case "scheduled_jobs":
        this.jobs = event.jobs;
        this.origins.jobsListed(event.jobs.map((job) => job.id));
        this.jobsListedAt = this.deps.clock.time();
        // The last job going is what lets the idle close run again.
        this.idleTimerCheck();
        return this.endLoopIfOver();
      case "goal_changed": {
        const { state, condition } = event.goal;
        this.goal = state === "set" || state === "not_met" ? condition : null;
        // A check and an achievement are lines of the running turn's reply.
        break;
      }
      case "session_started":
        this.cliVersion = event.agentVersion;
        // Recorded as soon as the agent reports it, not only at the turn's end, so a
        // still-running first turn is already this session id's holder and `/resume` cannot
        // put a second process on the same transcript.
        if (event.sessionId !== null) {
          this.deps.state.setSession(this.channelId, this.threadId, event.sessionId);
        }
        this.reports.turnAnnounced();
        break;
      case "message_ended":
        // An agent may title a session while its first turn still runs: the root does not wait
        // for that turn's end. A subagent's message says nothing about the session.
        if (event.parentCallId === null && !this.title.settled) void this.title.refresh();
        break;
      case "turn_ended":
        break;
      case "compaction_started":
      case "compaction_ended": {
        // A compaction opens with a status the agent repeats while it lasts, and ends 14 to 37
        // seconds later in the recordings (2026-10-08, CLI 2.1.292). The back end says each
        // once.
        const compacting = event.type === "compaction_started";
        // A compaction shrinks the context: a share read before it is no longer true.
        if (compacting) this.meter.forgetContext();
        if (compacting !== this.compacting) {
          this.compacting = compacting;
          this.showThreadStatus();
        }
        break;
      }
      default:
        break;
    }
    return "on";
  }

  /**
   * True for an event of a task the resumed session never saw start, told before the first event
   * of a turn: it is dropped.
   */
  private ofTaskBeforeResume(event: SessionEvent, task: TaskEvent | null): boolean {
    if (!this.resumedAtStart) return false;
    if (TURN_EVENTS.has(event.type)) {
      this.resumedAtStart = false;
      return false;
    }
    return task !== null && event.type !== "task_started" && !this.book.knows(task.taskId);
  }

  /** What is noted of an event of a call before the reply that holds the call is fed. */
  private onCall(event: SessionEvent): void {
    if (event.type !== "agent_error") return;
    // A subagent's failed request: the category only, as for the turn's own (`onTurn`).
    logger.warning(
      `${this.deps.agent.name} reported a subagent's error in ${this.where}: ${event.category}`,
    );
  }

  /**
   * An event of no reply's call with no turn running: held, dropped, or the start of a turn.
   * Answers how to open that turn, the call the event ends with, or null when it is over.
   */
  private offTurn(
    event: SessionEvent,
    task: TaskEvent | null,
    stopped: boolean,
    signal?: AbortSignal,
  ): Opening | Promise<void> | null {
    if (event.type === "turn_ended" && this.reports.saidNothing(event)) {
      this.storeSession(event.sessionId);
      return this.reports.nothingReported(signal);
    }
    // A task started by no call, while an owner prompt is sent and no report turn is
    // expected, is that prompt's: a skill with `context: fork` typed as a command (`/review`
    // → `/review`) runs its agent before the turn's first message (recorded:
    // `skill-fork-command.jsonl`, CLI 2.1.283, the only recording with no call id). Its
    // turn starts now, so its line shows while it works.
    const startsOwnerTurn =
      event.type === "task_started" &&
      event.callId === null &&
      this.prompts.anyOwed &&
      !this.reports.expected;
    // Whether the turn opens with its own words: the case in which a prompt's replay is
    // known to come first (`whoseTurn`).
    let worded = false;
    if (!startsOwnerTurn) {
      if (task !== null) {
        // A task that ends between turns is reported in a turn of the agent's own, or not at all.
        this.reports.holdTask(task, stopped);
        return null;
      }
      // A hook that failed between turns (a background agent's, a session's start): no reply is
      // open to say it, so the next one opens with it.
      if (event.type === "hook_failed") {
        this.reports.holdFailure(event);
        return null;
      }
      // A compaction comes before every event of its turn that shows something, on
      // `/compact` and on an automatic compaction at a turn's start (recorded:
      // `compact.jsonl`, `auto-compact.jsonl`, CLI 2.1.292). The turn starts when the
      // compaction does, so a report turn that compacts first is not given up on after
      // `INJECTED_TURN_WAIT`, and at the latest with the boundary, whose line the reply
      // shows. Only a turn that is due starts so: with no prompt sent and no report awaited,
      // either event would open a reply that no result is known to end.
      const turnDue = this.prompts.anyOwed || this.reports.expected;
      const compaction =
        (event.type === "compacted" || event.type === "compaction_started") && turnDue;
      // A refusal opens a turn the same way: a fork or a side question that falls back
      // while the thread is idle (`scope: local`) has no result to end a reply it would open.
      if (event.type === "model_refused" && !turnDue) return null;
      if (!TURN_EVENTS.has(event.type) && !compaction) return null;
      worded = !compaction;
      if (callOf(event)) {
        // A subagent's own event, whose call no reply holds: an agent continued by a
        // message to it, in a daemon that never saw the call that first started it (recorded:
        // `report-turn-agent-resume.jsonl`, CLI 2.1.286, whose events name that first call,
        // not the one that sent the message). It is no turn of the conversation's, so it starts none
        // and takes no owner prompt's.
        return null;
      }
    }
    // A turn another session's message opens says so first: it is no run of a loop. A
    // subagent's message needs no such test: `report_started` came first, and `opensRun` is
    // false while a report is awaited.
    const run = worded && task === null && event.type !== "peer_message" && this.opensRun();
    // A turn a stop in the gap cut at its start shows nothing before its end, which says a
    // prompt started it: it is the turn of the prompt at the head of `sent`, in doubt or not,
    // since the agent runs its prompts in the order sent (a second stop can cut a prompt the
    // first cut left in doubt). One the agent started itself never takes a prompt in doubt, nor
    // one whose end does not name that prompt among those it answered (a scheduled run's end
    // names none, and says the agent started it where the agent can tell). With no name the prompt stays in doubt for the wait to drop,
    // and the turn goes to the next prompt owed: a real cut that names none (no such result was
    // seen, 2026-11-10) then tells that prompt not sent, which no thread is left stuck for.
    const head = this.prompts.sent[0];
    const cutShaped =
      event.type === "turn_ended" &&
      event.startedBy === "owner" &&
      event.steps === 0 &&
      this.stopInGap &&
      head !== undefined &&
      event.answers.includes(head.uuid);
    return { worded, run, cutShaped };
  }

  /** What the running turn notes of an event before its reply is fed. */
  private onTurn(event: SessionEvent, active: ActiveTurn): void {
    if (event.type === "agent_error") {
      // The category only: the words Claude Code wrote about it go to the thread.
      logger.warning(
        `${this.deps.agent.name} reported an error in ${this.where}: ${event.category}`,
      );
      if (event.kind === "authentication") {
        active.authFailed = true;
        this.deps.login.authenticationFailed();
      }
    }
    if (event.type === "turn_ended" && event.ending === "error") this.deps.login.turnFailed();
    if (event.type === "call_started" || event.type === "text_delta" || event.type === "text") {
      active.acted = true;
    }
    // Before the feed, which writes the turn's final text: a `/stop` during that write is the
    // next turn's.
    if (event.type === "turn_ended") active.ended = true;
  }

  /** Keep the session id a turn's result names, when it names one: an empty one is none, unlike at `session_started`. */
  private storeSession(sessionId: string | null): void {
    if (sessionId) this.deps.state.setSession(this.channelId, this.threadId, sessionId);
  }

  /** The running turn's result, as it stands before its reply is closed. */
  private endTurn(event: TurnEnded): void {
    this.meter.turnRan(event.steps);
    // A `Working…` that shows stays until the turn-end message is drawn, so the thread's bottom never
    // goes blank between the two; a line that shows something else, or nothing, is not turned
    // into it, and a stop clears it at once, as `interrupting` already does.
    this.turnEnding = this.threadActivity()?.kind === "working";
  }

  /** Releases the turn whose reply closed. False for one cut before it did. */
  private releaseTurn(active: ActiveTurn, turnStopped: boolean, well: boolean): boolean {
    if (turnStopped) this.turnEnding = false;
    // A turn cut before its reply closed stays the active one, for `abandon` to end.
    if (active.cut) return false;
    this.active = null;
    this.noTurn.set();
    this.compacting = false;
    // Before the status, so that the thread is not told idle between two report turns.
    this.reports.turnOver();
    this.origins.turnEnds(this.aliveTasks(), well);
    this.showThreadStatus(); // whichever way it ended, `/stop` included
    return true;
  }

  /**
   * What the chat is told of a turn that ended: the promise of the one call that tells it, or
   * null when nothing is owed. Asked with the turn no longer active: `finish` alone still reads
   * busy.
   */
  private tellTurnEnd(
    active: ActiveTurn,
    turnStopped: boolean,
    signal?: AbortSignal,
  ): Promise<void> | null {
    // `/stop` already reacted ✅ itself; the stop's end is the session's end all the same.
    if (turnStopped) {
      return active.afterStop
        ? this.reactDoneIfIdle(signal, { byOwner: true })
        : this.showTurnEndIfEnded(signal);
    }
    // A run that took no prompt in changed no status of its own and owes no turn-end message;
    // one that asked for an approval left the root at work, which its end settles.
    const ownerTurn = !active.run || active.taken.length > 0;
    const moved = this.lastStatus === "working" || this.lastStatus === "waiting";
    if (ownerTurn || moved) return this.reactDoneIfIdle(signal);
    // A prompt that failed while the run went on left its end owed, and nothing else looks again.
    this.tellWorkEnded();
    return null;
  }

  /**
   * Show `state` on the thread's root, asked for at once and never awaited: a status must
   * never delay a turn, and the chat makes the changes in the order asked and swallows their
   * failures.
   */
  private react(state: SessionStatus, change: StatusChange = {}): void {
    const shown = this.setStatus(state, change);
    this.showThreadStatus();
    shown.catch(() => {});
  }

  /**
   * The one place the session's status changes: the status asked of the chat last
   * (`lastStatus`), whether an error stands (`errorStanding`, set here synchronously, since what
   * the chat shows changes only once it has answered), the root's status in `state.json` for
   * crash repair, and what the root shows; null leaves the root with none. Resolves once the
   * chat has answered. `unlanded`: an answer never reached the chat, and `state.json` keeps the
   * ⏳ or ✋ it holds beside the ❌ (`recordUnlanded`). A change that ends the session's work
   * (`endsWork`) tells the owner, unless his own act made it.
   */
  private setStatus(state: SessionStatus | null, change: StatusChange = {}): Promise<unknown> {
    const notify = !change.byOwner && endsWork(this.lastStatus, state);
    this.lastStatus = state;
    this.errorStanding = state === "error";
    if (change.unlanded) this.recordUnlanded();
    else this.recordPending(state);
    if (!this.reacts) return Promise.resolve();
    if (state === null) return this.thread.clearStatus?.() ?? Promise.resolve();
    return (
      this.thread.showStatus?.(this.rootStatus(state), { signal: change.signal, notify }) ??
      Promise.resolve()
    );
  }

  /**
   * What the root shows for `state`: `restarting` in place of `working` while a stop waits for
   * this thread (`SessionManager.drain` reads the same two flags), so the channel's own view says
   * why it has not ended. An edit of the root, which notifies nobody; the close that ends the
   * wait replaces it with how the session ended.
   */
  private rootStatus(state: SessionStatus): RootStatus {
    const held = this.draining && !this.restartFree;
    return state === "working" && held ? "restarting" : state;
  }

  /**
   * Crash repair: the root's status while it is ⏳ or ✋, cleared once ✅ or ❌ is
   * requested; that one is kept as the thread's ended status, which `/status` shows.
   * Both cleared for a root left with no status.
   */
  private recordPending(state: SessionStatus | null): void {
    const pending = state === "working" || state === "waiting";
    this.recordStatus(() =>
      this.deps.state.setStatusPending(
        this.channelId,
        this.threadId,
        pending ? state : null,
        pending ? null : state,
      ),
    );
  }

  /**
   * Run a write of the root's status to `state.json`. Best-effort, like the other crash-repair
   * writes: a failed one (a folder that cannot be written, a full disk) is logged by the
   * error's name and the session goes on, since the status is bookkeeping for a repair that
   * may never be needed and must not fail a prompt, an approval or a close.
   */
  private recordStatus(write: () => void): void {
    try {
      write();
    } catch (error) {
      logger.warning(
        `could not record the root's status in state.json for ${this.where}: ${errorName(error)}`,
      );
    }
  }

  /**
   * ❌ is shown while the persisted ⏳ or ✋ stays for crash repair (an answer never reached the
   * chat): kept as the ended status, which is what `/status` shows.
   */
  private recordUnlanded(): void {
    const stored = this.deps.state.thread(this.channelId, this.threadId);
    if (stored !== null) {
      this.recordStatus(() =>
        this.deps.state.setStatusPending(this.channelId, this.threadId, stored.status, "error"),
      );
    }
  }

  /**
   * ❌. It stands until another state is asked for: `react` records it in `errorStanding` at
   * once, before the chat answers, so a quick turn's own idle sweep cannot mistake this session
   * for done.
   */
  private reactError(): void {
    this.react("error");
  }

  /**
   * Back to waiting, or working, right after an approval or question settles: whichever the
   * thread still holds, since a parallel tool call can leave another one open.
   */
  private reactWaitingOrWorking(): void {
    this.react(this.waitingForOwner ? "waiting" : "working");
  }

  /**
   * ✅, once the reply that just ended turns out to have been the last thing the session owed:
   * awaited, unlike `react`, so the checkmark never shows before the reply's end has landed. A
   * no-op while another prompt, a running task or an unreported one still keeps the session
   * going, or while `errorStanding` says a ❌ from `abandon` already stands: that lasts until
   * new work starts (a submit or a report turn shows ⏳ again, both clearing it), not until
   * some unrelated task's own sweep decides the session reads idle again. The turn-end message is read
   * and drawn beside it (`showTurnEndIfEnded`).
   */
  private async reactDoneIfIdle(
    signal?: AbortSignal,
    change: Omit<StatusChange, "signal"> = {},
  ): Promise<void> {
    this.showThreadStatus();
    let done: Promise<unknown> = Promise.resolve();
    if (this.sessionEnded() && !this.errorStanding) {
      done = this.setStatus("done", { ...change, signal });
    } else {
      logger.info(`no done status set in ${this.where}, held by: ${this.doneHeldBy().join(", ")}`);
    }
    // Beside the checkmark, which never waits on the agent the turn-end message asks; and not held back
    // by an error: an error ends the session too, and its turn-end message says how it stood.
    await Promise.all([done, this.showTurnEndIfEnded(signal)]);
  }

  /**
   * Whether the session has ended everything it was doing: nobody to answer, nothing running,
   * owed, queued or expected, and every reply's end landed. The one definition behind the
   * checkmark and the turn-end message.
   */
  private sessionEnded(): boolean {
    return !this.waitingForOwner && this.unlanded.size === 0 && this.quiet({ awaitedOnly: false });
  }

  /**
   * `SessionMeter.readTurnEnd` for a turn's end, whose wait on the process a `/stop` ends: the end
   * is then drawn as for a process that is not asked, so that what the thread holds next is read.
   */
  private readTurnEnd(
    signal: AbortSignal | undefined,
    live: boolean,
    work: TurnEndFields["work"],
  ): Promise<TurnEndFields | null> {
    return this.untilStopped(
      (stop) =>
        this.meter.readTurnEnd(
          signal === undefined ? stop : AbortSignal.any([signal, stop]),
          live,
          work,
        ),
      () => this.meter.readTurnEnd(signal, false, work),
    );
  }

  /**
   * The turn-end message, once the session has ended everything it was doing (`sessionEnded`): under the
   * reply its latest work wrote into, by an edit. Owed until the chat says it landed there; work
   * that starts while it is read owes its own, on its own reply, and this one is not drawn.
   * `live` false leaves the agent unasked (see `SessionMeter.readTurnEnd`).
   */
  private async showTurnEndIfEnded(
    signal?: AbortSignal,
    options: { readonly live?: boolean } = {},
  ): Promise<void> {
    // Whether a turn-end message is drawn or not: the work is over all the same.
    this.tellWorkEnded();
    const reply = this.turnEndOwedTo;
    if (reply === null) return;
    if (!this.sessionEnded()) {
      this.meter.keepContext();
      return;
    }
    // Taken before the turn-end message is read: work that starts during the read gets its own start.
    const work = this.takeWork();
    const live = options.live ?? true;
    const turnEnd = await this.readTurnEnd(signal, live, work);
    if (turnEnd === null || this.turnEndOwedTo !== reply || !this.sessionEnded()) return;
    if (await reply.showTurnEnd(turnEnd, signal)) {
      if (this.turnEndOwedTo === reply) {
        this.turnEndOwedTo = null;
        this.workOwed = null;
      }
    }
  }

  /**
   * The work that has just ended, and the start of the next one cleared. A turn-end message whose draw did
   * not land is read again with the same work; null when no start is known.
   */
  private takeWork(): TurnEndFields["work"] {
    const started = this.workStartedAt;
    if (started === null) return this.workOwed;
    const now = this.now();
    this.workStartedAt = null;
    this.workOwed = { durationMs: Math.max(0, now - started), doneAt: now };
    return this.workOwed;
  }

  /**
   * What keeps `reactDoneIfIdle` from ✅ right now, as flag names and counts, never content:
   * every condition it and `quiet` read, so a root left on ⏳ can be traced to one of them from
   * the log.
   */
  private doneHeldBy(): string[] {
    const counts: ReadonlyArray<readonly [string, number]> = [
      ["waiting_for_owner", this.requests.open],
      ["sent", this.prompts.sent.length],
      ["queued", this.prompts.queued],
      ["unlanded", this.unlanded.size],
    ];
    const flags: ReadonlyArray<readonly [string, boolean]> = [
      ["active", this.active !== null],
      ["taken", this.prompts.holding],
      ["unsettled", !this.reports.atRest],
      ["error_standing", this.errorStanding],
    ];
    const held = counts.filter(([, count]) => count > 0).map(([name, count]) => `${name}=${count}`);
    held.push(...flags.filter(([, on]) => on).map(([name]) => name));
    const running = this.reports.runningKindsOf();
    if (running) held.push(`running=${running}`);
    return held;
  }

  /**
   * A reply whose end failed is not done: no ✅ until its one retry lands, ❌ if that fails
   * too. The persisted status stays as it is meanwhile (and after a final failure), so a crash
   * still gets the repair's notice.
   */
  private trackLanding(landed: boolean, reply: Reply): void {
    if (landed) return;
    this.unlanded.add(reply);
    if (this.closedFlag) return; // `close` settles every unlanded reply itself
    this.awaitLanding(reply).catch(() => {});
  }

  private async awaitLanding(reply: Reply): Promise<void> {
    const landed = await reply.waitLanded();
    this.unlanded.delete(reply);
    if (this.closedFlag) return;
    if (landed) {
      await this.reactDoneIfIdle();
    } else {
      // ❌ shown, but `state.json` keeps ⏳ or ✋: the answer never reached the chat. Its reply
      // takes no turn-end message (`Reply.showTurnEnd`).
      this.setStatus("error", { unlanded: true }).catch(() => {});
      // It no longer holds the session's end back: a later reply may have ended meanwhile.
      await this.showTurnEndIfEnded();
    }
  }

  /**
   * (Re)arm the idle-close timer when the session is now idle with no approval or question
   * pending; cancel it otherwise. Cheap and idempotent, so every place that could change either
   * just calls it again.
   */
  private idleTimerCheck(): void {
    if (this.idleExpiry !== null) {
      this.idleExpiry.cancel();
      this.idleExpiry = null;
    }
    if (this.closedFlag || this.draining || this.waitingForOwner || !this.idle) return;
    this.idleExpiry = new Task((signal) => this.closeWhenIdle(signal));
  }

  /**
   * Close an agent process nothing has needed for IDLE_CLOSE_SECONDS. Silent: idle means
   * nothing is running, sent or queued for `close()` to end with a line. The next message
   * rebuilds the `ThreadSession` and starts the agent again with the stored session id to
   * resume, silently, as any other start does. A thread whose agent lists a scheduled job is
   * not closed: the agent starts its turns by itself, and a closed process would stop them.
   */
  private async closeWhenIdle(signal: AbortSignal): Promise<void> {
    // A session with a scheduled job is idle by the hour and not for closing: the agent wakes
    // it by itself. The wait goes on for as long as the list is believed.
    do {
      await this.deps.clock.sleep(IDLE_CLOSE_SECONDS, signal);
      if (this.closedFlag || this.draining || this.waitingForOwner || !this.idle) {
        return; // something started again before the hour was up
      }
    } while (this.scheduledJobs.length > 0);
    logger.info(`closing an idle session in ${this.where}`);
    // Cleared first: `close()` cancels its tasks through `cancelTasks`, and a task cannot
    // await itself.
    this.idleExpiry = null;
    await this.close(texts.ENDED_IDLE, true);
    // The agent may write its title a moment after the turn's end, when the turn's own read had
    // already found none: a session that rested an hour asks once more, after its close so that
    // nothing awaited sits between the idle check and the close. The read needs no live process.
    void this.title.refresh();
  }

  /**
   * The prompt the turn that starts now answers, taken out of `sent`; null for a turn the
   * agent starts itself, to report a task.
   *
   * Claude Code replays a prompt of plain text after its turn's `init` and before the turn's
   * first words, and replays nothing before a report turn: so in every turn of the fixtures
   * `prompt-replay-*`, `compact` and `auto-compact*` (CLI 2.1.286 and 2.1.292). A replay
   * therefore names the turn's prompt, whatever was awaited. And when a task's notification is
   * waiting to be reported, a turn that opens with words (`worded`) and no replay is that
   * report, not the plain prompt that waits beside it (measured: "Prompt replay" and "Prompt
   * sent before a notification" in `docs/architecture/measured.md`).
   *
   * Everywhere else the answer is the older guess, which `settle` corrects at the turn's end.
   * No recording covers those turns: one that opens with a compaction starts before its
   * replay, a command (`/compact`) is not replayed as a prompt is, and a prompt with an image,
   * a turn that fails before its first word (a logged-out CLI, a limit reached) and a turn with
   * no notification waiting were never recorded without their replay.
   */
  private whoseTurn(worded: boolean, behind: Turn[], cutShaped = false): Turn | null {
    const [announced, ...others] = this.announced.filter((turn) =>
      this.prompts.sent.includes(turn),
    );
    this.announced = [];
    if (announced !== undefined) {
      this.prompts.unsend(announced);
      // The others were replayed behind it: the turn takes them in (`finish` releases them).
      behind.push(...others);
      this.reports.promptFirst();
      return announced;
    }
    // The agent said whose report this turn is: no prompt's, even with one waiting.
    if (this.reports.reportNamed) return null;
    // Never a prompt a cut may have taken, but for a turn cut at its start: a live one is replayed
    // before its turn shows anything, a compaction's boundary included (`auto-compact.jsonl`).
    const first = cutShaped ? this.prompts.sent[0] : this.prompts.owed()[0];
    if (this.reports.expected || first === undefined) return null;
    const head = first.prompt;
    const plain = typeof head === "string" && !this.isCommand(head);
    if (worded && this.reports.noticeWaits && plain) return null;
    this.prompts.unsend(first);
    return first;
  }

  /**
   * Whether the turn that starts now is a scheduled run: the agent opens it with no owner prompt
   * behind it and no task end to report, while a scheduled job is believed. Nothing marks a run's
   * start, so this is all there is to tell it by; a run that comes while an owner prompt is queued
   * is guessed to be that prompt's turn, and its end corrects the guess (`settle`) when it says the
   * agent started it. A prompt replayed since the last
   * turn, a task still running and a report given up on all say the turn may be another's (an
   * owner's, a Monitor's event, a report that came late): it is then an ordinary reply, which
   * is the safe way to be wrong. Only where the chat has the loop card.
   */
  private opensRun(): boolean {
    return (
      this.deps.chat.capabilities.loopCard &&
      this.scheduledJobs.length > 0 &&
      !this.promptOwed() &&
      !this.promptReplayed &&
      this.reports.runningKindsOf() === "" &&
      this.announced.length === 0 &&
      this.reports.nothingDue
    );
  }

  /** The loop card's label for the run that starts: its cadence when one job could have fired. */
  private runLabel(): string {
    const [only, ...others] = this.scheduledJobs;
    const run = this.loopRuns;
    return only !== undefined && others.length === 0
      ? texts.fill(texts.LOOP_RUN, { cadence: cadenceOf(only), run })
      : texts.fill(texts.LOOP_RUN_MANY, { run });
  }

  /**
   * The loop is over once its list is empty and no run still writes: the one message that says
   * so, with the runs counted. Called wherever either could have changed.
   */
  private async endLoopIfOver(): Promise<void> {
    // A turn of the owner's that deleted the loop says so when it ends, as a run does.
    if (this.scheduledJobs.length > 0 || this.active !== null) return;
    await this.leaveLoop();
  }

  /**
   * The session's view of the loop ends: the one message that says so, and the jobs and the
   * count forgotten, so that `/status` and the idle close stop treating the loop as live. Three
   * messages: paused when a believed job is recurring (Claude Code restores it on resume),
   * stopped-with-a-maybe when the believed jobs are all one-shot, and ended when none is
   * believed (deleted, or expired). Nothing when no job was believed and no run shown, and
   * where the chat has no loop card.
   */
  private async leaveLoop(): Promise<void> {
    if (!this.deps.chat.capabilities.loopCard) return;
    // On resume Claude Code restores a recurring task, and a one-shot one whose time has not
    // passed, but not a self-paced loop's pending wakeup (scheduled tasks documentation, read
    // 2026-10-23). The two one-shot kinds cannot be told apart, so a believed list with no
    // recurring job is said to be stopped, with a maybe.
    const believed = this.scheduledJobs;
    const runs = this.loopRuns;
    if (believed.length === 0 && runs === 0) return;
    this.jobs = [];
    this.loopRuns = 0;
    const count = runs === 0 ? "" : ` · ${runs === 1 ? "1 run" : `${runs} runs`}`;
    let line: string;
    if (believed.length === 0) line = texts.fill(texts.LOOP_ENDED, { runs: count });
    else if (believed.some((job) => job.recurring)) {
      line = texts.fill(texts.LOOP_PAUSED, { runs: count });
    } else line = texts.named(texts.LOOP_STOPPED, this.names);
    await this.thread.endLoop?.(line);
  }

  private async startTurn(worded: boolean, run = false, cutShaped = false): Promise<ActiveTurn> {
    // Skipped while `stop()` is still winding an interrupt down (`finish` clears the flag once
    // that very turn's own end says so): this can be that turn's own trailing events, not a
    // new one, and `stop()`'s own ✅ must stand. `read` raises it too, while it settles a lost
    // process's requests, for the same reason.
    if (!this.interrupting && !run) {
      this.workStarts += 1;
      this.errorStanding = false; // a turn is sent, or a report turn starts: new work
      // A background task's own report turn can start while a hold waits on this very
      // session; ✋ must stand through it, not be overwritten by ⏳ (`waitingForOwner` covers a
      // hold the same way it covers an open approval or question).
      this.react(this.waitingForOwner ? "waiting" : "working");
    }
    this.promptReplayed = false;
    const behind: Turn[] = [];
    const replayed = this.announced.some((announced) => this.prompts.sent.includes(announced));
    const turn = run ? null : this.whoseTurn(worded, behind, cutShaped);
    // A prompt sent behind a stop runs as a turn of its own: its work is told. The turn the stop
    // cut is not.
    const cutByStop = this.stopInGap || this.stopAtBoundary;
    if (turn !== null && !cutByStop && !this.endsNoWork(turn.prompt)) this.endOwed = true;
    // An agent that takes no prompt into a running turn is sent the next one once this turn has
    // ended: `work` waits for it, as it does for a report turn that was expected.
    this.reports.turnStarts(turn === null && !this.deps.agent.capabilities.promptDuringTurn);
    let renderer: TurnRenderer;
    let opening: string | null = null;
    let openingAside = false;
    let openingEnds: readonly EndLine[] = [];
    if (run) {
      this.loopRuns += 1;
      renderer = this.newRenderer(new LoopReply(this.thread, this.runLabel(), this.now()));
    } else if (turn === null) {
      // A report turn renders into the reply that started a task it reports, so no new message
      // follows for it, but only a reply that is still tracked, not ended and the last thing in
      // the thread (`openingTarget`); otherwise into the last reply when at rest, and with none
      // it gets a reply of its own at the bottom.
      const [ends, target, aside] = this.reports.openReport();
      renderer = target ?? this.newRenderer(this.newReply());
      openingEnds = ends;
      openingAside = aside;
    } else {
      this.reports.openPrompt();
      renderer = this.newRenderer(turn.sink);
      // A shell command's run opens the reply, before the agent's answer to it.
      opening = turn.head;
      turn.head = null;
    }
    // (sync) The turn is the active one before its first write: every `await` below yields, and
    // a turn already out of `sent` and not yet active would read as idle to a drain, a `/stop`
    // or a timer.
    const active: ActiveTurn = {
      turn,
      renderer,
      taken: behind,
      afterStop: this.stopInGap,
      replayed,
      cut: false,
      released: [],
      takenNoted: false,
      unanswered: null,
      ended: false,
      authFailed: false,
      acted: false,
      run,
      startedAt: this.now(),
    };
    this.active = active;
    this.origins.turnStarts(
      turn?.origins ?? null,
      this.sentOrigins(),
      this.deps.agent.capabilities.scheduledJobs,
    );
    for (const taken of behind) this.origins.folded(taken.origins);
    // The stop given in the gap before this turn cut it: its calls read as the stop's.
    if (active.afterStop || (turn !== null && this.stopAtBoundary)) renderer.stopAsked();
    if (turn !== null) this.stopAtBoundary = false;
    this.stopInGap = false;
    this.noTurn.clear();
    this.endNotesRead = false;
    this.takenIds = [];
    const reply = this.reply(renderer);
    reply.turnStarts?.();
    this.worksIn(reply);
    if (opening !== null) await renderer.feedOpening(opening, openingAside);
    await writeEnds(renderer, openingEnds, (text) => renderer.feedOpening(text, openingAside));
    await this.reports.writeAhead(renderer);
    for (const event of this.reports.takeHeldEvents()) await renderer.feed(event);
    return active;
  }

  /**
   * The work writes into `reply`: its end of work is owed there, and its time counts from the
   * first such write. Nothing for a run's card: a run is no work of the owner's, nor is the report
   * of a task it started, and the card times and foots them (`dateRun`).
   */
  private worksIn(reply: Reply): void {
    if (reply instanceof LoopReply) return;
    this.workStartedAt ??= this.now();
    this.turnEndOwedTo = reply;
  }

  /**
   * The replies this session still tracks, which hold a change that only debounced: the ones
   * whose end did not land, those a task outlives their turn in, and the active turn's.
   */
  private openReplies(): Set<Reply> {
    const replies = new Set(this.unlanded);
    for (const renderer of this.reports.replies()) replies.add(this.reply(renderer));
    if (this.active !== null) replies.add(this.reply(this.active.renderer));
    return replies;
  }

  /**
   * What a restart that cuts this thread now leaves to be taken up (#632), or null when nothing: a
   * turn of the agent's the owner is not stopping, a background task, or a task's report still due.
   * A prompt sent whose turn has not begun is told as not sent, except the resume prompt, which
   * nobody would send again. A thread with no stored session has nothing to resume.
   */
  restartMark(): RestartMark | null {
    const thread = this.deps.state.thread(this.channelId, this.threadId);
    if (this.closedFlag || thread === null || thread.sessionId === null) return null;
    if (this.interrupting || this.stopInGap || this.stopAtBoundary) return null;
    const resuming = this.prompts.sent.filter((turn) => turn.restart !== null);
    const atWork = this.active !== null || resuming.length > 0;
    if (!atWork && !this.backgroundAtWork(true)) return null;
    const held = [this.active?.turn, ...(this.active?.taken ?? []), ...resuming];
    const prompts = held.flatMap((turn) =>
      turn ? [turn.replyFor, ...(turn.restart?.prompts ?? [])] : [],
    );
    return {
      tasks: this.book.kindsOf(
        this.reports.runningTaskIds().filter((taskId) => !this.reports.isStopped(taskId)),
      ),
      prompts: [...new Set(prompts.filter((id): id is MessageId => id !== null))],
      origins: this.origins.mark(
        held.flatMap((turn) => (turn ? [turn.origins] : [])),
        this.aliveTasks(),
      ),
      plan: this.modes.planMark,
    };
  }

  /** As the drain ends: keeps the plan mode the mark will name. */
  notePlan(): void {
    this.marks.notePlan();
  }

  /** The mark this stop writes for the thread as it stands: null drops it, undefined keeps what is stored. */
  cutMark(): RestartMark | null | undefined {
    return this.marks.cutMark();
  }

  /** The stop wrote the thread's mark; `covers`: it covers what the stop cuts. */
  marksWritten(covers: boolean): void {
    this.marks.marksWritten(covers);
  }

  /** From here no turn's end changes what this stop marked. */
  marksJudged(): void {
    this.marks.marksJudged();
  }

  /** Set by a stop for a session with a turn running (`TaskBook.mayHaveOrderedRestart`). */
  orderedRestart(may: boolean): void {
    this.book.orderedRestart(may);
  }

  /** Gives up the work a restart cut, with no prompt of it sent; false with no mark. */
  dropMark(): Promise<boolean> {
    return this.marks.dropMark();
  }

  private resumable(client: AgentSession): boolean {
    const kept = this.marks.keptMark;
    return kept !== null && (kept.plan === null || this.modes.plansOn(client));
  }

  /** A resume prompt that is not sent: plan mode could not be put back, or the mark went meanwhile. */
  private async endUnsentResume(turn: Turn, signal: AbortSignal): Promise<void> {
    this.prompts.letGo();
    // With the mark gone already, whatever took it has told the thread.
    if (await this.marks.dropMark()) await this.thread.tell(texts.NOT_RESUMED);
    turn.end();
    this.showThreadStatus();
    this.idleTimerCheck();
    await this.reactDoneIfIdle(signal);
  }

  private newRenderer(reply: Reply): TurnRenderer {
    const renderer = new TurnRenderer(
      reply,
      this.names,
      this.previews,
      this.directory,
      this.deps.chat.capabilities.nativeStreaming,
      // Recorded before any reply sees the start (`ReportWait.sayEnd`), so a first start counts one.
      (taskId) => this.book.resumed(taskId),
      (id) => versionedName(this.meter.models, id),
      // Started in an earlier reply and ended: a message to it resumes it.
      (taskId) => this.book.endedBefore(taskId),
      () => this.deps.clock.time(),
      (text) => this.deps.chat.escape(text, "reference"),
      (callId) => this.requests.asked(callId),
      this.deps.chat.capabilities.lineImages,
      (taskId) => this.book.startedAgent(taskId),
    );
    this.replyOf.set(renderer, reply);
    return renderer;
  }

  /** The reply `renderer` writes: a renderer of this session is always made by `newRenderer`. */
  private reply(renderer: TurnRenderer): Reply {
    const reply = this.replyOf.get(renderer);
    if (reply === undefined) throw new Error("a renderer this session did not make");
    return reply;
  }

  /** A new reply. It writes nothing until the agent has something to show. (sync) */
  private newReply(prompt?: MessageId): Reply {
    return this.thread.openReply(
      (old, fresh) => this.deps.state.replaceOpenReply(this.channelId, this.threadId, old, fresh),
      prompt,
    );
  }

  /**
   * Close the turn's reply and release it; true when `/stop` cut it short, which the caller
   * reads once the turn is no longer active (it still is, for `closeReply`'s own checks), to
   * skip the ✅, since `stop()` already showed its own.
   */
  private async finish(
    active: ActiveTurn,
    result: TurnEnded,
    signal?: AbortSignal,
  ): Promise<boolean> {
    let stopped = false;
    let takenNoted = false;
    const injected = result.startedBy === "agent";
    // The agent ends a turn it took prompts into with one result of its own for all of them. A
    // run it took a prompt into is that prompt's turn from then on.
    // An owner's turn answers its own prompt itself: only the others it took in are released.
    const released =
      injected || active.run ? active.taken : active.taken.filter((turn) => turn !== active.turn);
    const handedOver = active.run && released.length > 0;
    try {
      this.storeSession(result.sessionId);
      this.meter.turnResult(result);
      stopped = result.ending === "interrupted";
      // A turn that did not end well is no ground to wait for a report under its reply.
      if (result.ending !== "done") this.reports.dropUnfolded();
      this.marks.noteLoggedOut(active, result);
      // Its mark given back, the work goes on at the next start.
      if (active.turn?.restart?.loggedOut === true) this.endOwed = false;
      this.interrupting = false; // this turn's own tail, whichever way it ended
      if (released.length > 0) {
        this.noteTaken(released);
        takenNoted = true;
      }
      // The stop cut the turn the moment it began: the agent never took the prompt in, and the
      // note stands in the reply where the turn's own empty `Stopped.` would.
      if (this.cutAtStart(active, result) && active.turn !== null) {
        if (active.turn.restart === null) {
          this.endNotes.push(notSent([active.turn], this.stoppedBecause([active.turn])));
        }
      }
      // What a restart dropped meanwhile is said where the running turn ends.
      await this.feedEndNotes(active.renderer);
      const card = this.reply(active.renderer);
      let handed: string | null = null;
      if (card instanceof LoopReply) {
        card.setFinal(result.finalText);
        if (handedOver) handed = card.takeOver();
        else await this.dateRun(card, stopped, signal);
      }
      // `/stop` cut this turn short, the owner's own or a report's: its reply ends like any
      // other, and never waits on a task it may still owe (`force`: `/stop` never does).
      await this.reports.closeReply(active.renderer, { force: stopped, signal });
      if (handed !== null) {
        await this.answerTakenRun(
          handed,
          released.find((t) => t.replyFor !== null)?.replyFor,
          signal,
        );
      }
    } catch (error) {
      active.cut = this.cutBeforeClose(active, error);
      if (active.cut) {
        active.released = released;
        active.takenNoted = takenNoted;
        // `settle` sends such a prompt back to wait for its own turn, which will not come.
        const unanswered = injected && active.turn !== null && !released.includes(active.turn);
        active.unanswered = unanswered ? active.turn : null;
      }
      throw error;
    } finally {
      // Not settled when the cancel came before the reply closed: the turn stays active and
      // `abandon` ends the reply and releases the turn, as for a close while the turn runs.
      if (!active.cut) {
        // A run has no prompt of its own: it releases the ones it took in, and the owner prompt
        // that waits behind it is not its.
        if (active.run) this.releaseTaken(released);
        else this.settle(active.turn, result, released);
        this.expectCutPrompts(active, result);
        this.reports.expectUnfoldedReports();
        // A report turn's own reply is `closeReply`'s concern above; this catches every other
        // reply a joint one left stranded.
        await this.reports.sweepClosedOut(live(signal));
        this.stopTailEnded();
      }
    }
    return stopped;
  }

  /**
   * The stop cut the turn the moment it began: it took no step, was not a replay, is not a command
   * (whose turn takes no step and whose replay is not measured under a stop: never told unsent
   * when it may have run) and no turn had taken it in. A turn the agent says it started itself is
   * no prompt's cut (a scheduled run that failed at once, #270): the prompt it was guessed to be
   * still runs, and `settle` gives it back its turn.
   */
  private cutAtStart(active: ActiveTurn, result: TurnEnded): boolean {
    return (
      result.startedBy === "owner" &&
      active.afterStop &&
      !active.replayed &&
      active.turn !== null &&
      !this.isCommand(active.turn.prompt) &&
      !active.taken.includes(active.turn) &&
      result.steps === 0
    );
  }

  /**
   * A `/stop` in the gap cut a turn the moment it began (`init`, then an error with no replay,
   * measured 2026-11-09), and prompts sent behind it are still waiting: the agent either runs
   * each as a turn of its own (the terminal does, M3) or the cut took them with it, and nothing
   * tells the two apart at this end. Those that no turn has claimed after `INJECTED_TURN_WAIT`
   * were taken: they are said not to be sent, and the session is idle again. A turn running when
   * the wait ends may still claim them, so the wait starts again while one runs (#252). The done
   * status is the owner's own act only when no work started after the cut (`workStarts`): the
   * root still reads working then only because these held the stop's done back. Work that did
   * start (a later prompt's, or a turn the agent started) ended behind these, and its end tells
   * him as any other does.
   */
  private expectCutPrompts(active: ActiveTurn, result: TurnEnded): void {
    if (!this.cutAtStart(active, result) || this.closedFlag) return;
    const waiting = this.prompts.sent.filter((turn) => !active.taken.includes(turn));
    if (this.deps.agent.capabilities.declaredState) {
      // The agent says when it rests (the seam's contract): no clock. Only the prompts it was
      // sent before the stop's interrupt count.
      this.prompts.doubt(waiting, this.workStarts);
      return;
    }
    if (waiting.length === 0) return;
    this.prompts.suspect(waiting);
    const workAtCut = this.workStarts;
    const expiry: Task = new Task(async (signal) => {
      let left = waiting;
      do {
        await this.deps.clock.sleep(INJECTED_TURN_WAIT, signal);
        left = this.prompts.stillInDoubt(left);
      } while (this.active !== null && left.length > 0);
      await this.dropCutPrompts(left, workAtCut, signal);
    });
    this.cutTimers.add(expiry);
    expiry.settled().then(() => this.cutTimers.delete(expiry));
  }

  /** The agent says `idle`: the prompts a cut at start may have taken and are still in `sent` are dropped. */
  private async endCutWait(signal?: AbortSignal): Promise<void> {
    const wait = this.prompts.endDoubt();
    if (wait === null) return;
    await this.dropCutPrompts(wait.left, wait.workAtCut, signal);
  }

  /** Tell `left` not sent and end the work the stop held back; the done status is the owner's act when no work started since. */
  private async dropCutPrompts(
    left: readonly Turn[],
    workAtCut: number,
    signal?: AbortSignal,
  ): Promise<void> {
    if (left.length === 0) return;
    for (const turn of left) this.prompts.unsend(turn);
    const [inPlace, stranded] = this.reports.partitionEndedAhead();
    // The turns are released first: a write cancelled after them leaves nobody waiting.
    await this.dropStopped(left, stranded);
    await this.reports.writeInPlace(inPlace, signal);
    await this.reactDoneIfIdle(signal, { byOwner: this.workStarts === workAtCut });
  }

  /**
   * Whether `error` is the cancel of the reader by a close (`closedFlag` is set before `close`
   * cancels it) before the turn's reply was closed out. `dropClient` cancels the reader too, and
   * leaves nothing to end the turn: it settles as for any other error. A reply whose end was
   * asked for is `close`'s to settle, so a cancel after that point keeps the turn ending as any
   * other.
   */
  private cutBeforeClose(active: ActiveTurn, error: unknown): boolean {
    return error instanceof Cancelled && this.closedFlag && !active.renderer.closedOut;
  }

  /**
   * The turn-end message of a run's end goes to its card, built as an ordinary reply's is, with the run's
   * own duration, from its start to the end of its last turn (the report of a task it started,
   * when one came): the card is rewritten on every run, so it is an edit and no push.
   */
  private async dateRun(card: LoopReply, stopped: boolean, signal?: AbortSignal): Promise<void> {
    const at = this.now();
    const work = { durationMs: Math.max(0, at - card.startedAt), doneAt: at };
    // A run cut short ends with a process on its way out, which a live read can lose to.
    const live = !stopped && !this.closedFlag;
    card.setEnd(await this.readTurnEnd(signal, live, work), at);
  }

  /** The prompts a run took into itself are answered: nobody waits on them any more. */
  private releaseTaken(taken: readonly Turn[]): void {
    for (const turn of taken) {
      this.prompts.unsend(turn);
      turn.end();
    }
    this.reports.rest();
  }

  /**
   * A run that took an owner's prompt into itself wrote nothing to the card: its words are the
   * answer to that prompt, in a reply of their own that the owner is told of. The run does not
   * count among the runs the card showed.
   */
  private async answerTakenRun(
    words: string,
    prompt: MessageId | null | undefined,
    signal?: AbortSignal,
  ): Promise<void> {
    this.loopRuns = Math.max(0, this.loopRuns - 1);
    const reply = this.newReply(prompt ?? undefined);
    if (!blank(words)) await reply.text(words);
    await reply.finish([], signal);
    this.worksIn(reply);
    this.trackLanding(await reply.closeOut(signal), reply);
  }

  /**
   * Release whoever waits on this turn. The result says whose turn it really was: when an
   * owner prompt and a task notification cross, the guess made at the turn's start can be
   * wrong; this puts the queue back in order (that one reply carries the other's text).
   * `released`: prompts the agent took into this turn; no result of their own follows.
   */
  private settle(turn: Turn | null, result: TurnEnded, released: readonly Turn[]): void {
    const injected = result.startedBy === "agent";
    // Read once and lowered: only the turn it was raised for may await the report again.
    const reportDue = this.reports.takeReportDue();
    for (const taken of released) {
      this.prompts.unsend(taken);
      taken.end();
    }
    const waiting = this.prompts.owed()[0];
    if (turn === null && !injected && waiting !== undefined && released.length === 0) {
      logger.warning(`an owner reply in ${this.where} went to a background reply`);
      // Only misrouted, not failed, so no ❌. Its answer is already in the reply that was
      // guessed to be the report: the owner turn's own reply is never written.
      this.prompts.unsend(waiting);
      waiting.end();
      this.origins.folded(waiting.origins); // the turn was that prompt's, and so is what it created
      this.reports.expectInjectedTurn();
    } else if (turn !== null && injected && !released.includes(turn)) {
      logger.warning(`a background reply in ${this.where} went to an owner reply`);
      this.origins.folded(this.origins.held(this.sentOrigins())); // the agent opened it itself
      // That reply is spent: the owner's own turn gets a fresh one.
      turn.sink = this.newReply(turn.replyFor ?? undefined);
      this.prompts.putBack(turn);
      this.reports.rest();
    } else if (turn !== null && !injected) {
      turn.end();
      if (reportDue) {
        // The report that was awaited when this prompt's turn started is still to come.
        this.reports.expectInjectedTurn();
      }
    } else {
      this.reports.rest();
    }
  }

  /**
   * The client is gone: end the reply that was open with `line`, and release whoever waits on
   * it, on the turns sent and on `more` (queued ones, when the session closes). Those get no
   * reply of their own: one note says they were not sent, `because` of what. With no turn
   * active, an `error` says `line` in each reply that still waited for a task, and says nothing
   * at all, the cross included, when nothing ran and nothing waited.
   *
   * A turn whose result had arrived when a close cut its reply's close (`ActiveTurn.cut`) is no
   * turn cut short: its answer is whole. Its reply ends without `line`, and the prompts its
   * result released get the note of a normal end, since the agent did take them.
   * True when that was all there was to end: nothing was dropped and no task of the turn's still
   * ran, so the thread's status is the one of a turn that ended.
   */
  private async abandon(
    line: string,
    options: {
      readonly error?: boolean;
      readonly more?: readonly Turn[];
      readonly because?: string;
      /** The calls still running are drawn stopped: the owner cut them (`/terminal`). */
      readonly callsStopped?: boolean;
      /** No ending line and no note: the reply only closes (a deletion's close). */
      readonly silent?: boolean;
      /** The work goes on at the next start: no end of work is written. */
      readonly resumes?: boolean;
    } = {},
  ): Promise<boolean> {
    const {
      error = false,
      more = [],
      because = texts.named(texts.BECAUSE_STOPPED, this.names),
      silent = false,
      resumes = false,
      callsStopped = resumes,
    } = options;
    // (sync) The turn, the sent prompts and every flag of a turn in progress are taken before
    // the first write: whatever reads the session meanwhile sees it with no turn.
    const active = this.active;
    this.active = null;
    this.noTurn.set();
    this.origins.turnEnds([], false); // its process is gone, and the tasks with it
    const ended = active?.cut ? active : null;
    const whole = ended !== null;
    const released = ended?.released ?? [];
    if (ended !== null && released.length > 0 && !ended.takenNoted) {
      this.noteTaken(released);
    }
    // Prompts the agent took into the running turn were received: they get the taken note, not
    // the not-sent one.
    const { takenIn, dropped } = this.undelivered(active, more);
    if (takenIn.length > 0) this.noteTaken(takenIn);
    this.prompts.forget();
    const waiting = [...(active?.turn ? [active.turn] : []), ...released, ...takenIn, ...dropped];
    const unsent = owners(dropped);
    // What `reactDoneIfIdle` reads at a normal end, before anything below changes it: an error
    // that stands (a restart dropped prompts) and a task of any reply's that still runs keep the
    // root from the status of a turn that ended.
    const endedWell =
      ended !== null &&
      unsent.length === 0 &&
      !this.errorStanding &&
      ended.renderer.runningTasks.length === 0 &&
      !this.reports.runningKindsOf();
    if (silent) this.endNotes = []; // the taken notes and any a restart left: none says anything of a prompt
    this.reports.forgetWait();
    this.announced = [];
    this.stopInGap = false;
    this.stopAtBoundary = false;
    this.interrupting = false; // whatever it was waiting on, this ends it
    this.compacting = false; // the process that was compacting is gone
    this.steps.clear(); // no call of the turn runs any more
    this.agentState = null; // and it will never say that it rests
    this.showThreadStatus();
    // The replies still waiting for a task of theirs, when no turn is active: a process lost
    // then leaves them the only place that can say so. `reports.replies()` also
    // holds replies whose tasks all ended (TASK_REPLIES_KEPT): only one that has not closed still
    // waits.
    const waitingReplies = new Set<TurnRenderer>();
    if (active === null) {
      for (const reply of this.reports.replies()) {
        if (!reply.closedOut) waitingReplies.add(reply);
      }
    }
    const owed =
      active !== null || unsent.length > 0 || this.endNotes.length > 0 || waitingReplies.size > 0;
    if (error && owed) {
      // Not for a session that was idle with nothing running: its last reply ended well,
      // nothing is lost, and the next message connects a new process.
      this.reactError();
    }
    try {
      if (error) {
        for (const renderer of waitingReplies) await renderer.feedEnding(line).catch(() => {});
      }
      if (active !== null) {
        try {
          if (!whole && !silent) await active.renderer.feedEnding(line, { callsStopped });
          if (unsent.length > 0 && !silent) {
            await active.renderer.feedError(notSent(unsent, because));
          }
          await this.feedEndNotes(active.renderer);
          await this.reports.closeReply(active.renderer, { force: true });
        } catch {
          // the tasks' replies below still end, and the waiters are still released
        }
      } else if (!silent && (unsent.length > 0 || this.endNotes.length > 0)) {
        const notes = this.endNotes;
        this.endNotes = [];
        if (unsent.length > 0) notes.push(notSent(unsent, because));
        await this.post(notes.join("\n")).catch(() => {});
      }
      await this.reports.stopTaskReplies();
    } finally {
      for (const turn of waiting) {
        // A close writes no answer: cut again, the next start takes its messages up.
        if (this.closedFlag && turn.restart !== null) turn.restart.answer = null;
        turn.end();
      }
      this.stateChanged();
      this.reports.rest();
      this.stopTailEnded();
    }
    // A forced end is an end: the turn-end message reads what it can, under the reply of the latest work.
    if (!resumes) await this.showTurnEndIfEnded(undefined, { live: false }).catch(() => {});
    await this.marks.judgeMark();
    return endedWell;
  }

  /** Ends the turn a stop caught in the worker's hands, and the ones queued behind it. */
  private async endStopped(turn: Turn, signal: AbortSignal): Promise<void> {
    this.prompts.letGo();
    await this.endUnsent([turn, ...this.prompts.takeCaught()]);
    this.idleTimerCheck();
    await this.reactDoneIfIdle(signal, { byOwner: true });
  }

  /**
   * Ends turns a stop keeps from the agent, and those it had not begun when a removal closes the
   * session: one whose command already ran shows its run and says it was not told, the others are
   * dropped with the note.
   */
  private async endUnsent(turns: readonly Turn[]): Promise<void> {
    for (const turn of turns.filter((one) => one.shellStarted)) {
      const line = this.byRemoval([turn])
        ? texts.SHELL_NOT_TOLD_REMOVED
        : texts.SHELL_NOT_TOLD_STOPPED;
      try {
        await this.fail(turn, line);
      } catch (error) {
        logger.warning(`could not end a stopped command in ${this.where}: ${errorName(error)}`);
      }
    }
    await this.dropStopped(turns.filter((turn) => !turn.shellStarted));
  }

  /** Drops `turn`, which a drain will never send, with a note. */
  private async dropForDrain(turn: Turn): Promise<void> {
    this.prompts.letGo();
    // A prompt genuinely dropped by the drain, reacting ❌; like the queued ones, it gets no
    // reply of its own, only a note.
    await this.drop([turn], texts.BECAUSE_RESTARTED, { error: true });
    this.idleTimerCheck(); // only cancels: draining itself blocks it from arming
  }

  /**
   * A prompt the agent took into the turn that runs: a shell command's run, when it is one, is
   * written there, where the agent answers it.
   */
  private async headTaken(promptId: string): Promise<void> {
    const active = this.active;
    const turn = active?.taken.find((candidate) => candidate.uuid === promptId);
    if (active == null || turn?.head == null) return;
    const head = turn.head;
    turn.head = null;
    await active.renderer.feedNotice(head);
  }

  /**
   * Runs the owner's shell command of `turn` in the session's folder. True when its run is to
   * be sent: what the thread shows of it waits on the turn (`Turn.head`) and the agent's prompt
   * replaces the typed command. False when `/stop` stopped it: the reply says so and ends, and
   * the agent is told nothing, as a command stopped in the terminal leaves nothing behind.
   */
  private async runShell(turn: Turn, command: string, signal: AbortSignal): Promise<boolean> {
    // The word is refused for an agent that declares no `shellCommands`, so one that queued a
    // command has its mode.
    const mode = this.deps.agent.shell as ShellMode;
    turn.shellStarted = true;
    const stop = new AbortController();
    this.shellStop = stop;
    let run: ShellRun;
    try {
      const marked = await this.recorder.mark(this.ref);
      run = await runShell(command, {
        folder: this.resolved,
        environment: { ...mode.environment, ...marked?.values },
        timeoutMs: mode.timeoutMs,
        clock: this.deps.clock,
        signal: AbortSignal.any([signal, stop.signal]),
      });
    } finally {
      this.shellStop = null;
    }
    const partly = run.exitCode !== 0 || run.cut === true;
    this.recorder.ran(this.ref, command, printedBy(run), partly, this.resolved);
    // A close cancelled the worker: whoever closes ends the turn. The run stays on it, for a close
    // that says something about it.
    if (signal.aborted) {
      turn.head = shellHead(run);
      throw signal.reason;
    }
    if (run.end === "stopped") {
      await this.fail(turn, shellHead(run));
      return false;
    }
    turn.head = shellHead(run);
    turn.prompt = mode.prompt(run);
    return true;
  }

  /**
   * End a turn's reply with a line saying why, and release whoever waits on it. `error` reacts
   * ❌. A shell command that ran and was never answered shows its run first.
   */
  private async fail(
    turn: Turn,
    text: string,
    options: { readonly error?: boolean } = {},
  ): Promise<void> {
    const head = turn.head;
    turn.head = null;
    try {
      await turn.sink.text(head === null ? text : `${head}\n\n${text}`, { notice: true });
      await turn.sink.finish([]);
      this.trackLanding(await turn.sink.closeOut(), turn.sink);
      if (options.error) this.reactError();
    } finally {
      turn.end();
      this.showThreadStatus();
    }
  }

  /** A notice of the daemon's own, small and grey as the turn-end message. */
  private async post(text: string): Promise<void> {
    await this.thread.notice(text);
  }
}
