/**
 * The chat seam: what the core writes in a chat and a provider draws, and what a provider tells
 * the core of what the owner did. No type of a chat library appears here.
 *
 * Outbound, the core calls a provider: the reply model (`ReplySink`, `TaskUpdate`, the turn-end message's
 * fields), what a session does to its thread outside a reply (`ThreadChat`), what is said in a
 * channel outside any thread (`ChannelChat`), and the provider itself (`ChatProvider`: its name,
 * what it supports, its start and stop). Inbound, a provider calls the core (`ChatInbound`): a
 * message, the answer to a request, a pick from a list. The core decides what is asked, which
 * choices exist and what follows; a provider decides how each is drawn, and checks that it was
 * the owner before anything reaches the core.
 *
 * The one value declared here is `ChatError`, which names a failed call for the core's log.
 */
import type {
  AgentAccount,
  CallImage,
  ListedSession,
  ModelInfo,
  PermissionRequest,
  PromptContent,
  Question,
  QuestionRequest,
  StepKind,
  UsageLimit,
} from "../agent/seam.ts";
import type { Declaration } from "../requires.ts";

export type { AgentAccount, ModelInfo, StepKind, UsageLimit } from "../agent/seam.ts";

/**
 * A thread, by the two names its chat gives it. Only the provider that made them can read
 * them: the core stores them, compares them (`===`) and hands them back.
 *
 * The thread model of the seam: a thread is what a top-level message of a channel opens, and the
 * provider creates its name when it delivers that message (`InboundMessage.topLevel`), the same
 * name in every later message of the thread. The name may be the id of the message that opened
 * it (a chat whose threads are its messages) or a name of its own (a chat that makes a thread a
 * separate place); the core never assumes either, and the chat conformance suite runs a provider
 * of each kind. The core never creates a thread name, except through `ChannelChat.open`, which
 * returns the new thread's `ThreadRef`.
 */
export interface ThreadRef {
  readonly channel: string;
  readonly thread: string;
}

export type TaskStatus = "pending" | "in_progress" | "complete" | "error";

/** The terminal's own view of a finished call. */
export interface Preview {
  /** `Update(notes.txt)` */
  readonly title: string;
  /** `Added 1 line, removed 1 line` */
  readonly summary: string;
  /** Numbered lines, as the terminal prints them. */
  readonly body: string;
  /** `diff` for a diff, which a provider may colour. */
  readonly language: "" | "diff";
  /** The body is lines of words, shown as written and in no code block. */
  readonly plain: boolean;
  /**
   * The preview is a record that stands for the call: its title is the first line of the body, in
   * one block, and the call has no card. Always with `plain`: the body is lines of words. Only a
   * call that ends well and says so (an answered question) carries one; any other state of the
   * call keeps its card.
   */
  readonly record: boolean;
}

/**
 * A hook of the owner's that failed, as a row under a line (or a card, when no line shows its
 * call). `title` is `<hook> hook failed`, `line` the last line of what it said, `text` all of it
 * and `count` how many times the same failure came. An entry with no `text` is the row that
 * counts the failures kept out: its `title` says how many.
 */
export interface HookFailure {
  readonly title: string;
  readonly line: string;
  readonly text: string;
  readonly count: number;
}

/** One line of a reply: a tool call, a subagent's or a background command's task, or a step of the daemon's own (`ReplySink.step`). */
export interface TaskUpdate {
  readonly id: string;
  readonly title: string;
  readonly status: TaskStatus;
  readonly details: string | null;
  readonly output: string | null;
  /** The tool's name, which chooses its preview; empty on a line of no tool. */
  readonly name: string;
  /** A subagent's or a background command's line, or a step of the daemon's own, which no chat draws as a call. */
  readonly task: boolean;
  /**
   * A card of words to read (a subagent's message), not a call: its `output` is its body, which
   * a chat shows whatever the status, as it keeps a call's result to itself.
   */
  readonly message: boolean;
  /**
   * The task an agent of the session was given (its description), when this line is that agent's
   * work or its reply; null on any other line. A chat draws an agent's line by it, never by a tool's name.
   */
  readonly agent: string | null;
  /**
   * The type of the agent whose line this is (`implementer`; the generic word when the agent names
   * none), written on every agent's line by a bot that sends the fields below, so that a chat can
   * tell it from an older bot's. Absent on any other line and on an older bot's.
   */
  readonly agentType?: string;
  /** The display name of the model that agent ran on, when the agent said which. */
  readonly model?: string;
  /** The effort the call that started the agent asked for, when it asked one. */
  readonly effort?: string;
  /** The hooks that failed on this call, or on a call inside this agent; absent when none did. */
  readonly hookFailures?: readonly HookFailure[];
  /** Calls made inside it (a subagent's), counted in its title. */
  readonly calls: number;
  readonly preview: Preview | null;
  /**
   * What the line's step opens to (step detail design D1): what the call was given, from the moment
   * the line opens, and what it answered, from its end; `prose` marks an input that is words to
   * read. The core cuts both to its caps. Absent when there is neither, on a line a preview stands
   * for and on a question's record.
   */
  readonly detail?: { readonly input?: string; readonly output?: string; readonly prose?: true };
  /** The file the call names, as the agent wrote it (`ToolVocabulary.files`); absent on any other line. */
  readonly path?: string;
  /**
   * How a step is worded when finished calls are folded into one line: the sentence for
   * one and for several, `{n}` standing for the count. The agent's terminal words for the tool
   * where it declares them (`ToolVocabulary.words`), else the daemon's for its kind. The core
   * fills it on every call's line and step, finished or not; absent on a question's record, on a
   * compaction's line and on a hook's card. A chat that folds a run of finished steps reads it,
   * one that does not may ignore it.
   */
  readonly fold?: readonly [one: string, many: string];
  /** The kind of a step (`ToolVocabulary.kinds`), absent with `fold` or when the tool has none. */
  readonly kind?: StepKind;
  /** The owner refused this call (a denied approval): its error is no failure of the work. */
  readonly denied?: true;
  /**
   * A step of the daemon's own (`TurnRenderer.feedStep`: a task's end, a message between
   * agents, a resume), whose title is a whole sentence: a chat draws it as it is and adds no
   * words for how it ended. Absent on every other line.
   */
  readonly step?: true;
  /**
   * Null on every line the core hands to a sink. A provider that shows a run of calls as
   * counts folds the lines itself and sets this on the lines it makes:
   * what replaces the line once the reply's body has ended; empty removes it. A run's line that
   * lists commands (`details`) keeps null: it stays, to be opened on them.
   */
  readonly folded: string | null;
  /**
   * When a call the terminal times began (a shell command), in seconds on the clock the chat is
   * built with as `ChatContext.steady`; null for every other call. A task's line that a call launched keeps the call's start,
   * and a compaction's line carries its own. A chat that shows how long the call has run reads
   * it against that clock, and may ignore it.
   */
  readonly startedAt: number | null;
  /** The work of this line runs or ran in the background. */
  readonly background?: true;
  /**
   * A subagent's run, on the line of its launch: opaque to the chat and to the app, which sends
   * it back to read the subagent's transcript (`ChatInbound.panelAgent`).
   */
  readonly run?: string;
}

/** The turn-end message as fields. A provider formats them in its own markup. */
export interface TurnEndFields {
  readonly bypass: boolean;
  /** The session is in plan mode: shown in place of bypass, the mode actually in force. */
  readonly planning: boolean;
  readonly model: string | null;
  /** The model that advises the session's, by its name; null when none is set. */
  readonly advisor: string | null;
  /** A fixed level, or the agent's word for its default. */
  readonly effort: string | null;
  /**
   * The level the last turn ran at, set only when `effort` is the agent's word for its default:
   * a provider draws it beside that word. Null when no turn has reported one.
   */
  readonly effortObserved: string | null;
  /** The folder the thread was opened in. */
  readonly folder: string | null;
  readonly branch: string | null;
  /**
   * The folder is inside a repository the agent's record of trust does not cover, so no branch
   * and no changes were read: a provider says so in their place. False for an agent that keeps
   * no such record and for a folder that is no repository.
   */
  readonly gitUntrusted: boolean;
  /** Lines inserted and deleted since the last commit. */
  readonly changes: readonly [inserted: number, deleted: number] | null;
  readonly sessionTokens: number | null;
  readonly contextPercent: number | null;
  readonly sessionLimit: UsageLimit | null;
  readonly weekLimit: UsageLimit | null;
  /** What names the account the agent is logged in to (an email); null when not known. */
  readonly account: string | null;
  /** The account's plan, which `/status` shows beside it; null when not known. */
  readonly accountPlan: string | null;
  /**
   * The agent's latest estimate of the session's spend, in US dollars (the newest `turn_ended.cost`
   * that had one); null when none, and for an account the agent reported with a plan at connect
   * (a plan's spend is not this figure). A provider that draws it keeps it to the owner alone: it is
   * money, and the generic turn-end message and `/status` never write it.
   */
  readonly sessionCost: number | null;
  /**
   * The work the turn-end message closes, from the prompt that began it to the moment the session ended
   * everything, background reports included; `doneAt` is epoch milliseconds. Null when not known
   * (`/status`); every turn-end message a session draws has it.
   */
  readonly work: { readonly durationMs: number; readonly doneAt: number } | null;
  /** The thread's values, for a chat that carries them beside the text (session settings design 3.5). */
  readonly settings?: ThreadSettings;
}

/**
 * One reply in a thread, as the core writes it. A write that has begun always runs to its end:
 * a `signal` only releases the caller, who stops waiting for it.
 */
export interface ReplySink {
  /**
   * `aside` marks a line about the work and not of the answer (a task's end): a chat may draw
   * it smaller, as it draws the count of a run of calls.
   */
  text(
    markdown: string,
    options?: {
      readonly notice?: boolean;
      readonly ending?: boolean;
      readonly aside?: boolean;
      /**
       * The owner's messages the reply's end answers, by id: a chat that has one of them below
       * the reply's last message ends the reply there, below it.
       */
      readonly answers?: readonly MessageId[];
    },
  ): Promise<void>;
  task(update: TaskUpdate): Promise<void>;
  /**
   * A step of the daemon's own about the work (a task's end, a message between agents, a resume):
   * a line, finished when written, and edited by the same id if it fails after all. A sink
   * without it is given the notice as text.
   */
  step?(update: TaskUpdate): Promise<void>;
  /**
   * The images the call of line `id` returned, once, after its end: the chat shows them with that
   * line. Resolves once the chat holds them, never on their delivery; never rejects. Present with
   * `lineImages`; the core never reads the bytes.
   */
  image?(id: string, images: readonly CallImage[]): Promise<void>;
  /**
   * The turn's own part has ended; `closing` are the lines still open, closed. The reply stays
   * open: `rest` or `closeOut` follows.
   */
  finish(closing: readonly TaskUpdate[], signal?: AbortSignal): Promise<void>;
  /** Ends the reply. False when the end did not land. */
  closeOut(signal?: AbortSignal): Promise<boolean>;
  waitLanded(signal?: AbortSignal): Promise<boolean>;
  settle(signal?: AbortSignal): Promise<boolean>;
}

/**
 * What differs between chats and the core adapts to. A capability is here because the core
 * reads it: without one the feature it names is not offered, and the core never calls what
 * serves it. Every chat receives a message, writes a reply it can edit, and puts a request or
 * a form to the owner: those need none.
 */
export interface ChatCapabilities {
  /** A reply's text is shown as it is written; without it the core hands over each text whole. */
  readonly nativeStreaming: boolean;
  /**
   * The thread's root shows the session's status: `ThreadChat.showStatus`, `clearStatus` and
   * `settleStatus`, and `ChatProvider.statusMark`. How the chat draws it is its own.
   */
  readonly rootStatus: boolean;
  /**
   * A word of the owner's that took effect is marked on his own message:
   * `ThreadChat.acknowledge`. Independent of `rootStatus`: a chat may do either alone.
   */
  readonly acknowledgement: boolean;
  /** `ThreadChat.showActivity` and `activityRefused`. */
  readonly activityLine: boolean;
  /** `ChatProvider.openFile` and `ThreadChat.share`. */
  readonly fileUpload: boolean;
  /** `ThreadChat.offer`: a list with a control per row, posted in a session's thread. */
  readonly threadLists: boolean;
  /**
   * `ChannelChat.offer`: a list with a control per row, posted in a channel (`/bind` alone,
   * `/resume` alone, the update). Without it the core answers those words with a line that says
   * what each needs, and the chat has no `offer`.
   */
  readonly channelLists: boolean;
  /**
   * `ChatProvider.channelState` and `threadState`. Without them the cleanup never asks, forgets
   * no channel or thread on the chat's word and logs nothing about it.
   */
  readonly lookups: boolean;
  /**
   * `ThreadChat.fold` and `Reply.posted`: the chat rewrites a message of the daemon's into one
   * collapsed element that keeps what the message showed.
   */
  readonly messageFold: boolean;
  /** `ChatProvider.tagThread`. */
  readonly threadTags: boolean;
  /** `ChatProvider.pinThread`. */
  readonly threadPins: boolean;
  /** `ChatProvider.titleThread`. */
  readonly threadTitles: boolean;
  /** `ChatProvider.deleteThread`. */
  readonly threadDelete: boolean;
  /** `ChatProvider.cleanChannel`. */
  readonly channelClean: boolean;
  /** `ChannelChat.open`. */
  readonly threadOpen: boolean;
  /** `ChatProvider.suggestCommands`. */
  readonly commandSuggestions: boolean;
  /** `ThreadChat.showLoop`, `loopCardLast` and `endLoop`: without it a scheduled run is an ordinary reply. */
  readonly loopCard: boolean;
  /**
   * `ThreadChat.scheduledRun`: a line before a scheduled run's reply. A chat declares it or `loopCard`,
   * which shows the run on its card.
   */
  readonly scheduledRunLine: boolean;
  /** `ThreadChat.suggestNext`. */
  readonly nextPromptHint: boolean;
  /** `ReplySink.image`: the images a call's result holds, shown with the call's line. */
  readonly lineImages: boolean;
}

/**
 * A call the chat refused or could not take. `name` is the provider's code for the failure
 * (`channel_not_found`), or the error's own name: all a log line may say of it, never content.
 */
export class ChatError extends Error {
  /** The chat will refuse the same call again, whenever it is made: retrying cannot help. */
  readonly permanent: boolean;
  /** Who failed, which the line the owner reads says. */
  readonly failure: ChatFailure;

  constructor(
    code: string,
    options?: ErrorOptions & { readonly permanent?: boolean; readonly failure?: ChatFailure },
  ) {
    super(code, options);
    this.name = code;
    this.permanent = options?.permanent === true;
    this.failure = options?.failure ?? "failed";
  }
}

/**
 * `refused`: the chat answered no. `failed`: the call got no such answer (the network, a rate
 * limit, a server error). `bug`: the failure is the daemon's own and the chat had no part in it.
 * `gone`: the thread's first message no longer exists in the chat, so a post into the thread
 * fails. The caller of `ThreadChat.ask` forgets the thread; any other call fails as it would for
 * a refusal, and the core tells the owner nothing of it.
 */
export type ChatFailure = "refused" | "failed" | "bug" | "gone";

/** A message of the chat, by the id its provider gives it. The core stores it and hands it back. */
export type MessageId = string;

/** What a chat names a file it holds by (`ThreadChat.share`): opaque to the core. */
export type FileId = string;

/** What the root of a thread shows of its session. */
export type SessionStatus = "working" | "waiting" | "done" | "error";

/**
 * What the root shows: the session's status, or `restarting` in place of `working` while a stop
 * waits for the thread. Shown only, never stored: a close replaces it with how the session ended.
 */
export type RootStatus = SessionStatus | "restarting";

/**
 * What a thread is doing, for the activity line under its last message. A closed set: the core
 * says what is going on and the provider says it in its own words.
 */
export type Activity =
  | { readonly kind: "working" }
  | { readonly kind: "compacting" }
  /**
   * A restart waits on background tasks only: `counts` names them (`1 shell · 2 agents`), and
   * `single` is true when it is one task.
   */
  | { readonly kind: "restart-wait"; readonly counts: string; readonly single: boolean };

/** How `ThreadChat.showStatus` changes the root's status. */
export interface StatusOptions {
  readonly signal?: AbortSignal;
  /**
   * The change ends the session's work, and the owner's own act did not make it: the owner is
   * told of it, where the chat can tell him of one message among the others.
   */
  readonly notify?: boolean;
}

/** What still runs in a thread: a title and one line per task. */
export interface RunningList {
  readonly title: string;
  readonly lines: readonly RunningLine[];
}

/** One task of the list: its words, and where it is when it is an agent that has made a call. */
export interface RunningLine {
  readonly text: string;
  /** Null for any other task, and for an agent before its first call. */
  readonly agent: RunningAgent | null;
}

/** An agent of the list: when it started, how many calls it has made, and the call it is at. */
export interface RunningAgent {
  /** When the agent started, in seconds on the clock the chat is built with as `ChatContext.steady`. */
  readonly since: number;
  /** How many calls the agent has made, the one it is at included. */
  readonly calls: number;
  /** The call it is at, or made last, in the words the thread uses for a call. */
  readonly step: string;
}

/** What the loop card of a thread shows: the latest scheduled run. */
export interface LoopCard {
  /** One plain line that says which run this is (`Scheduled run · every minute · run 3`). */
  readonly label: string;
  /** When the run ended, epoch milliseconds: the chat writes it after the label, in its own clock format. */
  readonly at: number;
  /** The run's final words, Markdown; empty when the run said nothing. */
  readonly text: string;
  /** The turn-end message an ordinary reply shows, with the data of this run; null when it would say nothing. */
  readonly turnEnd: TurnEndFields | null;
}

/**
 * One reply as a session holds it: the reply model, and its place in the thread.
 */
export interface Reply extends ReplySink {
  /**
   * The reply waits for work its turn started: from now on it changes by rewriting its message,
   * so that the list of what still runs can be drawn under its last message. Its stream stops with
   * no turn-end message. Takes effect with the next write.
   */
  rest(): void;
  /**
   * Whether nothing the thread's reader draws sits below this reply's newest message: at least no message of the
   * owner's and no other reply; a chat that sees more counts more (the relay counts every message).
   */
  readonly last: boolean;
  /** Whether another reply has a message below this one: it then ends where it is, by edit. */
  readonly overtaken: boolean;
  /**
   * The messages of the thread this reply has posted so far, oldest first, a closing or turn-end message
   * message included; none while it has written nothing. Present with `messageFold`.
   */
  posted?(): readonly MessageId[];
  /**
   * The session has ended everything it was doing: `turnEnd` is drawn under this reply's last
   * message, by an edit, which notifies nobody, and stays there. Written at once; true when it
   * landed, false when it did not or when the reply's end never landed (no turn-end message for it then).
   *
   * A chat that cannot rewrite a message, whose rewrites notify, or whose reader draws a turn-end message
   * only as a message of its own, draws it as it can: as a
   * message of its own below the reply (true once posted, and the push is that chat's), or not
   * at all (false). The core asks nothing more of it: on false the turn-end message stays owed to this
   * reply and is read and offered again the next time the session has ended everything, and it
   * is never offered to another reply. The core never reads `overtaken`, and `rest` and
   * `showRunning` may leave the list undrawn; only `last` decides where a report goes.
   */
  showTurnEnd(turnEnd: TurnEndFields, signal?: AbortSignal): Promise<boolean>;
}

/**
 * Called when the message a crash would leave unfinished changes: `(old, fresh)` is one reply's
 * own transition, add `fresh` or drop `old`. Synchronous; a throw is the provider's to log.
 */
export type OpenMessageChange = (old: MessageId | null, fresh: MessageId | null) => void;

/**
 * One thread, as its session uses it. A call that has begun always runs to its end: a `signal`
 * only releases the caller. Unless it says otherwise a member never rejects: the provider logs
 * a failure (ids and codes only) and goes on, since the chat must never stop a turn.
 */
export interface ThreadChat {
  /**
   * What still runs in the thread, drawn above the turn-end message under its last reply at rest; null
   * removes it. Takes effect at once and is written with that reply's next write.
   */
  showRunning(list: RunningList | null): void;
  /**
   * A new reply in the thread. It writes nothing until it is given something to show.
   * `onOpenMessage` is told which of its messages a crash would leave unfinished. `prompt` is the
   * owner's message the reply is for, when one is; a chat that answers each prompt reads it, the others ignore it.
   */
  openReply(onOpenMessage: OpenMessageChange, prompt?: MessageId): Reply;
  /**
   * Shows the session's status on the thread's root. Changes are made in the order asked; with
   * a `signal`, rejects with its reason when it aborts, and the change may be left half made.
   * False when the chat did not make the change and the root does not show `status`. Present
   * with `rootStatus`, as are `clearStatus` and `settleStatus`.
   */
  showStatus?(status: RootStatus, options?: StatusOptions): Promise<boolean>;
  /** Leaves the root with no status of this session. */
  clearStatus?(): Promise<void>;
  /** Brings the root to the status asked for last: for whoever aborted a change on its way. */
  settleStatus?(): Promise<void>;
  /**
   * What the thread says is going on under its last message, from now on; null for nothing. The
   * words are the provider's: it draws each `Activity` in its own, in whatever forms its client
   * needs. Never waits on the chat. Present with `activityLine`.
   */
  showActivity?(activity: Activity | null): void;
  /**
   * Whether the chat refuses this app an activity line for good: the session then posts.
   * Present with `activityLine`.
   */
  readonly activityRefused?: boolean;
  /** Something of the app's was posted in the thread outside this object. */
  written(): void;
  /**
   * A line of the daemon's own, small and grey, as a message of its own. `text` is plain: the
   * provider shows it as written, whatever marks it holds.
   */
  notice(text: string): Promise<void>;
  /**
   * `notice`, for a line the daemon takes back later: resolves with the message's id, to
   * `withdraw`, or null when the chat has none to give or could not post it. A text sent in
   * several messages resolves with the first one's id. Only a line that must go once it no
   * longer holds uses it (the restart-wait line, `ThreadSession.showRestartWait`).
   */
  withdrawableNotice(text: string): Promise<MessageId | null>;
  /**
   * What the thread runs with changed with no line to carry it (the agent reported another mode,
   * after a plan's approval for one): a chat that keeps the settings beside the thread writes
   * them, and nothing else. Never rejects. A chat that keeps them only with lines has none.
   */
  settingsChanged?(settings: ThreadSettings): Promise<void>;
  /**
   * Puts a request to the owner: a tool's permission, the agent's questions, the same-folder
   * hold or the confirmation of a shell command. `requestId` is what the owner's answer comes back with
   * (`ChatInbound.answer`); `title` is the request in one line. Resolves with the message that
   * shows it; rejects with `ChatError` when it could not be shown. A permission and a question
   * wait on the owner wherever he is, and he is told of each, where the chat can tell him of one
   * message among the others; the others answer what he has just written in the thread.
   */
  ask(requestId: string, request: OwnerRequest, title: string): Promise<MessageId>;
  /**
   * Removes a request that was decided or is stale, or a notice by the id `withdrawableNotice` resolved with;
   * one already gone counts as removed. False when the chat did not remove it and it still shows.
   */
  withdraw(request: MessageId): Promise<boolean>;
  /**
   * Posts a list in the thread, each row with its control; `title` is the list in one line.
   * With `replacing`, the message of an earlier list is drawn again as this one, in place.
   * Resolves with the message that shows it; rejects with `ChatError` when the chat refused.
   * Present with `threadLists`.
   */
  offer?(list: ThreadList, title: string, replacing?: MessageId): Promise<MessageId>;
  /**
   * Whether `list` (a diff list with its `shown` diff included) can be drawn in one message under
   * `title`, as `offer` is called with them. The chat measures what it would send. A chat without it is never given `shown`. Present with
   * `threadLists`.
   */
  fitsList?(list: ThreadList, title: string): boolean;
  /**
   * Rewrites a message of the daemon's in this thread into one collapsed element titled `title`
   * that holds what the message showed, as text: the controls of the message, if any, are gone.
   * Nothing is deleted. Resolves with false, and changes nothing, when the message cannot be read
   * or rewritten (it is gone, or the chat refused); never rejects for that. Present with
   * `messageFold`.
   */
  fold?(message: MessageId, title: string): Promise<boolean>;
  /**
   * Shares a file into the thread: `name` is its file name, `title` what the chat shows for it.
   * Nothing is posted by the daemon on success. Resolves with the file's id, or null when the
   * chat gives none. Rejects with a `ChatError` whose name is the reason when the chat refused (a
   * file over its own size limit, a missing permission). Present with `fileUpload`.
   */
  share?(file: {
    readonly name: string;
    readonly title: string;
    readonly content: Uint8Array;
  }): Promise<FileId | null>;
  /**
   * Deletes a file `share` made. Rejects with `ChatError` when the chat refused. Optional under
   * `fileUpload`: a chat that cannot withdraw a file row leaves it out.
   */
  unshare?(file: FileId): Promise<void>;
  /**
   * Rewrites an answered question into the record of its answers, with nothing left to press.
   * Rejects with `ChatError` when the chat refuses the rewrite.
   */
  keepAnswers(
    request: MessageId,
    questions: readonly Question[],
    answers: Readonly<Record<string, string | readonly string[]>>,
  ): Promise<void>;
  /**
   * Rewrites a message of the daemon's into a notice that says `text`, with nothing left to
   * press: the line a crash repair leaves for a request that
   * waited with no reply. `text` is written for a notice (`Markup`). Rejects
   * with `ChatError` when the chat refuses.
   */
  rewrite(message: MessageId, text: string): Promise<void>;
  /**
   * A line that answers what the owner just did in the thread, for the owner alone where the
   * chat can; with `stays` a message of the thread, which is still there later. `text` is
   * written for a notice (`Markup`). `settings`: the thread's values after a word that set them,
   * for a chat that carries them beside the text; the others ignore it. `answers`: the message of
   * the owner's that held the word the line answers, for a chat that names it beside the text (the
   * app hides the line that confirms a word it sent); the others ignore it. Never rejects: nobody
   * is left to tell.
   */
  tell(
    text: string,
    options?: {
      readonly stays?: boolean;
      readonly settings?: ThreadSettings;
      readonly answers?: MessageId;
    },
  ): Promise<void>;
  /**
   * A reference the owner reads, at full size, in Markdown; a long one continues in further
   * messages. With `ownerOnly`, for the owner alone where the chat can. Rejects with
   * `ChatError` when it could not be written.
   */
  say(markdown: string, options?: { readonly ownerOnly?: boolean }): Promise<void>;
  /**
   * Marks a message of the owner's as a word that took effect. Never rejects. Present with
   * `acknowledgement`.
   */
  acknowledge?(message: MessageId): Promise<void>;
  /**
   * A link to the thread labelled `label`, written for `markup`; null when the chat gives
   * none. Never rejects.
   */
  link(label: string, markup: Markup): Promise<string | null>;
  /**
   * A reply a stop left unfinished, of a daemon that is gone: ended where it stands, with
   * `note` as its last line. Never rejects; a message already gone counts as ended. False when
   * the chat did not write the line and the reply is still there without it.
   */
  endReply(reply: MessageId, note: string): Promise<boolean>;
  /**
   * Shows `card` as the thread's loop card: the first call posts a message, every later one
   * rewrites that same message, which notifies nobody (a chat that cannot rewrite or whose
   * rewrites notify does not declare `loopCard`, and a scheduled run is an ordinary reply).
   * Present with `loopCard`, as are
   * `loopCardLast` and `endLoop`. Calls take effect in the order made. Never rejects.
   */
  showLoop?(card: LoopCard): Promise<void>;
  /**
   * Whether the loop card is the newest message of the thread the chat knows of: nothing of the
   * owner's and nothing else of the app's below it. False while no card is shown.
   */
  readonly loopCardLast?: boolean;
  /**
   * The loop is over: `line` is posted as a new message of the thread, the one push of the loop,
   * and the card is let go, so a later `showLoop` posts a card anew. Never rejects.
   */
  endLoop?(line: string): Promise<void>;
  /**
   * A scheduled run of the agent begins at `at` (epoch milliseconds): the chat draws a line saying
   * so, in its own words and clock format, before the run's reply. Calls take effect in the order
   * made. Never rejects. Present with `scheduledRunLine`.
   */
  scheduledRun?(at: number): Promise<void>;
  /**
   * The agent's guess at the owner's next prompt after the work that just ended: the chat offers it
   * where the owner writes, and lets it go when anything else is said in the thread. Never rejects.
   * Present with `nextPromptHint`.
   */
  suggestNext?(text: string): Promise<void>;
  /** The session closed: the activity line is cleared, and nothing is left running. */
  close(): Promise<void>;
}

/**
 * The two ways the daemon writes its own words: a `notice` is a small line (`ThreadChat.tell`
 * and `rewrite`, `ChannelChat.notice` and `rewrite`), a `reference` is Markdown at full size
 * (`say`). A chat may mark each up differently, so a name that goes into either is escaped for
 * it (`ChatProvider.escape`; a value shown as typed is written as a code span, `ChatProvider.code`, never escaped), a channel is written for it (`ChatProvider.channelName`) and a link
 * is written for it (`ThreadChat.link`). `words` is a third kind that only `ChatProvider.escape`
 * takes: text the owner wrote, drawn inside a reference shown to the owner alone, as written: its
 * formatting, mentions and code live. A chat escapes only what would mis-render there.
 * `written` is Markdown the owner or the agent wrote, drawn inside a reference others may be
 * told of (a terminal's turn in its thread): its formatting and code live, its mentions
 * notifying nobody.
 */
export type Markup = "notice" | "reference" | "words" | "written";

/** The permission mode a thread starts in: `normal` is the one the owner's own settings give. */
export type SessionMode = "normal" | "plan" | "bypass";

/** What a channel's next thread starts with, as the answer to a word of the channel carries it. */
export interface ChannelDefaults {
  readonly model: string;
  readonly effort: string;
  readonly mode: SessionMode;
  /** Only with `mode` plan: bypass follows the plan's approval. Absent otherwise. */
  readonly bypass?: true;
  /** The agent's model name for the advisor; absent for none. */
  readonly advisor?: string;
}

/**
 * What a thread runs with, as the app selects by it (session settings design 3.5): the model and
 * the effort by value (`default` or the agent's own), the mode in force, and the thread's bypass
 * switch, which `mode` hides while plan runs (there, true where bypass follows the approval).
 */
export interface ThreadSettings extends Omit<ChannelDefaults, "bypass"> {
  readonly bypass: boolean;
  /**
   * Only with `mode` plan: a new process of the agent would run in plan too, so plan does not end
   * with the one that runs now. Absent otherwise.
   */
  readonly planStays?: true;
  /** The name the agent module gives the mode in force, 1 to 64 characters; absent when none is known. */
  readonly runs?: string;
}

/** The same-folder hold: another session works in the folder this message would wake one in. */
export interface HoldRequest {
  readonly type: "hold";
  readonly requestId: string;
  /** The thread of the session at work. */
  readonly other: ThreadRef;
  /** A link to it for a notice (`ThreadChat.link`), or the words that stand for one. */
  readonly link: string;
}

/** A shell command the owner sent (`!`), run in `folder` once confirmed. */
export interface ShellRequest {
  readonly type: "shell";
  readonly requestId: string;
  /** As typed, line breaks kept. */
  readonly command: string;
  /** The session's folder, as `/status` names it. */
  readonly folder: string;
}

/**
 * The session is open in a terminal on the host. `open`: the terminal is idle, and the owner's
 * message is sent here only if confirmed, since that terminal will not see it. `busy`: the
 * terminal runs a turn, and the message waits for its end (a cancel only). `move`: `/terminal`
 * would stop what still runs here (`running`, in the core's words), confirmed or cancelled.
 */
export interface TerminalRequest {
  readonly type: "terminal";
  readonly requestId: string;
  /**
   * `open`: a terminal holds the session; `busy`: it runs a turn; `move`: `/terminal` would stop
   * what runs here; `background`: a terminal wrote while work runs here, which sending stops.
   */
  readonly state: "open" | "busy" | "move" | "background";
  /** What would be stopped, for `move` and `background`; null otherwise. */
  readonly running: string | null;
  /** The command that reopens the session in the terminal, for `open`; null otherwise. */
  readonly command: string | null;
}

/** The agent's request for a tool's permission, with what the core read of it for the chat. */
export interface ApprovalRequest extends PermissionRequest {
  /**
   * The plan an approval asks for, when the agent declares a plan tool and the request is for
   * it: shown in place of the input, which holds nothing else. Null otherwise.
   */
  readonly plan: string | null;
}

/** What `ThreadChat.ask` puts to the owner. */
export type OwnerRequest =
  ApprovalRequest | QuestionRequest | HoldRequest | ShellRequest | TerminalRequest;

/** The owner's answer to a request, by the request's type. */
export type OwnerAnswer =
  | { readonly type: "permission"; readonly allow: boolean }
  /**
   * The answer to each question by its text, or null for a skip, and the notes added to the
   * option picked in a question, by its text (only the non-empty ones, each for a question that
   * has an answer).
   */
  | {
      readonly type: "question";
      readonly answers: Readonly<Record<string, string | readonly string[]>> | null;
      readonly notes: Readonly<Record<string, string>>;
    }
  /** Whether the held message is sent. */
  | { readonly type: "hold"; readonly send: boolean }
  /** Whether the shell command runs. */
  | { readonly type: "shell"; readonly run: boolean }
  /** Whether to go on (send here, or move to the terminal); false cancels. */
  | { readonly type: "terminal"; readonly go: boolean };

/** A list a word posts in a channel, each row with a control of its own. */
export type OwnerList =
  /** `folders` under `root` a session can start in; `bound` is the channel's own, if any. */
  | {
      readonly type: "folders";
      readonly root: string;
      readonly folders: readonly string[];
      readonly bound: string | null;
    }
  /**
   * The sessions of `folder` a thread can resume, and how many more a thread already holds.
   * `thread` is where the one picked will live.
   */
  | {
      readonly type: "sessions";
      readonly folder: string;
      readonly sessions: readonly ListedSession[];
      readonly held: number;
      readonly thread: ThreadRef;
    }
  /**
   * The update of pardner from `from`, the version that runs, to `to`, with the address of what
   * `to` changed and the other instances (null: the default one) that run the same copy and
   * restart with it. One control: install `to`.
   */
  | {
      readonly type: "update";
      readonly from: string;
      readonly to: string;
      readonly changelog: string;
      readonly sharing: readonly (string | null)[];
    };

/** One changed file of a diff list: its path from the repository's root, and its line counts. */
export interface DiffRow {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  /** It has no text diff: the row shows its counts as unknown and offers no control. */
  readonly binary: boolean;
  /** Its diff is over the chat's `fileLimit`: the row says so in place of counts and offers no control. */
  readonly large?: boolean;
}

/** A prompt of a session the owner can go back to (`/rewind`): the id it was sent under and its text. */
export interface RewindRow {
  readonly id: string;
  readonly text: string;
}

/** A list a word posts in a session's thread (`ThreadChat.offer`), each row with a control of its own. */
export type ThreadList =
  /**
   * The changed files of a session (`/diff`), one view of them: `view` is the id of the view
   * shown, one of `views` (a list of one or more, the first being the files as they are now).
   * Each row has a control that shares that file's diff. `session` is the session the list was
   * made for, which a pick hands back. The provider decides how many rows it draws and how it
   * says that more exist. `shown` is one file's diff drawn under the rows, in the same message
   * (`ThreadChat.fitsList` says whether it fits); `path` is as the row carried it.
   */
  | {
      readonly type: "diff";
      readonly view: string;
      readonly views: readonly { readonly id: string; readonly label: string }[];
      readonly files: readonly DiffRow[];
      readonly session: string;
      readonly shown?: { readonly path: string; readonly text: string };
    }
  /**
   * The prompts of a session (`/rewind`), newest first, one to pick. The provider decides how many
   * it draws and how it says that more exist. `session` is the session the list was made for,
   * which a pick hands back.
   */
  | {
      readonly type: "rewind-points";
      readonly session: string;
      readonly points: readonly RewindRow[];
    }
  /**
   * What can be done at `point` (`/rewind`): a control for each action offered, and one for
   * Never mind. `files` is set when the code can be restored there, with what that changes;
   * `conversation` when the conversation can be cut there. Restore code and conversation is
   * offered when both are.
   */
  | {
      readonly type: "rewind-actions";
      readonly session: string;
      readonly point: RewindRow;
      readonly files: {
        readonly count: number;
        readonly insertions: number;
        readonly deletions: number;
      } | null;
      readonly conversation: boolean;
    }
  /** The suggested next prompt (`/next`), to send or leave: a pick carries `session` and `id`, never the text. */
  | {
      readonly type: "suggestion";
      readonly session: string;
      readonly id: string;
      readonly text: string;
    };

/** What the owner chose to do at a prompt of a rewind list. */
export type RewindAction = "both" | "conversation" | "code" | "cancel";

/** What the owner picked from an `OwnerList`. `list` is the message that showed it. */
export type ListPick =
  | {
      readonly type: "folder";
      readonly channel: string;
      readonly path: string;
      readonly list: MessageId;
    }
  /** `thread` is the one the list named; null when the control carried none. */
  | {
      readonly type: "session";
      readonly channel: string;
      readonly sessionId: string;
      readonly thread: ThreadRef | null;
      readonly list: MessageId;
    }
  /**
   * The control that installs `version`, the one the control names. `list` is the message of the
   * offer it was pressed on, and `channel` its channel; both null when the control is the one on
   * the chat's own page, which has no message.
   */
  | {
      readonly type: "update";
      readonly channel: string | null;
      readonly version: string;
      readonly list: MessageId | null;
    }
  /** The control of a file of a diff list: `path` as the row carried it, which is untrusted. */
  | {
      readonly type: "diff-file";
      readonly ref: ThreadRef;
      readonly session: string;
      readonly view: string;
      readonly path: string;
      readonly list: MessageId;
    }
  /** The selection of a prompt in a rewind list: `promptId` as the option carried it, which is untrusted. */
  | {
      readonly type: "rewind-point";
      readonly ref: ThreadRef;
      readonly session: string;
      readonly promptId: string;
      readonly list: MessageId;
    }
  /** The control of an action in a rewind list: `promptId` and `action` as the control carried them. */
  | {
      readonly type: "rewind-action";
      readonly ref: ThreadRef;
      readonly session: string;
      readonly promptId: string;
      readonly action: RewindAction;
      readonly list: MessageId;
    }
  /** Send (`send`) or Cancel of a suggestion list; `session` and `id` are as carried, untrusted. */
  | {
      readonly type: "suggestion";
      readonly ref: ThreadRef;
      readonly session: string;
      readonly id: string;
      readonly send: boolean;
      readonly list: MessageId;
    }
  /** The selector of a diff list: `view` as the option carried it, which is untrusted. */
  | {
      readonly type: "diff-view";
      readonly ref: ThreadRef;
      readonly session: string;
      readonly view: string;
      readonly list: MessageId;
    };

/**
 * The account's usage as the bot tells its app (kind 18): the limits and, for an account with no plan, the cost, `at`
 * being when the limits were read (when the cost was noted, with no limit).
 */
export interface BotUsage {
  readonly at: number;
  readonly session: UsageLimit | null;
  readonly week: UsageLimit | null;
  /** The estimated cost of a session of an account with no plan, in dollars, as the turn-end message carries it; absent for none. */
  readonly cost?: number | undefined;
}

/** One channel with a record (bound, or with its folder removed) as the bot tells its app. */
export interface BotChannelState {
  /** The folder as stored; the last one when `unbound`. */
  readonly folder: string;
  /** The channel's folder was removed (`/unbind`): no new thread starts until a `/bind`. */
  readonly unbound: boolean;
  /** What the bind check said of `folder`. */
  readonly state: ChannelBind["state"];
  /** `folder` is in a repository the agent trusts whose `origin` names a GitHub repository, as the GitHub panel asks it: the app shows the tab only then. False for a removed folder. */
  readonly github: boolean;
  /** What the channel's next thread starts with. */
  readonly defaults: ChannelDefaults;
  /** The threads (`ThreadRef.thread`) the agent works in beyond a prompt's own turn: a background task lives, a turn it started itself runs, or a task's end waits for the turn that reports it. */
  readonly working: readonly string[];
}

/** What the core gives a chat that tells its app the bot's state. */
export interface BotStateSource {
  /** The usage the daemon holds; null while it holds none. */
  usage(): BotUsage | null;
  /** The channels with a record now, one whose folder was removed too. */
  channels(): readonly string[];
  /**
   * Reads one channel's state and hands it to `take`, in the same synchronous step as the stored
   * folder is read: the check of the folder awaits first, and a bind that lands meanwhile makes it
   * run again, so `take` never sees a folder the store no longer holds, and a chat that queues
   * inside `take` places nothing older after a bind's answer. With `check`, the folder is checked
   * again; without, the last word for the same folder stands. `take` is not called for a channel
   * with no record, nor when the check could not be made or has no word, nor when a later check of the
   * channel started after it.
   */
  channel(channel: string, check: boolean, take: (state: BotChannelState) => void): Promise<void>;
}

/** What a chat that tells its app the bot's state takes of the core. */
export interface BotStateSink {
  /** The core's source, given before the chat starts. */
  source(source: BotStateSource): void;
  /** The usage the source gives may have changed. */
  usageChanged(): void;
  /** `channel`'s state may have changed; `check` when the folder is to be checked again (a bind). */
  channelChanged(channel: string, check: boolean): void;
}

/** The folder a channel is bound to, as stored when a `/bind` was answered, and whether a session can start in it. */
export interface ChannelBind {
  folder: string;
  state: "usable" | "untrusted" | "missing" | "unreadable";
  /**
   * Whether the bind this answers took effect: true on the answer of a `/bind` that did (the
   * folder already bound included) while the store still holds its folder, false on a reply that
   * only carries the stored folder (a refusal, a bind held back while a thread works, a bind
   * another one replaced meanwhile).
   * A reader tells a success from a refusal by it; an older bot writes none.
   */
  applied: boolean;
}

/**
 * A channel outside any thread: where a word typed in the channel is answered. A member
 * rejects with `ChatError` when the chat refused, unless it says otherwise.
 */
export interface ChannelChat {
  /**
   * A line of the daemon's own, small and grey, as a message of the channel; a notice's markup.
   * Resolves with the message posted, which `rewrite` takes; null when the chat cannot say.
   * `answers`: the top-level prompt of the owner's this line answers, for a chat that draws it
   * under that prompt. `bind`: the answer to a `/bind`, for a chat that carries the channel's
   * folder beside the text; `defaults`: the answer to a word that set what the channel's next
   * thread starts with, for a chat that carries them beside the text; the others ignore both. The line takes its place among the channel's
   * lines at the call, before the first await: the core relies on it to order its replies.
   */
  notice(
    text: string,
    answers?: MessageId,
    bind?: ChannelBind,
    defaults?: ChannelDefaults,
  ): Promise<MessageId | null>;
  /** A reference at full size, in Markdown; a long one continues in further messages. `answers` as for `notice`. */
  say(markdown: string, answers?: MessageId): Promise<void>;
  /**
   * Posts `markdown` as a message of the channel that starts a thread of its own, in one message,
   * and resolves with that thread. Present with `threadOpen`. `root`: `lead`, a prefix of
   * `markdown`, is what a later `titleThread` keeps in front of the title (the root then reads the
   * tag, the lead and the title); `words` is what the owner typed that the root shows, in the form
   * the agent receives a message (empty for none), which `titleThread` hands its `keep` before
   * the first edit, as it hands the words of any other root.
   */
  open?(markdown: string, root?: { lead: string; words: string }): Promise<ThreadRef>;
  /** Posts a list, each row with its control; `title` is the list in one line. Present with `channelLists`. */
  offer?(list: OwnerList, title: string): Promise<void>;
  /** Removes a list that did its job. False when the chat refused and it still shows. */
  withdraw(list: MessageId): Promise<boolean>;
  /**
   * Rewrites a list, or a line `notice` posted, into a notice that says `text`, in a notice's markup, with nothing
   * left to press.
   */
  rewrite(message: MessageId, text: string): Promise<void>;
  /**
   * A line that answers what the owner just pressed in the channel, for the owner alone where the
   * chat can, else a notice of the channel; a notice's markup.
   */
  tell(text: string): Promise<void>;
}

/** What `ChatProvider.suggestCommands` shows. */
export interface CommandSuggestion {
  /** What the owner typed, exactly. */
  readonly typed: string;
  /** The message that typed it. */
  readonly message: MessageId;
  /** `/` alone: every command is listed. */
  readonly all: boolean;
  readonly candidates: readonly CommandCandidate[];
}

/** One command a suggestion offers. */
export interface CommandCandidate {
  readonly name: string;
  /** `/name hint`, plain text. */
  readonly usage: string;
  /** One short line, plain text. */
  readonly description: string;
  /** Whether the daemon answers it itself or the session runs it. */
  readonly group: "daemon" | "agent";
  /** What choosing it puts in the field: its name and the arguments as typed. */
  readonly text: string;
}

/** One message of the owner's, after the provider's own checks. */
export interface InboundMessage {
  /** The thread it was written in; for a message of the channel itself, the thread it opens. */
  readonly ref: ThreadRef;
  readonly id: MessageId;
  /**
   * Written in the channel, not inside a thread: the message opens the thread `ref` names. For
   * any other message `ref` is the thread it was written in.
   */
  readonly topLevel: boolean;
  /** The text as the owner typed it. */
  readonly text: string;
  /** The same with the chat's formatting marks removed: where a word of the daemon is read. */
  readonly plain: string;
  /**
   * The same with the marks of inline code removed wherever they stand: where a word's name, id
   * or path is read. The typed `text` when the chat cannot tell such a mark from a character, and
   * for a message whose formatting it does not read through; never empty for a message.
   */
  readonly bare: string;
  /** It carries files, or was spoken: never read as a word or a command. */
  readonly literal: boolean;
  /** What the thread this top-level message opens starts with, when the owner chose it with the message; absent otherwise and for any message inside a thread. */
  readonly start?: ChannelDefaults;
  /** The owner chose not to be asked before this one is written beside another thread at work in the same folder; absent otherwise. */
  readonly beside?: true;
  /**
   * The prompt it makes, files included, read when its turn among the thread's messages comes.
   * Null when a file could not be taken: the provider told the owner, and nothing is sent.
   */
  content(): Promise<PromptContent | null>;
  /**
   * Called by the core once, when it no longer works on this message: the turn that took it
   * ended, its word was answered, or it was dropped. A chat that must say a prompt is done
   * (the relay's answer) reads it; `ChatInbound.message` resolves earlier, when the prompt
   * reaches the agent, so it is no such signal. `session`: the prompt's thread holds a session
   * now; false for a top-level prompt answered as a word or refused before any session opened.
   */
  handled?(session: boolean): void;
}

/** A file the owner opened from a call's line (`ChatInbound.openFile`). */
export interface OpenedFile {
  readonly name: string;
  /** The path as the owner reads it: from the folder when inside it. */
  readonly title: string;
  readonly content: Buffer;
  /** The file's last change, in milliseconds. */
  readonly modified: number;
}

/** One entry of a subagent's transcript, in the order the subagent wrote it. */
export type AgentPanelEntry =
  /** What it was asked, what it was told later, and what it wrote. */
  | {
      readonly is: "prompt" | "instruction" | "text";
      readonly text: string;
      /** A `text` the agent handed back as its report. */
      readonly report?: true;
    }
  /** A call it made, as the line the thread would show, with no clock. */
  | {
      readonly is: "call";
      readonly id: string;
      readonly line: Omit<TaskUpdate, "id" | "name" | "folded">;
    };

/** The details of a subagent's run; a fact the agent does not say is absent. */
export interface AgentFacts {
  readonly ended: boolean;
  /** Absent for an ended run whose outcome the daemon no longer knows. */
  readonly status?: "running" | "finished" | "failed" | "stopped";
  readonly calls: number;
  readonly tokens: number;
  /** Milliseconds since the epoch. */
  readonly start?: number;
  readonly end?: number;
  readonly model?: string;
  readonly effort?: string;
  /** The folder the run worked in. */
  readonly folder?: string;
}

/** A subagent's transcript as its view draws it (`ChatInbound.panelAgent`). */
export interface AgentPanel {
  /** How many leading entries the view keeps: `entries` follow them. */
  readonly base: number;
  /** What names the state of this answer, sent back as the next request's `have`. */
  readonly have: string;
  readonly facts: AgentFacts;
  readonly entries: readonly AgentPanelEntry[];
}

/**
 * What a panel request is about (`ChatInbound.panelFiles`): a channel and, when the owner has one
 * open, a thread of it. The core serves it from its own record of them, never from the channel the
 * request came in.
 */
export interface PanelAbout {
  readonly channel: string;
  readonly thread?: string;
  /** The GitHub panel's requests alone: the name of the subfolder whose repository is asked about, for a folder that holds its repositories in subfolders. */
  readonly repository?: string;
}

/** One file of the Files panel: its path from the folder, its size in bytes, and whether it changed. */
export interface PanelFile {
  readonly path: string;
  readonly size: number;
  readonly changed: boolean;
}

/** What the Files panel shows of a folder (`ChatInbound.panelFiles`). */
export interface FilesPanel {
  /** The folder the files are of: the thread's working folder, or the channel's. */
  readonly folder: string;
  /** The repository's name, `owner/name` from its `origin`; null outside a trusted repository. */
  readonly repository: string | null;
  /** The branch checked out; null outside a trusted repository and when HEAD is detached. */
  readonly branch: string | null;
  /** `thread`: `changed` is what the thread changed; `channel`: what is not committed. */
  readonly scope: "thread" | "channel";
  /** The list or its labels are not whole: the time budget ran out, git failed or ran over its time for part of it, or the entry cap or the chat's file limit was reached. */
  readonly partial: boolean;
  readonly entries: readonly PanelFile[];
}

/** A pull request of the GitHub panel, as `gh pr list` tells it with the checks reduced to a short state. */
export interface GithubPull {
  readonly number: number;
  readonly title: string;
  /** The author's login; empty when GitHub names none. */
  readonly author: string;
  readonly updatedAt: string;
  readonly isDraft: boolean;
  readonly headRefName: string;
  readonly baseRefName: string;
  /** `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED` or empty, as GitHub gives it. */
  readonly reviewDecision: string;
  /** `passed`, `failing <n>`, `pending <done>/<total>` or `none`. */
  readonly checks: string;
  readonly url: string;
}

/** An issue of the GitHub panel; its comments reduced to their count. */
export interface GithubIssue {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly labels: readonly { readonly name: string; readonly color: string }[];
  readonly author: string;
  readonly comments: number;
  /** ISO 8601; empty when gh sends null or a value that is no string. */
  readonly createdAt: string;
  readonly updatedAt: string;
  /** ISO 8601; empty for an open issue, whose `closedAt` gh sends as null. */
  readonly closedAt: string;
  /** The first of the body's text: the item's own read has all of it. */
  readonly body: string;
  /** Present when `body` was cut. */
  readonly bodyCut?: boolean;
  readonly url: string;
  /** The issue's planning status (`In progress`, `Backlog`); absent when GitHub sends none. */
  readonly status?: string;
}

/** A commit of the default branch, read from the local repository. */
export interface GithubCommit {
  readonly sha: string;
  readonly author: string;
  /** The author date, ISO 8601. */
  readonly date: string;
  readonly subject: string;
}

/** One file of a commit (`GithubCommitDetail.files`), its name from git's `-z` output. */
export interface GithubCommitFile {
  readonly path: string;
  /** The name before a rename; absent for the others. */
  readonly oldPath?: string;
  readonly status: "A" | "D" | "M" | "R" | "T";
  /** Lines added and removed; 0 for a binary file. */
  readonly added: number;
  readonly removed: number;
  readonly binary: boolean;
  /**
   * The diff from its first `@@` line on, as git prints it; empty when the file has none (an
   * empty file, a rename or a mode change); null when the read stopped before this file's diff.
   */
  readonly hunks: string | null;
  /** The diff ends where the file's 64 KiB (or the patch's 512 KiB) did. */
  readonly cut: boolean;
}

/** One commit as `ChatInbound.panelCommit` reads it: its message and its files, each bounded. */
export interface GithubCommitDetail {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly author: string;
  /** ISO 8601. */
  readonly authorDate: string;
  readonly committer: string;
  readonly committerDate: string;
  readonly message: string;
  /** The message was cut at 64 KiB. */
  readonly messageCut: boolean;
  /** At most 300, against the first parent for a merge. */
  readonly files: readonly GithubCommitFile[];
  /** More files changed than `files` holds, or a read of them was cut. */
  readonly filesCut: boolean;
}

/** One comment of an issue or a pull request, or a pull request's review (`state` set). */
export interface GithubComment {
  readonly author: string;
  /** Empty for a minimized comment. */
  readonly body: string;
  /** ISO 8601. */
  readonly createdAt: string;
  readonly minimized: boolean;
  /** The body ends where the 64 KiB cap did. */
  readonly cut: boolean;
  /** Empty for a review, which gh gives no address. */
  readonly url: string;
  /** A review's state (`APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`, `DISMISSED`); absent for a comment. */
  readonly state?: string;
}

/** An issue or pull request that another names, with the repository it is in as `owner/name`. */
export interface GithubReference {
  readonly number: number;
  readonly repository: string;
  readonly url: string;
}

/** What an issue and a pull request share in `GithubItemDetail`. */
interface GithubItemBase {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly author: string;
  readonly assignees: readonly string[];
  readonly labels: readonly { readonly name: string; readonly color: string }[];
  /** The milestone's title; empty for none. */
  readonly milestone: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Empty while open. */
  readonly closedAt: string;
  readonly url: string;
  readonly body: string;
  /** The body ends where the 64 KiB cap did. */
  readonly bodyCut: boolean;
  /** Oldest first; the newest that fit 256 KiB of text. */
  readonly comments: readonly GithubComment[];
  /** How many comments, older than the first of `comments`, the cap left out. */
  readonly earlier: number;
  /** Present when the thread was too large to read at all: `comments` is then empty. */
  readonly commentsLeftOut?: true;
}

/** An issue as `ChatInbound.panelGithubItem` reads it. */
export interface GithubIssueDetail extends GithubItemBase {
  readonly item: "issue";
  readonly stateReason: string;
  /** The planning status (`In progress`); absent when GitHub sends none or the read failed. */
  readonly status?: string;
  /** The pull requests that close it. */
  readonly closedBy: readonly GithubReference[];
}

/** One file of a pull request: its path and the lines it adds and removes. */
export interface GithubPullFile {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
}

/** A pull request as `ChatInbound.panelGithubItem` reads it. */
export interface GithubPullDetail extends GithubItemBase {
  readonly item: "pull";
  readonly isDraft: boolean;
  readonly headRefName: string;
  readonly baseRefName: string;
  /** Empty unless merged. */
  readonly mergedAt: string;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly reviewDecision: string;
  /** As `GithubPull.checks`. */
  readonly checks: string;
  /** The newest run of each check, failing first, at most 100; absent when there are none. */
  readonly checkList?: readonly GithubCheck[];
  /** The issues it closes. */
  readonly closes: readonly GithubReference[];
  /** At most the 100 gh gives, with no paging; `changedFiles` says how many there are. */
  readonly files: readonly GithubPullFile[];
}

/** One check of a pull request, as the card lists it. */
export interface GithubCheck {
  readonly name: string;
  /** The workflow of a check run; empty for a status context. */
  readonly workflow: string;
  /** `fail` for every state `GithubPull.checks` counts as failing, `pending` for the ones it counts as pending. */
  readonly state: "fail" | "pending" | "pass" | "skipped" | "neutral";
  /** ISO times; empty when not known (a check not ended, a status context). */
  readonly startedAt: string;
  readonly completedAt: string;
  /** An `https` address of the check's page; empty otherwise. */
  readonly url: string;
}

/** An issue or a pull request, told apart by `item`. */
export type GithubItemDetail = GithubIssueDetail | GithubPullDetail;

/** What the GitHub panel shows of a channel's repository (`ChatInbound.panelGithub`). */
export interface GithubPanel {
  /** `owner/name` from the `origin` remote; null when it names none. */
  readonly repository: string | null;
  /** The branch the commits are of; null when the repository names none. */
  readonly defaultBranch: string | null;
  /** When the lists were read, in epoch milliseconds. */
  readonly readAt: number;
  readonly prs: readonly GithubPull[];
  readonly issues: readonly GithubIssue[];
  /** How many issues are open in all, which `issues` may hold only the newest of; absent when it could not be counted. */
  readonly openIssues?: number;
  /** The closed issues, the last closed first; absent when they could not be read. */
  readonly closedIssues?: readonly GithubIssue[];
  readonly commits: readonly GithubCommit[];
  /** One entry for each run that failed while the others answered. */
  readonly errors: readonly {
    readonly source: "prs" | "issues" | "closed" | "commits";
    readonly message: string;
  }[];
  /** The subfolder the lists are of; present only when the folder's repositories are in its subfolders. */
  readonly selected?: string;
  /** Every subfolder whose repository the panel can show, `selected` among them; present with it. */
  readonly repositories?: readonly string[];
}

/** One element of an issue form, as the New issue window draws it; `index` is its place in the template's `body`. */
export interface IssueTemplateField {
  readonly index: number;
  /** `markdown` (a note), `input`, `textarea`, `dropdown` or `checkboxes`. */
  readonly type: string;
  readonly id?: string;
  /** "" for a `markdown` element, which has none. */
  readonly label: string;
  readonly description: string;
  readonly placeholder?: string;
  /** The text a field starts with; for `markdown`, the note. */
  readonly value?: string;
  readonly render?: string;
  /** The values of a dropdown, or the options of checkboxes. */
  readonly options?:
    | readonly string[]
    | readonly { readonly label: string; readonly required: boolean }[];
  readonly multiple?: boolean;
  /** The index of the option a dropdown starts on. */
  readonly default?: number;
  readonly required: boolean;
}

/** One issue template of the repository's default branch, as `panelIssueTemplates` lists it. */
export interface IssueTemplate {
  /** The file's name in `.github/ISSUE_TEMPLATE`. */
  readonly file: string;
  /** The file's git object id: a request to create from the template names it. */
  readonly oid: string;
  readonly kind: "markdown" | "form";
  readonly name: string;
  readonly description: string;
  readonly title?: string;
  /** A Markdown template's text. */
  readonly body?: string;
  /** Why the window cannot fill it (`upload`, the type of a required field it has no control for; `size`). */
  readonly locked?: string;
  readonly fields?: readonly IssueTemplateField[];
  /** A form's optional fields the window has no control for, which the issue's body says are left empty; absent when there is none. */
  readonly unfilled?: readonly { readonly index: number; readonly label: string }[];
}

/** What the New issue window offers (`ChatInbound.panelIssueTemplates`). */
export interface IssueTemplates {
  readonly blank: { readonly allowed: boolean; readonly maintainersOnly: boolean };
  readonly contacts: readonly {
    readonly name: string;
    readonly url: string;
    readonly about: string;
  }[];
  readonly templates: readonly IssueTemplate[];
  /** `owner/name` from the `origin` remote; null when it names none. */
  readonly repository: string | null;
}

/** The answers of an issue form by the `index` of its elements: text, the chosen values, or a tick for each option. */
export type IssueAnswers = Readonly<
  Record<string, string | readonly string[] | readonly boolean[]>
>;

/** What `/issue` made: the new issue's number and its address. */
export interface CreatedIssue {
  readonly number: number;
  readonly url: string;
}

/** Where an update of pardner is, as the Updates panel shows it. */
export type UpdatesPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "installing"; readonly version: string }
  /** `note` is the sentence of the instances that did not restart, or null. */
  | { readonly kind: "restarting"; readonly version: string; readonly note: string | null }
  /** `text` is the sentence of the failure. */
  | { readonly kind: "failed"; readonly version: string; readonly text: string };

/**
 * A service that runs from the daemon's copy beside it (a relay, today), as the Updates panel
 * lists it. The relay chat's wire calls the list `relays`.
 */
export interface UpdatesJob {
  /** The service as the update's own sentences name it (`the default relay`, ``relay `mini` ``). */
  readonly name: string;
  /** The version its copy holds. A relay is updated by hand, so the app only shows it. */
  readonly version: string;
}

/** What the owner picks for the work a restart finds running: cut it now, or wait for it. */
export type RestartChoice = "now" | "wait";

/** A thread whose work a restart would cut or wait for, as the card and the Updates panel list it. */
export interface UpdatesWorkRow {
  readonly channel: string;
  readonly thread: string;
  /** The session's title; empty before it has one. */
  readonly title: string;
  /** What holds the restart there, as a clause (`a turn is running`). */
  readonly hold: string;
  /** The title of the call that runs; absent with none. */
  readonly call?: string;
}

/** What is running in this bot: a row per thread of every channel, and the messages in a queue. */
export interface UpdatesWork {
  readonly rows: readonly UpdatesWorkRow[];
  /** The owner's messages not sent yet, which a restart drops; absent with none. */
  readonly unsent?: number;
}

/**
 * What the Updates panel reads (`ChatInbound.panelUpdates`). No npm runs for it, so `newer` and
 * `checkedAt` are those of the last check (null before one). With work running, the titles of
 * `work` are read from the agent's list of sessions.
 */
export interface UpdatesPanel {
  /** The version this process runs. */
  readonly installed: string;
  /** The latest version when it is newer than `installed`, else null. */
  readonly newer: string | null;
  /** Wall-clock seconds of the last check, successful or not; null before one. */
  readonly checkedAt: number | null;
  /** Why the last check could not say, as a clause (`npm could not reach the registry`); null when it could. */
  readonly checkFailure: string | null;
  readonly phase: UpdatesPhase;
  /**
   * Why this daemon cannot install an update, as a sentence: the copy updates outside the chat, no
   * service runs it, or a relay runs from the copy (`by-hand`: a relay is updated by hand) or the
   * services beside the daemon could not be listed (`by-hand-unlisted`); null when nothing is known against it.
   */
  readonly blocked: {
    readonly kind: "outside" | "not-a-service" | "by-hand" | "by-hand-unlisted";
    readonly text: string;
  } | null;
  /** The commit of the pack this daemon runs from, when it runs a dev pack (`dist/build.json`); null for a release. */
  readonly build: string | null;
  /** The services loaded from this daemon's copy, running or not; empty when none is. */
  readonly jobs: readonly UpdatesJob[];
  /**
   * What `newer` declares it needs of the other parts, read from npm with the last check and kept
   * for the version it belongs to; absent when no version is newer or none was read for it. An
   * app that does not know the field skips it.
   */
  readonly declaration?: Declaration & { readonly version: string };
  /**
   * The work running now, for the app to ask what to do with it before an update (#632); absent
   * with none, and once a stop is under way. An app that does not know the field skips it.
   */
  readonly work?: UpdatesWork;
}

/**
 * What the owner's ask to install came to (`ChatInbound.panelUpdate`): `started` (the install
 * goes on after the answer), `stale` (what the owner was shown is no longer the newest the bot
 * knows, or nothing was shown: nothing was installed), or `refused` with a reason as a word and
 * the sentence the owner reads.
 */
export type UpdateOutcome =
  | { readonly kind: "started" }
  | { readonly kind: "stale" }
  | { readonly kind: "refused"; readonly why: string; readonly text: string };

/** The answer to an ask to install: the outcome, and the state of the update as the panel reads it after the decision. */
export interface UpdateAnswer extends UpdatesPanel {
  readonly outcome: UpdateOutcome;
}

/** What a deletion the owner made leaves the core to stop and forget (`ChatInbound.deleted`). */
export interface Gone {
  /** Threads whose session works on what was deleted: closed, the turn in progress with it. */
  readonly stop: readonly ThreadRef[];
  /** Threads deleted whole: closed, then forgotten. */
  readonly threads: readonly ThreadRef[];
  /** Channels deleted whole: every session of them closed, then forgotten. */
  readonly channels: readonly string[];
}

/**
 * How a provider asks for a stop it makes on its own account (`ChatInbound.stop`): it writes its own
 * line, and the work must not outlive the stop.
 */
export interface StopOptions {
  /**
   * The core writes neither "nothing to stop" nor its stopped line; the provider says why it stopped.
   * The line of a scheduled loop that pauses with the session stays: it tells the owner what resumes.
   */
  readonly quiet?: boolean;
  /**
   * After the stop, in every path (a stop that fails included), the session's process ends and its
   * work with it, a scheduled job too. The thread's entry and session id stay: the next message resumes it.
   */
  readonly close?: boolean;
}

/**
 * What a provider tells the core. Each call is made for the owner alone: a provider checks who
 * acted, on every path of its own, before it calls. No member rejects for a failure the owner
 * should read: the core tells them in the chat.
 */
export interface ChatInbound {
  /**
   * The chat has read all that was written while the daemon was away, and takes nothing newer
   * until this resolves: called once in a process. Resolves without waiting for a prompt it starts.
   */
  caughtUp?(): Promise<void>;
  /**
   * The owner wrote `message`. Order: a provider calls `message` and `stop` for the messages and
   * stops of one channel, whatever thread they are in, in the order the owner sent them; a
   * `/stop` typed in a message is a message. A stop of a thread acts on the messages of that
   * thread handed over before it that have not reached the agent, a top-level `/stop` on those of
   * the channel. A message a provider hands over later than it was sent (a clip waiting for its
   * transcript) is the stated exception.
   */
  message(message: InboundMessage): Promise<void>;
  /**
   * The owner answered the request `requestId`, shown by `message` in `ref`; `message` is null
   * when the answer came from a form that is no message of the thread. False when the request
   * is no longer waiting there: the core told the owner so.
   */
  answer(
    ref: ThreadRef,
    requestId: string,
    answer: OwnerAnswer,
    message: MessageId | null,
  ): Promise<boolean>;
  /** The owner used a control of a list a word posted. */
  picked(pick: ListPick): Promise<void>;
  /**
   * The owner wrote in a channel the provider found bound to no folder, before it had a message
   * to hand over; the core tells the owner how to bind.
   */
  unbound(channel: string): Promise<void>;
  /**
   * The first message of the thread `ref` is gone from the chat. The provider calls this only
   * for a thread the core keeps, in the owner's workspace, and when the deleted message was the
   * owner's (the chat's event names its author, not who deleted it); the core does not check
   * again. It forgets the thread and what it keeps of it, and leaves what the daemon wrote there.
   * A thread whose turn is running, or a stopping daemon, is left to the cleanup, and a thread a
   * delete of the daemon's holds is left to that delete.
   */
  rootGone(ref: ThreadRef): Promise<void>;
  /**
   * The owner deleted what the core keeps work or state for. The provider has stopped writing into it
   * and says what: the sessions of `gone` are closed, a turn in progress ended with them (`stop` is
   * the session's close, not a turn's), and then the threads and channels are forgotten. The agent's
   * transcript and a session open in a terminal are not touched. The core ignores what it does not keep.
   */
  deleted?(gone: Gone): Promise<void>;
  /**
   * The provider read, in what an earlier run of the daemon wrote, that the thread `ref` was last
   * shown to the owner in plan mode without `planStays`: the process that ran in plan is gone.
   * Called before any message of this run is handed over. The core tells the thread plan is off,
   * unless it keeps no session of the thread or one runs in plan now.
   */
  planLost?(ref: ThreadRef, settings: ThreadSettings): Promise<void>;
  /**
   * The owner used a control of the chat to stop the session of `ref`, as `/stop` typed there
   * does. True when something was stopped (a hold cancelled or a message not yet sent alone
   * counts). The provider checks the owner, the core does not. Called in the order described at
   * `message`. A provider that stops on its own account, not the owner's control, passes the
   * `options`.
   */
  stop(ref: ThreadRef, options?: StopOptions): Promise<boolean>;
  /**
   * The owner opened the file `path` a call's line named: read from the thread's entry in
   * `state.json`, when the session's calls named it or it is inside the folder; no session or
   * turn is reached. A refusal is the owner's sentence. The core always provides it, and it refuses
   * without `fileUpload`.
   */
  openFile?(ref: ThreadRef, path: string): Promise<OpenedFile | { readonly refusal: string }>;
  /**
   * The owner opened the Files panel of a channel, or of a thread of it: the files of the folder
   * the thread works in now (the channel's with no thread), each with its size and whether it
   * changed. No session or turn is reached. A refusal is the owner's sentence; the core refuses a
   * channel or thread it keeps no record of.
   */
  panelFiles?(about: PanelAbout): Promise<FilesPanel | { readonly refusal: string }>;
  /**
   * The owner opened a subagent's view: `run` is what its line carried (`TaskUpdate.run`),
   * `have` what the last answer the view holds gave (null with none), `asker` names the device
   * asking. Answered once the transcript differs from what `have` names, so the call lasts as long
   * as the record says nothing new, after the run's end too; a second call for the same `asker` and
   * `run` answers the first. A run that does not run and has no record is refused on a call with no
   * `have` and on one a second call answers. Undefined when nothing is to be said: `signal`
   * aborted, or the daemon stops.
   */
  panelAgent?(
    about: PanelAbout,
    request: { readonly run: string; readonly have: string | null; readonly asker: string },
    signal: AbortSignal,
  ): Promise<AgentPanel | { readonly refusal: string } | undefined>;
  /**
   * The owner opened the file `path` from the Files panel of `about`: inside the folder that panel
   * lists, or, with a thread, one a call of its session named (`openFile`'s rule). A refusal is
   * the owner's sentence.
   */
  panelOpen?(about: PanelAbout, path: string): Promise<OpenedFile | { readonly refusal: string }>;
  /**
   * The owner opened the GitHub panel of a channel: its pull requests, issues and commits, read with
   * `gh` and git on the bot's machine in the channel's folder, only in a repository the agent
   * trusts. When the folder is in no repository, they are of one in a direct subfolder of it:
   * `about.repository` when it names one, else the first, and the answer says which (`selected`).
   * The four requests below are about that same subfolder only when `about.repository` names it,
   * and are refused without it. No session or turn is reached. A refusal is the owner's sentence; a
   * run that fails while the others answer is in `errors`.
   */
  panelGithub?(about: PanelAbout): Promise<GithubPanel | { readonly refusal: string }>;
  /**
   * The owner opened the New issue window of the GitHub panel: the issue templates of the channel's
   * repository (default branch), the blank issue and the contact links, read with `gh` in the channel's
   * folder (the subfolder's repository root when `about.repository` names one), only in a repository
   * the agent trusts. A refusal is the owner's sentence; the window then offers the blank form.
   */
  panelIssueTemplates?(about: PanelAbout): Promise<IssueTemplates | { readonly refusal: string }>;
  /**
   * The owner sent a new issue from the GitHub panel: `title` and `body` become an issue of the
   * channel's repository, the body ending with a line that names `by`, the owner's person. With
   * `template` (a file and its `oid` as `panelIssueTemplates` listed them) the issue is made from
   * that template: its labels and assignees are applied, and for an issue form the body is built
   * from `answers`, `body` being ignored. A refusal is the owner's sentence.
   */
  panelIssue?(
    about: PanelAbout,
    issue: {
      readonly title: string;
      readonly body: string;
      readonly by?: string;
      readonly template?: { readonly file: string; readonly oid: string };
      readonly answers?: IssueAnswers;
    },
  ): Promise<CreatedIssue | { readonly refusal: string }>;
  /**
   * The owner opened a commit of the GitHub panel's list: its message, files and diff, read with git
   * alone on the bot's machine, in the channel's folder (the subfolder's repository root when
   * `about.repository` names one) and only in a repository the agent trusts. A refusal is the owner's
   * sentence.
   */
  panelCommit?(
    about: PanelAbout,
    sha: string,
  ): Promise<GithubCommitDetail | { readonly refusal: string }>;
  /**
   * The owner opened an issue (`item` `issue`) or a pull request (`pull`) of the GitHub panel's
   * repository, from the list or from a reference: its fields and comments, read with gh on the bot's
   * machine, in the channel's folder (the subfolder's repository root when `about.repository` names
   * one) and only in a repository the agent trusts. The answer names the kind it holds. A refusal is
   * the owner's sentence.
   */
  panelGithubItem?(
    about: PanelAbout,
    item: "issue" | "pull",
    number: number,
  ): Promise<GithubItemDetail | { readonly refusal: string }>;
  /**
   * The owner opened the Updates panel: what this daemon runs, the newest version its last check
   * found and where an update stands, with no npm run, and the work a restart would wait for. It
   * is about the bot, not a channel, so it takes no `about`.
   */
  panelUpdates?(): Promise<UpdatesPanel | { readonly refusal: string }>;
  /**
   * The owner asked for the account's usage now: the core reads the limits (a process of the
   * agent's, shared with any read running) and answers what `BotStateSource.usage` says after
   * it, or a refusal when it could not read or may not. It is about the bot, so it takes no
   * `about`. No session or turn is reached.
   */
  panelUsage?(): Promise<BotUsage | { readonly refusal: string }>;
  /**
   * The owner asked to install the update the Updates panel showed: `expect` is the newer version
   * it showed, `null` when the request named none. The core installs the newer version it knows
   * and only when it is `expect`; no request names a version to install. The answer comes once
   * the decision is made and the install goes on after it. It takes no `about`. `restart` says
   * what the restart after the install does with the work running: `wait` when absent.
   */
  panelUpdate?(
    expect: string | null,
    restart?: RestartChoice,
  ): Promise<UpdateAnswer | { readonly refusal: string }>;
}

/**
 * Whether a chat still has a channel or a thread; `no answer` when it could not say, with no
 * reason to give.
 */
export type Presence = "gone" | "there" | "no answer";

/** The list of every session the chat shows on a page of its own. */
export interface SessionIndex {
  /** The sessions of `changed` are no longer as shown; with none given, any may be. Never waits. */
  refresh(changed?: Iterable<ThreadRef>): void;
}

/**
 * What `ChatProvider.resume` answers. With `handled` the chat holds the prompts as open again, and
 * the core calls it once: with `answer` true once the work that goes on for them ended, false when
 * they get no answer from it. With `refused` the work is not to go on: the owner deleted a prompt,
 * or a device that wrote there was removed, or none is known.
 */
export type TakenUp =
  | { readonly handled: (answer: boolean) => void }
  | { readonly refused: "deleted" | "removed-device" | "no-device" };

/**
 * A chat, as the daemon drives it. `start`, `stop` and `close` are called once each, in that
 * order.
 */
export interface ChatProvider {
  /** The chat's name as the daemon's texts say it. */
  readonly name: string;
  /**
   * What the daemon connects to in the chat, as opaque keys: stable for one app in one workspace,
   * and known once the provider is built, before `start`. A daemon refuses to start while any of
   * them is held by another daemon, since two connections on one app would share its events.
   */
  readonly identities: readonly string[];
  readonly capabilities: ChatCapabilities;
  thread(ref: ThreadRef): ThreadChat;
  channel(channel: string): ChannelChat;
  /** `text` made safe to stand inside a line of `markup`, where it is shown as written. */
  escape(text: string, markup: Markup): string;
  /**
   * `text` as one inline code span in the chat's markup, for a value the daemon shows as typed (a
   * folder, a file name, a branch): drawn as written, with nothing in the text able to end the span
   * or break it across lines. `code("")` is one blank span. A span is not written with `escape`,
   * which writes a text for a line of prose and would show its own escapes inside a span. A chat
   * may mark each kind up differently, as for `escape`.
   */
  code(text: string, markup: Markup): string;
  /**
   * The channel as the chat writes it inside a line of `markup`, so that the owner can tell which
   * one it is. Never rejects.
   */
  channelName(channel: string, markup: Markup): string;
  /**
   * When the thread was opened, in seconds since the epoch, as its name alone tells; null when
   * the name tells nothing.
   */
  openedAt(ref: ThreadRef): number | null;
  /**
   * Whether the chat still has `channel`. A chat that could not say answers `no answer`, or
   * rejects with a `ChatError` whose name is the reason: the core logs it and forgets nothing.
   * Present with `lookups`.
   */
  channelState?(channel: string): Promise<Presence>;
  /**
   * Whether the chat still has the thread's first message. Answers like `channelState`; `gone`
   * only when the chat is certain. Present with `lookups`.
   */
  threadState?(ref: ThreadRef): Promise<Presence>;
  /**
   * The chat's own control that runs the cleanup at once, named for the owner as the subject of
   * a sentence in a notice (for example `Refresh on the sessions page`); absent when the chat offers none.
   */
  readonly cleanupControl?: string;
  /**
   * The mark a root carries for `status`, written for a reference, so that a line about a session
   * shows what its thread shows. Present with `rootStatus`.
   */
  statusMark?(status: SessionStatus): string;
  /** The chat's index of the sessions. A chat with none leaves it out, and nothing asks for one. */
  readonly index?: SessionIndex;
  /**
   * The account the agent reported when a session connected, null when it does not say. A chat
   * that shows its bot's account to the bot's members takes it; one that does not leaves it out.
   */
  agentAccount?(account: AgentAccount | null): void;
  /**
   * The agent holds no valid login (`signedOut`: it reports none, or a request failed to authenticate).
   * Called right after `agentAccount` in the same tick when it comes from a read of the agent, never
   * with an `await` between them; a request that fails to authenticate calls it alone. A chat
   * that shows its bot's account to the bot's members marks it signed out; one that does not leaves
   * it out. A later `agentAccount` with an account clears the mark.
   */
  agentLogin?(state: "signedOut"): void;
  /**
   * When the login of the account `account` ends, as a usage read gave it, in milliseconds since
   * the epoch: `null` when the read's result carried none, `undefined` when the read could not
   * tell (what the chat knew stays). Called once for each usage read, after `agentAccount` in the
   * same tick when that is called, never with an `await` between them; `account` is the read's
   * own account name, `null` when it names none. A chat that shows its bot's account to the bot's
   * members takes it; one that does not leaves it out.
   */
  agentLoginEnds?(account: string | null, at: number | null | undefined): void;
  /**
   * The models the agent listed when a session connected. A chat that tells its app which models
   * the bot's agent offers takes them; one that does not leaves it out.
   */
  agentModels?(models: readonly ModelInfo[]): void;
  /**
   * The folders under the allowed root where a session can start, relative to it and in
   * case-insensitive alphabetical order (ties by code point), as the daemon's scan found them;
   * `null` when the scan could not read the root; `root` is the allowed root the paths are relative
   * to. Told once at the start and again whenever the list changes. A chat that tells its app which
   * folders the bot offers takes them; one that does not leaves it out, and no scan runs.
   */
  agentFolders?(folders: readonly string[] | null, root: string): void;
  /**
   * What the chat takes of the list `agentFolders` is told: how many folders at most, and which
   * paths it can carry at all (the scan counts only those toward the limit). Present with
   * `agentFolders`; without it no scan runs.
   */
  readonly agentFolderRules?: {
    readonly limit: number;
    accepts?(folder: string): boolean;
  };
  /**
   * What the chat takes of the bot's own state to tell its app (paged-history design 4.8): the
   * account's usage and, for each bound channel, its folder, defaults and threads at work. The core
   * gives the source once at the start and says when something may have changed; the chat reads
   * it and decides what to write. A chat that tells its app none of it leaves this out.
   */
  readonly botState?: BotStateSink;
  /**
   * `/open` typed in a session's thread: offers the files of `folder`, or shares the one
   * `target` names, into the thread. Present with `fileUpload`.
   */
  openFile?(ref: ThreadRef, folder: string, target: string): Promise<void>;
  /**
   * The most bytes `ThreadChat.share` takes as one file; the core shares nothing larger and tells
   * the owner. Present with `fileUpload`.
   */
  readonly fileLimit?: number;
  /**
   * `/tag` and `/untag` typed in a session's thread: shows `tag` on the thread where the owner
   * looks at the channel; null takes it away. Rejects with a `ChatError` when the chat refused.
   * Present with `threadTags`.
   */
  tagThread?(ref: ThreadRef, tag: string | null): Promise<void>;
  /**
   * `/pin` and `/unpin` typed in a session's thread: keeps the thread at hand in its channel, or
   * stops, whoever pinned it. Asking for what already holds is no failure. Rejects with a
   * `ChatError` when the chat refused. Present with `threadPins`.
   */
  pinThread?(ref: ThreadRef, pinned: boolean): Promise<void>;
  /**
   * Gives the thread `title` as its name: on its root, or beside it. A chat that replaces the
   * root's words, and the tag it carries, with the title makes the root show nothing else: the
   * owner's own words leave it. One that leaves them in place never calls `keep`. With `keep`, the chat reads the root once and hands `keep` the words it
   * held, in the form the agent receives a message (the chat's own markup turned to the plain
   * text of a prompt, the tag left out), and edits only after `keep` has finished; when `keep`
   * throws, nothing is edited and the error is rethrown. Rejects with a `ChatError` when the chat
   * refused, `permanent` when it will refuse again. Present with `threadTitles`.
   */
  titleThread?(
    ref: ThreadRef,
    title: string,
    keep?: (text: string) => void | Promise<void>,
  ): Promise<void>;
  /**
   * Keeps `title` as the thread's name where the chat holds it apart from the thread's messages,
   * with nothing shown in the thread: for a thread titled before the chat held it there, which the
   * core gives once. A chat that has it holds every title `titleThread` gives there too. Resolves
   * false, with nothing written, when a `titleThread` of the thread is under way or done: the
   * title given may be older, and that call answers for the thread. Rejects with a `ChatError`
   * when the chat refused. Absent for a chat that holds no title apart.
   */
  publishTitle?(ref: ThreadRef, title: string): Promise<boolean>;
  /**
   * `/delete-thread` typed in an idle session's thread, or in a thread with no session (the core
   * checks the channel is bound and no delete runs; the provider decides whether such a thread is
   * the daemon's, and refuses otherwise): asks the owner alone to confirm, and on
   * their yes deletes the thread's messages and forgets the thread, as the chat's index deletes
   * one; a no leaves everything as it was. Resolves once the question is shown. Present with
   * `threadDelete`.
   */
  deleteThread?(ref: ThreadRef): Promise<void>;
  /**
   * `/clean-channel` typed in a channel: asks the owner alone to confirm, and on their yes deletes
   * its threads not in use or kept by the owner, and what sits outside them; the sessions stay. A no
   * leaves everything as it was. Resolves once the question is shown. Present with `channelClean`.
   */
  cleanChannel?(channel: string): Promise<void>;
  /**
   * A `/word` that is no command of the daemon's or the session's, typed in `ref`: shows the
   * owner alone, in the thread, a field holding exactly `typed` and the commands it could mean,
   * each a control that puts its `text` in the field. What the owner sends from the field is
   * handed to `ChatInbound.message` as a message of the thread with the id `message`, the typed
   * one, so that it is read as typed text: a known command runs. With `all`, `candidates` is
   * every command and not the nearest few. Resolves once the suggestion is shown. Present with
   * `commandSuggestions`; without it the word goes to the agent as before.
   */
  suggestCommands?(ref: ThreadRef, suggestion: CommandSuggestion): Promise<void>;
  /**
   * The devices of the owner's whose messages made `ref` work since this process started, as the
   * chat names them: a restart that cuts the work keeps them and gives them back to `resume`.
   * Absent for a chat whose messages come from no device.
   */
  origins?(ref: ThreadRef): readonly string[];
  /**
   * Takes up again the work a restart cut in `ref`, whose cut turn held `prompts` and which
   * `origins` made work; waits for nothing. Absent for a chat that holds no prompt open.
   */
  resume?(ref: ThreadRef, prompts: readonly MessageId[], origins: readonly string[]): TakenUp;
  /** Opens the connection: from here what the owner does reaches `inbound`. */
  start(inbound: ChatInbound): Promise<void>;
  /**
   * Resolves once the chat took everything queued for it so far, or when `signal` aborts: what a
   * stop waits for before `stop` when it just wrote a line outside a reply. Never rejects. Absent
   * for a chat that needs no wait.
   */
  flushed?(signal: AbortSignal): Promise<void>;
  /**
   * Closes the connection: nothing reaches the core any more, and a call already under way
   * does nothing from its next step on. What the daemon says outside a reply from here on may
   * be dropped; a reply still writes, since the sessions end theirs after this.
   */
  stop(): Promise<void>;
  /** After every session closed: what the chat shows of them is written one last time. */
  close(): Promise<void>;
}
