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
import { SideProcesses } from "./side-process.ts";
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

/**
 * How a probe gets its session: the back end's bare one, which takes no option of a thread's,
 * without waiting for the answer to its start (`SideProcesses.run` waits for it).
 */
export type BareStart = (
  folder: string,
  requests: RequestHandler,
  options?: BareOptions,
) => ClaudeSession | Promise<ClaudeSession>;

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
  readonly #side: SideProcesses;
  // What the last completed read used, and whether it found no limit for a plan account: a log
  // line is written when either changes.
  #source: string | null = null;
  #empty = false;
  #dateLost: "timeout" | "error" | null = null;

  /** `start` is the back end's bare one: the probe session takes nothing of the owner's. */
  constructor(folder: string, start: BareStart, options: UsageProbeOptions = {}) {
    this.#folder = folder;
    this.#start = start;
    this.#clock = options.clock ?? systemClock;
    this.#timeout = options.timeout ?? USAGE_TIMEOUT;
    this.#now = options.now ?? Date.now;
    this.#side = new SideProcesses(this.#clock);
  }

  /**
   * The limits the account has now, with the account the read's own session started on: the
   * structured call's, else `/usage`'s, and the date the login ends on from the `/usage` result
   * (absent when that run failed after good limits). One timeout covers the whole call, and the session is
   * closed whatever the outcome; a failure, the timeout included, is rethrown. Two log lines, on a
   * change of source and on a plan account with no limit read, come only from a read that ended.
   */
  async read(): Promise<UsageLimits> {
    const { usage, source, dateLost } = await this.#side.run(
      { what: "the usage probe", timeout: this.#timeout },
      () => this.#start(this.#folder, NO_ANSWERS),
      (session, limit) => this.#ask(session, limit),
    );
    this.#note(source, usage, dateLost ?? null);
    return usage;
  }

  /** Closes the session of a read in flight, if one is open; that read then fails. */
  close(): Promise<void> {
    return this.#side.close();
  }

  /**
   * The daemon's last close: the session is closed and no `read` starts another. A turn-end message
   * refresh that a listener in flight still asks for would otherwise start a Claude Code process
   * nobody closes.
   */
  stop(): Promise<void> {
    return this.#side.stop();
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

  async #ask(session: ClaudeSession, limit: AbortSignal): Promise<Read> {
    const events = session.events[Symbol.asyncIterator]();
    const { account } = await session.info();
    const structured = await this.#structured(session, limit);
    // Both windows null is as empty as `none`: the text may still show what the structured answer lacks.
    if (typeof structured !== "string" && structured.kind === "limits") {
      const { session: current, week } = structured;
      if (current !== null || week !== null) {
        // The limits are read: a `/usage` run that fails or stays silent costs the date alone.
        const text = await this.#within(commandResult(session, events, "usage"), limit).catch(
          (): "error" => "error",
        );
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
    const { finalText, loginEndsAt } = await commandResult(session, events, "usage");
    const usage = { ...parseUsage(finalText, this.#now()), account, loginEndsAt };
    return { usage, source: { text: fallback } };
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

/**
 * Sends the command `/command` on `session` and waits for its result: the text it answered and
 * the date the login ends on. A turn that answers something else, one Claude Code started by
 * itself, is passed over.
 */
export async function commandResult(
  session: ClaudeSession,
  events: AsyncIterator<SessionEvent>,
  command: string,
): Promise<{ finalText: string; loginEndsAt: number | null }> {
  const id = randomUUID();
  await session.send({ id, content: `/${command}` });
  for (;;) {
    const next = await events.next();
    if (next.done) throw new Error(`the session of /${command} ended`);
    const event = next.value;
    if (event.type === "turn_ended" && event.answers.includes(id)) {
      return { finalText: event.finalText ?? "", loginEndsAt: event.credentialEndsAt ?? null };
    }
    if (event.type === "process_lost")
      throw new Error(`the session of /${command} lost its process`);
  }
}
