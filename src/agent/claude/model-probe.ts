/**
 * The models and the account of the login, read on a session of its own that sends no prompt
 * (bot setup design 3.1). As the usage probe's, the session is closed whatever the outcome, and
 * one that arrives after the timeout or the stop is closed at once.
 */
import { type Clock, systemClock } from "../../clock.ts";
import type { AgentModels, AgentSession } from "../seam.ts";
import { type BareOptions, type BareStart, NO_ANSWERS } from "./usage-probe.ts";

/** Milliseconds one `read` may take, start included (the handshake took 165 ms, 2026-12-01). */
export const MODELS_TIMEOUT = 30_000;

// The `user` settings, so the list is a thread's (a `modelPicker` there changes it), no hook run
// and no MCP server started: a read happens at every start and every retry (measured 2026-12-01:
// a stdio server of the user configuration started with the session, and the list was the same).
export const MODEL_SESSION: BareOptions = {
  settingsSources: ["user"],
  disableHooks: true,
  strictMcp: true,
};

export class ModelProbe {
  readonly #folder: string;
  readonly #start: BareStart;
  readonly #clock: Clock;
  readonly #timeout: number;
  #session: AgentSession | null = null;
  #epoch = 0;
  #stopped = false;

  constructor(
    folder: string,
    start: BareStart,
    options: { readonly clock?: Clock; readonly timeout?: number } = {},
  ) {
    this.#folder = folder;
    this.#start = start;
    this.#clock = options.clock ?? systemClock;
    this.#timeout = options.timeout ?? MODELS_TIMEOUT;
  }

  /**
   * The models and the account the login reports now. One timeout covers the whole call and the
   * session is closed whatever the outcome; a failure, the timeout included, is rethrown.
   */
  async read(): Promise<AgentModels> {
    if (this.#stopped) throw new Error("the model probe is stopped");
    const limit = new AbortController();
    const expiry = new Promise<never>((_, reject) => {
      this.#clock.sleep(this.#timeout / 1000, limit.signal).then(
        () => reject(new DOMException("the model probe had no answer in time", "TimeoutError")),
        () => undefined,
      );
    });
    try {
      return await Promise.race([this.#ask(), expiry]);
    } finally {
      limit.abort();
      await this.#close();
    }
  }

  /** A read in flight fails and no read starts another. */
  async stop(): Promise<void> {
    this.#stopped = true;
    await this.#close();
  }

  async #close(): Promise<void> {
    this.#epoch += 1;
    const session = this.#session;
    this.#session = null;
    if (session !== null) await session.close();
  }

  async #ask(): Promise<AgentModels> {
    const epoch = this.#epoch;
    const session = await this.#start(this.#folder, NO_ANSWERS, MODEL_SESSION);
    if (epoch !== this.#epoch) {
      await session.close();
      throw new Error("the model probe was closed while it started");
    }
    this.#session = session;
    const { models, account, signedOut } = await session.info();
    return { models, account, ...(signedOut && { signedOut }) };
  }
}
