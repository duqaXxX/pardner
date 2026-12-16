/**
 * A plain agent with what a thread's start applies, and a record of what the core did to each of
 * its processes: the permission modes it set, the models, the efforts and the interrupts.
 *
 * It lists the plain models, has a mode that skips permission requests (and, with `auto`, one the
 * folder's own settings may start it in), and says by `live` whether an effort is set on a running
 * process (`liveEffort`) or only by starting another. `native` is the mode a process says it
 * started in, as a folder whose own settings start the agent in bypass makes it. A test holds
 * what the core waits on: `gates` hold every start of a process (until the gate is set), every
 * `setModel`, `setEffort` and `setPermissionMode` in the same way, and `modelFails` makes `setModel` reject.
 */
import type {
  AgentWords,
  Capabilities,
  ModelInfo,
  RequestHandler,
  StartOptions,
} from "../../../src/agent/seam.ts";
import type { AsyncEvent } from "../../support/fake-clock.ts";
import { PLAIN_MODELS, PlainAgent, type PlainAgentOptions } from "../../support/plain-agent.ts";

export const DEFAULT_MODE = "standard";
export const BYPASS_MODE = "unrestricted";
export const AUTO_MODE = "automatic";
export const PLAN_MODE = "planning";

/** What the core did to one process. */
export interface Recorded {
  /** The permission modes set on it, in order. */
  readonly modes: string[];
  /** The models set on it, in order. */
  readonly models: (string | null)[];
  /** The efforts set on it while it ran, in order. */
  readonly efforts: (string | null)[];
  /** The advisors set on it while it ran, in order. */
  readonly advisors: (string | null)[];
  /** How many times it was interrupted. */
  interrupts: number;
}

export interface ModeAgentOptions {
  /** The agent lists these models (`PLAIN_MODELS` when `true`), which a session takes with `setModel`. */
  readonly models?: readonly ModelInfo[] | true;
  /** An effort is set on a running process (`liveEffort`). */
  readonly live?: boolean;
  /** The agent has an advisor (`advisor`, the word `advisor`). */
  readonly advisor?: true;
  /** The agent has an automatic mode, which a folder's settings may start it in. */
  readonly auto?: boolean;
  /** The agent has a plan mode (`PLAN_MODE`). */
  readonly plan?: boolean;
  /** Words the agent names beyond the plain ones (its `/model` and `/effort`). */
  readonly words?: Partial<AgentWords>;
  /** The plain agent's `rewind`: the agent keeps a prompt list and cuts a conversation. */
  readonly rewind?: PlainAgentOptions["rewind"];
  /** The plain agent's `terminal`: the agent reads the turns a terminal wrote. */
  readonly terminal?: true;
}

/** What a test holds the core on: each waits until set. */
export interface Gates {
  /** The next process start. */
  start?: AsyncEvent;
  setModel?: AsyncEvent;
  setEffort?: AsyncEvent;
  setPermissionMode?: AsyncEvent;
}

export class ModeAgent extends PlainAgent {
  /** One record per process the agent started, in the order of `sessions`. */
  readonly recorded: Recorded[] = [];
  /** The mode a process says it started in. */
  native = DEFAULT_MODE;
  readonly gates: Gates = {};
  /** `setModel` rejects with this. */
  modelFails: Error | null = null;
  /** `setAdvisor` rejects with this, before the session takes the value. */
  advisorFails: Error | null = null;
  /** The mode a process answers to a mode asked for, where it differs; `undefined` names none. */
  readonly answers = new Map<string, string | undefined>();
  /**
   * What `contextUsage` answers: `model` (the default) the model in force by its full id, as the
   * real agent does (`getContextUsage().model` is always a string, `sdk.d.ts` 0.3.332), the
   * default entry's while none was set; `unknown` names no model (the plain agent's way) and
   * `fails` rejects. A test asks for the last two where it is about them.
   */
  usage: "model" | "unknown" | "fails" = "model";
  /**
   * The list's value of the model the agent runs, kept across processes as a resumed session
   * keeps a model set on it (measured 2026-09-30); null while it runs its default.
   */
  inForce: string | null = null;

  constructor(options: ModeAgentOptions = {}) {
    super({
      ...(options.models !== undefined && {
        models: options.models === true ? PLAIN_MODELS : options.models,
      }),
      ...(options.advisor === true && { advisor: true as const }),
      ...(options.rewind !== undefined && { rewind: options.rewind }),
      ...(options.terminal === true && { terminal: true as const }),
    });
    const capabilities: Capabilities = {
      ...this.capabilities,
      liveEffort: options.live ?? false,
      permissionModes: {
        default: DEFAULT_MODE,
        auto: options.auto === true ? AUTO_MODE : null,
        bypass: BYPASS_MODE,
        plan: options.plan === true ? PLAN_MODE : null,
      },
    };
    (this as { capabilities: Capabilities }).capabilities = Object.freeze(capabilities);
    if (options.words !== undefined) {
      (this as { words: AgentWords }).words = Object.freeze({ ...this.words, ...options.words });
    }
  }

  /** Opens every gate: what a block that failed leaves shut must not keep the teardown waiting. */
  openGates(): void {
    for (const gate of Object.values(this.gates)) gate.set();
  }

  override async start(options: StartOptions, requests: RequestHandler) {
    const record: Recorded = { modes: [], models: [], efforts: [], advisors: [], interrupts: 0 };
    this.recorded.push(record); // a start held at its gate is already on the record
    await this.gates.start?.wait();
    const session = await super.start(options, requests);
    session.setPermissionMode = async (mode) => {
      record.modes.push(mode);
      await this.gates.setPermissionMode?.wait();
      return this.answers.has(mode) ? this.answers.get(mode) : mode;
    };
    session.setModel = async (model) => {
      record.models.push(model);
      await this.gates.setModel?.wait();
      if (this.modelFails !== null) throw this.modelFails;
      this.inForce = model;
    };
    if (this.capabilities.liveEffort) {
      session.setEffort = async (level) => {
        record.efforts.push(level);
        await this.gates.setEffort?.wait();
      };
    }
    const setAdvisor = session.setAdvisor?.bind(session);
    if (setAdvisor !== undefined) {
      session.setAdvisor = async (advisor) => {
        record.advisors.push(advisor);
        if (this.advisorFails !== null) throw this.advisorFails;
        await setAdvisor(advisor);
      };
    }
    session.contextUsage = async () => {
      if (this.usage === "fails") throw new Error("the context usage does not answer");
      if (this.usage === "unknown") return { model: null, percentage: null };
      // The default entry runs while none was set, and its id may be a listed model's too.
      const entry = this.listed.find((m) =>
        this.inForce === null ? m.isDefault : m.value === this.inForce,
      );
      return { model: entry?.resolvedModel ?? "plain-default-0", percentage: 1 };
    };
    const interrupt = session.interrupt.bind(session);
    session.interrupt = async () => {
      record.interrupts += 1;
      await interrupt();
    };
    const info = session.info.bind(session);
    const native = this.native;
    session.info = async () => ({ ...(await info()), permissionMode: native });
    return session;
  }
}
