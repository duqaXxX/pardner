/**
 * The account's usage limits, read on a session of their own: the limits belong to the account, and
 * a probe inside a channel's session would add to that session's transcript. The SDK's structured
 * call is asked first, with no model turn; the text of `/usage` is then the fallback for the
 * limits, and always the source of the date the login ends on (its result carries it).
 * Each read starts its session and closes it: a process reports the account it started on, while
 * `/usage` answers for the login of the moment, so only a session started for the read names the
 * account its limits belong to (#276).
 */

import { randomUUID } from "node:crypto";
import type { SettingSource } from "@anthropic-ai/claude-agent-sdk";
import { type Clock, systemClock } from "../../clock.ts";
import { getLogger } from "../../log.ts";
import type {
  PermissionAnswer,
  QuestionAnswer,
  RequestHandler,
  SessionEvent,
  UsageLimits,
} from "../seam.ts";
import type { ClaudeSession } from "./session.ts";
import { parseUsage, USAGE_TIMEOUT } from "./usage.ts";
import { type StructuredUsage, StructuredUsageMissingError } from "./usage-structured.ts";

const logger = getLogger("pardner.agent.claude.usage-probe");

// As long as `/status` waits for the limits (`USAGE_WAIT`): past it the text is asked inside the
// read's own minute. The `/usage` run after good limits waits as long, and then gives
// the limits with no date.
const STRUCTURED_WAIT = 10_000;

const REFUSAL = "A probe of the daemon asks for nothing.";

// A probe's session asks nothing; should it ever, the answer is no.
export const NO_ANSWERS: RequestHandler = {
  permission: async (): Promise<PermissionAnswer> => ({ allow: false, message: REFUSAL }),
  question: async (): Promise<QuestionAnswer> => ({ answered: false, message: REFUSAL }),
};

/** What a probe's session reads of the owner's settings: none, unless it says (`ClaudeSession`). */
export interface BareOptions {
  readonly settingsSources?: readonly SettingSource[];
  readonly disableHooks?: boolean;
  /** No MCP server of the owner's configuration or of a plugin starts (`strictMcpConfig`). */
  readonly strictMcp?: boolean;
}

/** How a probe starts its session: `ClaudeBackend.startBare`, which takes no option of a thread's. */
export type BareStart = (
  folder: string,
  requests: RequestHandler,
  options?: BareOptions,
) => Promise<ClaudeSession>;

export interface UsageProbeOptions {
  readonly clock?: Clock;
  /** Milliseconds one `read` may take, start included. */
  readonly timeout?: number;
  /**
   * The wall time a reset is dated on, in milliseconds since the epoch; `Date.now` when absent.
   * Never `clock`: the daemon gives the back end the monotonic one, which counts from its start.
   */
  readonly now?: () => number;
}

/** Why a read went on to the text of `/usage`. */
type Fallback = "no-method" | "error" | "timeout" | "unreadable" | "no-limits";

/** Where a read's limits came from: the structured call, or the text and why. */
type Source = "structured" | { readonly text: Fallback };
/** What one read gave; `dateLost` says why the end date is unknown when the limits came without it. */
interface Read {
  readonly usage: UsageLimits;
  readonly source: Source;
  readonly dateLost?: "timeout" | "error";
}

export class UsageProbe {
  readonly #folder: string;
  readonly #start: BareStart;
  readonly #clock: Clock;
  readonly #timeout: number;
  readonly #now: () => number;
  #session: ClaudeSession | null = null;
  // What the last completed read used, and whether it found no limit for a plan account: a log
  // line is written when either changes.
  #source: string | null = null;
  #empty = false;
  #dateLost: "timeout" | "error" | null = null;
  // Counts the closes, so a session still starting when one happens is closed as it arrives.
  #epoch = 0;
  #stopped = false;

  /** `start` is the back end's bare one: the probe session takes nothing of the owner's. */
  constructor(folder: string, start: BareStart, options: UsageProbeOptions = {}) {
    this.#folder = folder;
    this.#start = start;
    this.#clock = options.clock ?? systemClock;
    this.#timeout = options.timeout ?? USAGE_TIMEOUT;
    this.#now = options.now ?? Date.now;
  }

  /**
   * The limits the account has now, with the account the read's own session started on: the
   * structured call's, else `/usage`'s, and the date the login ends on from the `/usage` result
   * (absent when that run failed after good limits). One timeout covers the whole call, and the session is
   * closed whatever the outcome; a failure, the timeout included, is rethrown. Two log lines, on a
   * change of source and on a plan account with no limit read, come only from a read that ended.
   */
  async read(): Promise<UsageLimits> {
    if (this.#stopped) throw new Error("the usage probe is stopped");
    const limit = new AbortController();
    // Settles only by running out: the sleep's own rejection is its cancellation.
    const expiry = new Promise<never>((_, reject) => {
      this.#clock.sleep(this.#timeout / 1000, limit.signal).then(
        () => reject(new DOMException("the usage probe had no answer in time", "TimeoutError")),
        () => undefined,
      );
    });
    try {
      const { usage, source, dateLost } = await Promise.race([this.#ask(limit.signal), expiry]);
      this.#note(source, usage, dateLost ?? null);
      return usage;
    } finally {
      limit.abort();
      await this.close();
    }
  }

  /** Closes the session of a read in flight, if one is open; that read then fails. */
  async close(): Promise<void> {
    this.#epoch += 1;
    const session = this.#session;
    this.#session = null;
    if (session !== null) await session.close();
  }

  /**
   * The daemon's last close: the session is closed and no `read` starts another. A turn-end message
   * refresh that a listener in flight still asks for would otherwise start a Claude Code process
   * nobody closes.
   */
  async stop(): Promise<void> {
    this.#stopped = true;
    await this.close();
  }

  #note(source: Source, usage: UsageLimits, dateLost: "timeout" | "error" | null): void {
    const named = source === "structured" ? "structured" : `text fallback (${source.text})`;
    if (named !== this.#source) logger.info(`usage: ${named}`);
    this.#source = named;
    const empty =
      usage.session === null && usage.week === null && (usage.account?.plan ?? null) !== null;
    if (empty && !this.#empty) logger.warning("usage: no limits read for a plan account");
    this.#empty = empty;
    // The limits came from the structured call and the `/usage` run for the end date did not
    // answer: the profile keeps the date it already had, and the bot says why it got no new one,
    // once per run of failures: a read that gets the date again resets the state.
    if (dateLost !== this.#dateLost && dateLost !== null) {
      logger.info(`usage: login end date not read (${dateLost})`);
    }
    this.#dateLost = dateLost;
  }

  async #ask(limit: AbortSignal): Promise<Read> {
    const epoch = this.#epoch;
    const session = await this.#start(this.#folder, NO_ANSWERS);
    if (epoch !== this.#epoch) {
      await session.close();
      throw new Error("the usage probe was closed while it started");
    }
    this.#session = session;
    const events = session.events[Symbol.asyncIterator]();
    const { account } = await session.info();
    const structured = await this.#structured(session, limit);
    // Both windows null is as empty as `none`: the text may still show what the structured answer lacks.
    if (typeof structured !== "string" && structured.kind === "limits") {
      const { session: current, week } = structured;
      if (current !== null || week !== null) {
        // The limits are read: a `/usage` run that fails or stays silent costs the date alone.
        const text = await this.#within(this.#usageText(session, events), limit).catch(
          (): "error" => "error",
        );
        if (epoch !== this.#epoch) throw new Error("the usage probe was closed while it read");
        const usage = { session: current, week, account };
        if (typeof text === "string") return { usage, source: "structured", dateLost: text };
        return { usage: { ...usage, loginEndsAt: text.loginEndsAt }, source: "structured" };
      }
    }
    const fallback: Fallback =
      typeof structured === "string"
        ? structured
        : structured.kind === "unreadable"
          ? "unreadable"
          : "no-limits";
    const { finalText, loginEndsAt } = await this.#usageText(session, events);
    const usage = { ...parseUsage(finalText, this.#now()), account, loginEndsAt };
    return { usage, source: { text: fallback } };
  }

  /** Sends `/usage` and waits for the result: its text and the date the login ends on. */
  async #usageText(
    session: ClaudeSession,
    events: AsyncIterator<SessionEvent>,
  ): Promise<{ finalText: string; loginEndsAt: number | null }> {
    await session.send({ id: randomUUID(), content: "/usage" });
    for (;;) {
      const next = await events.next();
      if (next.done) throw new Error("the usage probe's session ended");
      const event = next.value;
      if (event.type === "turn_ended") {
        return { finalText: event.finalText ?? "", loginEndsAt: event.credentialEndsAt ?? null };
      }
      if (event.type === "process_lost") throw new Error("the usage probe lost its process");
    }
  }

  /**
   * `work`, or "timeout" when it takes 10 seconds or the read's `limit` ends first. The call takes no
   * signal: a pending call ends when the session closes, which rejects it, and the race has
   * subscribed to that rejection.
   */
  async #within<T>(work: Promise<T>, limit: AbortSignal): Promise<T | "timeout"> {
    const done = new AbortController();
    const wait = new Promise<"timeout">((resolve) => {
      this.#clock.sleep(STRUCTURED_WAIT / 1000, AbortSignal.any([limit, done.signal])).then(
        () => resolve("timeout"),
        () => undefined,
      );
    });
    try {
      return await Promise.race([work, wait]);
    } finally {
      done.abort();
    }
  }

  /** The structured answer, or the reason it cannot be used. */
  async #structured(
    session: ClaudeSession,
    limit: AbortSignal,
  ): Promise<StructuredUsage | Fallback> {
    try {
      return await this.#within(session.usageStructured(), limit);
    } catch (error) {
      return error instanceof StructuredUsageMissingError ? "no-method" : "error";
    }
  }
}
