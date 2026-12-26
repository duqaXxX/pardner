/**
 * What every flow shares: where the daemon's own answers go, how a failure after a provider's
 * checks reaches the owner, and what is said of a daemon that is stopping.
 *
 * The work handed to `replyOnFailure` is a function, called inside its guard.
 */
import type { AgentBackend } from "../../agent/seam.ts";
import {
  type ChannelBind,
  type ChannelDefaults,
  ChatError,
  type ChatProvider,
  type MessageId,
  type ThreadChat,
  type ThreadRef,
  type ThreadSettings,
  type UpdatesWorkRow,
} from "../../chat/seam.ts";
import type { Clock } from "../../clock.ts";
import type { CodeHost } from "../../code-host/seam.ts";
import { getLogger } from "../../log.ts";
import { errorName } from "../../values.ts";
import type { Holds } from "../hold.ts";
import { oneLine, TITLE_LIMIT } from "../reply/words.ts";
import { type Approvals, forgetRemoved } from "../requests.ts";
import {
  DirectoryUnavailable,
  SessionClosed,
  SessionGone,
  StartsBlocked,
} from "../sessions/errors.ts";
import type { SessionManager } from "../sessions/manager.ts";
import { Cancelled } from "../sessions/tasks.ts";
import type { StateStore } from "../state.ts";
import * as texts from "../texts.ts";
import { fill, type Names, named } from "../texts.ts";
import type { UsageCache } from "../turn-end.ts";
import type { Updates } from "../updates.ts";

export const logger = getLogger("pardner.core.flows");

// Rows of threads a stop waits for in one notice: a row holds a link and a title of
// `TITLE_LIMIT`, and the whole must fit one notice of any chat.
export const RESTART_WAIT_ROWS = 8;

/** What every flow is built over: the two modules, the core's stores and the daemon's stop. */
export interface FlowDeps {
  readonly chat: ChatProvider;
  readonly agent: AgentBackend;
  /** The code host modules, in the registry's order: a repository is served by the first that recognises its origin. */
  readonly hosts: readonly CodeHost[];
  readonly sessions: SessionManager;
  readonly state: StateStore;
  readonly approvals: Approvals;
  readonly holds: Holds;
  /** The agent's and the chat's names, which the texts that name them take. */
  readonly names: Names;
  /** The folder sessions may start under. */
  readonly allowedRoot: string;
  /** The instance lets `!` run the owner's shell commands (`PARDNER_SHELL`). */
  readonly shellCommands: boolean;
  /**
   * Aborts when the daemon stops. A flow still in flight then does nothing at its next step: the
   * sessions are closed and the lock is released.
   */
  readonly stopped: AbortSignal;
  /** Wall-clock seconds. */
  readonly now: () => number;
  /** The waits of a flow that looks again after a while; the system's when absent. */
  readonly clock?: Clock;
  /** The update of the daemon; absent when the host gave it no way to update itself (`/pardner`). */
  readonly updates?: Updates;
  /** The account's usage limits, which the owner can ask to be read; absent for an agent that has none. */
  readonly usage?: UsageCache;
}

/** How a failure reaches the owner: the text of one line, delivered where the failed act answers. */
export type Report = (text: string) => Promise<void>;

/** The rows of `Talk.restartWork`, what it left out, and what every holding thread waits for. */
export interface RestartWork {
  readonly rows: readonly UpdatesWorkRow[];
  readonly more: number;
  readonly elsewhere: number;
  readonly holds: readonly string[];
}

/** Whether a wait was cancelled: a task's signal aborted. */
export function isCancelled(error: unknown): boolean {
  return error instanceof Cancelled;
}

/**
 * The bot's own prompt that takes up what a restart cut (#632), on its way to its session: no
 * message of the owner's stands behind it, so nothing says one was not sent.
 */
export interface Resumption {
  /** Set by `askOwner` when the owner answers no to a question that holds the prompt. */
  refused?: true;
}

export class Talk {
  private readonly deps: FlowDeps;

  constructor(deps: FlowDeps) {
    this.deps = deps;
  }

  /**
   * Whether the daemon has stopped. A flow that finds it so ends silently: its work goes on at
   * its next await after the stop.
   */
  get stopped(): boolean {
    return this.deps.stopped.aborted;
  }

  /** The thread as its live session holds it, so that what is posted there counts as written. */
  thread(ref: ThreadRef): ThreadChat {
    return this.deps.sessions.chatOf(ref.channel, ref.thread);
  }

  /**
   * A line for the owner alone, under their message in the thread: a refusal that answers what
   * they just did. With `stays` it is a message of the thread instead. Never throws.
   */
  async tell(
    ref: ThreadRef,
    text: string,
    options: {
      readonly stays?: boolean;
      readonly settings?: ThreadSettings;
      readonly answers?: MessageId;
    } = {},
  ): Promise<void> {
    if (this.stopped) return;
    await this.thread(ref).tell(text, options);
  }

  /** Tells `Not sent.` in the thread; nothing for a restart's own prompt. */
  async notSent(ref: ThreadRef, resumption?: Resumption): Promise<void> {
    if (resumption === undefined) await this.tell(ref, texts.NOT_SENT);
  }

  /**
   * A reference the owner reads (`/help`, `/guide`, `/status`), at full size: in the thread, or
   * in the channel when `thread` is null. `answers`: the top-level prompt a channel line answers;
   * ignored with a thread, whose lines sit under the owner's message there.
   */
  async say(
    channel: string,
    thread: string | null,
    markdown: string,
    options: { readonly ownerOnly?: boolean; readonly answers?: MessageId } = {},
  ): Promise<void> {
    if (this.stopped) return;
    if (thread === null) await this.deps.chat.channel(channel).say(markdown, options.answers);
    else await this.thread({ channel, thread }).say(markdown, { ownerOnly: options.ownerOnly });
  }

  /**
   * Answer in the channel itself: where a word typed in the channel, or a pick from a list
   * posted there, is answered. `answers`: the top-level prompt of the owner's it answers, which a
   * chat can draw it under; absent for a line that answers no prompt.
   */
  async inChannel(
    channel: string,
    text: string,
    answers?: MessageId,
    bind?: ChannelBind,
    defaults?: ChannelDefaults,
  ): Promise<void> {
    await this.postInChannel(channel, text, answers, bind, defaults);
  }

  /**
   * `inChannel`, resolving with the message posted: for an answer the daemon rewrites later.
   * Null when the chat cannot say which message it is, or the daemon has stopped.
   */
  async postInChannel(
    channel: string,
    text: string,
    answers?: MessageId,
    bind?: ChannelBind,
    defaults?: ChannelDefaults,
  ): Promise<MessageId | null> {
    if (this.stopped) return null;
    return this.deps.chat.channel(channel).notice(text, answers, bind, defaults);
  }

  /** The mark that a word took effect, on the owner's own message, where the chat has one. */
  async acknowledge(ref: ThreadRef, message: MessageId): Promise<void> {
    if (this.stopped || !this.deps.chat.capabilities.acknowledgement) return;
    await this.thread(ref).acknowledge?.(message);
  }

  /**
   * A failure after the checks reaches the owner as a line of its own, never as silence: by
   * `report`, or as a message of the thread, the one push of a turn that failed.
   */
  async replyOnFailure(ref: ThreadRef, work: () => Promise<void>, report?: Report): Promise<void> {
    const told = report ?? ((text: string) => this.tell(ref, text, { stays: true }));
    // Never throws: nobody is left to tell about a failure of the report itself.
    const guarded = async (text: string): Promise<void> => {
      try {
        await told(text);
      } catch (error) {
        if (isCancelled(error)) throw error;
        logger.warning(
          `could not report a failure in ${ref.channel}/${ref.thread}: ${errorName(error)}`,
        );
      }
    };
    try {
      await work();
    } catch (error) {
      if (isCancelled(error)) throw error;
      if (error instanceof ChatError && error.failure === "gone") {
        // The thread's first message is gone: a line there would land outside it.
        logger.info(`a request failed in ${ref.channel}/${ref.thread}: its first message is gone`);
        return;
      }
      if (
        error instanceof DirectoryUnavailable ||
        error instanceof SessionClosed ||
        error instanceof SessionGone ||
        error instanceof StartsBlocked
      ) {
        await guarded(error.message);
        return;
      }
      logger.error(`a request failed in ${ref.channel}/${ref.thread}: ${errorName(error)}`);
      await guarded(texts.failureReply(error, this.deps.names));
    }
  }

  /**
   * The work of a pick from a message of the channel: a failure after the provider's checks reaches
   * the owner in that channel. The guard's thread is the message's own, `list`.
   */
  ofPick(
    { channel, list }: { readonly channel: string; readonly list: MessageId },
    work: () => Promise<void>,
  ): Promise<void> {
    return this.replyOnFailure({ channel, thread: list }, work, (told) =>
      this.inChannel(channel, told),
    );
  }

  /**
   * Tells the channel it is not bound to a folder, in the words of an agent that keeps a record
   * of trust or of one that does not.
   */
  unbound(channel: string, answers?: MessageId): Promise<void> {
    const { agent, names, allowedRoot } = this.deps;
    const text = agent.capabilities.folderTrust ? named(texts.UNBOUND, names) : texts.UNBOUND_ANY;
    return this.inChannel(channel, fill(text, { root: allowedRoot }), answers);
  }

  /** The request's message has done its job: removed from the chat and from what repair reads. */
  async removeRequest(ref: ThreadRef, message: MessageId | null): Promise<void> {
    if (message === null || this.stopped) return;
    const { state } = this.deps;
    forgetRemoved(await this.thread(ref).withdraw(message), {
      forget: (gone) => {
        // A no-op for a message this thread never recorded.
        state.removeRequest(ref.channel, ref.thread, message);
        // A restart card is recorded apart, and one the chat keeps stays for the next start (#632).
        if (gone) state.clearRestartCard(message);
      },
      where: `${ref.channel}/${ref.thread}`,
    });
  }

  /** A link to a thread inside a reference, labelled with the session's title. */
  async referenceLink(ref: ThreadRef, title = ""): Promise<string> {
    const label = this.deps.chat.escape(title, "reference") || texts.STATUS_CHANNEL_SESSION;
    const link = await this.thread(ref).link(label, "reference");
    return link ?? fill(texts.STATUS_CHANNEL_LINK_FALLBACK, { thread_ts: ref.thread });
  }

  /** A link to a thread inside a notice; `label` is already escaped for one. */
  async noticeLink(ref: ThreadRef, label: string): Promise<string> {
    const link = await this.thread(ref).link(label, "notice");
    return link ?? fill(texts.STATUS_CHANNEL_LINK_FALLBACK, { thread_ts: ref.thread });
  }

  /**
   * The threads a stop still waits for, one row each: its channel, a link to it labelled with
   * its session's title, and what holds the restart there. Then the word that ends the wait,
   * when it ends any of them. Empty when nothing holds it. With `only`, the threads of that
   * channel are named and the others counted: the answer is a message the channel's members
   * read. At most `RESTART_WAIT_ROWS` rows. Never throws: a title or a link that cannot be read
   * falls back to a plain label.
   */
  async restartWaits(only: string | null = null): Promise<string> {
    const { sessions, chat } = this.deps;
    if (!sessions.draining) return "";
    const work = await this.restartWork(only, RESTART_WAIT_ROWS);
    if (work.holds.length === 0) return "";

    const row = async (held: UpdatesWorkRow): Promise<string> => {
      const label = chat.escape(held.title, "notice") || texts.RESTART_WAIT_SESSION;
      const link = await this.noticeLink({ channel: held.channel, thread: held.thread }, label);
      return fill(texts.RESTART_WAIT_ROW, {
        channel: chat.channelName(held.channel, "notice"),
        link,
        hold: held.hold,
      });
    };

    const lines = await Promise.all(work.rows.map(row));
    if (work.more > 0) lines.push(texts.moreWords(work.more));
    if (work.elsewhere > 0) {
      lines.push(fill(texts.RESTART_WAITS_ELSEWHERE, { count: work.elsewhere }));
    }
    if (work.holds.some((hold) => hold !== texts.RESTART_HOLD_REPORT)) {
      // A thread that only waits for a task's report ends by itself: `/stop` stops nothing
      // there, so the line is left out when no other thread holds the stop.
      lines.push(texts.RESTART_WAIT_STOP);
    }
    return lines.join("\n");
  }

  /**
   * The work a restart would wait for or cut: a row per thread, of the channel `only` when one is
   * given, at most `limit`. The threads past the limit (`more`) and those of other channels
   * (`elsewhere`) are only counted. Never throws: a title that cannot be read is empty.
   */
  async restartWork(only: string | null, limit = Number.POSITIVE_INFINITY): Promise<RestartWork> {
    const { sessions, state } = this.deps;
    const every = sessions.restartHolds();
    const named_ = every.filter(([session]) => only === null || session.channelId === only);
    const shown = named_.slice(0, limit);
    const known = await sessions.listed(
      shown.map(([session]) => ({
        directory: session.directory,
        sessionId: state.thread(session.channelId, session.threadId)?.sessionId ?? null,
      })),
    );

    const rows = shown.map(([session, hold]): UpdatesWorkRow => {
      const stored = state.thread(session.channelId, session.threadId);
      const title = stored === null ? "" : (known.get(String(stored.sessionId))?.title ?? "");
      const call = session.runningCall;
      return {
        channel: session.channelId,
        thread: session.threadId,
        title: oneLine(title, TITLE_LIMIT),
        hold,
        ...(call !== null && { call: oneLine(call, TITLE_LIMIT) }),
      };
    });
    return {
      rows,
      more: named_.length - shown.length,
      elsewhere: every.length - named_.length,
      holds: every.map(([, hold]) => hold),
    };
  }

  /**
   * Tell the owner their message was not taken because the daemon is stopping, and which
   * threads the stop waits for: only they can answer or `/stop` those. `answers`: the top-level
   * prompt that has no session thread to hold the line, which gets it as a channel line instead.
   * Nothing for a restart's own prompt that the stop refuses: its mark waits for the next start.
   */
  async refuseRestarting(
    ref: ThreadRef,
    answers?: MessageId,
    resumption?: Resumption,
  ): Promise<void> {
    if (resumption !== undefined && this.deps.sessions.draining) return;
    const waits = await this.restartWaits();
    let text: string = texts.RESTARTING;
    if (waits) text = [text, texts.RESTART_WAITS_FOR, waits].join("\n");
    if (answers === undefined) await this.tell(ref, text);
    else await this.inChannel(ref.channel, text, answers);
  }
}
