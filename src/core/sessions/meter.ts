/**
 * What a session knows of what runs it, and who may change it:
 * - the model: the thread's start and a `/model` choose it, a read or a switch of the agent's
 *   says it, and the list the agent gave at the connect names it;
 * - the effort: the level the owner fixed, the one the live client runs and the one a turn
 *   reported;
 * - the advisor: the one the live client was asked to run and the one the agent says it runs;
 * - the context: the model and share of the window the last live read gave;
 * - the account's usage limits, read in the background, and the tokens and cost the client's
 *   process counted;
 * - the turn-end message's values, which `/status` shows too, built from all of these.
 *
 * The meter alone writes them: the session tells it what happened (the connect, a start's choice,
 * an event of the agent's, a turn's end, `/stop`) and asks it what runs.
 */
import { basename } from "node:path";
import type {
  AgentAccount,
  AgentInfo,
  AgentSession,
  ContextUsage,
  ModelInfo,
  Repository,
} from "../../agent/seam.ts";
import type { ThreadSettings, TurnEndFields } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import { modelName, settingName } from "../models.ts";
import type { TurnEnded } from "../reply/renderer.ts";
import { type Choice, DEFAULT, modelEntry } from "../setup.ts";
import * as texts from "../texts.ts";
import {
  declaredUsage,
  gitReading,
  sessionTokens,
  turnEndFields,
  type UsageCache,
} from "../turn-end.ts";
import { USAGE_WAIT } from "./constants.ts";
import { verdictBy } from "./directory.ts";
import { logger, type Place } from "./place.ts";
import { Cancelled, cancellable, Task } from "./tasks.ts";

/** What the meter needs back of its session. */
export interface MeterHost {
  readonly client: () => AgentSession | null;
  readonly closedFlag: () => boolean;
  readonly startsBlocked: () => boolean;
  readonly updatingElsewhere: () => Promise<boolean>;
  readonly busy: () => boolean;
  readonly workingDirectory: () => string | null;
  readonly runningKindsOf: () => string;
  readonly bypassInForce: () => boolean;
  readonly planning: () => boolean;
  readonly knownSettings: (ran?: string) => ThreadSettings | undefined;
}

export class SessionMeter {
  private readonly place: Place;
  private readonly host: MeterHost;
  // The newest usage refresh this session started (`refreshUsage`), never cancelled.
  private usageRefresh: Task | null = null;
  // The advisor the session runs with: what the connect started it with, then what the agent
  // named at each read (null when none, or when the tool cannot run). A turn-end message drawn with no
  // process shows it, as `lastContext`, and `settings` carries it.
  private lastAdvisor: string | null = null;
  // The last read said none for a process asked to run one: its tool cannot run (the owner turned
  // it off in the settings). Unconnected, the stored advisor is then not the one a line names.
  private advisorToolOff = false;
  // The full id of the last model the session knew, which `forgetContext` keeps: a plan mode can
  // end with the process during a compaction, and the line on it names the model.
  private lastModel: string | null = null;
  // The turn-end message's model and context, read from the process `/stop` is about to close.
  private closingContext: ContextUsage | null = null;
  // The last model and context share a live read gave (a turn-end message or `/status`). A turn-end message drawn
  // with no process to ask (a forced end, a cut run's card, or after a `/stop` whose own read did
  // not answer) shows it; a process that resumes the session replaces it with its first read. A
  // model switch or a compaction drops it, since its share no longer holds. Never shared with
  // another session.
  private lastContext: ContextUsage | null = null;
  // Counts the invalidations of `lastContext`: a read that started before one is not kept.
  private contextGeneration = 0;
  // Whether this turn's end already asked for the read `keepContext` makes: one per turn.
  private contextKept = false;
  private modelList: ModelInfo[] = [];
  // The account the agent reported at its last connect, which a login switched meanwhile leaves
  // behind: the turn-end message and `/status` name it only while no usage limits name theirs.
  private account: AgentAccount | null = null;
  /**
   * The model this session object knows the agent runs, as the list's value or `DEFAULT`: the
   * start's choice, a `/model` typed since, or a switch the agent reported. Null until then: a
   * close or a restart loses it, and `settings` then reads the model the agent last reported.
   */
  private chosenModel: string | null = null;
  /**
   * Whether `chosenModel` came from the agent (a read after a close, a `model_changed`) and not
   * from the owner: it may stand for a listed model that only shares the id of the one running
   * (the default's), so a model word sets the model anyway.
   */
  private modelLearned = false;
  // The effort the live client was started with or switched to. A start's choice is compared with
  // it (`runsAt`), not with what was stored, which a restart can have moved.
  private clientEffort: string | null = null;
  // The advisor the live client was started with or switched to, as `clientEffort` is.
  private clientAdvisor: string | null = null;
  // The level the owner fixed (the start's choice, `/effort`, `/model ... with X effort`, the stored one), or
  // null for the agent's default. Kept apart from `effort`: a default setting still runs at some
  // level, and the turn-end message says both (`auto (medium)`), as the terminal's `/effort` does.
  private effortSetting: string | null = null;
  // The level the last turn ran at (`effort_observed`), cleared by a connect, a change of model
  // and a change of the effort. Null for a model without effort, and until a turn has reported one.
  private effort: string | null = null;
  // Whether an agent without a word for its default has said anything about the level since the
  // client started or the model changed (a report or a command): until then it is not known, since
  // the settings do not decide it (measured 2026-09-25).
  private effortReported = false;
  // Whether a turn has reported that the model takes no effort (the Stop hook's level is null):
  // the turn-end message then says so whatever the setting. Cleared by anything that may change the model
  // or the level, and by a turn that reports one.
  private effortUnsupported = false;
  // The model the agent last said it switched to (`model_changed`), kept until the context
  // usage names it too: after a command the usage still names the model before it. Null when
  // none is awaited.
  private modelSwitched: string | null = null;
  // Whether that switch came inside a turn: such a turn's usage may still name the model it
  // started on, so the turn's end keeps the switch; the next turn that went to the model drops it.
  private modelSwitchedInTurn = false;
  private tokens: number | null = null;
  /** The latest estimate of the session's spend any turn's end carried, in memory alone; reset with the tokens. */
  private sessionCost: number | null = null;

  constructor(place: Place, host: MeterHost) {
    this.place = place;
    this.host = host;
  }

  /** The agent's own model list, for a thread's start. */
  get models(): readonly ModelInfo[] {
    return this.modelList;
  }

  /** The session's token count as the client's last result reported it, for `/status`. */
  get sessionTokens(): number | null {
    return this.tokens;
  }

  /** The model list and the account the process just started reports. */
  offered(info: AgentInfo): void {
    this.modelList = this.place.deps.agent.capabilities.models ? [...info.models] : [];
    this.account = info.account;
  }

  /**
   * The client is the session's: what it was started with (`ran`: the advisor it says it runs,
   * undefined when it cannot say), and what it counts from zero. (sync)
   */
  connected(effort: string | null, advisor: string | null, ran: string | null | undefined): void {
    this.clientEffort = effort;
    this.clientAdvisor = advisor;
    if (!this.place.deps.agent.capabilities.advisor) this.lastAdvisor = null;
    else if (ran === undefined) this.lastAdvisor = advisor;
    else this.takeAdvisorRead(ran);
    // A resumed session runs at the settings' level (measured), unknown until reported,
    // unless the daemon itself just asked for a stored level: that request is shown at once,
    // until the agent's own report (every turn ends with one) corrects it.
    const requested = this.validEffort(effort);
    this.effortSetting = requested;
    this.forgetEffort();
    this.modelSwitched = null; // the new client starts from its own state
    this.tokens = null; // counted by the client process, which starts at zero
    this.sessionCost = null; // the agent's running total starts again with it
  }

  /** The owner chose `model`, at the thread's start or with a word: not one learned from the agent. */
  chose(model: string): void {
    this.chosenModel = model;
    this.modelLearned = false;
  }

  /** Whether the live client was started with, or switched to, `effort`. */
  runsAt(effort: string | null): boolean {
    return effort === this.clientEffort;
  }

  /**
   * The model, the effort and the advisor the thread runs, for its settings: each null where
   * nothing says. `ran` is the full id of the model the agent last reported, which names the model
   * of a session whose own choice a close or a restart lost.
   */
  runs(ran: string | null = this.lastContext?.model ?? null): {
    model: string | null;
    effort: string | null;
    advisor: string | null;
  } {
    // Unconnected, the advisor a connect will start with is the stored one, none once a read said
    // its tool cannot run; connected, the one the agent last said it runs.
    const advisor =
      this.host.client() === null
        ? this.advisorToolOff
          ? null
          : (this.place.deps.state.thread(this.place.channelId, this.place.threadId)?.advisor ??
            null)
        : this.lastAdvisor;
    return {
      model: this.chosenModel ?? this.modelOf(ran),
      // Unconnected, the level a connect will start with is the stored one.
      effort:
        this.host.client() === null
          ? this.validEffort(
              this.place.deps.state.thread(this.place.channelId, this.place.threadId)?.effort ??
                null,
            )
          : this.effortSetting,
      advisor,
    };
  }

  /** The full id of the last model the session knew, for the line on a plan mode that ended. */
  get lastRan(): string | null {
    return this.lastContext?.model ?? this.lastModel;
  }

  /**
   * The agent runs the model `id` from now on: a fallback or a resume (an agent need not report the
   * daemon's own `setModel`). `inTurn`: the switch came inside a turn.
   */
  modelChanged(id: string, inTurn: boolean): void {
    this.modelSwitchedInTurn = inTurn;
    // The settings name what runs. A choice the new id already names stays (the default's id
    // may be a listed model's too); an id the list does not hold leaves the model unknown.
    if (this.chosenModel === null || !this.isModel(this.chosenModel, id)) {
      this.chosenModel = this.modelOf(id);
      this.modelLearned = true;
    }
    this.modelReplaced(id);
    this.lastModel = id;
  }

  /** A turn reported the level it ran at: none when the model takes no effort. */
  effortObserved(level: string | null): void {
    this.effort = level;
    this.effortReported = true;
    this.effortUnsupported = level === null;
  }

  /** A command of the agent's changed the effort to `level`; null when it named none. */
  effortChanged(level: string | null): void {
    // What ran before the command is no longer what runs: the next turn reports the level.
    // Unlike other forgetting, the effort is still said meanwhile, with no setting too.
    this.forgetEffort();
    this.effortReported = true;
    // Stored so the next connect can pass it back (a model set by command survives a
    // resume by itself; effort does not). A null level means "unknown" (a model change
    // that names no effort), not "back to default": the stored override, if any, is left
    // alone. The agent's word for its default (`effortDefault`) IS an explicit reset,
    // stored as none.
    if (level !== null) {
      const reset = level === this.place.deps.agent.capabilities.effortDefault;
      this.effortSetting = reset ? null : level;
      this.place.deps.state.setEffort(
        this.place.channelId,
        this.place.threadId,
        this.effortSetting,
      );
    }
  }

  /** The agent says the usage limits moved: the next read asks again. */
  limitsChanged(): void {
    this.usage?.invalidate();
  }

  /** A turn ended after `steps` requests to the model, null when the agent does not say. */
  turnRan(steps: number | null): void {
    // A turn that went to the model leaves the usage naming the model it ran on, whatever
    // the id a switch before it said (`model_changed`). A switch inside this turn is newer
    // than that usage and waits for the next one.
    if (steps !== null && steps > 0 && !this.modelSwitchedInTurn) this.modelSwitched = null;
    this.modelSwitchedInTurn = false;
  }

  /**
   * A turn ended with `result`: its tokens and cost are counted, and the next turn that waits for
   * background work reads the context again (`keepContext`). (sync)
   */
  turnResult(result: TurnEnded): void {
    // Kept for `/status`, even when this result reports none (`/usage`, `/clear`): the two
    // lines never disagree.
    this.tokens = sessionTokens(result.tokens);
    if (result.cost !== null) {
      this.sessionCost = result.cost;
      // As the turn-end message draws it.
      if (!this.hasPlan) this.usage?.noteCost(result.cost);
    }
    this.contextKept = false;
  }

  /**
   * The context read from the process `/stop` is about to close, for the turn-end message it
   * draws; null takes it back.
   */
  closing(context: ContextUsage | null): void {
    this.closingContext = context;
  }

  /** Drop the kept model and context share, and any read that is on its way to replace it. */
  forgetContext(): void {
    this.lastModel = this.lastRan;
    this.lastContext = null;
    this.contextGeneration += 1;
  }

  /**
   * Whether the account has a plan, and so no cost to tell: the plan the agent reported at connect,
   * which the bot's profile carries and the app reads. Never the limits' account, which a reading
   * kept from before a login switch can still name.
   */
  private get hasPlan(): boolean {
    return Boolean(this.account?.plan);
  }

  /**
   * Ask `client` for its context usage. `keep` keeps the answer, unless a model switch, a compaction
   * or another process came while the read was on its way; `failed` says in the log why there is
   * none. The call is handed out as it is: a promise made from it would answer a caller one
   * microtask later.
   */
  private readContext(client: AgentSession) {
    const generation = this.contextGeneration;
    return {
      usage: client.contextUsage(),
      keep: (usage: ContextUsage): void => {
        if (generation === this.contextGeneration && this.host.client() === client)
          this.lastContext = usage;
      },
      failed: (error: unknown): void => {
        logger.warning(
          `could not read the context usage in ${this.place.where}: ${errorName(error)}`,
        );
      },
    };
  }

  /**
   * A turn has ended and its turn-end message waits for background work: ask for the context usage now,
   * while the process is alive and idle, and keep it for the turn-end message a `/stop` draws after it
   * closed the process (a read made at the stop loses the race against the close, measured
   * 2026-10-18, Claude Code 2.1.302). One request per turn; it delays nothing, and a model
   * switch or a compaction that comes first voids it.
   */
  keepContext(): void {
    const client = this.host.client();
    if (client === null || this.host.busy() || this.contextKept || !this.host.runningKindsOf())
      return;
    this.contextKept = true;
    const { usage, keep, failed } = this.readContext(client);
    void usage.then(keep, failed);
  }

  /** The account's usage limits; null when the agent reports none (`usageLimits`). */
  private get usage(): UsageCache | null {
    return declaredUsage(this.place.deps.agent, this.place.deps.usage);
  }

  /** The stored `effort` as the agent is given it: null, with a warning in the log, for a level it does not know. */
  storedEffort(effort: string | null): string | null {
    const level = this.validEffort(effort);
    if (effort !== null && level === null) {
      logger.warning(`dropped an unrecognized stored effort level in ${this.place.where}`);
    }
    return level;
  }

  /** `effort` when the agent takes it at a start; null for none, and for a level it does not know. */
  private validEffort(effort: string | null): string | null {
    return effort !== null && this.place.deps.agent.capabilities.effortLevels.includes(effort)
      ? effort
      : null;
  }

  /** The model the list's `value` stands for (the default entry for `default`) is the one `id` names. */
  private isModel(value: string, id: string): boolean {
    const entry = modelEntry(this.modelList, value);
    return entry !== undefined && (entry.resolvedModel === id || entry.value === id);
  }

  /** The list's value of the model the full id `ran` names, or null when the list holds none that it does. */
  private modelOf(ran: string | null): string | null {
    if (ran === null) return null;
    const own = this.modelList.find(
      (m) => !m.isDefault && (m.resolvedModel === ran || m.value === ran),
    );
    if (own !== undefined) return own.value;
    return this.modelList.some((m) => m.isDefault && m.resolvedModel === ran) ? DEFAULT : null;
  }

  /**
   * A session built again (an idle close, a restart) lost its own choice of model, which the agent
   * kept (measured 2026-09-30): read it once, as the turn-end message does. Left unknown when the agent
   * names none or one the list does not hold.
   */
  async learnModel(client: AgentSession, signal: AbortSignal): Promise<void> {
    if (this.chosenModel !== null) return;
    try {
      const usage = await cancellable(client.contextUsage(), signal);
      this.chosenModel = this.modelOf(usage.model);
      this.modelLearned = this.chosenModel !== null;
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      logger.warning(`could not read the model in ${this.place.where}: ${errorName(error)}`);
    }
  }

  /**
   * What the word changed, by the word's kind: a model word sets the model (always, while it is
   * not known or only learned from the agent) and the effort it leaves differing, an effort word
   * the effort alone, an advisor word the advisor alone.
   */
  async applySettings(
    client: AgentSession,
    kind: "model" | "effort" | "advisor",
    next: Choice,
  ): Promise<void> {
    if (kind === "advisor") {
      await this.changeAdvisor(client, next.advisor ?? null);
      return;
    }
    if (
      kind === "model" &&
      (this.chosenModel === null || this.modelLearned || next.model !== this.runs().model)
    ) {
      await client.setModel(next.model === DEFAULT ? null : next.model);
      this.chose(next.model);
      // The turn-end message names the new model now, not at the next turn's usage.
      this.modelReplaced(modelEntry(this.modelList, next.model)?.resolvedModel ?? null);
    }
    const effort = next.effort === DEFAULT ? null : next.effort;
    if (effort !== this.effortSetting && client.setEffort !== undefined) {
      this.place.deps.state.setEffort(this.place.channelId, this.place.threadId, effort);
      await this.changeEffort(client.setEffort.bind(client), effort);
    } else if (kind === "model" && effort === null && this.effortSetting !== null) {
      // No live setter, and the level is now the default (the new model takes no effort, or the
      // word reset it): nothing is set on the process, but the level the thread shows and the
      // next connect starts with is the default.
      this.place.deps.state.setEffort(this.place.channelId, this.place.threadId, null);
      this.effortSetting = null;
      this.forgetEffort();
    }
  }

  /**
   * Set the stored effort on the live client: what the session knows of the level is left as a
   * connect with that stored level leaves it.
   */
  async changeEffort(
    setEffort: (level: string | null) => Promise<void>,
    effort: string | null,
  ): Promise<void> {
    const level = this.storedEffort(effort);
    await setEffort(level);
    this.clientEffort = effort;
    this.effortSetting = level;
    this.forgetEffort();
  }

  /**
   * Set the thread's advisor on the live client when it differs from the one the client runs, and
   * store it: a restart passes it at the start, since a resume does not keep what was set live. Then
   * read back what the client says it runs, which is none while its tool cannot run.
   */
  async changeAdvisor(client: AgentSession, advisor: string | null): Promise<void> {
    if (!this.place.deps.agent.capabilities.advisor) return;
    // The client first: a value it rejects is stored nowhere, so state.json and the session agree.
    if (advisor !== this.clientAdvisor && client.setAdvisor !== undefined) {
      await client.setAdvisor(advisor);
      this.clientAdvisor = advisor;
      this.lastAdvisor = advisor;
    }
    this.place.deps.state.setAdvisor(this.place.channelId, this.place.threadId, advisor);
    await this.advisorSetting(true);
  }

  /**
   * Refresh the usage limits in the background when stale; the next turn-end message shows them. A task
   * of its own, started after what is already due (the reader of a client just started reads
   * its first turn's limits event before the refresh asks), and never cancelled: a refresh
   * shares one probe across every session.
   */
  refreshUsage(): void {
    const usage = this.usage;
    // The probe starts an agent process of its own.
    if (usage === null || this.host.startsBlocked()) return;
    // Kept so `/status` knows a read is on its way before the task reaches the cache: it ends once
    // a read this turn can use has settled, its own or one another session started first.
    this.usageRefresh = new Task(async () => {
      if (await this.host.updatingElsewhere()) return;
      await usage.refreshIfStale();
      await usage.inFlight;
    });
  }

  /**
   * Read the usage limits again once the turn that just ended can show in them
   * (`UsageCache.readAfterTurn`). A task of its own, never `usageRefresh`, which it waits for
   * first. Never cancelled, as `refreshUsage`'s.
   */
  refreshUsageAfterTurn(): void {
    const usage = this.usage;
    if (usage === null) return;
    new Task(async () => {
      // The turn-start read's answer is older than the turn.
      await this.usageRefresh?.settled();
      // A read can reject (what the cache tells its sink threw): this turn's read is owed all the same.
      await usage.inFlight?.catch(() => {});
      if (await this.host.updatingElsewhere()) return;
      // After the waits, with no `await` before the read starts: an update may have begun in them,
      // and a session closed in them has left the manager, so `blockStarts` no longer reaches it.
      if (this.host.startsBlocked() || this.host.closedFlag()) return;
      await usage.readAfterTurn();
    });
  }

  /** The usage read `/status` would wait for, or null when none is on its way. */
  private usagePending(): Promise<void> | null {
    const own = this.usageRefresh;
    if (own !== null && !own.done) return own.settled();
    return this.usage?.inFlight ?? null;
  }

  /**
   * Waits for a usage read already running, at most `USAGE_WAIT`, so what follows takes the limits
   * read in this turn; returns at once when none runs.
   */
  async usageSettled(): Promise<void> {
    const flight = this.usagePending();
    if (flight === null) return;
    const limit = new AbortController();
    try {
      await Promise.race([flight, this.place.deps.clock.sleep(USAGE_WAIT, limit.signal)]);
    } catch {
      // the read failed: what follows takes the limits in memory
    } finally {
      limit.abort();
    }
  }

  /**
   * The turn-end message as the session stands now; null when it would say nothing or cannot be read.
   * `live` false leaves the agent unasked (a forced end: its process is lost, closing or busy
   * with a turn that was cut, and would not answer).
   */
  async readTurnEnd(
    signal?: AbortSignal,
    live = true,
    work: TurnEndFields["work"] = null,
  ): Promise<TurnEndFields | null> {
    try {
      return await cancellable(this.turnEnd(this.tokens, live, work), signal);
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      // the end still lands, with no turn-end message
      logger.warning(
        `could not build the turn-end message in ${this.place.where}: ${errorName(error)}`,
      );
      return null;
    }
  }

  /** The reply's turn-end message, or null when it would say nothing. */
  private async turnEnd(
    tokens: number | null,
    live = true,
    work: TurnEndFields["work"] = null,
  ): Promise<TurnEndFields | null> {
    const data = { ...(await this.turnEndData(tokens, live)).fields, work };
    const says =
      work !== null ||
      data.bypass ||
      (data.folder !== null && basename(data.folder) !== "") ||
      turnEndFields(data, this.place.now()).length > 0;
    return says ? data : null;
  }

  /**
   * What the turn-end message says of the effort. A fixed level shows as it is, unless a turn ran at
   * another one (that is what ran). The default shows as the agent's word for it, with the level
   * of the last turn beside it once there is one, as the terminal's `/effort` reads
   * `auto (currently medium)`. An agent with no such word shows the level alone, once known, and
   * `default` for a model that takes none. Once a turn has reported that the model takes no
   * effort, the turn-end message says so whatever the setting, as the terminal's `/model` picker does.
   */
  private effortFields(): Pick<TurnEndFields, "effort" | "effortObserved"> {
    if (this.effortUnsupported) return { effort: texts.EFFORT_NOT_SUPPORTED, effortObserved: null };
    const word = this.place.deps.agent.capabilities.effortDefault;
    if (this.effortSetting !== null) {
      return { effort: this.effort ?? this.effortSetting, effortObserved: null };
    }
    if (word !== null) return { effort: word, effortObserved: this.effort };
    return {
      effort: this.effortReported ? this.effort || "default" : null,
      effortObserved: null,
    };
  }

  /**
   * The turn-end message's values from what the session knows now and `tokens`: the one source for both
   * the turn-end message and `/status`, so the two never disagree; with them, the repository the
   * `git: not trusted` mark is for, which `/status` names.
   */
  async turnEndData(
    tokens: number | null,
    live = true,
  ): Promise<{ fields: TurnEndFields; untrusted: Repository | null }> {
    let context: ContextUsage = { model: null, percentage: null };
    const client = this.host.client();
    if (!live || client === null) {
      // No process to ask: a forced end (`live` false: its process is lost, closing or busy with
      // a cut turn) or a stop that closed it, or none was ever started.
      context = this.closingContext ?? this.lastContext ?? context;
    } else {
      const read = this.readContext(client);
      try {
        context = await read.usage;
        read.keep(context);
      } catch (error) {
        // model and context are left out of the turn-end message
        read.failed(error);
      }
    }
    const here = this.host.workingDirectory() || this.place.directory;
    const { agent, gitTimeout } = this.place.deps;
    const reading = await gitReading(here, verdictBy(agent), gitTimeout);
    const [branch, changes] = reading.state;
    const gitUntrusted = reading.untrusted !== null;
    // One read of the limits: a read of another session may land at any await.
    const usage = this.usage?.current ?? null;
    // The limits name the account they were read for, never one beside another's (#276).
    const account = usage === null ? this.account : usage.account;
    // A switch the usage does not name yet is the newer word; once a request has gone to the
    // new model the usage names it, and from then on the usage alone speaks.
    if (context.model === this.modelSwitched) this.modelSwitched = null;
    const model = this.modelSwitched ?? context.model;
    const advisor = await this.advisorSetting(live);
    const fields: TurnEndFields = {
      bypass: this.host.bypassInForce(),
      planning: this.host.planning(),
      model: model === null ? null : modelName(this.modelList, model),
      advisor: advisor === null ? null : settingName(this.modelList, advisor),
      ...this.effortFields(),
      folder: this.place.directory,
      branch,
      gitUntrusted,
      changes,
      sessionTokens: tokens,
      contextPercent: context.percentage,
      sessionLimit: usage?.session ?? null,
      weekLimit: usage?.week ?? null,
      account: account?.name ?? null,
      accountPlan: account?.plan ?? null,
      sessionCost: this.hasPlan ? null : this.sessionCost,
      work: null,
      settings: this.host.knownSettings(model ?? undefined),
    };
    return { fields, untrusted: reading.untrusted };
  }

  /**
   * What turns reported of the effort no longer holds (another process, model or level): the
   * setting alone is known until a turn reports.
   */
  private forgetEffort(): void {
    this.effort = null;
    this.effortReported = this.effortSetting !== null;
    this.effortUnsupported = false;
  }

  /**
   * The session runs another model from now on, `id` when its full id is known: what was learned
   * on the one before is dropped (the context share was measured against its window).
   */
  private modelReplaced(id: string | null): void {
    this.modelSwitched = id;
    this.forgetContext();
    this.forgetEffort();
  }

  /**
   * The advisor the session runs with, read at every turn-end message and `/status`: the thread's own, which
   * the agent names as none while its tool cannot run (the owner may turn it off in the settings
   * at any moment). With no live process to read through, or a failed read, the last one read.
   */
  private async advisorSetting(live: boolean): Promise<string | null> {
    const client = this.host.client();
    if (!live || client === null || !this.place.deps.agent.capabilities.advisor) {
      return this.lastAdvisor;
    }
    const ran = await this.readAdvisor(client);
    if (ran !== undefined) this.takeAdvisorRead(ran);
    return this.lastAdvisor;
  }

  /** What `client` says it runs; undefined when it cannot say or the read failed. */
  async readAdvisor(client: AgentSession): Promise<string | null | undefined> {
    if (!this.place.deps.agent.capabilities.advisor || client.advisor === undefined)
      return undefined;
    try {
      return await client.advisor();
    } catch (error) {
      logger.warning(`could not read the advisor in ${this.place.where}: ${errorName(error)}`);
      return undefined;
    }
  }

  /** Keep a read of the advisor; none from a client asked to run one says its tool cannot run. */
  private takeAdvisorRead(ran: string | null): void {
    this.lastAdvisor = ran;
    if (this.clientAdvisor !== null) this.advisorToolOff = ran === null;
  }
}
