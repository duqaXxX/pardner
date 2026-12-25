/**
 * The subagent runs of one session, for the views that follow them: which run now, how the
 * others ended, and who waits to hear of one. A run ends by the rule that closes the agent's
 * line, which the session's `TaskBook` applies, or with its process. A run that starts, takes its first step or
 * ends is told to every watcher, its own or not: the transcript of the run that started it then
 * says more (a nested agent launched in the background can be opened from there). Kept in memory
 * only, so a run of a process before the daemon's start has no outcome.
 */
import type { TaskOutcome } from "../../agent/seam.ts";

/** How a run ended, and the words its end carried as the subagent's own; null when none. */
export interface RunEnd {
  readonly outcome: TaskOutcome;
  readonly report: string | null;
}

export class AgentRuns {
  readonly #live = new Map<string, string>(); // task id -> run
  // The tasks said over with no report yet: the report's end follows, or never comes.
  readonly #ending = new Map<string, TaskOutcome>();
  readonly #ended = new Map<string, RunEnd>(); // by run, the newest last
  readonly #unstepped = new Set<string>(); // the started runs that have taken no step
  readonly #watchers = new Map<string, Set<() => void>>();
  readonly #kept: number;

  /** `kept`: how many ended runs keep their outcome. */
  constructor(kept: number) {
    this.#kept = kept;
  }

  /** The task runs, under `run`: also a run that starts again. */
  started(taskId: string, run: string): void {
    this.#ending.delete(taskId);
    this.#live.set(taskId, run);
    this.#ended.delete(run);
    this.#unstepped.add(run);
    this.#tellAll();
  }

  /** The run did something: a call of its own started or ended. */
  stepped(run: string): void {
    if (this.#unstepped.delete(run)) this.#tellAll();
    else this.#tell(run);
  }

  /** The task ended its turn to wait for work of its own: it still runs. */
  waiting(taskId: string): void {
    const run = this.#live.get(taskId);
    if (run !== undefined) this.#tell(run);
  }

  /** The task is said over, and the end that carries its report is still to come. */
  updated(taskId: string, outcome: TaskOutcome): void {
    if (this.#live.has(taskId)) this.#ending.set(taskId, outcome);
  }

  ended(taskId: string, outcome: TaskOutcome, report: string | null): void {
    this.#ending.delete(taskId);
    const run = this.#live.get(taskId);
    if (run === undefined) return;
    this.#live.delete(taskId);
    this.#unstepped.delete(run);
    this.#ended.set(run, { outcome, report });
    for (const known of this.#ended.keys()) {
      if (this.#ended.size <= this.#kept) break;
      this.#ended.delete(known);
    }
    this.#tellAll();
  }

  /** The end that should have followed `updated` is given up. */
  expired(taskId: string): void {
    const outcome = this.#ending.get(taskId);
    if (outcome !== undefined) this.ended(taskId, outcome, null);
  }

  /**
   * The process is gone, or its session is closing, with every run it held, and no end is said for
   * them: each was stopped by it, or ends as it was last said to.
   */
  endAll(): void {
    for (const taskId of [...this.#live.keys()]) {
      this.ended(taskId, this.#ending.get(taskId) ?? "stopped", null);
    }
  }

  isLive(run: string): boolean {
    return [...this.#live.values()].includes(run);
  }

  /** How `run` ended; undefined while it runs, and when its end was never told. */
  end(run: string): RunEnd | undefined {
    return this.#ended.get(run);
  }

  /**
   * Calls `told` whenever `run` does something, and whenever any run starts, takes its first step
   * or ends, until the returned function is called.
   */
  watch(run: string, told: () => void): () => void {
    const watchers = this.#watchers.get(run) ?? new Set();
    this.#watchers.set(run, watchers.add(told));
    return () => {
      watchers.delete(told);
      if (watchers.size === 0 && this.#watchers.get(run) === watchers) this.#watchers.delete(run);
    };
  }

  #tell(run: string): void {
    for (const told of this.#watchers.get(run) ?? []) told();
  }

  #tellAll(): void {
    for (const run of this.#watchers.keys()) this.#tell(run);
  }
}
