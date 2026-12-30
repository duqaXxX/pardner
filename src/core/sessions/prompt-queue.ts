/**
 * One prompt's life, from the queue to the turn that answers it, and where it can be:
 * - queued;
 * - taken: out of the queue, in the worker's hands and not sent;
 * - caught by a `/stop`: the taken one and those queued behind it, until the worker's next check;
 * - sent to the agent, its turn not begun;
 * - sent and in doubt: maybe cut with the turn a `/stop` cut at its start.
 *
 * A prompt is never taken and sent at once. The queue alone writes where each one is: the session
 * tells it what happened and asks it what is where.
 */
import { Queue } from "./tasks.ts";
import type { Turn } from "./turn.ts";

export class PromptQueue {
  private readonly queue = new Queue<Turn>();
  /** Out of the queue, not sent yet. */
  private taken: Turn | null = null;
  /**
   * The turn `taken` held when `stop()` ran: the worker drops it instead of sending it. One
   * reference, so a turn taken after the stop is not affected.
   */
  private stopTaken: Turn | null = null;
  /**
   * Turns a stop took out of the queue while the worker held a taken one: the worker names them
   * in the same note as the taken turn (`endStopped`), in the order sent.
   */
  private stopQueued: Turn[] = [];
  private sentTurns: Turn[] = [];
  /**
   * With an agent that says its state: the prompts in `sent` when a `/stop` took the gap branch.
   * Only these can have been cut with the turn; one written after the stop never is (#252).
   */
  private gapSent: Turn[] = [];
  /**
   * With an agent that says its state: the prompts of `gapSent` a cut at start may have taken, and
   * the work count at the cut. The agent's next `idle` drops those still in `sent` (#252).
   */
  private cutWait: { left: Turn[]; workAtCut: number } | null = null;

  /** A prompt just submitted waits behind the others. */
  put(turn: Turn): void {
    this.queue.putNowait(turn);
  }

  /**
   * The next prompt, once there is one. The queue's own promise, never `async`: a step more would
   * leave a prompt out of the queue and in no hands, where a `/stop` finds nothing to drop.
   */
  next(signal: AbortSignal): Promise<Turn> {
    return this.queue.get(signal);
  }

  /** `turn`, out of the queue, is in the worker's hands. */
  took(turn: Turn): void {
    this.taken = turn;
  }

  /** A `/stop` caught `turn` in the worker's hands: it is not to be sent. */
  stopped(turn: Turn): boolean {
    return turn === this.stopTaken;
  }

  /** The turn the worker holds and has not sent, no longer held: none waits for a stop of it. */
  letGo(): Turn | null {
    const taken = this.taken;
    this.taken = null;
    this.stopTaken = null;
    return taken;
  }

  /**
   * What came before the send failed: the worker holds no prompt. A stop's mark stays, which the
   * worker asks next (`stopped`).
   */
  leave(): void {
    this.taken = null;
  }

  /**
   * (sync) A `/stop`: the queued prompts leave the queue, and the one in hand, if any, is caught
   * with them, for the worker to end (`takeCaught`). With none in hand they are the caller's to
   * drop. With `matches`, a removal's (#771), only the turns it accepts.
   */
  catchUnsent(matches?: (turn: Turn) => boolean): {
    readonly caught: Turn | null;
    readonly queued: readonly Turn[];
  } {
    const queued = matches === undefined ? this.takeQueued() : this.queue.takeWhere(matches);
    const caught = this.taken !== null && (matches?.(this.taken) ?? true) ? this.taken : null;
    if (caught !== null) {
      // One note, naming the taken turn first: the worker posts it when it ends that turn.
      this.stopTaken = caught;
      this.stopQueued.push(...queued);
    }
    return { caught, queued };
  }

  /** The turns a stop caught behind the one in hand, for the caller to end; none is left. */
  takeCaught(): Turn[] {
    const turns = this.stopQueued;
    this.stopQueued = [];
    return turns;
  }

  /** Every turn waiting to be taken, a stop's included, in the order sent; the queue is left empty. */
  takeQueued(): Turn[] {
    return [...this.drain()];
  }

  /**
   * `takeQueued` one turn at a time, for a caller that waits between them: a stop's leave at once,
   * and a turn queued meanwhile comes at its place.
   */
  *drain(): Generator<Turn, void> {
    yield* this.takeCaught();
    while (!this.queue.empty) yield this.queue.getNowait();
  }

  /** Every turn not sent yet, the one the worker holds first; none is left held or queued. */
  takeUnsent(): Turn[] {
    const taken = this.letGo();
    const unsent = taken === null ? [] : [taken];
    unsent.push(...this.takeQueued());
    return unsent;
  }

  /**
   * (sync) Right before the agent is sent `turn`: it is sent, none is in hand and no stop's mark
   * stands.
   */
  sending(turn: Turn): void {
    this.sentTurns.push(turn);
    this.letGo();
  }

  /** `turn` leaves `sent`, found by identity: it ran, or nobody waits on it any more. */
  unsend(turn: Turn): void {
    const at = this.sentTurns.indexOf(turn);
    if (at !== -1) this.sentTurns.splice(at, 1);
  }

  /** `turn`, whose reply went to another turn, is sent and first again. */
  putBack(turn: Turn): void {
    this.sentTurns.unshift(turn);
  }

  /** The agent's process is gone: no prompt is sent to it any more. */
  forget(): void {
    this.sentTurns = [];
    this.gapSent = [];
    this.cutWait = null;
  }

  /**
   * A `/stop` that found prompts sent and no turn, with an agent that says its state: what it was
   * sent before the interrupt can be cut with the turn.
   */
  markGap(): void {
    this.gapSent.push(...this.sentTurns.filter((turn) => !this.gapSent.includes(turn)));
  }

  /**
   * A cut at start, with an agent that says its state: those of `waiting` that a stop marked
   * (`markGap`) are in doubt until the agent's next `idle` (`endDoubt`). `workStarts`: the
   * session's count of the work that started, as of the cut.
   */
  doubt(waiting: readonly Turn[], workStarts: number): void {
    // A cut settles the record: what left `sent` (taken, dropped) is no longer owed.
    this.gapSent = this.gapSent.filter((turn) => this.sentTurns.includes(turn));
    const left = waiting.filter((turn) => this.gapSent.includes(turn));
    if (left.length === 0) return;
    this.suspect(left);
    // A second cut before the idle adds its prompts and keeps the first work count.
    this.cutWait = {
      left: [...(this.cutWait?.left ?? []), ...left.filter((t) => !this.cutWait?.left.includes(t))],
      workAtCut: this.cutWait?.workAtCut ?? workStarts,
    };
  }

  /**
   * The wait a cut opened ends: the prompts of it still in doubt, and the work count at the cut.
   * Null with no wait.
   */
  endDoubt(): { left: Turn[]; workAtCut: number } | null {
    const wait = this.cutWait;
    if (wait === null) return null;
    this.cutWait = null;
    // Only what this wait covered: a later stop's record stays for its own cut.
    this.gapSent = this.gapSent.filter((turn) => !wait.left.includes(turn));
    return { left: this.stillInDoubt(wait.left), workAtCut: wait.workAtCut };
  }

  /** `turns` may have been taken by a turn cut at its start: each is in doubt until a replay names it. */
  suspect(turns: readonly Turn[]): void {
    for (const turn of turns) turn.inDoubt = true;
  }

  /** The agent named `turn` in a replay, which is proof it runs. */
  replayed(turn: Turn): void {
    turn.inDoubt = false;
  }

  /** Those of `turns` that no replay named and nobody dropped. */
  stillInDoubt(turns: readonly Turn[]): Turn[] {
    return turns.filter((turn) => this.sentTurns.includes(turn) && turn.inDoubt);
  }

  /** The prompts sent to the agent whose turn has not begun, in the order sent. */
  get sent(): readonly Turn[] {
    return this.sentTurns;
  }

  /** The turns sent whose end is still awaited: one with `done` set is gone, whatever `sent` holds. */
  get pending(): Turn[] {
    return this.sentTurns.filter((turn) => !turn.done.isSet);
  }

  /**
   * The prompts in `sent` the agent will run. One a cut at start may have taken (`Turn.inDoubt`)
   * is left out from the cut's end until its replay claims it or the wait drops it: it stays in
   * `sent`, and in `ThreadSession.promptOwed` for the status, but no reader that asks whether a
   * prompt of the owner's runs next counts it.
   */
  owed(): Turn[] {
    return this.sentTurns.filter((turn) => !turn.inDoubt);
  }

  /** A prompt of the owner's that was sent is still owed its turn (`owed`). */
  get anyOwed(): boolean {
    return this.owed().length > 0;
  }

  /** The prompts not sent yet: a stop's, then the one in hand, then the queued ones. */
  get unsentTurns(): readonly Turn[] {
    const taken = this.taken === null ? [] : [this.taken];
    return [...this.stopQueued, ...taken, ...this.queue.waiting];
  }

  /** The worker holds a prompt it has not sent. */
  get holding(): boolean {
    return this.taken !== null;
  }

  /**
   * A prompt is in hand, a stop's included until the worker lets it go, or queued; those a stop
   * caught behind it are not counted.
   */
  get toSend(): boolean {
    return this.holding || this.queued > 0;
  }

  /** How many wait in the queue; those a stop caught are not counted. */
  get queued(): number {
    return this.queue.size;
  }
}
