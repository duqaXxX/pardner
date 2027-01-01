/**
 * The models and the account of the login, read on a session of its own that sends no prompt
 * (bot setup design 3.1). As the usage probe's, the session is closed whatever the outcome
 * (`side-process.ts`).
 */
import { type Clock, systemClock } from "../../clock.ts";
import type { AgentModels } from "../seam.ts";
import { SideProcesses } from "./side-process.ts";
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
  readonly #timeout: number;
  readonly #side: SideProcesses;

  constructor(
    folder: string,
    start: BareStart,
    options: { readonly clock?: Clock; readonly timeout?: number } = {},
  ) {
    this.#folder = folder;
    this.#start = start;
    this.#timeout = options.timeout ?? MODELS_TIMEOUT;
    this.#side = new SideProcesses(options.clock ?? systemClock);
  }

  /**
   * The models and the account the login reports now. One timeout covers the whole call and the
   * session is closed whatever the outcome; a failure, the timeout included, is rethrown.
   */
  read(): Promise<AgentModels> {
    return this.#side.run(
      { what: "the model probe", timeout: this.#timeout },
      () => this.#start(this.#folder, NO_ANSWERS, MODEL_SESSION),
      async (session) => {
        const { models, account, signedOut } = await session.info();
        return { models, account, ...(signedOut && { signedOut }) };
      },
    );
  }

  /** A read in flight fails and no read starts another. */
  stop(): Promise<void> {
    return this.#side.stop();
  }
}
