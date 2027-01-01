/**
 * What a stop that resumes keeps of a thread's work (#632), in `state.json` as the thread's
 * restart mark, and what the next start still owes of it: the mark is written as the stop cuts
 * the work, spent when a prompt reaches the agent, and given up when no prompt of it will.
 *
 * For one thread the marks hold whether the stop under way wrote its mark and whether that covers
 * what the stop cuts, the plan mode the drain ended in and the mark a resume prompt spent, and
 * they alone write these. The session and the manager tell them what happened; what the work is
 * (`restartMark`) and the plan mode are read from the session. What a mark still owes
 * (`RestartHeld`) is the manager's object: the flows fill it before the marks take it.
 */
import type { ThreadSettings } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import type { TurnEnded } from "../reply/renderer.ts";
import type { RestartMark } from "../state.ts";
import * as texts from "../texts.ts";
import type { ModeValues } from "./permission-modes.ts";
import { logger, type Place } from "./place.ts";
import type { ActiveTurn, Turn } from "./turn.ts";

/**
 * What a thread's restart mark still owes once the next start read it (#632): kept by the manager,
 * beyond a session's object, which an idle close replaces.
 */
export interface RestartHeld {
  /** The chat's, for the messages it took up again (`ChatProvider.resume`). */
  handled?: ((answer: boolean, later?: boolean) => void) | undefined;
  /** The kept `planLost` call, run if the mark goes with no prompt of it sent. */
  planLost?: ((settings: ThreadSettings | undefined) => Promise<void>) | undefined;
}

/** What the marks need back of their session. */
export interface MarksHost {
  readonly closedFlag: () => boolean;
  readonly restartMark: () => RestartMark | null;
  readonly planMark: () => RestartMark["plan"];
  readonly bypassAfterPlan: () => boolean;
  /** A mark that kept a plan was given up: what it asked goes with it. */
  readonly markGivenUp: () => void;
  readonly tellPlanLoss: () => Promise<boolean>;
  readonly knownSettings: () => ThreadSettings | undefined;
}

export class RestartMarks {
  private readonly place: Place;
  private readonly host: MarksHost;
  /**
   * Set while the mark this stop wrote for the thread may still change (`SessionManager.markCut`
   * to `keepMarks`): a turn that ends meanwhile is answered, and the mark follows.
   */
  private marked = false;
  /** Set when a mark this stop wrote covers what it cuts: the close then says the work goes on. */
  private resumes = false;
  /** The plan mode the drain ended in (`notePlan`). */
  private drainedPlan: RestartMark["plan"] = null;
  /** The mark a resume prompt spent, given back if the login fails its turn (`markSent`). */
  private spentMark: RestartMark | null = null;
  private readonly restartHeld: RestartHeld;

  constructor(place: Place, host: MarksHost, held: RestartHeld) {
    this.place = place;
    this.host = host;
    this.restartHeld = held;
  }

  /** As the drain ends: keeps the plan mode, which `tellPlanLoss` ends before the chat stops. */
  notePlan(): void {
    this.drainedPlan = this.host.planMark();
  }

  /**
   * The mark this stop writes for the thread as it stands (`SessionManager.markCut`, `keepMarks`,
   * and a turn's end between the two): null drops the one it wrote, undefined leaves what is
   * stored. A mark it wrote keeps its devices and plan while the thread still works.
   */
  cutMark(): RestartMark | null | undefined {
    if (this.host.closedFlag()) return undefined;
    const now = this.host.restartMark();
    const mine = this.marked ? this.keptMark : null;
    if (now === null) return mine === null ? undefined : null;
    if (mine === null) return { ...now, plan: this.drainedPlan ?? now.plan };
    return { ...now, origins: mine.origins, plan: mine.plan };
  }

  /** The stop wrote the thread's mark; `covers`: it covers what the stop cuts, so the close says the work goes on. */
  marksWritten(covers: boolean): void {
    this.marked = true;
    this.resumes = covers;
  }

  /** From here no turn's end changes what this stop marked. */
  marksJudged(): void {
    this.marked = false;
  }

  /** What the thread's last restart mark still holds, or null with none. */
  get keptMark(): RestartMark | null {
    return this.place.deps.state.thread(this.place.channelId, this.place.threadId)?.restart ?? null;
  }

  /** A mark this stop wrote covers what it cuts and still stands: the close says the work goes on. */
  get goesOn(): boolean {
    return this.resumes && this.keptMark !== null;
  }

  /**
   * A failed write costs only what the next start would read, so it fails neither a prompt already
   * sent nor a stop.
   */
  private keepMark(mark: RestartMark | null): void {
    try {
      this.place.deps.state.setRestartMarks([[this.place.channelId, this.place.threadId, mark]]);
    } catch (error) {
      logger.warning(
        `could not store the restart mark in ${this.place.where}: ${errorName(error)}`,
      );
    }
  }

  /** Takes what the mark owes: each is paid once. */
  private takeHeld(): RestartHeld {
    const { handled, planLost } = this.restartHeld;
    this.restartHeld.handled = undefined;
    this.restartHeld.planLost = undefined;
    return { handled, planLost };
  }

  /**
   * Gives up the work a restart cut, with no prompt of it sent (#632): the mark goes, its messages
   * are closed unanswered, and a plan mode it kept is told ended. False with no mark. A line that
   * cannot be posted is logged.
   */
  async dropMark(): Promise<boolean> {
    // A mark spent on a turn that has not ended is given up too: it is not given back.
    this.spentMark = null;
    const kept = this.keptMark;
    if (kept === null) return false;
    const { handled, planLost } = this.takeHeld();
    this.keepMark(null);
    handled?.(false);
    if (kept.plan === null) return true;
    // (sync) With the mark gone, before anything is posted: the caller's next step reads it.
    this.host.markGivenUp();
    try {
      if (planLost !== undefined) await planLost(this.host.knownSettings());
      else if (kept.plan.bypass !== null && !this.host.bypassAfterPlan()) {
        // No line was kept for a folder that starts in plan: plan stays, and the bypass went.
        await this.place.thread.tell(texts.named(texts.PLAN_STAYS_BYPASS_OFF, this.place.names), {
          settings: this.host.knownSettings(),
        });
      }
    } catch (error) {
      logger.warning(
        `could not say that plan mode ended in ${this.place.where}: ${errorName(error)}`,
      );
    }
    return true;
  }

  /**
   * The owner has said a switch: after a choice of plan the mark puts none back, and says nothing
   * of it; a choice of bypass is what waits in the plan it keeps.
   */
  markChosen({ plan, bypass }: ModeValues): void {
    const kept = this.keptMark;
    if (plan !== undefined) {
      this.drainedPlan = null;
      if (kept?.plan == null) return;
      this.restartHeld.planLost = undefined;
      this.keepMark({ ...kept, plan: null });
    } else if (bypass !== undefined) {
      const waits = { bypass: bypass ? ("owner" as const) : null };
      if (this.drainedPlan !== null) this.drainedPlan = waits;
      if (kept?.plan != null) this.keepMark({ ...kept, plan: waits });
    }
  }

  /**
   * A prompt reached the agent: a resume prompt spends the mark (any other gave it up before it
   * was sent). The resume prompt's own messages are answered when its turn ends. One the login
   * failed with nothing done is as not sent: the mark is given back and its messages stay cut.
   */
  markSent(turn: Turn): void {
    const { restart } = turn;
    if (restart === null) return;
    this.spentMark = this.keptMark;
    const { handled, planLost } = this.takeHeld();
    this.keepMark(null);
    const answer = () => {
      const mark = restart.loggedOut === true ? this.spentMark : null;
      this.spentMark = null;
      if (mark !== null) this.giveBack(mark, { handled, planLost });
      handled?.(mark === null, mark !== null);
    };
    if (turn.done.isSet) answer();
    else restart.answer = answer;
  }

  /**
   * The agent did nothing with a resume prompt but fail for the login: no call and no word of its
   * own. An expired login fails the turn and not the start, which keeps a mark (#632).
   */
  noteLoggedOut(active: ActiveTurn, result: TurnEnded): void {
    const restart = active.turn?.restart;
    if (restart && result.ending === "error" && active.authFailed && !active.acted) {
      restart.loggedOut = true;
    }
  }

  /**
   * Puts a spent mark back as a mark an earlier stop left: the stop under way does not judge it.
   * Its plan mode is the one the session has now, or had as the drain ended, since the owner may
   * have set another during the turn.
   */
  private giveBack(spent: RestartMark, { handled, planLost }: RestartHeld): void {
    const plan = spent.plan === null ? null : (this.host.planMark() ?? this.drainedPlan);
    this.marked = false;
    // Its messages still wait: given up later in this run, the chat is told then.
    this.restartHeld.handled = handled;
    if (plan !== null) this.restartHeld.planLost = planLost;
    this.keepMark({ ...spent, plan });
  }

  /**
   * A turn ended while the chat still sends, on a thread this stop marked (#632): it was answered,
   * so the mark keeps the background work alone, with no prompt, or goes (`cutMark`). A plan whose
   * mark goes is told now, while the chat sends.
   */
  async judgeMark(): Promise<void> {
    if (!this.marked || this.host.closedFlag()) return;
    const kept = this.keptMark;
    if (kept === null) return;
    const mark = this.cutMark() ?? null;
    this.keepMark(mark);
    if (mark === null && kept.plan !== null) await this.host.tellPlanLoss();
  }
}
