/**
 * The flows as they call one another, and as `Inbound` hands a provider's calls to them. Each
 * is built by the factory of its own file (`asking`, `lists`, `messages`) over `FlowDeps`.
 */
import type {
  ChannelBind,
  InboundMessage,
  ListPick,
  MessageId,
  OwnerAnswer,
  RestartChoice,
  SetValues,
  ThreadRef,
  UpdateAnswer,
  UpdatesPanel,
} from "../../chat/seam.ts";
import type { ThreadSession } from "../sessions/session.ts";
import type { Choice } from "../setup.ts";
import type { CaughtUp } from "./after-restart.ts";
import type { Resumption } from "./talk.ts";

/** The words that set what a channel's next thread starts with. */
export interface DefaultsFlow {
  /**
   * Applies a word typed at the top of `channel` to its defaults and answers it (`answers`: the
   * prompt it answers) with one notice that carries them as stored, or refuses it with none.
   */
  set(
    channel: string,
    change:
      | {
          readonly kind: "model" | "effort";
          readonly word: string;
          readonly argument: string;
        }
      | { readonly kind: "bypass" | "plan"; readonly on: boolean },
    answers?: MessageId,
  ): Promise<void>;
  /**
   * `/model <value>` or `/effort <value>` typed in the thread of `session`
   * (`message`: the word's own message): checks the value against the session's models and sets
   * it on the session once it is idle, then answers with a line that carries the thread's
   * settings, or refuses it with none.
   */
  thread(
    ref: ThreadRef,
    session: ThreadSession,
    change: {
      readonly kind: "model" | "effort";
      readonly word: string;
      readonly argument: string;
    },
    message: MessageId,
  ): Promise<void>;
  /**
   * The defaults with the values of a `set` control folded in, each by its word's rule, or the
   * sentence that refuses the first that cannot be taken.
   */
  folded(current: Choice, values: SetValues): Choice | string;
  /**
   * Notes the arrival of a choice for `channel`. The function it answers, called when the choice
   * is stored, calls `store` with `values` without each mode switch a choice that arrived later has
   * stored, and takes those kept as stored where `store` answers true.
   */
  choosing(channel: string, values: SetValues): (store: (kept: SetValues) => boolean) => void;
  /** Stores `next` as what `channel`'s next thread starts with. */
  store(channel: string, next: Choice): void;
  /** The line that says what a channel's next thread starts with. */
  summary(choice: Choice): string;
  /** The line that says what the thread of `session` runs with. */
  threadLine(session: ThreadSession): string;
  /** The sentence for a model or an effort asked of a thread that has no session yet. */
  beforeStartLine(): string;
  /**
   * The sentence that refuses the model or effort of a `set` control as `session` is now, or
   * null: asked before a mode of the same set is switched.
   */
  judged(session: ThreadSession, values: Pick<SetValues, "model" | "effort">): string | null;
  /**
   * The model and effort of a `set` control on `session`, once it is idle: null when they are
   * set, else the sentence that says why they were not. Nothing is set once `signal` is aborted.
   * `switched`: a mode of the same set already holds.
   */
  changeSession(
    session: ThreadSession,
    values: Pick<SetValues, "model" | "effort">,
    signal?: AbortSignal,
    switched?: boolean,
  ): Promise<string | null>;
}

/** The same-folder hold. */
export interface HoldFlow {
  /**
   * Asks whether to send a message that would wake `session` while `other` works in the same
   * folder. True to send it; false when it is not sent, and the owner was told. An aborted
   * `signal` before the question opens ends as false with `Not sent.` told. `prompt` is the
   * owner's message held, as for `TerminalFlow`'s questions.
   */
  beforeSending(
    ref: ThreadRef,
    session: ThreadSession,
    other: ThreadSession,
    signal?: AbortSignal,
    prompt?: MessageId,
  ): Promise<boolean>;
}

/** A session open in a terminal on the host. */
export interface TerminalFlow {
  /**
   * Before a message reaches `session`: waits out a turn a terminal runs, asks once per terminal
   * left open whether to send here, and shows the turns written there since. True to send; false
   * when it is not sent, and the owner was told. A stop before a question opens ends as false,
   * `Not sent.` already told; one caught after a question or with none to ask rejects with
   * `StoppedByOwner`, which the caller maps to `Not sent.`. With `resumption`, the message is a
   * restart's prompt: no `Not sent.` is told, and the owner's no is kept in it.
   */
  beforeSending(
    ref: ThreadRef,
    session: ThreadSession,
    signal?: AbortSignal,
    resumption?: Resumption,
    prompt?: MessageId,
  ): Promise<boolean>;
  /**
   * `/terminal`: moves `session` to a terminal, confirmed first when it would stop background
   * work, and tells the owner the line to run there. `prompt` is the word's own message.
   */
  move(ref: ThreadRef, session: ThreadSession, prompt?: MessageId): Promise<void>;
}

/** The owner's answer to a request: a permission, a question, the hold. */
export interface AnswersFlow {
  /** As `ChatInbound.answer`. */
  answer(
    ref: ThreadRef,
    requestId: string,
    answer: OwnerAnswer,
    message: MessageId | null,
  ): Promise<boolean>;
}

/** `/resume`. */
export interface ResumeFlow {
  /**
   * `/resume` typed in a channel; `ref` is the thread of the owner's word. With no `target` it
   * offers the folder's sessions; with one it resumes the session it names into that thread.
   * `answers`: the top-level prompt of the word, which its channel lines are drawn under.
   */
  word(ref: ThreadRef, target: string, answers?: MessageId): Promise<void>;
}

/** Where the answer to a bind goes: the line, with the channel's folder when it has one. */
export type Tell = (text: string, bind?: ChannelBind) => Promise<void>;

/** `/bind`. */
export interface BindFlow {
  /** `/bind <folder>` typed in a channel. */
  to(channel: string, path: string, answers?: MessageId): Promise<void>;
  /**
   * `/bind` alone: the folders a session can start in, offered as a list; a chat that cannot
   * offer one gets a line naming what the word needs. `answers` as for `to`.
   */
  list(channel: string, answers?: MessageId): Promise<void>;
  /** `/unbind` typed in a channel: removes its folder, or says it has none. `answers` as for `to`. */
  unbind(channel: string, answers?: MessageId): Promise<void>;
  /** The folder `path` names, read as `/bind <path>` reads it; null once `tell` said why not. */
  resolve(channel: string, path: string, tell: Tell): Promise<string | null>;
  /**
   * Binds the resolved `directory` and says what came of it through `tell`, calling `bound` as
   * soon as it is stored; false, nothing stored, when sessions at work keep the old folder.
   */
  take(channel: string, directory: string, tell: Tell, bound?: () => void): Promise<boolean>;
  /** `/unbind`, said through `tell`. */
  remove(channel: string, tell: Tell): Promise<void>;
}

/** What the decision of an update came to: started (`text` is the sentence of the install under way), or refused with the sentence the owner reads. */
export type UpdateDecision =
  | { readonly kind: "started"; readonly version: string; readonly text: string }
  | { readonly kind: "refused"; readonly text: string };

/** `/pardner`, the update from the chat, and the line told once per version. */
export interface PardnerFlow {
  /** `/pardner`: the version that runs and the latest, as a reference. */
  show(): Promise<string>;
  /** `/pardner update` typed in a channel: the offer of the latest version, or why there is none. */
  update(channel: string, answers?: MessageId): Promise<void>;
  /**
   * `/pardner restart` typed in a channel, as the message at `ref`: with work running it asks
   * first, on a card in that message's thread.
   */
  restart(ref: ThreadRef, answers?: MessageId): Promise<void>;
  /** The owner pressed the control that installs a version, on an offer. */
  picked(pick: Extract<ListPick, { type: "update" }>): Promise<void>;
  /**
   * The update to `version`, asked for with no offer to write on: resolves with the decision, as
   * soon as it is made; once started, the install goes on after it, tracked as a click is.
   * Rejects when the decision itself threw.
   */
  start(version: string): Promise<UpdateDecision>;
  /** The Updates panel's read: where the update stands and the work running; asks npm for nothing. */
  panelUpdates(): Promise<UpdatesPanel>;
  /**
   * The Updates panel's install: starts the update to the newer version the bot knows when it is
   * `expect` (what the owner was shown; null when none was named), else installs nothing. Answers
   * with the outcome and the state once the decision is made; the install goes on after it, and
   * the restart after it cuts the running work when `restart` is `now`.
   */
  panelUpdate(
    expect: string | null,
    restart?: RestartChoice,
    signal?: AbortSignal,
  ): Promise<UpdateAnswer>;
  /**
   * An owner's message arrived: when a newer version is known and he was not told of it, tells
   * him for his eyes alone, once per version. Decides and records before its first await; never
   * rejects.
   */
  notice(message: InboundMessage): Promise<void>;
}

/** A pick from a list of folders or of sessions; the update's is its flow's. */
export interface PicksFlow {
  /** As `ChatInbound.picked`. */
  picked(pick: Extract<ListPick, { type: "folder" | "session" }>): Promise<void>;
}

/** A message the owner wrote. */
export interface MessagesFlow {
  /** As `ChatInbound.message`. */
  message(message: InboundMessage): Promise<void>;
  /** As `ChatInbound.caughtUp`. */
  caughtUp: CaughtUp;
}

/** What the message flow calls of the others. */
export interface OtherFlows {
  readonly defaults: DefaultsFlow;
  readonly hold: HoldFlow;
  readonly terminal: TerminalFlow;
  readonly resume: ResumeFlow;
  readonly bind: BindFlow;
  /** Absent in a daemon built without a way to update itself: `/pardner` is then not offered. */
  readonly pardner?: PardnerFlow;
}
