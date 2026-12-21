/** What the turn-end message and `/status` say about a session as data: git state, usage limits, tokens and the fields. */
import { spawn } from "node:child_process";
import type { AgentAccount, ModelTokens, Repository } from "../agent/seam.ts";
import type { TurnEndFields, UsageLimit } from "../chat/seam.ts";
import { getLogger } from "../log.ts";
import { strip } from "../text.ts";
import { errorName } from "../values.ts";

export const logger = getLogger("pardner.core.turn-end");

export const USAGE_TTL = 300_000;
// How long an after-turn read that answered no 5-hour window keeps the turns' ends from reading
// again: a plan with no such window would otherwise be read at every one.
const NO_WINDOW_HOLD = 30 * 60_000;
// How long after a read the owner asked for has started a new ask repeats its outcome, so that
// clicks in a row start one process.
const ASKED_GAP = 15_000;
/** Whether a read the owner asked for brought limits. */
type ReadOutcome = "read" | "failed";
const resetToCome = (limit: UsageLimit, now: number): boolean =>
  limit.resetsAt !== null && limit.resetsAt > now;
// For every git call of one turn-end message together: the reply waits for it.
export const GIT_TIMEOUT = 5_000;
// ` 2 files changed, 42 insertions(+), 10 deletions(-)`, as every --shortstat writes it, git 2.54
// (2026-09-27).
const SHORTSTAT_INSERTIONS = /(\d+) insertions?\(\+\)/;
const SHORTSTAT_DELETIONS = /(\d+) deletions?\(-\)/;
// Variables of an outer git (a hook) that would send ours elsewhere.
const GIT_REDIRECTS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"];
const MINUTE_MS = 60_000;

/**
 * The account's limits, with the account they were read for; a limit the account does not have,
 * or the agent hid, is null.
 */
export interface Usage {
  readonly session: UsageLimit | null;
  readonly week: UsageLimit | null;
  /** Null when the agent does not say. */
  readonly account: AgentAccount | null;
  /** When the account's login ends, in milliseconds since the epoch: null when the read carried none, absent when it could not tell (`UsageLimits.loginEndsAt`). */
  readonly loginEndsAt?: number | null;
}

/** The branch and the changes of a folder; each null when unknown. */
export type GitState = readonly [
  branch: string | null,
  changes: readonly [inserted: number, deleted: number] | null,
];

/** Which of the turn-end message's values a field is, for a provider that marks each in its own way. */
export type TurnEndKey =
  | "model"
  | "advisor"
  | "effort"
  | "branch"
  | "changes"
  | "git_untrusted"
  | "tokens"
  | "context"
  | "session_limit"
  | "week_limit"
  | "account";

/** One of the turn-end message's values: `/status` shows `label: value`, a provider's turn-end message its own mark. */
export interface TurnEndField {
  readonly key: TurnEndKey;
  readonly label: string;
  readonly value: string;
  /**
   * What a provider draws beside the value (the level a default effort ran at, the account's
   * plan); absent for none.
   */
  readonly detail?: string;
}

/**
 * The usage cache: a read of `/usage` starts a Claude Code process of its own (no model turn,
 * measured 2026-12-15), so it is read at most once in `ttl` unless `invalidate` says the limits
 * moved, a turn has ended with no reset for the 5-hour window (`readAfterTurn`, which holds
 * itself back after a read that brought none) or the owner asks for one (`readNow`).
 */
export class UsageCache {
  current: Usage | null = null;
  /** When `current` was read, in epoch milliseconds; null while nothing was read. Read it in the same step as `current`. */
  readAt: number | null = null;
  /**
   * The latest estimate of a session's spend a turn's end carried for an account with no plan, and
   * when it was noted; null while none was. The turn-end message carries the same number per session.
   */
  cost: { readonly value: number; readonly at: number } | null = null;
  private readonly fetch: () => Promise<Usage>;
  private readonly ttl: number;
  private readonly clock: () => number;
  private readonly now: () => number;
  private readonly warn: (message: string) => void;
  private readonly changed: () => void;
  private fetchedAt: number | null = null;
  private refreshing: Promise<void> | null = null;
  // `readsGiven` as it was when the read in `refreshing` started.
  private givenBefore = 0;
  // The last read the owner asked for, running or not, when it started on `clock` and what
  // `readsGiven` was then.
  private asked: {
    readonly startedAt: number;
    readonly givenBefore: number;
    readonly outcome: Promise<ReadOutcome>;
    running: boolean;
  } | null = null;
  private afterTurn: Promise<void> | null = null;
  // When an after-turn read last answered that the account has no 5-hour window.
  private noWindowAt: number | null = null;
  // When an after-turn read last failed or answered a window with still no reset to come, on `clock`.
  private noResetAt: number | null = null;
  // Counts the reads that gave limits: a failed one leaves `current` as it was.
  private readsGiven = 0;
  // Counts `invalidate` calls: a read that one came during is not fresh, its limits may predate the change.
  private generation = 0;

  constructor(
    fetch: () => Promise<Usage>,
    options: {
      readonly ttl?: number;
      readonly clock?: () => number;
      /** The wall time `readAt` is dated on; `Date.now` when absent. */
      readonly now?: () => number;
      readonly warn?: (message: string) => void;
      /** Told after each read that gave limits, for what tells them on (the bot's state, paged-history design 4.8). */
      readonly changed?: () => void;
    } = {},
  ) {
    this.fetch = fetch;
    this.ttl = options.ttl ?? USAGE_TTL;
    this.clock = options.clock ?? (() => performance.now());
    this.now = options.now ?? Date.now;
    this.warn = options.warn ?? ((message) => logger.warning(message));
    this.changed = options.changed ?? (() => {});
  }

  /** The refresh running now, which settles when it has read or failed; null when none runs. */
  get inFlight(): Promise<void> | null {
    return this.refreshing;
  }

  /** A turn's end carried this estimate for an account with no plan: kept, and told on. */
  noteCost(value: number): void {
    this.cost = { value, at: this.now() };
    this.changed();
  }

  invalidate(): void {
    this.fetchedAt = null;
    this.generation += 1;
  }

  /** Refresh when older than the TTL; a failure keeps the old value and waits a full TTL. */
  refreshIfStale(): Promise<void> {
    return this.refresh(false);
  }

  private async refresh(asked: boolean): Promise<void> {
    if (this.refreshing !== null) {
      return;
    }
    if (this.fetchedAt !== null && this.clock() - this.fetchedAt < this.ttl) {
      return;
    }
    this.givenBefore = this.readsGiven;
    const refresh = this.read(asked);
    this.refreshing = refresh;
    try {
      await refresh;
    } finally {
      this.refreshing = null;
    }
  }

  /**
   * Read now because the owner asked: past the ttl and the turns' holds, which it does not set.
   * A read already running answers for this one, and so does an asked one started less than 15
   * seconds ago, or any read that has given limits since that one started. `blocked` is asked in the step a process would start in, and starts none while true.
   */
  readNow(blocked: () => boolean): Promise<ReadOutcome> {
    const last = this.asked;
    if (last?.running) return last.outcome;
    // A sink that throws when told of the read rejects it: the limits say whether it read.
    const outcomeSince = (given: number) => (): ReadOutcome =>
      this.readsGiven === given ? "failed" : "read";
    if (this.refreshing !== null) {
      const outcome = outcomeSince(this.givenBefore);
      return this.refreshing.then(outcome, outcome);
    }
    if (last !== null && this.clock() - last.startedAt < ASKED_GAP)
      return Promise.resolve(outcomeSince(last.givenBefore)());
    if (blocked()) return Promise.resolve("failed");
    const givenBefore = this.readsGiven;
    const outcome = outcomeSince(givenBefore);
    const settled = (): ReadOutcome => {
      asked.running = false;
      return outcome();
    };
    this.invalidate();
    const asked = {
      startedAt: this.clock(),
      givenBefore,
      running: true,
      outcome: this.refresh(true).then(settled, settled),
    };
    this.asked = asked;
    return asked.outcome;
  }

  /**
   * Read again for a turn that has just ended, when the limits show no reset to come for the
   * 5-hour window: the message that opens the window comes after the read of its turn's start.
   * Never awaits before the read is started, so two turns ending at once share one read.
   */
  readAfterTurn(): Promise<void> {
    if (this.afterTurn !== null) return this.afterTurn;
    // A read running now began after the turn ended (the caller waited for the older one).
    if (this.refreshing !== null || this.current === null) return Promise.resolve();
    // Only the turns' ends wait here: `invalidate` below would pass the ttl a failure waits, and
    // an answer that never carries the reset would start a probe at every end.
    if (this.noResetAt !== null && this.clock() - this.noResetAt < this.ttl) {
      return Promise.resolve();
    }
    const { session } = this.current;
    const now = this.now();
    if (session === null) {
      if (this.noWindowAt !== null && now - this.noWindowAt < NO_WINDOW_HOLD) {
        return Promise.resolve();
      }
    } else if (resetToCome(session, now)) {
      return Promise.resolve();
    }
    const given = this.readsGiven;
    this.invalidate();
    const run = this.refreshIfStale()
      .then(() => {
        // Undefined when the read failed: `current` is then the older read's.
        const read = this.readsGiven === given ? undefined : this.current?.session;
        if (read === null) this.noWindowAt = this.now();
        else if (read === undefined || !resetToCome(read, this.now()))
          this.noResetAt = this.clock();
      })
      .finally(() => {
        this.afterTurn = null;
      });
    this.afterTurn = run;
    return run;
  }

  private async read(asked: boolean): Promise<void> {
    const generation = this.generation;
    let gave = false;
    try {
      // One step for the two: a reader takes the limits and their date together.
      this.current = await this.fetch();
      this.readAt = this.now();
      this.readsGiven += 1;
      gave = true;
    } catch (error) {
      // The turn-end message is optional: never let it break a reply. The name only, never the text.
      this.warn(`usage refresh failed: ${errorName(error)}`);
    }
    // An asked read can run on a login that died: one that failed or named no account must not
    // keep the next turn's start from reading the new login, which clears the signed-out mark.
    const unproven = asked && (!gave || this.current?.account === null);
    if (generation === this.generation && !unproven) this.fetchedAt = this.clock();
    // Outside the try: what the sink does is no failed read.
    if (gave) this.changed();
  }
}

/**
 * What one `git` run printed, whether `readGit` killed it at the cap, and its exit code. `capped`
 * alone tells a cut run: `code` is null for any death by signal (the kill included), and a capped
 * run can also close with 0 when git ended before the kill landed.
 */
export interface GitRead {
  readonly text: string;
  readonly capped: boolean;
  readonly code: number | null;
}

/**
 * `git` on `repository`: its output, or null when it fails. The caller holds the time limit
 * (`gitState` here, `openfile` for `/open`) through `signal`, which kills the process and
 * rejects with its reason, and chooses commands that never write the index (see `changesOf`).
 * With `maxBytes`, the process is killed once it has written more than that, and what was read
 * so far (more than `maxBytes` bytes) is the answer: a caller that bounds what it keeps needs
 * no more.
 */
export async function runGit(
  repository: Repository,
  args: readonly string[],
  signal?: AbortSignal,
  maxBytes?: number,
): Promise<string | null> {
  const read = await readGit(repository, args, signal, maxBytes);
  return read !== null && (read.code === 0 || read.capped) ? read.text : null;
}

/**
 * `runGit` with what it decides left to the caller: the exit code, and whether the run was killed
 * at `maxBytes` (counted in bytes, not in the decoded text, where each byte that is not UTF-8
 * becomes three). Null where there is no work tree or git did not start.
 */
export function readGit(
  repository: Repository,
  args: readonly string[],
  signal?: AbortSignal,
  maxBytes?: number,
): Promise<GitRead | null> {
  if (repository.gitDir === null) {
    return Promise.resolve(null);
  }
  const env = { ...process.env };
  for (const name of GIT_REDIRECTS) {
    delete env[name];
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const child = spawn(
      "git",
      [
        // A diff must not run the repo's own fsmonitor command.
        "-c",
        "core.fsmonitor=false",
        // Named, never found: git left to search from the folder would take a planted `.git`
        // file, a bare layout or a `core.worktree` at its word (git(1), `--git-dir`).
        "--git-dir",
        repository.gitDir as string,
        ...args,
      ],
      { cwd: repository.root, env, stdio: ["ignore", "pipe", "ignore"] },
    );
    const chunks: Buffer[] = [];
    const onAbort = () => {
      // Also when the time limit or the session closing cancels the turn-end message: no git left running.
      child.kill("SIGKILL");
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    let collected = 0;
    let capped = false;
    child.stdout.on("data", (chunk: Buffer) => {
      if (capped) return;
      chunks.push(chunk);
      collected += chunk.length;
      if (maxBytes !== undefined && collected > maxBytes) {
        capped = true;
        child.kill("SIGKILL");
      }
    });
    child.once("error", () => {
      signal?.removeEventListener("abort", onAbort);
      resolve(null);
    });
    child.once("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      resolve({ text: Buffer.concat(chunks).toString("utf8"), capped, code });
    });
  });
}

/** Insertions and deletions from a `--shortstat`, which leaves out a zero count. */
export function shortstatLines(out: string): [inserted: number, deleted: number] {
  const insertions = SHORTSTAT_INSERTIONS.exec(out);
  const deletions = SHORTSTAT_DELETIONS.exec(out);
  return [insertions ? Number(insertions[1]) : 0, deletions ? Number(deletions[1]) : 0];
}

/**
 * Lines inserted and deleted since the last commit, staged and unstaged, as ccstatusline's
 * git-changes counts them for the terminal (untracked files not counted). Null where there is
 * no work tree.
 *
 * Plumbing only: `git diff` refreshes and rewrites the index under `index.lock` (measured on
 * git 2.54, `--no-optional-locks` included), and a lock left by a killed diff would stop every
 * `git add` and commit in the repo. `diff-files` and `diff-index` never write it.
 *
 * A submodule counts by its commit alone. Without `--ignore-submodules=dirty` git runs
 * `git status` inside every nested repository the index names, under that repository's own
 * config and filters (measured on git 2.54, 2026-10-04).
 */
async function changesOf(
  repository: Repository,
  signal: AbortSignal,
): Promise<[inserted: number, deleted: number] | null> {
  const unstaged = await runGit(
    repository,
    ["diff-files", "--shortstat", "--ignore-submodules=dirty"],
    signal,
  );
  if (unstaged === null) {
    return null;
  }
  // `--`: git runs at the root, where a file named HEAD would make the revision ambiguous.
  let staged = await runGit(
    repository,
    ["diff-index", "--cached", "--shortstat", "HEAD", "--"],
    signal,
  );
  if (staged === null) {
    // No commit yet: what is staged is compared with the empty tree, as `git diff --cached`.
    const empty = await runGit(repository, ["hash-object", "-t", "tree", "/dev/null"], signal);
    if (empty === null) {
      return null;
    }
    staged = await runGit(
      repository,
      ["diff-index", "--cached", "--shortstat", empty.trim()],
      signal,
    );
    if (staged === null) {
      return null;
    }
  }
  const [added, removed] = shortstatLines(unstaged);
  const [addedStaged, removedStaged] = shortstatLines(staged);
  return [added + addedStaged, removed + removedStaged];
}

/** `promise`, or the signal's reason when it aborts first. */
function until<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * What the agent's record of trust says of the repository holding a folder: `trusted` where git
 * may run, `untrusted` where only the owner's trust is missing, null for no repository or one
 * no trust would cover.
 */
export type RepositoryVerdict =
  { readonly trusted: Repository } | { readonly untrusted: Repository } | null;

/** The turn-end message's git reading: the state, and the repository whose missing trust left it empty. */
export interface GitReading {
  readonly state: GitState;
  readonly untrusted: Repository | null;
}

/**
 * The branch and the changes of the repository holding `here`, each null when unknown.
 *
 * `repository` answers only for a repository the owner trusted in Claude Code
 * (`trustedRepository`): anywhere else no git runs, since a diff runs the filters a repository's
 * config names. Every call shares one `timeout` (milliseconds).
 */
export async function gitState(
  here: string,
  repository: (folder: string) => Promise<Repository | null>,
  timeout: number = GIT_TIMEOUT,
): Promise<GitState> {
  const reading = await gitReading(
    here,
    async (folder) => {
      const found = await repository(folder);
      return found === null ? null : { trusted: found };
    },
    timeout,
  );
  return reading.state;
}

/**
 * `gitState` from one verdict lookup, under the same limit: the trust verdict and the git calls
 * share `timeout`, so a lookup that never answers gives no state and no untrusted repository.
 */
export async function gitReading(
  here: string,
  verdict: (folder: string) => Promise<RepositoryVerdict>,
  timeout: number = GIT_TIMEOUT,
): Promise<GitReading> {
  let branch: string | null = null;
  let changes: [number, number] | null = null;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(new Error("git timeout")), timeout);
  const { signal } = limit;
  try {
    const decided = await until(verdict(here), signal);
    if (decided !== null && "untrusted" in decided) {
      return { state: [null, null], untrusted: decided.untrusted };
    }
    const found = decided === null ? null : decided.trusted;
    if (found === null || found.gitDir === null) {
      return { state: [null, null], untrusted: null };
    }
    const out = await runGit(found, ["branch", "--show-current"], signal);
    branch = out ? strip(out) || null : null;
    if (!found.insideGitDir) {
      changes = await changesOf(found, signal);
    }
  } catch (error) {
    // What the limit cut off stays unknown; anything else is not ours to hide.
    if (!signal.aborted) {
      throw error;
    }
  } finally {
    clearTimeout(timer);
  }
  return { state: [branch, changes], untrusted: null };
}

/** The tokens of a turn summed over its models; null when it used none. */
export function sessionTokens(tokens: Readonly<Record<string, ModelTokens>>): number | null {
  const models = Object.values(tokens);
  if (models.length === 0) {
    return null;
  }
  return models.reduce((sum, t) => sum + t.input + t.output + t.cacheRead + t.cacheCreation, 0);
}

/**
 * `value` with `digits` decimals as Python's `format` writes it. A tie such as 6.5 or 12.25
 * (exact in binary) goes to the even digit there and to the larger one in `toFixed`.
 */
function formatFixed(value: number, digits: number): string {
  const rounded = value.toFixed(digits);
  // `toFixed` writes the exact binary value up to 100 digits: a tie is a 5 and then zeros.
  const exact = value.toFixed(digits + 30);
  const tail = exact.slice(exact.length - 30);
  if (!/^50*$/.test(tail)) {
    return rounded;
  }
  const kept = exact.slice(0, exact.length - 30).replace(/\.$/, "");
  return Number(rounded.at(-1)) % 2 === 0 ? rounded : kept;
}

export function formatTokens(count: number): string {
  if (count >= 1_000_000) {
    return `${formatFixed(count / 1_000_000, 1)}M`;
  }
  if (count >= 1_000) {
    return `${formatFixed(count / 1_000, 1)}k`;
  }
  return String(count);
}

/** The time to a reset, `delta` in milliseconds: minutes, then hours, then days and hours. */
export function formatUntil(delta: number): string {
  const minutes = Math.max(0, Math.floor(delta / MINUTE_MS));
  if (minutes < 60) {
    return `${minutes}m`;
  }
  let hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours}h`;
  }
  // Days and hours, as the terminal's weekly reset timer (ccstatusline) counts down a week.
  const days = Math.floor(hours / 24);
  hours %= 24;
  return hours ? `${days}d ${hours}h` : `${days}d`;
}

/**
 * A work's length as the terminal's end-of-turn line writes it (Claude Code 2.1.304, its own
 * formatter called with no options): `12s`, `34m 17s`, `1h 2m 3s`, `1d 2h 3m`.
 */
export function formatWorkDuration(ms: number): string {
  if (ms < 60_000) {
    if (ms === 0) return "0s";
    if (ms < 1) return `${(ms / 1000).toFixed(1)}s`;
    return `${Math.floor(ms / 1000)}s`;
  }
  let days = Math.floor(ms / 86_400_000);
  let hours = Math.floor((ms % 86_400_000) / 3_600_000);
  let minutes = Math.floor((ms % 3_600_000) / 60_000);
  let seconds = Math.round((ms % 60_000) / 1000);
  // Rounding the seconds up can carry into the next unit.
  if (seconds === 60) {
    seconds = 0;
    minutes += 1;
  }
  if (minutes === 60) {
    minutes = 0;
    hours += 1;
  }
  if (hours === 24) {
    hours = 0;
    days += 1;
  }
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

/** `3% ↻ 2h`: the share used, and the time to its reset when known. */
export function formatLimit(limit: UsageLimit, now: number): string {
  if (limit.resetsAt === null) {
    return `${limit.percent}%`;
  }
  return `${limit.percent}% ↻ ${formatUntil(limit.resetsAt - now)}`;
}

/**
 * The values the turn-end message and `/status` both show, in the turn-end message's order; what is not known is left
 * out. One list, so the two never write a value differently.
 */
export function turnEndFields(data: TurnEndFields, now: number): TurnEndField[] {
  const fields: TurnEndField[] = [];
  if (data.model) {
    fields.push({ key: "model", label: "Model", value: data.model });
  }
  if (data.advisor) {
    fields.push({ key: "advisor", label: "Advisor", value: data.advisor });
  }
  if (data.effort) {
    fields.push({
      key: "effort",
      label: "Effort",
      value: data.effort,
      detail: data.effortObserved ?? undefined,
    });
  }
  if (data.branch) {
    fields.push({ key: "branch", label: "Branch", value: data.branch });
  }
  if (data.changes !== null) {
    fields.push({
      key: "changes",
      label: "Uncommitted",
      value: `(+${data.changes[0]},-${data.changes[1]})`,
    });
  }
  if (data.gitUntrusted) {
    fields.push({ key: "git_untrusted", label: "Git", value: "not trusted" });
  }
  if (data.sessionTokens !== null) {
    fields.push({
      key: "tokens",
      label: "Session tokens",
      value: formatTokens(data.sessionTokens),
    });
  }
  if (data.contextPercent !== null) {
    fields.push({
      key: "context",
      label: "Context",
      value: `${formatFixed(data.contextPercent, 0)}%`,
    });
  }
  if (data.sessionLimit) {
    fields.push({
      key: "session_limit",
      label: "5h limit",
      value: formatLimit(data.sessionLimit, now),
    });
  }
  if (data.weekLimit) {
    fields.push({ key: "week_limit", label: "7d limit", value: formatLimit(data.weekLimit, now) });
  }
  if (data.account) {
    fields.push({
      key: "account",
      label: "Account",
      value: data.account,
      detail: data.accountPlan ?? undefined,
    });
  }
  return fields;
}

/** `auto (medium)`: a value and what it ran at, or the value alone. */
export function valueWithDetail(field: TurnEndField): string {
  return !field.detail ? field.value : `${field.value} (${field.detail})`;
}

/**
 * The turn-end message's values as `/status` lines, one per field; bypass and the folder are left out,
 * since the status's Mode and Directory lines already show them. `code` is the chat's, for each value:
 * a branch or a model comes from a repository or a session's report, and a daemon-made value is
 * written the same way.
 */
export function formatStatusFields(
  data: TurnEndFields,
  now: number,
  code: (text: string) => string,
): string[] {
  return turnEndFields(data, now).map((field) => `${field.label}: ${code(valueWithDetail(field))}`);
}
