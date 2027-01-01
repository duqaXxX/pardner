/**
 * The permission modes of one session, plan and bypass: what the owner asked of each switch, the
 * mode the agent's process runs in, and the one function (`reconcile`) that brings the process to
 * what was asked.
 *
 * Every path holds one rule: bypass is never on against the owner's latest word, nor without the
 * plan's approval when plan was asked with it; turning it off is never cancelled, refused or lost;
 * nothing is stored or applied for a removed device.
 *
 * Plan mode is kept in memory alone. The bypass choice is in `state.json`, which while plan is
 * wanted holds no bypass that would run, so that a restart, a fork and an older bot read off. What
 * takes (bypass off, plan on) is written before anything is awaited; what gives (bypass on, plan
 * off) once the agent took it.
 *
 * The words, a `set`, a thread's start (`ask`, `startChoosing`), the answer to a plan's request
 * (`answerPlan`), the agent's own moves (`moved`) and a lost process (`lost`) change the wish here.
 * The setup lock orders the mode calls: a thread's start holds it, and so does each prompt until
 * it is sent. A `/stop` marks the call that has not answered (`markCall`), and its process is ended
 * only while that same call is out (`abandonCall`).
 */
import type { AgentSession, PermissionMode } from "../../agent/seam.ts";
import type { ThreadSettings } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import type { Decision } from "../requests.ts";
import type { StartChoice } from "../setup.ts";
import type { RestartMark } from "../state.ts";
import * as texts from "../texts.ts";
import {
  BypassUnavailable,
  BypassWaitsForPlan,
  PlanNotSet,
  PlanUnavailable,
  SessionClosed,
} from "./errors.ts";
import { logger, type Place } from "./place.ts";

/** What the modes need back of their session. */
export interface ModesHost {
  /** The client that takes mode calls: null with none, and while one is being ended. */
  readonly client: () => AgentSession | null;
  readonly closedFlag: () => boolean;
  /**
   * Ends `client`, whose process would not leave bypass or keeps a mode call a `/stop` abandoned;
   * its reader takes it as a death.
   */
  readonly endClient: (client: AgentSession) => void;
  readonly ensureConnected: () => Promise<AgentSession>;
  /** The setup lock, which a thread's start holds; answers the release. */
  readonly lockSetup: (signal?: AbortSignal) => Promise<() => void>;
  /** `reconcile` under the setup lock, not waited for. */
  readonly settle: () => void;
  /** No first prompt was sent and no start applied: a word switches nothing then. */
  readonly beforeStart: () => boolean;
  /** The restart mark that still stands: its plan mode comes back, so no line says it ended. */
  readonly keptMark: () => RestartMark | null;
  /**
   * A switch the owner chose: a standing restart mark follows it, and the start choice kept until
   * the thread's session is stored takes it.
   */
  readonly chose: (values: ModeValues) => void;
  /** A card to approve a plan is open. */
  readonly planOpen: () => boolean;
  /** The mode the process is in changed. */
  readonly changed: () => void;
  readonly knownSettings: (ran?: string | null) => ThreadSettings | undefined;
  /** The read of an unknown model that goes before plan is sent; null where there is none to make. */
  readonly modelBeforePlan: (signal?: AbortSignal) => Promise<void> | null;
  readonly lastRan: () => string | null;
}

/** The switches a choice names; one left out is left as it is. */
export interface ModeValues {
  readonly plan?: boolean | undefined;
  readonly bypass?: boolean | undefined;
}

export interface AskOptions {
  /** Aborted by a stop, or by the removal of the sender: nothing is given after it. */
  readonly signal?: AbortSignal | undefined;
  /** What a set applies after what takes: the model and the effort. False refuses the rest. */
  readonly between?: (() => Promise<boolean>) | undefined;
}

/** What came of an `ask` that returned. */
export interface Asked {
  /** The thread had no session yet: nothing was changed, a bypass off kept for its start apart. */
  readonly beforeStart?: true;
  /** What gives was chosen again, or its plan ended, while it waited: the switches not made. */
  readonly skipped?: ModeValues;
  /** Plan was asked and the agent is not in it: nothing else was made. */
  readonly planNotTaken?: true;
}

/** How often each switch was chosen, as a change that waits reads it again. */
export interface Chosen {
  readonly plan: number;
  readonly bypass: number;
}

/** True the owner asked plan, `agent` the agent or the folder's settings entered it, null never said. */
type Plan = boolean | "agent" | null;

/** The answer to `values`, of which plan off and bypass on were made or not. */
function notMade(values: ModeValues, planOff: boolean, bypassOn: boolean): Asked {
  const skipped = {
    ...(values.plan === false && !planOff && { plan: false }),
    ...(values.bypass === true && !bypassOn && { bypass: true }),
  };
  return Object.keys(skipped).length === 0 ? {} : { skipped };
}

export class PermissionModes {
  private readonly place: Place;
  private readonly host: ModesHost;
  private plan: Plan = null;
  /** The bypass choice while plan is wanted; outside that `state.json` holds it. */
  private held: boolean | null = null;
  /**
   * The bypass choice as it stood when a choice asked plan while plan was not wanted, false after
   * a later off: what a plan that does not take puts back. Unset with no such choice.
   */
  private before: boolean | null | undefined;
  /** A plan lost, failed or never entered counts as a choice of bypass. */
  private readonly chosen = { plan: 0, bypass: 0 };
  /** The mode the process is in, and the one the agent says it started in. */
  private runs: string;
  private native: string;
  /** The plan that did not take, and why, for the word that asked it. */
  private failed: { readonly choice: number; readonly error: unknown } | null = null;
  /**
   * Plan mode ended with a client and the thread has not been told yet (`announcePlanLost`);
   * `bypassPending` when bypass waited for the plan's approval then. `planStays` where plan did not
   * end (a folder whose own settings start in plan) and only the waiting bypass went.
   */
  private due: { readonly bypassPending: boolean; readonly planStays?: true } | null = null;
  /** The daemon told its plan loss as it stops: after that a mode is sent only to take bypass. */
  private shut = false;
  /** The mode call that has not answered: the setup lock is held until it does. */
  private calling: { readonly client: AgentSession } | null = null;
  /** The call a `/stop` found out as it began. */
  private marked: { readonly client: AgentSession } | null = null;

  constructor(place: Place, host: ModesHost) {
    this.place = place;
    this.host = host;
    this.native = place.deps.agent.capabilities.permissionModes.default;
    this.runs = this.native;
    // A restart's mark is what was asked until its resume prompt is sent (#632).
    const mark = host.keptMark()?.plan ?? null;
    if (mark !== null && this.planMode !== null) {
      this.plan = true;
      this.held =
        mark.bypass === "owner" ? true : mark.bypass === "folder" ? null : this.bypassChoice;
    }
  }

  /** The mode the agent itself started in. */
  get nativeMode(): string {
    return this.native;
  }

  /** The mode the session runs in now. */
  get mode(): string {
    return this.runs;
  }

  /** The plan switch's count, read when a plan's card is answered (`answerPlan`). */
  get chosenPlan(): number {
    return this.chosen.plan;
  }

  /**
   * A new client, in the mode the agent says it started in (`reported`). Nothing is sent: the
   * caller has `reconcile` run.
   */
  connected(reported: PermissionMode | null): void {
    // A start that outlived the close: the process is dropped, and no word reads a mode from it.
    if (this.host.closedFlag()) return;
    const modes = this.place.deps.agent.capabilities.permissionModes;
    this.native = reported || modes.default;
    const stored = this.bypassChoice;
    // A folder that starts the agent in plan: its plan is wanted, so that an off leaves it.
    if (this.native === this.planMode && this.plan === null && stored !== true) {
      this.write("agent", stored);
    } else if (this.wanted) {
      // The stored form depends on the mode the agent starts in, known now.
      this.write(this.plan, this.held);
    }
    this.runs = this.native;
    // An agent that reports no mode (a release can drop the field) may have started in bypass: an
    // off leaves it all the same.
    if (!reported && this.choice === false && this.bypassMode !== null) {
      logger.warning(
        `the agent reported no permission mode for ${this.place.where}, setting ${modes.default}`,
      );
      this.runs = this.bypassMode;
    }
  }

  /** The agent moved to `mode` by itself (`ModeMoved`). */
  moved(mode: PermissionMode): void {
    if (this.host.closedFlag()) return;
    if (mode === this.planMode) {
      if (!this.wanted) this.write("agent", this.bypassChoice);
    } else if (this.runs === this.planMode && this.wanted) {
      // A bypass the owner never turned off stays when a plan the model entered by itself
      // returns to it; any other is dropped, and `state.json` holds it off.
      const keeps = this.plan === "agent" && this.isBypassMode(mode) && this.gives(this.held);
      this.write(false, keeps ? this.held : this.bypassChoice);
      if (!keeps) this.chosen.bypass += 1;
    }
    this.moveTo(mode);
    if (this.mustTake) this.host.settle();
  }

  /**
   * Brings the process to what was asked, where something must be taken from it or given to it.
   * The caller holds the setup lock. With `force` the target is sent once even so. Answers why a
   * process that would not leave bypass was ended, null when none was.
   */
  async reconcile(force = false): Promise<{ readonly error: unknown } | null> {
    let forced = force;
    while (!this.host.closedFlag()) {
      const client = this.host.client();
      const due = this.shut
        ? this.choice === false && (forced || this.isBypassMode(this.runs))
        : forced || this.mustTake || this.mustGive;
      if (client === null || !due) break;
      forced = false;
      const target = this.target();
      const leaving =
        this.isBypassMode(this.runs) && !this.isBypassMode(target) && target !== this.planMode;
      const chosenPlan = this.chosen.plan;
      let answered: PermissionMode | null = null;
      let failure: unknown;
      try {
        answered = await this.send(client, target);
      } catch (error) {
        failure = error;
      }
      // The close disconnected the client under the call.
      if (this.host.closedFlag()) throw new SessionClosed();
      // Dropped meanwhile: what it answered says nothing of the next process.
      if (this.host.client() !== client) continue;
      if (answered !== null) this.moveTo(answered);
      if (leaving && (answered === null || this.isBypassMode(answered))) {
        logger.warning(
          `could not leave bypass in ${this.place.where}, ending its process: ` +
            (answered === null ? errorName(failure) : "bypass answered"),
        );
        this.host.endClient(client);
        return { error: failure ?? new Error("the process would not leave bypass") };
      }
      // Not where the agent plans all the same: the model entered plan while the call was out.
      if (answered !== target && target === this.planMode && !this.planning) {
        // A restart's mark keeps its plan: its resume prompt is not sent (`resumable`).
        if (this.host.keptMark()?.plan) break;
        // Chosen again during the call: what was chosen is sent, plan included.
        if (chosenPlan === this.chosen.plan) this.planFailed(failure);
        continue;
      }
      if (answered === null) {
        logger.warning(
          `could not set a permission mode in ${this.place.where}: ${errorName(failure)}`,
        );
        break;
      }
      // Taken or not, a target that has not changed is not sent again; an off that got bypass is.
      if (this.target() === target && !(this.choice === false && this.isBypassMode(this.runs))) {
        break;
      }
    }
    return null;
  }

  /**
   * A typed word, or a `set`: the switches named in `values`. Throws for a mode the agent does not
   * have and for bypass on with a plan's card open, before anything changes. Before the thread's
   * start only a bypass off is kept. What takes is counted
   * and written before the first await; what gives is made last, if the sender is still there and
   * the switch was not chosen again.
   */
  async ask(values: ModeValues, { signal, between }: AskOptions = {}): Promise<Asked> {
    const { plan, bypass } = values;
    this.has(plan, bypass);
    if (this.host.beforeStart()) {
      // An off is never refused. It is the owner's latest word, so a bypass on still being made is
      // not made; it waits in the kept start choice, and a live process is brought to it.
      if (bypass === false) {
        this.chosen.bypass += 1;
        this.takeBypass();
        this.host.settle();
      }
      return { beforeStart: true };
    }
    if (bypass === true && this.host.planOpen()) throw new BypassWaitsForPlan();
    if (plan !== undefined) this.chosen.plan += 1;
    if (bypass !== undefined) this.chosen.bypass += 1;
    const at = { ...this.chosen };
    if (bypass === false) this.takeBypass();
    if (plan === true) this.takePlan();

    let client: AgentSession;
    try {
      // An off goes to the live process without the connect lock, which a change of model keeps
      // across calls that may never answer.
      const live = bypass === false && !this.host.closedFlag() ? this.host.client() : null;
      client = live ?? (await this.host.ensureConnected());
    } catch (error) {
      if (plan === true && at.plan === this.chosen.plan && this.wanted) this.planFailed(error);
      throw error;
    }
    // Before plan is sent: in plan the agent may run, and name, another model.
    const read = plan === true ? this.host.modelBeforePlan(signal) : null;
    if (read !== null) await read;
    // A word that only gives leaves the wait when a stop comes; what takes is made even so.
    const takes = plan === true || bypass === false;
    const release = await this.host.lockSetup(takes ? undefined : signal);
    try {
      // Outside plan an off is sent whatever the session shows: it may not have read a move.
      await this.reconcile(bypass === false && !this.wanted);
    } finally {
      release();
    }
    if (plan === true && at.plan === this.chosen.plan && !this.planning) {
      if (this.failed?.choice !== at.plan) {
        // Never asked or never answered: the process went first.
        if (this.wanted) this.planFailed(undefined);
        // A `/stop` that ended the process under the call is the answer, and not the process.
        signal?.throwIfAborted();
        if (this.host.client() !== client) throw new PlanNotSet();
      } else if (this.failed.error !== undefined) throw this.failed.error;
      return { planNotTaken: true };
    }
    // A `/stop` that ended only the wait above still holds for the model and the effort asked with plan.
    if (between !== undefined) signal?.throwIfAborted();
    if (between !== undefined && !(await between())) return {};
    if (plan !== false && bypass !== true) return {};
    for (;;) {
      signal?.throwIfAborted();
      const live = await this.host.ensureConnected();
      const held = await this.host.lockSetup(signal);
      try {
        if (this.host.client() === live) return await this.give(live, values, at, { signal });
      } finally {
        held();
      }
    }
  }

  /**
   * (sync) What a thread's start asks, before it waits for the setup lock: its plan, and an off
   * the owner said; bypass on is given by `startModes`. Answers the counts to give it by.
   */
  startChoosing(choice: Pick<StartChoice, "mode" | "bypass">): Chosen {
    this.chooseStart(choice, this.chosen);
    return { ...this.chosen };
  }

  /**
   * (sync) Asks what a start's choice says of each switch no word chose since `at`: so one read
   * again after the connect is taken whole, and a word typed meanwhile keeps its own switch.
   */
  private chooseStart(choice: Pick<StartChoice, "mode" | "bypass">, at: Chosen): void {
    // A plan the folder or the agent entered stays wanted, so that an off leaves it.
    const entered = this.plan === "agent" || this.native === this.planMode ? "agent" : null;
    const read = choice.mode === "plan" ? true : entered;
    const plan = at.plan === this.chosen.plan ? read : this.plan;
    const said = plan === true || plan === "agent" || choice.bypass === false;
    const bypass = said ? (choice.bypass ?? null) : null;
    this.write(plan, at.bypass === this.chosen.bypass ? bypass : this.choice);
  }

  /**
   * The modes of a thread's start, before its first prompt; the caller holds the setup lock and
   * connected. `choice` is the one read after the connect. A plan that did not take fails the
   * start where the agent refused it; with bypass after it, it fails closed: the switch off, out
   * of bypass, then the thread is told.
   */
  async startModes(choice: Pick<StartChoice, "mode" | "bypass">, at: Chosen): Promise<void> {
    this.chooseStart(choice, at);
    const client = this.host.client();
    const stuck = await this.reconcile();
    // Lost under the start, and not ended here: the start fails as it does for any lost process.
    const lost = client === null || this.host.client() !== client;
    if (stuck === null && lost && choice.mode !== "normal") throw new SessionClosed();
    if (choice.mode === "plan" && at.plan === this.chosen.plan && !this.planning) {
      const error = this.failed?.choice === at.plan ? this.failed.error : undefined;
      if (error !== undefined) throw error;
      if (choice.bypass !== true) return;
      this.write(false, false);
      await this.reconcile();
      if (this.isBypassMode(this.runs)) throw new PlanNotSet();
      await this.place.thread.tell(texts.named(texts.PLAN_START_NOT_SET, this.place.names), {
        settings: this.host.knownSettings(),
      });
      return;
    }
    const live = this.host.client();
    // Given as plan off with bypass on, so a folder that starts in plan does not hold it.
    if (choice.mode === "bypass" && live !== null) {
      // The start's own, no choice of the owner's to be kept.
      await this.give(live, { plan: false, bypass: true }, at, { owners: false });
    }
  }

  /** A start that failed or was undone leaves nothing asked and no choice stored. */
  resetWish(): void {
    this.write(null, null);
  }

  /**
   * (sync) The owner's decision on a plan's request, with the mode an approved plan goes on in:
   * every allow of the plan names it, so that none relies on the agent's own return to the mode
   * from before plan. `chosenPlan` was read as the card was answered: a `/plan` typed after that
   * keeps plan, and the process is sent back into it. Null refuses a request the agent gave up, or
   * whose process is gone, and records nothing.
   * The setup lock is held until the allow is written, so that no mode call goes ahead of it.
   */
  async answerPlan(
    decision: Decision,
    chosenPlan: number,
    signal: AbortSignal,
  ): Promise<Decision | null> {
    if (this.planMode === null || !("allow" in decision) || !decision.allow) return decision;
    // The process that asked: an allow says nothing of one started since.
    const client = this.host.client();
    const release = await this.host.lockSetup();
    // The back end writes the allow in the turn of the event loop in which the handler returns.
    setImmediate(release);
    // (sync) From here to the return, with no wait on anything.
    const gone = client === null || this.host.client() !== client;
    if (signal.aborted || this.host.closedFlag() || gone) return null;
    if (chosenPlan !== this.chosen.plan && this.wanted) {
      const mode = this.normal;
      this.moveTo(mode);
      this.host.settle();
      return { ...decision, mode };
    }
    if (this.wanted) this.write(false, this.held);
    const mode = this.target();
    this.moveTo(mode);
    return { ...decision, mode };
  }

  /**
   * (sync) The restart mark that keeps a plan was given up: what it asked goes with it, unless the
   * live process already took that plan.
   */
  markGivenUp(): void {
    if (!this.wanted || (this.host.client() !== null && this.planning)) return;
    this.chosen.bypass += 1;
    this.write(null, this.bypassChoice);
  }

  /** (sync) A `/stop` begins: the mode call out now, if any, is the one it may abandon. */
  markCall(): void {
    this.marked = this.calling;
  }

  /**
   * (sync) While the marked call has not answered, ends its process, which rejects the call and
   * frees the setup lock. A call made after the `/stop` is never ended by it.
   */
  abandonCall(): void {
    const call = this.calling;
    if (call === null || call !== this.marked) return;
    if (this.host.client() === call.client) this.host.endClient(call.client);
  }

  /** (sync) A start dropped its own client: nothing is lost, and the mode is the next client's. */
  dropped(): void {
    this.runs = this.next();
  }

  /**
   * (sync) The client is going or gone: a plan mode that ends with it is over, and the session's
   * mode becomes the next client's before anything is posted, so that no line says plan. With
   * `tell` the thread is owed a line, which `announcePlanLost` posts. A close calls it before the
   * session reads closed, as the modes' last write.
   */
  lost(tell = true): void {
    // A marked thread's plan comes back with its resume prompt (#632): until then neither a stop,
    // a close nor a lost process says it ended.
    if (this.host.keptMark()?.plan) {
      this.dropped();
      return;
    }
    const entered = this.wanted && this.planning;
    // A wanted plan never entered gives bypass back, as one that failed.
    const back = this.wanted && !entered && this.before !== undefined;
    const bypass = back ? (this.before ?? null) : this.bypassChoice;
    if (this.wanted) this.chosen.bypass += 1;
    if (entered && tell) {
      const bypassPending = this.bypassAfterPlan;
      // Plan stays with the folder's own settings: only a bypass that waited went.
      if (this.native !== this.planMode) this.due = { bypassPending };
      else if (bypassPending) this.due = { bypassPending, planStays: true };
    }
    this.write(null, bypass);
    this.dropped();
  }

  /**
   * Posts the line `lost` owes, unless plan is on again by now (or, where plan stayed, was left or
   * has bypass waiting again); true when it was posted.
   */
  async announcePlanLost(): Promise<boolean> {
    const due = this.due;
    if (due === null) return false;
    this.due = null;
    if (due.planStays === true) {
      if (!this.planning || this.bypassAfterPlan) return false;
    } else if (this.planning || this.wanted) return false;
    const text =
      due.planStays === true
        ? texts.PLAN_STAYS_BYPASS_OFF
        : due.bypassPending
          ? texts.PLAN_LOST_BYPASS_OFF
          : this.bypassInForce
            ? texts.PLAN_LOST_BYPASS
            : texts.PLAN_LOST;
    // With the model the session last knew: a compaction drops the read one and changes no model.
    const settings = this.host.knownSettings(this.host.lastRan());
    await this.place.thread.tell(texts.named(text, this.place.names), { settings });
    return true;
  }

  /**
   * The daemon stops, and the chat still sends: a plan mode that will end with this process is
   * told now, since a line posted by `close` waits for the next start. True when a line was posted.
   */
  tellPlanLoss(): Promise<boolean> {
    if (this.host.client() !== null) this.lost();
    this.shut = true;
    return this.announcePlanLost();
  }

  /** The owner's last word on bypass in this thread, as state.json holds it: true on, false off,
   * null never chosen. An idle close and a restart of the daemon, whatever its cause, keep it,
   * and `reconcile` gives the next agent process the mode back: on sets the bypass mode, an
   * explicit off in a folder whose own settings start in bypass leaves it, never chosen leaves the
   * agent's own mode. Bypass is the product's word for the mode the agent declares as
   * `permissionModes.bypass`; an agent may not restore it on resume (Claude Code does not:
   * "Resume and bypass" in `docs/architecture/measured.md`, and the section "Bypass" of
   * `docs/architecture/turns.md`). Bypass and the effort level belong to the thread, not to the
   * agent's session id, so a session `/resume` opens starts with both unset.
   */
  get bypassChoice(): boolean | null {
    return this.place.deps.state.thread(this.place.channelId, this.place.threadId)?.bypass ?? null;
  }

  /**
   * Whether this thread runs in bypass: the one answer the turn-end message's ⚡, `/status`, the
   * channel list read.
   */
  get bypass(): boolean {
    return this.bypassChoice ?? this.isBypassMode(this.native);
  }

  /**
   * Whether bypass is in force: with a live client, whether the mode the agent runs in is the
   * bypass one, which an answer to `setPermissionMode` can make differ from the owner's choice
   * (`bypass`); with none, the stored choice. What `/status` and the turn-end message show.
   */
  get bypassInForce(): boolean {
    return this.host.client() === null ? this.bypass : this.isBypassMode(this.runs);
  }

  /** The mode `/status` shows: the client's, or with none the bypass one where the next would run in it. */
  get shownMode(): string {
    return this.host.client() === null && !this.planning && this.bypass
      ? (this.bypassMode ?? this.runs)
      : this.runs;
  }

  /** Whether the session runs in the agent's plan mode. */
  get planning(): boolean {
    return this.runs === this.planMode;
  }

  /**
   * Plan is still to be sent, to a process that does not run in bypass: from one that does, plan
   * takes bypass, which waits for nothing.
   */
  get planUnsent(): boolean {
    return this.wanted && !this.planning && !this.isBypassMode(this.runs);
  }

  /** Whether `client` is still the session's and the agent plans on it. */
  plansOn(client: AgentSession): boolean {
    return this.host.client() === client && this.planning;
  }

  /** Whether the session is in a plan mode that ends with its client. */
  get planLost(): boolean {
    return this.planning && this.next() !== this.planMode;
  }

  /** Bypass waits for the plan's approval. */
  get bypassAfterPlan(): boolean {
    return this.wanted && this.gives(this.held);
  }

  /**
   * The bypass switch as the thread's settings show it: with plan, true where bypass follows the
   * approval (the stored switch reads off meanwhile); outside plan, whether the thread's is on.
   */
  get bypassSwitch(): boolean {
    return this.bypassAfterPlan || (!this.planning && this.bypass);
  }

  /** The plan a restart mark keeps, with the bypass that waits; null where none is wanted. */
  get planMark(): RestartMark["plan"] {
    if (!this.wanted) return null;
    if (!this.gives(this.held)) return { bypass: null };
    return { bypass: this.held === true ? "owner" : "folder" };
  }

  /**
   * `PlanUnavailable` or `BypassUnavailable` for a switch of a mode the agent does not have: `plan`
   * and `bypass` are the switches asked for, undefined for one left as it is.
   */
  private has(plan: boolean | undefined, bypass: boolean | undefined): void {
    if (plan !== undefined && this.planMode === null) throw new PlanUnavailable();
    if (bypass !== undefined && this.bypassMode === null) throw new BypassUnavailable();
  }

  private takeBypass(): void {
    if (this.before !== undefined) this.before = false;
    this.write(this.plan, false);
    this.host.chose({ bypass: false });
  }

  private takePlan(): void {
    if (!this.wanted) this.before = this.bypassChoice;
    this.write(true, this.choice);
    this.host.chose({ plan: true });
  }

  /**
   * Makes what gives, `plan` off and `bypass` on, if the sender is there and the switch was not
   * chosen again; the caller holds the setup lock. What is sent but not stored yet is taken back
   * when the check fails after the agent answered. While plan is wanted nothing is sent: bypass
   * on waits for the approval.
   */
  private async give(
    client: AgentSession,
    values: ModeValues,
    at: Chosen,
    { signal, owners = true }: { signal?: AbortSignal | undefined; owners?: boolean } = {},
  ): Promise<Asked> {
    signal?.throwIfAborted();
    if (this.host.closedFlag()) throw new SessionClosed();
    const off = values.plan === false && at.plan === this.chosen.plan;
    const on = values.bypass === true && at.bypass === this.chosen.bypass;
    const answer = notMade(values, off, on);
    if (!off && !on) return answer;
    if (on && this.host.planOpen()) throw new BypassWaitsForPlan();
    // Bypass on where the folder's own plan runs and none was chosen: it waits for the approval.
    if (on && values.plan === undefined && this.plan === null && this.planning) {
      this.write(true, this.bypassChoice);
    }
    if (on && !off && this.wanted) {
      this.write(this.plan, true);
      this.host.chose({ bypass: true });
      return answer;
    }
    const target = this.target(off ? false : this.wanted, on ? true : this.choice);
    // A call that failed because the session closed under it says so, and not what it failed
    // with; one a stop ended answers the stop.
    const answered = await this.send(client, target).catch((error: unknown) => {
      if (this.host.closedFlag()) throw new SessionClosed();
      signal?.throwIfAborted();
      throw error;
    });
    if (this.host.closedFlag()) throw new SessionClosed();
    const live = this.host.client() === client;
    if (live) this.moveTo(answered);
    if (signal?.aborted) {
      await this.reconcile(this.runs !== this.target());
      signal.throwIfAborted();
    }
    const planOff = off && at.plan === this.chosen.plan;
    const bypassOn = on && at.bypass === this.chosen.bypass;
    // `send` falls back from auto to the default mode: that is the target taken.
    const { auto, default: fallback } = this.place.deps.agent.capabilities.permissionModes;
    if (answered === target || (target === auto && answered === fallback)) {
      if (planOff || bypassOn) {
        this.write(planOff ? false : this.plan, bypassOn ? true : this.choice);
      }
    } else if (bypassOn) {
      // Saved, not in force (#195); a plan the agent did not leave as asked stays asked.
      this.write(this.plan, true);
    }
    if (owners && planOff) this.host.chose({ plan: false });
    if (owners && bypassOn) this.host.chose({ bypass: true });
    if (planOff === off && bypassOn === on) return answer;
    await this.reconcile(this.runs !== this.target());
    return notMade(values, planOff, bypassOn);
  }

  /**
   * The mode now in force after `mode` was set on `client`, which is the default one when the
   * agent refuses to return to auto.
   */
  private async send(client: AgentSession, mode: string): Promise<string> {
    const modes = this.place.deps.agent.capabilities.permissionModes;
    this.calling = { client };
    try {
      return (await client.setPermissionMode(mode)) ?? mode;
    } catch (error) {
      if (mode !== modes.auto || this.host.closedFlag() || this.host.client() !== client) {
        throw error;
      }
      // Claude Code refuses auto mode to a session that does not meet its requirements (a
      // model without it, measured), and the refusal leaves bypass running: off then lands
      // on the mode the agent itself starts in when auto mode is unavailable.
      logger.warning(
        `could not return ${this.place.where} to auto mode, setting default: ${errorName(error)}`,
      );
      return (await client.setPermissionMode(modes.default)) ?? modes.default;
    } finally {
      this.calling = null;
    }
  }

  /** The plan asked did not take: the choice of it is over, and bypass goes back. */
  private planFailed(error: unknown): void {
    this.failed = { choice: this.chosen.plan, error };
    // With no process nothing is left to leave: a folder's own plan comes back with the next.
    const ended = this.host.client() === null ? null : false;
    this.write(ended, this.before !== undefined ? this.before : this.bypassChoice);
    this.chosen.bypass += 1;
  }

  /**
   * The one write of plan and of the bypass choice beside it, in memory and in `state.json`. A
   * closed session writes nothing: the next one may hold a newer choice.
   */
  private write(plan: Plan, bypass: boolean | null): void {
    if (this.host.closedFlag()) return;
    this.plan = plan;
    this.held = this.wanted ? bypass : null;
    if (!this.wanted) this.before = undefined;
    // While plan is wanted no bypass that would run is stored: a restart, a fork and an older bot
    // read off.
    const stored = this.wanted && this.gives(bypass) ? false : bypass;
    this.place.deps.state.setBypass(this.place.channelId, this.place.threadId, stored);
  }

  private moveTo(mode: string): void {
    if (this.runs === mode) return;
    this.runs = mode;
    this.host.changed();
  }

  /** Plan is wanted: the owner asked it, or the agent or the folder entered it. */
  private get wanted(): boolean {
    return this.plan === true || this.plan === "agent";
  }

  /** The bypass choice in force: the one that waits while plan is wanted, else the stored one. */
  private get choice(): boolean | null {
    return this.wanted ? this.held : this.bypassChoice;
  }

  /** Whether `choice` leads to bypass: what was chosen, else what the agent itself started in. */
  private gives(choice: boolean | null): boolean {
    return this.bypassMode !== null && (choice ?? this.isBypassMode(this.native));
  }

  /** The mode with neither plan nor bypass: the agent's own, else the default one. */
  private get normal(): string {
    return this.native === this.planMode || this.isBypassMode(this.native)
      ? this.place.deps.agent.capabilities.permissionModes.default
      : this.native;
  }

  /** The mode the process is to be in, given what is wanted of plan and of bypass. */
  private target(wanted = this.wanted, choice = this.choice): string {
    if (wanted && this.planMode !== null) return this.planMode;
    return this.gives(choice) ? (this.bypassMode as string) : this.normal;
  }

  /** Something asked to be taken that the process still has. No prompt goes while it holds. */
  private get mustTake(): boolean {
    return (
      (this.wanted && !this.planning) || (this.choice === false && this.isBypassMode(this.runs))
    );
  }

  /** Something asked to be given that the process has not: plan left, or bypass on. */
  private get mustGive(): boolean {
    return (
      (this.plan === false && this.planning) ||
      (!this.wanted &&
        this.choice === true &&
        this.bypassMode !== null &&
        !this.isBypassMode(this.runs))
    );
  }

  /** The mode the next process is left in, once the present one is gone. */
  private next(): string {
    const choice = this.bypassChoice;
    return this.target(this.native === this.planMode && choice !== true, choice);
  }

  /** The agent's own name for plan mode; null when it has none. */
  private get planMode(): string | null {
    return this.place.deps.agent.capabilities.permissionModes.plan;
  }

  /** The agent's own name for the mode that skips permission requests; null when it has none. */
  private get bypassMode(): string | null {
    return this.place.deps.agent.capabilities.permissionModes.bypass;
  }

  private isBypassMode(mode: string): boolean {
    return this.bypassMode !== null && mode === this.bypassMode;
  }
}
