/**
 * The changed files of a session: those added or modified since the thread started, committed or
 * not, and the untracked ones that are not ignored. The measurements behind the git commands are
 * in the `listing.ts` header.
 */

import type { Repository } from "../../agent/seam.ts";
import { type Clock, monotonicClock } from "../../clock.ts";
import { len, strip } from "../../text.ts";
import { TIMED_OUT, within } from "../../waiting.ts";
import { Semaphore } from "../sessions/tasks.ts";
import { GIT_TIMEOUT, readGit, runGit } from "../turn-end.ts";
import { GIT_CHAINS, relation, scoped, under } from "./listing.ts";

const DECIMAL = /^\p{Nd}+$/u;

/** What `startCommit` answers when git failed, which is not git having no answer (null). */
export const GIT_FAILED = Symbol("git failed");

/**
 * Where the repository's HEAD was when the thread started, which `startedAt` (seconds since the
 * epoch) says: `HEAD@{<seconds> +0000}`, read from HEAD's own reflog (a linked worktree has its
 * own). A commit, or the empty tree when the repository was made after the thread began (below),
 * so that every file counts. Null when git has no answer: no reflog (a repository with
 * `core.logAllRefUpdates` off, a reflog with no entry left, or a first commit not made yet), or a
 * `startedAt` that is no time. `GIT_FAILED` when git failed to answer.
 *
 * Measured on git 2.54.0 (2026-10-05, 2026-10-06). The bare number is read as a time
 * (`HEAD@{1790000150}`) and so is the internal format with its zone, which is the one used: it
 * leaves no room for git's approximate dates. A time before the oldest entry gives that entry's
 * old commit (a log that `git reflog expire` shortened) or, when its old value is null, its new
 * one: the first commit, or a clone's tip, which would leave that commit's own files out of what
 * changed. The two are told apart by commands that read the log and write nothing:
 *
 * - `rev-list -g --until=<seconds> +0000 --count HEAD` is 0 when every entry is after the thread's
 *   start (it counts the entries up to that time, as `HEAD@{<time>}` does);
 * - `rev-list -g --count HEAD` is the number of entries, N, and `rev-parse --verify --quiet
 *   HEAD@{N}` is the oldest entry's old value, which fails when it is null (the repository was
 *   made, or cloned, since); a shortened log answers;
 * - `hash-object -t tree /dev/null` is the empty tree of the repository's hash algorithm.
 *
 * Any of these commands failing is `GIT_FAILED`: the answer `HEAD@{<time>}` gave could leave the
 * thread's own commits out of what changed, with nothing to say so.
 *
 * `rev-parse --verify --quiet HEAD@{<time>}` exits 1 with no reflog file or no commit, and 128
 * both when it fails and when the reflog holds no entry (`git gc` expires old ones). `rev-list -g
 * --count HEAD` is 0 in that second case, once the branch's log is empty too; HEAD's log emptied
 * alone counts the branch's entries and reads as a failure. The oldest entry's `rev-parse
 * HEAD@{N}` exits 128 for a null old value, so a failure that exits 128 there cannot be told from
 * one: it is read as a null old value, which only over-labels (git 2.54.0, 2026-12-26).
 *
 * A linked worktree (`key` names the main checkout, not its own root) made after the thread began
 * has such a log too: its first entry is `worktree add`, whose old value is null. Its new value,
 * the commit the worktree was made at, is the start (`HEAD@{<time>}` answers it); the empty tree
 * would label every file of the worktree as the thread's work.
 */
export async function startCommit(
  repository: Repository,
  startedAt: number,
  signal?: AbortSignal,
): Promise<string | null | typeof GIT_FAILED> {
  if (!Number.isSafeInteger(startedAt) || startedAt < 0) return null;
  const when = `${startedAt} +0000`;
  const found = await readGit(
    repository,
    ["rev-parse", "--verify", "--quiet", `HEAD@{${when}}`],
    signal,
  );
  if (found?.code === 1) return null;
  if (found?.code !== 0) {
    const left = await runGit(repository, ["rev-list", "-g", "--count", "HEAD", "--"], signal);
    return strip(left ?? "") === "0" ? null : GIT_FAILED;
  }
  const start = strip(found.text) || null;
  if (start === null) return null;
  const until = await runGit(
    repository,
    ["rev-list", "-g", `--until=${when}`, "--count", "HEAD", "--"],
    signal,
  );
  if (until === null) return GIT_FAILED;
  if (strip(until) !== "0") return start;
  const entries = await runGit(repository, ["rev-list", "-g", "--count", "HEAD", "--"], signal);
  if (entries === null) return GIT_FAILED;
  if (!DECIMAL.test(strip(entries))) return start;
  const oldest = await readGit(
    repository,
    ["rev-parse", "--verify", "--quiet", `HEAD@{${strip(entries)}}`],
    signal,
  );
  if (oldest?.code !== 0 && oldest?.code !== 128) return GIT_FAILED;
  if (oldest.code === 0 || repository.key !== repository.root) return start;
  const emptied = await runGit(repository, ["hash-object", "-t", "tree", "/dev/null"], signal);
  return emptied === null ? GIT_FAILED : strip(emptied);
}

/** What `changedParts` found, as paths from `folder`. */
export interface ChangedParts {
  /** Not committed: modified, staged or untracked and not ignored. */
  readonly uncommitted: string[];
  /** Committed since `start`; empty with no `start`, null when git could not tell. */
  readonly committed: string[] | null;
}

/**
 * The files in the part of the repository that is `folder` or inside it, added or modified since
 * `start`, committed or not, and the untracked ones that are not ignored, as paths from `folder`,
 * told apart by whether they are committed. Not checked for existence: a deleted file may be named.
 * With no `start`, only what is not committed. Null when git fails to tell what is not committed.
 */
export async function changedParts(
  repository: Repository,
  folder: string,
  start: string | null,
  signal?: AbortSignal,
): Promise<ChangedParts | null> {
  const found = await relation(repository, folder);
  if (found === null) return null;
  const [stripped, add] = found;
  const scope = scoped(stripped);
  const status = await runGit(
    repository,
    [
      "--literal-pathspecs",
      "--no-optional-locks",
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignore-submodules=all",
      "--no-renames",
      ...scope,
    ],
    signal,
  );
  if (status === null) return null;
  // `XY path`: two status letters and a space come before the path.
  const names = status
    .split("\0")
    .filter((entry) => len(entry) > 3)
    .map((entry) => entry.slice(3));
  let committed: string | null = "";
  if (start !== null) {
    const diff = await runGit(
      repository,
      [
        "--literal-pathspecs",
        "diff-tree",
        "-r",
        "-z",
        "--name-only",
        "--no-renames",
        "--diff-filter=AMT",
        start,
        "HEAD",
        // Ends the revisions: a path named `HEAD` or `head` would make the name above ambiguous.
        "--",
        ...(stripped ? [stripped] : []),
      ],
      signal,
    );
    // Also a start that no longer resolves (rewritten history).
    committed = diff;
  }
  return {
    uncommitted: under(names.join("\0"), stripped, add),
    committed: committed === null ? null : under(committed, stripped, add),
  };
}

export interface ChangedAcrossOptions {
  readonly clock?: Clock;
  /** How many repositories git runs in at once. */
  readonly chains?: number;
  /** `startCommit` and `changedParts`, unless a test says otherwise. */
  readonly start?: typeof startCommit;
  readonly parts?: typeof changedParts;
}

/** What `changedAcross` found. */
export interface ChangedAcross {
  /** The changed files, each once. */
  readonly paths: string[];
  /** Those of `paths` committed since the start (see `ChangedParts`). */
  readonly committed: string[];
  /** Every repository answered in full: none had a git that failed or ran over `GIT_TIMEOUT`. */
  readonly complete: boolean;
}

/**
 * The changed files of every repository of `repositories` (see `changedParts`), each from where
 * its own HEAD was when the thread started, at `startedAt` seconds since the epoch
 * (`startCommit`; null when the chat cannot tell, which counts from no start), as paths from `folder`,
 * each once. A repository whose git fails or runs over `GIT_TIMEOUT` makes the answer incomplete,
 * so that "nothing changed" can be told from "git did not say": it adds its uncommitted files when
 * only the start or the committed ones could not be read, and none otherwise.
 */
export async function changedAcross(
  folder: string,
  repositories: readonly Repository[],
  startedAt: number | null,
  options: ChangedAcrossOptions = {},
): Promise<ChangedAcross> {
  const clock = options.clock ?? monotonicClock;
  const start = options.start ?? startCommit;
  const parts = options.parts ?? changedParts;
  const gate = new Semaphore(options.chains ?? GIT_CHAINS);

  // The turn is waited for outside the time limit: that is git's own.
  const changed = (repository: Repository): Promise<ChangedParts | null> =>
    gate.run(async () => {
      const found = await within(clock, GIT_TIMEOUT / 1000, async (signal) => {
        const from = startedAt === null ? null : await start(repository, startedAt, signal);
        if (from !== GIT_FAILED) return parts(repository, folder, from, signal);
        const answer = await parts(repository, folder, null, signal);
        return answer && { ...answer, committed: null };
      });
      return found === TIMED_OUT ? null : found;
    });

  const answers = await Promise.all(repositories.map(changed));
  const found = answers.filter((answer) => answer !== null);
  return {
    paths: [
      ...new Set(found.flatMap((answer) => [...answer.uncommitted, ...(answer.committed ?? [])])),
    ],
    committed: [...new Set(found.flatMap((answer) => answer.committed ?? []))],
    complete: found.length === answers.length && found.every((answer) => answer.committed !== null),
  };
}
