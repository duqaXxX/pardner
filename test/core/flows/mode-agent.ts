/**
 * A plain agent with what a thread's start applies, and a record of what the core did to each of
 * its processes: the permission modes it set, the models, the efforts and the interrupts.
 *
 * It lists the plain models, has a mode that skips permission requests (and, with `auto`, one the
 * folder's own settings may start it in), and says by `live` whether an effort is set on a running
 * process (`liveEffort`) or only by starting another. `native` is the mode a process says it
 * started in, as a folder whose own settings start the agent in bypass makes it. A test holds
 * what the core waits on: `gates` hold every start of a process (until the gate is set), every
 * `setModel`, `setEffort`, `contextUsage` and `setPermissionMode` in the same way, and `modelFails`
 * makes `setModel` reject.
 * `moves` records every mode the core sent, by either way (`setPermissionMode` or an allow that
 * names one), with the mode the process was in. A process tells the core only of the modes it moves
 * to by itself (`movesItself`), as the seam says.
 */
import type {
  AgentWords,
  Capabilities,
  DaemonActions,
  ModelInfo,
  ModeMoved,
  PermissionMode,
  RequestHandler,
  StartOptions,
} from "../../../src/agent/seam.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { PLAIN_MODELS, PlainAgent, type PlainSession } from "../../support/plain-agent.ts";

export const DEFAULT_MODE = "standard";
export const BYPASS_MODE = "unrestricted";
export const AUTO_MODE = "automatic";
export const PLAN_MODE = "planning";
/** The owner's words for the modes above, with `names`. */
export const MODE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  [DEFAULT_MODE]: "asks first",
  [BYPASS_MODE]: "runs free",
  [AUTO_MODE]: "decides itself",
  [PLAN_MODE]: "plans",
});

/** What the core did to one process. */
export interface Recorded {
  /** The permission modes set on it, in order. */
  readonly modes: string[];
  /** The models set on it, in order. */
  readonly models: (string | null)[];
  /** The efforts set on it while it ran, in order. */
  readonly efforts: (string | null)[];
  /** How many times it was interrupted. */
  interrupts: number;
  /** Every mode the core sent, by `setPermissionMode` or with an allow, and the mode it was in then. */
  readonly moves: Move[];
  /** The mode the process runs in. */
  current: string;
}

/** A mode the core sent a process: `set` by `setPermissionMode`, `answer` with an allow. */
export interface Move {
  readonly by: "set" | "answer";
  readonly mode: PermissionMode;
  readonly from: string;
}

export interface ModeAgentOptions {
  /** The agent lists these models (`PLAIN_MODELS` when `true`), which a session takes with `setModel`. */
  readonly models?: readonly ModelInfo[] | true;
  /** An effort is set on a running process (`liveEffort`). */
  readonly live?: boolean;
  /** The agent has an automatic mode, which a folder's settings may start it in. */
  readonly auto?: boolean;
  /** The agent has a plan mode (`PLAN_MODE`). */
  readonly plan?: boolean;
  /** Words the agent names beyond the plain ones (its `/model` and `/effort`). */
  readonly words?: Partial<AgentWords>;
  /** The plain agent's `terminal`: the agent reads the turns a terminal wrote. */
  readonly terminal?: true;
  /** The plain agent's `shell`: the agent reads the owner's shell commands. */
  readonly shell?: true;
  /** The agent names its modes (`permissionModes.names`, `MODE_NAMES`). */
  readonly names?: true;
  /** The plain agent's `promptDuringTurn`: a prompt is taken into the running turn. */
  readonly promptDuringTurn?: true;
}

/** What a test holds the core on: each waits until set. */
export interface Gates {
  /** The next process start. */
  start?: AsyncEvent;
  setModel?: AsyncEvent;
  setEffort?: AsyncEvent;
  setPermissionMode?: AsyncEvent;
  contextUsage?: AsyncEvent;
}

export class ModeAgent extends PlainAgent {
  /** One record per process the agent started, in the order of `sessions`. */
  readonly recorded: Recorded[] = [];
  /** The mode a process says it started in. */
  native = DEFAULT_MODE;
  readonly gates: Gates = {};
  /** `setModel` rejects with this. */
  modelFails: Error | null = null;
  /**
   * A mode call from here on never answers: it rejects once its process is closed, as the SDK's
   * `Query.close()` rejects what is unanswered (sdk.mjs 0.3.356).
   */
  silent = false;
  /** `setPermissionMode` rejects with this for the mode it names. */
  readonly modeFails = new Map<string, Error>();
  /** Called with the mode of each allow that names one, before the process takes it. */
  onAnswer: ((mode: string) => void) | null = null;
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

  // Where each process tells the core of a mode it moved to.
  readonly #movers = new Map<PlainSession, ModeMoved | undefined>();

  constructor(options: ModeAgentOptions = {}) {
    super({
      ...(options.models !== undefined && {
        models: options.models === true ? PLAIN_MODELS : options.models,
      }),
      ...(options.terminal === true && { terminal: true as const }),
      ...(options.shell === true && { shell: {} }),
      ...(options.promptDuringTurn === true && { promptDuringTurn: true as const }),
    });
    const capabilities: Capabilities = {
      ...this.capabilities,
      liveEffort: options.live ?? false,
      permissionModes: {
        default: DEFAULT_MODE,
        auto: options.auto === true ? AUTO_MODE : null,
        bypass: BYPASS_MODE,
        plan: options.plan === true ? PLAN_MODE : null,
        ...(options.names === true && { names: MODE_NAMES }),
      },
    };
    (this as { capabilities: Capabilities }).capabilities = Object.freeze(capabilities);
    if (options.words !== undefined) {
      (this as { words: AgentWords }).words = Object.freeze({ ...this.words, ...options.words });
    }
  }

  /**
   * A process, the last one unless `at` names another, moves to `mode` on its own, as a model that
   * enters plan mode by a tool, and tells so.
   */
  movesItself(mode: string, at = -1): void {
    const record = this.recorded.at(at);
    const session = this.sessions.at(at);
    if (record === undefined || session === undefined) throw new Error("no process");
    record.current = mode;
    this.#movers.get(session as PlainSession)?.(mode);
  }

  /** Opens every gate: what a block that failed leaves shut must not keep the teardown waiting. */
  openGates(): void {
    for (const gate of Object.values(this.gates)) gate.set();
  }

  override async start(
    options: StartOptions,
    requests: RequestHandler,
    _actions?: DaemonActions,
    told?: ModeMoved,
  ) {
    const record: Recorded = {
      modes: [],
      models: [],
      efforts: [],
      interrupts: 0,
      moves: [],
      current: this.native,
    };
    this.recorded.push(record); // a start held at its gate is already on the record
    await this.gates.start?.wait();
    const session = await super.start(options, {
      question: requests.question,
      permission: async (request, signal) => {
        const answer = await requests.permission(request, signal);
        if (answer.allow && answer.mode !== undefined) {
          this.onAnswer?.(answer.mode);
          record.moves.push({ by: "answer", mode: answer.mode, from: record.current });
          record.current = answer.mode;
        }
        return answer;
      },
    });
    this.#movers.set(session as PlainSession, told); // the plain agent starts plain sessions
    const closing = new AsyncEvent();
    const close = session.close.bind(session);
    session.close = (options) => {
      closing.set();
      return close(options);
    };
    session.setPermissionMode = async (mode) => {
      record.modes.push(mode);
      record.moves.push({ by: "set", mode, from: record.current });
      if (this.silent) {
        await closing.wait();
        throw new Error("Query closed before response received");
      }
      await this.gates.setPermissionMode?.wait();
      const fails = this.modeFails.get(mode);
      if (fails !== undefined) throw fails;
      const answered = this.answers.has(mode) ? this.answers.get(mode) : mode;
      record.current = answered ?? mode;
      return answered;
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
    session.contextUsage = async () => {
      await this.gates.contextUsage?.wait();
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
