/**
 * Whose messages made a thread's work, as the chat names their senders (`ChatProvider.originOf`), so that the
 * removal of one stops what came from it and nothing else (#771). A turn's senders are its prompt's and those of
 * the prompts folded into it; one the agent opened itself takes every sender held by a task, the job list and the
 * prompts handed over and not begun. What a turn creates takes its senders. Where a turn would have none, or a
 * task was never seen starting, it is everyone who wrote. Memory only, one for each thread for the run: a
 * scheduled job outlives the session object.
 */
import type { ChatProvider, MessageId } from "../../chat/seam.ts";

/** The sender of the message `id` as the chat names it, in a list: empty for a prompt no message holds. */
export function originsOf(
  chat: Pick<ChatProvider, "originOf">,
  id: MessageId | null | undefined,
): readonly string[] {
  const origin = id === null || id === undefined ? undefined : chat.originOf?.(id);
  return origin === undefined ? [] : [origin];
}

const union = (...sets: ReadonlyArray<Iterable<string>>): Set<string> =>
  new Set(sets.flatMap((set) => [...set]));

export class Origins {
  readonly #writers = new Set<string>();
  /** By task, the senders of the turns that started it, the sets themselves: a prompt folded later counts. */
  readonly #tasks = new Map<string, Set<Set<string>>>();
  /** The senders of the job list, one set for all of it. */
  readonly #jobs = new Set<string>();
  /**
   * The turns a new job was listed for, beside `#jobs` until the running turn ends: the sets
   * themselves, so that a prompt folded after the list counts too.
   */
  readonly #listing = new Set<Set<string>>();
  /** The jobs of the last list. */
  #listed: ReadonlySet<string> = new Set();
  /** The turns no list of jobs followed: one that was interrupted or failed may have left a job. */
  readonly #unlisted = new Set<Set<string>>();
  #turn: Set<string> | null = null;
  /** A list of jobs arrived during the running turn. */
  #turnListed = false;

  /** A prompt of `senders` was submitted to the session. */
  wrote(senders: readonly string[]): void {
    for (const sender of senders) this.#writers.add(sender);
  }

  /**
   * A turn begins: a prompt's, with its `own` senders, or with null one the agent opened itself,
   * `sent` being those of the prompts handed over and not begun. `lists`: the agent lists its
   * jobs as a turn ends.
   */
  turnStarts(own: readonly string[] | null, sent: readonly string[], lists: boolean): void {
    this.#turn = this.#orWriters(own ?? this.held(sent));
    this.#turnListed = false;
    if (lists) this.#unlisted.add(this.#turn);
  }

  /** Senders join the running turn: a prompt folded into it, say. */
  folded(senders: Iterable<string>): void {
    for (const sender of senders) this.#turn?.add(sender);
  }

  /** What a turn the agent opens itself takes: see the class. */
  held(sent: readonly string[]): Set<string> {
    const tasks = [...this.#tasks.values()].flatMap((sets) => [...sets]);
    return union(sent, this.jobs, ...tasks);
  }

  /**
   * A task started, or started again: it takes the running turn's senders beside those it had,
   * a subagent's own task those of its parent.
   */
  taskStarts(taskId: string, parentTaskId: string | null, sent: readonly string[]): void {
    const sets = this.#tasks.get(taskId) ?? new Set<Set<string>>();
    const parents = parentTaskId === null ? undefined : this.#tasks.get(parentTaskId);
    for (const set of parents ?? [this.#turn ?? this.#orWriters(this.held(sent))]) sets.add(set);
    this.#tasks.set(taskId, sets);
  }

  /**
   * The agent listed its jobs. A job the last list did not hold may be of any turn since that
   * list; an empty list clears the senders.
   */
  jobsListed(jobs: readonly string[]): void {
    if (jobs.length === 0) {
      this.#jobs.clear();
      this.#listing.clear();
    } else if (jobs.some((job) => !this.#listed.has(job))) {
      for (const turn of this.#unlisted) this.#listing.add(turn);
    }
    this.#listed = new Set(jobs);
    this.#unlisted.clear();
    if (this.#turn === null) return;
    this.#unlisted.add(this.#turn);
    this.#turnListed = true;
  }

  /**
   * The turn is over; only the tasks of `alive` still run or owe their report. `well`: it was
   * neither interrupted nor failed and its process lives, so with no list after it (`/context`
   * runs no Stop hook) it left no job.
   */
  turnEnds(alive: readonly string[], well: boolean): void {
    if (this.#turn !== null && (well || this.#turnListed)) this.#unlisted.delete(this.#turn);
    for (const sender of union(...this.#listing)) this.#jobs.add(sender);
    this.#listing.clear();
    this.#turn = null;
    const kept = new Set(alive);
    for (const taskId of this.#tasks.keys()) if (!kept.has(taskId)) this.#tasks.delete(taskId);
  }

  /** The running turn's; empty with none. */
  get running(): ReadonlySet<string> {
    return this.#turn ?? new Set();
  }

  /** The job list's, the turns no list followed included. */
  get jobs(): ReadonlySet<string> {
    return union(this.#jobs, ...this.#listing, ...this.#unlisted);
  }

  /** Those of the tasks `taskIds`; a task never seen starting is everyone's who wrote. */
  ofTasks(taskIds: readonly string[]): ReadonlySet<string> {
    return union(...taskIds.flatMap((taskId) => [...(this.#tasks.get(taskId) ?? [this.#writers])]));
  }

  /**
   * What a restart mark keeps: the running turn's, those of the `prompts` it names, those of the
   * tasks `taskIds`, which run or owe their report, and the job list's.
   */
  mark(prompts: ReadonlyArray<readonly string[]>, taskIds: readonly string[]): string[] {
    const held = union(this.running, ...prompts, this.ofTasks(taskIds), this.jobs);
    return [...this.#orWriters(held)];
  }

  /** The senders `removed` are no longer the owner's: nothing kept here names them any more. */
  forget(removed: ReadonlySet<string>): void {
    const tasks = [...this.#tasks.values()].flatMap((sets) => [...sets]);
    const turn = this.#turn === null ? [] : [this.#turn];
    const kept = [
      this.#writers,
      this.#jobs,
      ...this.#listing,
      ...this.#unlisted,
      ...turn,
      ...tasks,
    ];
    for (const set of kept) for (const sender of removed) set.delete(sender);
  }

  /** A copy of `senders`, or of everyone who wrote when it has none. */
  #orWriters(senders: Iterable<string>): Set<string> {
    const set = new Set(senders);
    return set.size > 0 ? set : new Set(this.#writers);
  }
}
