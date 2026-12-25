/**
 * The permission modes of one session, bypass and plan, and who may change them:
 * - the mode the agent runs in: what the connect left it in, then what the agent reports;
 * - the mode the agent itself started in, and whether the live client runs in bypass;
 * - the bypass that waits for a plan's approval, and the window right after an approval;
 * - the mode a call to the agent under way is setting;
 * - the line owed to the thread on a plan that ended with its process.
 *
 * The owner's bypass switch is in `state.json`, which the part reads and writes.
 *
 * The words `/plan` and `/bypass-permissions`, the plan a thread's start asks for and the answer to
 * a plan's request change them here. A word takes the session's setup lock and connects; the start
 * holds that lock already, and connects first.
 */
import type { AgentSession, PermissionMode } from "../../agent/seam.ts";
import type { ThreadSettings } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import type { Decision } from "../requests.ts";
import type { RestartMark } from "../state.ts";
import * as texts from "../texts.ts";
import {
  BypassUnavailable,
  BypassWaitsForPlan,
  PlanJustApproved,
  PlanNotSet,
  PlanUnavailable,
  SessionClosed,
} from "./errors.ts";
import { logger, type Place } from "./place.ts";
import { cancellable } from "./tasks.ts";

/** What the modes need back of their session. */
export interface ModesHost {
  readonly client: () => AgentSession | null;
  readonly closedFlag: () => boolean;
  readonly ensureConnected: () => Promise<AgentSession>;
  /**
   * The connect lock, which a drop of the client under way holds until its reader has stopped:
   * taken, it is let go with what this answers.
   */
  readonly dropSettled: () => Promise<() => void>;
  /**
   * The setup lock, which a thread's start holds: a word waits for a start under way on it, and
   * lets it go with what this answers.
   */
  readonly lockSetup: () => Promise<() => void>;
  /** No first prompt was sent and no start applied: a word switches nothing then. */
  readonly beforeStart: () => boolean;
  /** The restart mark that still stands: its plan mode comes back, so no line says it ended. */
  readonly keptMark: () => RestartMark | null;
  /** The owner left or changed plan mode: the restart mark keeps it no more. */
  readonly unmarkPlan: () => void;
  /** A card to approve a plan is open. */
  readonly planOpen: () => boolean;
  readonly knownSettings: (ran?: string | null) => ThreadSettings | undefined;
  readonly lastRan: () => string | null;
}

export class PermissionModes {
  private readonly place: Place;
  private readonly host: ModesHost;
  /**
   * Plan mode ended with a client and the thread has not been told yet (`announcePlanLost`);
   * `bypassPending` when bypass waited for the plan's approval then. `planStays` where plan did not
   * end (a folder whose own settings start in plan) and only the waiting bypass went.
   */
  private planLineDue: { readonly bypassPending: boolean; readonly planStays?: true } | null = null;
  /**
   * Set only while the session plans with bypass waiting for the approval (PB), or while that
   * plan is being applied: `choice` is what the stored switch goes back to at the approval, `true`
   * for the owner's word, null where the bypass was the folder's own. The stored switch reads off
   * meanwhile, so that a fork, a restart and an older bot never run bypass before the approval.
   * Dropped by every report of a mode other than plan and by every loss of the client
   * (`takePlanLoss`). Bypass is never set on the agent while it is set, but by `/plan off`.
   */
  private afterPlan: { readonly choice: true | null } | undefined;
  /**
   * From the moment an approval of the plan is read in plan until the agent says the mode it set,
   * the turn ends or the client goes: a `/plan` or `/bypass-permissions` word landing in between would race
   * the mode the answer sets, so it is refused (`PlanJustApproved`).
   */
  private planApproving = false;
  /**
   * The mode a `setPermissionMode` under way is setting, null with none (the setup lock runs one at
   * a time). The agent takes that call before an answer sent after it, so an approval of the plan
   * read meanwhile goes by it, not by the mode the session still shows.
   */
  private modeSetting: string | null = null;
  // Whether the live client runs in the bypass mode (the switch, or the folder's own settings
  // starting it so). `applyChoice` compares the owner's choice with this, not with what was stored,
  // which a restart or a `/bypass-permissions on` can have moved.
  private clientBypass = false;
  /** The mode the agent says it started in, its default one where it says none. */
  private modeStarted: string;
  // The permission mode the client runs in now, for `/status`: what the connect left it in,
  // then whatever the agent reports (`reported`).
  private modeNow: string;

  constructor(place: Place, host: ModesHost) {
    this.place = place;
    this.host = host;
    this.modeStarted = place.deps.agent.capabilities.permissionModes.default;
    this.modeNow = this.modeStarted;
  }

  /** The mode the agent itself started in. */
  get nativeMode(): string {
    return this.modeStarted;
  }

  /** The mode the session runs in now. */
  get mode(): string {
    return this.modeNow;
  }

  /**
   * What a new client is left in, given the mode the agent says it started in (`reported`) and
   * the thread's switch: `wanted`, and where the switch asks for a mode, `set`, the call that sets
   * it on the client, whose answer stands for `wanted` where it names one. The call is handed back
   * as it is, so that the connect waits for it and for nothing else.
   */
  offered(
    client: AgentSession,
    reported: PermissionMode | null,
    signal?: AbortSignal,
  ): { readonly wanted: string; readonly set: Promise<PermissionMode | undefined> | null } {
    const modes = this.place.deps.agent.capabilities.permissionModes;
    this.modeStarted = reported || modes.default;
    // Read once: the thread's start writing the switch meanwhile must not make the client's
    // mode and what is recorded for it disagree.
    const choice = this.bypassChoice;
    // An explicit off outlives a rebuild: the folder's own bypass would return. An agent
    // that reports no mode (a release can drop the field) may have started in it.
    if (choice === null || (!choice && !this.startsInBypass && reported)) {
      return { wanted: this.modeStarted, set: null };
    }
    if (!choice && !reported) {
      logger.warning(
        `the agent reported no permission mode for ${this.place.where}, setting ${modes.default}`,
      );
    }
    const wanted = this.modeFor(choice);
    return { wanted, set: cancellable(client.setPermissionMode(wanted), signal) };
  }

  /**
   * (sync) The session's client runs in `mode`, as a connect or a mode call left it, which also
   * says whether it runs in bypass.
   */
  connected(mode: string): void {
    this.clientBypass = this.isBypassMode(mode);
    this.modeNow = mode;
  }

  /**
   * The agent said the mode it runs in: the mode shown follows what it says (Claude Code reports
   * it after a change, measured after each `set_permission_mode`).
   */
  reported(mode: PermissionMode): void {
    if (this.isPlanMode(mode)) {
      // The agent went into plan by itself (a model's own call) from bypass: bypass waits for
      // the approval. The report that follows `/plan on` finds `afterPlan` already set. Only
      // the switch's bypass waits: one a late report shows after `/bypass-permissions off` does not.
      if (this.bypassToPend) this.pendBypass();
      this.modeNow = mode;
      return;
    }
    // A report never stores the switch on or sends a mode, since it may be one read late while
    // the agent plans. Out of plan by a way not pardner's (the owner's own rule or hook, a
    // mode the agent did not take), a bypass that waited goes and the mode reported stays.
    this.afterPlan = undefined;
    this.planApproving = false;
    this.modeNow = mode;
  }

  /** A turn ended: the window after an approval closes, whether or not the agent said the mode. */
  turnEnded(): void {
    this.planApproving = false;
  }

  /**
   * Set `wanted` on `client`; the mode now in force, which is the default one when the agent
   * refuses to return to auto. Throws `SessionClosed` when a close took the client mid-call.
   */
  private async applyMode(client: AgentSession, wanted: string): Promise<string> {
    const modes = this.place.deps.agent.capabilities.permissionModes;
    let mode = wanted;
    try {
      try {
        this.modeSetting = mode;
        mode = (await client.setPermissionMode(mode)) ?? mode;
      } catch (error) {
        if (mode !== modes.auto || this.host.closedFlag()) throw error;
        // Claude Code refuses auto mode to a session that does not meet its requirements (a
        // model without it, measured), and the refusal leaves bypass running: off then lands
        // on the mode the agent itself starts in when auto mode is unavailable.
        logger.warning(
          `could not return ${this.place.where} to auto mode, setting default: ${errorName(error)}`,
        );
        mode = modes.default;
        this.modeSetting = mode;
        mode = (await client.setPermissionMode(mode)) ?? mode;
      }
    } catch (error) {
      if (this.host.closedFlag()) throw new SessionClosed(); // the close disconnected the client under the call
      throw error;
    } finally {
      this.modeSetting = null;
    }
    return mode;
  }

  async setBypass(on: boolean): Promise<void> {
    const client = await this.host.ensureConnected();
    const mode = await this.applyMode(client, this.modeFor(on));
    this.connected(mode);
    // The session closed while the mode was being set: the thread this would write to may
    // already be gone, so the switch is never recorded after the fact.
    if (this.host.closedFlag()) throw new SessionClosed();
    this.place.deps.state.setBypass(this.place.channelId, this.place.threadId, on);
  }

  /**
   * `/plan` (`on`) or `/plan off`: true once switched; false, changing nothing, before the thread's
   * start, which the word waits for on the setup lock. On from bypass in force keeps bypass for
   * after the approval (PB), the switch stored off first; one that does not take puts the switch
   * back. Off returns to the mode the thread would otherwise have: bypass when it waited for the
   * approval (the owner's word stores it) or, outside plan, when it is on. `PlanUnavailable` with
   * an agent that has no plan mode, `PlanJustApproved` right after an approval.
   */
  async switchPlan(on: boolean): Promise<boolean> {
    const plan = this.planMode;
    // Before anything is sent: the agent has no plan mode to go into or leave.
    if (plan === null) throw new PlanUnavailable();
    const release = await this.host.lockSetup();
    try {
      if (this.host.beforeStart()) return false;
      const client = await this.host.ensureConnected();
      if (this.planApproving) throw new PlanJustApproved();
      // (sync) From here to the call: the switch reads off before the agent can plan.
      let undo: (() => void) | null = null;
      let wanted: string;
      if (on) {
        if (this.bypassToPend) undo = this.pendBypass();
        wanted = plan;
      } else {
        wanted = this.modeAfterPlan();
        const pending = this.afterPlan;
        if (pending !== undefined) {
          this.afterPlan = undefined;
          this.place.deps.state.setBypass(
            this.place.channelId,
            this.place.threadId,
            pending.choice,
          );
          undo = () => {
            this.afterPlan = pending;
            this.place.deps.state.setBypass(this.place.channelId, this.place.threadId, false);
          };
        }
      }
      let mode: string;
      try {
        mode = await this.applyMode(client, wanted);
      } catch (error) {
        // Off puts the wait back only while the session still plans on the same client.
        if (on || this.plansOn(client)) undo?.();
        throw error;
      }
      if (this.host.closedFlag()) {
        if (on) undo?.();
        throw new SessionClosed();
      }
      if (this.host.client() !== client) {
        // An answer of a client dropped meanwhile says nothing of the next one. The drop decides
        // the mode, and may still be waiting for its reader.
        (await this.host.dropSettled())();
        if (on) undo?.();
        if (this.host.closedFlag()) throw new SessionClosed();
        if (on) throw new PlanNotSet();
        if (this.planning) throw new SessionClosed();
        this.host.unmarkPlan();
        return true;
      }
      this.modeNow = mode;
      if (on && mode !== plan) undo?.();
      if (!on) this.host.unmarkPlan();
      return true;
    } finally {
      release();
    }
  }

  /**
   * `/bypass-permissions on` or `off`: switch and store it, true; or false, changing nothing,
   * before the thread's start. A start under way is waited for on the setup lock, so the word,
   * typed after the first prompt, is what holds; one that failed has undone itself by then, and
   * the word is refused. While the session plans nothing is sent: the word says what follows the
   * plan's approval. `BypassUnavailable` with an agent that has no bypass, `PlanJustApproved` right
   * after an approval and, for `on`, `BypassWaitsForPlan` while a plan's card is open.
   */
  async switchBypass(on: boolean): Promise<boolean> {
    // Before anything is stored or sent: there is no mode to switch to, or to come back from.
    if (this.bypassMode === null) throw new BypassUnavailable();
    const release = await this.host.lockSetup();
    try {
      if (this.host.beforeStart()) return false;
      await this.host.ensureConnected();
      if (this.planApproving) throw new PlanJustApproved();
      // A card for the plan would say less than approving it then does.
      if (on && this.host.planOpen()) throw new BypassWaitsForPlan();
      if (this.planning) {
        // (sync) Bypass never runs while the session plans: the word says what follows the
        // approval, nothing is sent, and the switch reads off until then.
        // The owner's word, also over a folder's own bypass that waits.
        if (on) this.afterPlan = { choice: true };
        else this.afterPlan = undefined;
        this.place.deps.state.setBypass(this.place.channelId, this.place.threadId, false);
        this.host.unmarkPlan();
        return true;
      }
      await this.setBypass(on);
      this.host.unmarkPlan();
      return true;
    } finally {
      release();
    }
  }

  /**
   * The plan a thread's start asks of `client`, before its first prompt; `owners` for a channel's
   * plan with bypass after it. The owner's bypass then waits for the approval, the switch stored
   * off, from before plan is asked; a folder whose own settings start in bypass has that bypass
   * wait, as after `/plan on`. An answer that is not plan puts either back, as a failure does, and
   * with `owners` the start fails closed (`planNotSetAtStart`).
   *
   * The wait is stored and the agent asked on return. `set` is the call as it is, so that the start
   * waits for it and for nothing else; `planned` takes the mode it answered and hands back what is
   * left to wait for, null when nothing is; `undo` puts back what waits for a plan that was not
   * set, when the call or what is left fails. Null, with nothing asked, for an agent with no plan mode.
   */
  startPlan(
    client: AgentSession,
    owners: boolean,
  ): {
    readonly set: Promise<string>;
    readonly planned: (mode: string) => Promise<void> | null;
    readonly undo: () => void;
  } | null {
    const plan = this.planMode;
    if (plan === null) return null;
    // Puts back a folder's bypass held for a plan the start did not set.
    let unpend: (() => void) | null = null;
    if (owners) unpend = this.pendBypass(true);
    else if (this.bypassToPend) unpend = this.pendBypass();
    const undo = () => unpend?.();
    return {
      set: this.applyMode(client, plan),
      planned: (mode) => {
        // As in `switchPlan`: the answer of a client dropped meanwhile is not taken.
        this.refuseGone(client);
        this.modeNow = mode;
        if (this.isPlanMode(mode)) return null;
        undo();
        return owners ? this.planNotSetAtStart(client) : null;
      },
      undo,
    };
  }

  /**
   * A channel's plan with bypass after it whose plan the agent did not take: fails closed before
   * the first prompt. The switch is stored explicit off and a bypass in force (a folder that starts
   * in bypass) is left for the normal mode, so the first prompt never runs in bypass; one the
   * agent keeps fails the start. Then the thread is told.
   */
  private async planNotSetAtStart(client: AgentSession): Promise<void> {
    this.place.deps.state.setBypass(this.place.channelId, this.place.threadId, false);
    if (this.isBypassMode(this.modeNow)) {
      const mode = await this.applyMode(client, this.modeFor(false));
      this.refuseGone(client);
      this.connected(mode);
      if (this.clientBypass) throw new PlanNotSet();
    }
    await this.place.thread.tell(texts.named(texts.PLAN_START_NOT_SET, this.place.names), {
      settings: this.host.knownSettings(),
    });
  }

  /** `SessionClosed` once a close came or `client` is no longer the session's. */
  private refuseGone(client: AgentSession): void {
    if (this.host.closedFlag() || this.host.client() !== client) throw new SessionClosed();
  }

  /** The agent's own name for plan mode; null when it has none. */
  private get planMode(): string | null {
    return this.place.deps.agent.capabilities.permissionModes.plan;
  }

  private isPlanMode(mode: string): boolean {
    return mode === this.planMode;
  }

  /** The agent's own name for the mode that skips permission requests; null when it has none. */
  private get bypassMode(): string | null {
    return this.place.deps.agent.capabilities.permissionModes.bypass;
  }

  /**
   * The owner's last word on bypass in this thread, as state.json holds it: true on, false off,
   * null never chosen. An idle close and a restart of the daemon, whatever its cause, keep it,
   * and a connect gives the next agent process the mode back (`offered`) through
   * `AgentSession.setPermissionMode`: on sets the bypass mode, an explicit off in a folder whose
   * own settings start in bypass sets the default one (so the folder's bypass does not return
   * silently), never chosen leaves the agent's own mode. Bypass is the product's word for the mode the
   * agent declares as `permissionModes.bypass`; an agent may not restore it on resume (Claude
   * Code does not: "Resume and bypass" in `docs/architecture/measured.md`, and the section
   * "Bypass" of `docs/architecture/turns.md`).
   * Bypass and the effort level belong to the thread, not to the agent's session id, so a
   * session `/resume` opens starts with both unset.
   */
  get bypassChoice(): boolean | null {
    return this.place.deps.state.thread(this.place.channelId, this.place.threadId)?.bypass ?? null;
  }

  /** Whether the agent itself started in bypass, as it reported it (`nativeMode`). */
  private get startsInBypass(): boolean {
    return this.isBypassMode(this.modeStarted);
  }

  /**
   * Whether a client runs in bypass given `choice`: what the owner chose, else what the agent
   * itself started in (`startsInBypass`).
   */
  private bypassRuns(choice: boolean | null): boolean {
    return choice ?? this.startsInBypass;
  }

  /**
   * Whether this thread runs in bypass: the one answer the turn-end message's ⚡, `/status`, the channel
   * list read.
   */
  get bypass(): boolean {
    return this.bypassRuns(this.bypassChoice);
  }

  /**
   * Whether bypass is in force: with a live client, whether the mode the agent runs in is the
   * bypass one, which an answer to `setPermissionMode` can make differ from the owner's choice
   * (`bypass`); with none, the stored choice. What `/status` and the turn-end message show.
   */
  get bypassInForce(): boolean {
    return this.host.client() === null ? this.bypass : this.isBypassMode(this.modeNow);
  }

  /** The mode `/status` shows: the client's, or with none the bypass one where the next would run in it. */
  get shownMode(): string {
    return this.host.client() === null && this.bypassOutsidePlan
      ? (this.bypassMode ?? this.modeNow)
      : this.modeNow;
  }

  /** Whether the live client runs in the bypass mode, as it was last set. */
  get clientRunsBypass(): boolean {
    return this.clientBypass;
  }

  private isBypassMode(mode: string): boolean {
    return this.bypassMode !== null && mode === this.bypassMode;
  }

  /**
   * The permission mode that means `on`; off is the native mode, or the default one when the
   * process itself started in bypass.
   */
  private modeFor(on: boolean): string {
    const modes = this.place.deps.agent.capabilities.permissionModes;
    if (on) {
      if (modes.bypass === null) throw new BypassUnavailable();
      return modes.bypass;
    }
    return this.startsInBypass ? modes.default : this.modeStarted;
  }

  /**
   * Whether the session runs in the agent's plan mode, as the agent last reported it. Session
   * only: a reconnect starts in the thread's normal mode (`offered`) and nothing is
   * stored.
   */
  get planning(): boolean {
    return this.isPlanMode(this.modeNow);
  }

  /** Whether `client` is still the session's and the agent plans on it. */
  plansOn(client: AgentSession): boolean {
    return this.host.client() === client && this.planning;
  }

  /**
   * The mode a session is left in once its client is gone: what `offered` leaves a new client
   * in, given the thread's switch and the mode the agent itself starts in.
   */
  private modeAfterLoss(): string {
    const choice = this.bypassChoice;
    // A switch on with an agent that has no bypass sets nothing.
    if (choice === null || (choice && this.bypassMode === null)) return this.modeStarted;
    return this.modeFor(choice);
  }

  /**
   * Whether the session is in a plan mode that ends with its client. A folder whose own settings
   * start the agent in plan loses nothing, unless the thread's bypass is on.
   */
  get planLost(): boolean {
    return this.planning && !this.isPlanMode(this.modeAfterLoss());
  }

  /**
   * (sync) The client is going or gone: a plan mode that ends with it is over, and the session's
   * mode becomes the next client's before anything is posted, so that no line says plan. With
   * `tell` the thread is owed a line, which `announcePlanLost` posts.
   */
  takePlanLoss(tell = true): void {
    // A marked thread's plan comes back with its resume prompt (#632): until then neither a stop,
    // a close nor a lost process says it ended.
    const owed = tell && (this.host.keptMark()?.plan ?? null) === null;
    // A bypass waiting for the approval goes with the client however it went, also where plan
    // itself stays (a folder that starts in plan): the switch already reads off.
    const bypassPending = this.bypassAfterPlan;
    this.afterPlan = undefined;
    this.planApproving = false;
    if (!this.planLost) {
      // Plan stays with the folder's own settings: only the bypass that waited for it went.
      if (owed && bypassPending && this.planning) {
        this.planLineDue = { bypassPending, planStays: true };
      }
      return;
    }
    this.modeNow = this.modeAfterLoss();
    if (owed) this.planLineDue = { bypassPending };
  }

  /**
   * Posts the line `takePlanLoss` owes, unless plan is on again by now (or, where plan stayed, was
   * left or has bypass waiting again); true when it was posted.
   */
  async announcePlanLost(): Promise<boolean> {
    const due = this.planLineDue;
    if (due === null) return false;
    this.planLineDue = null;
    if (due.planStays === true) {
      if (!this.planning || this.bypassAfterPlan) return false;
    } else if (this.planning) return false;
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
    this.takePlanLoss();
    return this.announcePlanLost();
  }

  /**
   * The mode the plan's approval or `/plan off` leads to: bypass when it waits for the approval
   * (PB) or, outside plan, when the thread's is on; else the mode the agent started in, and the
   * default one when that was plan itself (the owner's settings start the folder in plan: setting
   * it again would leave plan mode running). In P it is never bypass.
   */
  private modeAfterPlan(): string {
    const mode = this.modeFor(this.bypassSwitch);
    return this.isPlanMode(mode)
      ? this.place.deps.agent.capabilities.permissionModes.default
      : mode;
  }

  /**
   * (sync) The owner's decision on a plan's request, with the mode an approved plan goes on in:
   * every allow of the plan names it, so that none relies on the agent's own return to the mode
   * from before plan. In plan, bypass in PB and the normal mode in P (`modeAfterPlan`, never plan); once
   * plan was left (`/plan off` while the card waited), the mode in force; while a word's mode call
   * is under way, the mode it sets stands for both (`modeSetting`). An approval read in plan
   * also stores the switch's choice, drops `afterPlan` and opens `planApproving`, all before the
   * agent has the answer.
   */
  planAnswer(decision: Decision): Decision {
    if (this.planMode === null) return decision;
    if (!("allow" in decision) || !decision.allow) return decision;
    // A word's mode call under way reaches the agent first: the answer goes by what it sets.
    const setting = this.modeSetting;
    const planning = setting === null ? this.planning : this.isPlanMode(setting);
    if (!planning) return { ...decision, mode: this.notBypassAgainst(setting ?? this.modeNow) };
    const mode = this.modeAfterPlan();
    const pending = this.afterPlan;
    if (pending !== undefined) {
      this.place.deps.state.setBypass(this.place.channelId, this.place.threadId, pending.choice);
    }
    this.afterPlan = undefined;
    this.planApproving = true;
    return { ...decision, mode: this.notBypassAgainst(mode) };
  }

  /**
   * `mode`, unless it is bypass the stored switch does not give: then the mode the plan leads to.
   * A mode a late report left in force never reaches the agent as an approval's.
   */
  private notBypassAgainst(mode: string): string {
    return this.isBypassMode(mode) && !this.bypass ? this.modeAfterPlan() : mode;
  }

  /** Bypass waits for the plan's approval (PB), as `afterPlan` says. */
  get bypassAfterPlan(): boolean {
    return this.afterPlan !== undefined;
  }

  /**
   * The bypass switch as the thread's settings show it and as a plan's end takes it: with plan,
   * true where bypass follows the approval (the stored switch reads off meanwhile); outside plan,
   * whether the thread's is on.
   */
  get bypassSwitch(): boolean {
    return this.bypassAfterPlan || this.bypassOutsidePlan;
  }

  /** The thread's bypass where no plan holds it back. */
  private get bypassOutsidePlan(): boolean {
    return !this.planning && this.bypass;
  }

  /** Bypass in force that the switch gives and that does not wait yet: what waits once plan begins. */
  private get bypassToPend(): boolean {
    return !this.bypassAfterPlan && this.isBypassMode(this.modeNow) && this.bypass;
  }

  /**
   * (sync) Bypass in force goes to wait for the plan's approval: the switch's choice (true, or
   * null for a folder's own bypass) is kept in `afterPlan` and the switch stored off; with
   * `owners`, the choice is the owner's word whatever is in force (a channel's default of plan with
   * bypass after it). Returns what puts both back as they were.
   */
  private pendBypass(owners = false): () => void {
    const before = this.bypassChoice;
    this.afterPlan = { choice: owners || before === true ? true : null };
    this.place.deps.state.setBypass(this.place.channelId, this.place.threadId, false);
    return () => {
      this.afterPlan = undefined;
      this.place.deps.state.setBypass(this.place.channelId, this.place.threadId, before);
      // A loss of the client meanwhile is told with the switch as it is again: where plan stayed,
      // nothing is left to tell.
      const due = this.planLineDue;
      if (due !== null) this.planLineDue = due.planStays === true ? null : { bypassPending: false };
    };
  }

  /** The plan mode a restart mark keeps, with the bypass that waits; null outside plan. */
  get planMark(): RestartMark["plan"] {
    if (!this.planning) return null;
    const waits = this.afterPlan;
    return { bypass: waits === undefined ? null : waits.choice === true ? "owner" : "folder" };
  }

  /**
   * (sync) The bypass that waited when `planMark` was read waits again, once plan is back; false,
   * changing nothing, when none waited or plan is not on.
   */
  pendAgain(mark: NonNullable<RestartMark["plan"]>): boolean {
    if (mark.bypass === null || !this.planning) return false;
    this.pendBypass(mark.bypass === "owner");
    return true;
  }
}
