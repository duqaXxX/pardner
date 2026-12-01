/**
 * The agent's model list and account, asked for once at the start (bot setup design 3.1), so that
 * a bot that restarted does not tell its app no models until a thread connects. A read that fails
 * or lists no model is tried again after `RETRY_SECONDS`, then after twice the wait each time up
 * to `RETRY_LIMIT_SECONDS`, only while no list is known: from this watch or from a session, whose
 * own list is the newer and is never replaced by this one.
 */
import type { AgentModels } from "../agent/seam.ts";
import { type Clock, monotonicClock } from "../clock.ts";
import { getLogger } from "../log.ts";
import { errorName } from "../values.ts";

const logger = getLogger("pardner.core.model-watch");

/** The wait between a first read that gave no list and the next; each later wait is twice the one before. */
export const RETRY_SECONDS = 300;

/** The longest wait between two reads. */
export const RETRY_LIMIT_SECONDS = 3600;

export interface ModelWatchOptions {
  /** The agent's read of its models and account; it rejects when the agent gave none. */
  read: () => Promise<AgentModels>;
  /** Whether a session already listed the models. */
  known: () => boolean;
  /** A read that listed a model; never after `stop`. */
  report: (read: AgentModels) => void;
  clock?: Clock;
}

export class ModelWatch {
  #o: ModelWatchOptions;
  #clock: Clock;
  #stopping = new AbortController();
  #started = false;

  constructor(options: ModelWatchOptions) {
    this.#o = options;
    this.#clock = options.clock ?? monotonicClock;
  }

  /** Reads at once, and again while no list is known, until `stop`. */
  start(): void {
    if (this.#started) return;
    this.#started = true;
    void this.#run();
  }

  /** Drops the wait and what a read in flight gives; nothing is reported after it. */
  stop(): void {
    this.#stopping.abort();
  }

  get #stopped(): boolean {
    return this.#stopping.signal.aborted;
  }

  async #run(): Promise<void> {
    let said = false; // a failure is told once
    let wait = RETRY_SECONDS;
    while (!this.#stopped && !this.#o.known()) {
      let read: AgentModels | null = null;
      try {
        read = await this.#o.read();
      } catch (error) {
        if (this.#stopped) return;
        if (!said) logger.warning(`could not read the agent's models: ${errorName(error)}`);
        said = true;
      }
      if (read !== null) {
        if (this.#stopped || this.#o.known()) return;
        if (read.models.length > 0) {
          // Outside the read's try: a report that fails is no failed read, and the list is read.
          try {
            this.#o.report(read);
          } catch (error) {
            logger.warning(`could not report the agent's models: ${errorName(error)}`);
          }
          return;
        }
      }
      try {
        await this.#clock.sleep(wait, this.#stopping.signal);
      } catch {
        return;
      }
      wait = Math.min(wait * 2, RETRY_LIMIT_SECONDS);
    }
  }
}
