/**
 * Which files a folder holds. Inside a repository the daemon's git may run in
 * (`trustedRepository`: the one holding the session's folder, or the ones found at most two levels
 * below it) the files come from git, through the turn-end message's `runGit`: the tracked ones and the
 * untracked ones that are not ignored. That is what the terminal's `@` file picker does, since its
 * setting `respectGitignore` defaults to `true` and leaves out the files that match `.gitignore`
 * patterns (code.claude.com/docs/en/settings-reference, read 2026-10-05). Everywhere else the
 * folder is walked: regular files only, no symlinked folder entered, no `.git` entered.
 *
 * Every git command here and in `changed.ts` is plumbing or `status` under
 * `--no-optional-locks`, because `git diff` refreshes and rewrites the index under `index.lock`
 * (see `changesOf` in the turn-end message), and a lock left by a killed command would stop the owner's own
 * `git add` and commit. Measured on git 2.54.0 (2026-10-05, and 2026-10-06 for the reflog
 * commands) on a scratch repository, with the index's inode, mtime and sha256 compared before and
 * after, in four states of the work tree (clean; a tracked file touched and left unchanged, which
 * is a stat-dirty file; a tracked file edited; an untracked file):
 *
 * - never written, in any state: `rev-parse --verify HEAD@{<time>}` and `HEAD@{<n>}`, `rev-list
 *   -g --count` (also with `--until`), `hash-object -t tree /dev/null`, `ls-files --cached
 *   --others --exclude-standard`, `diff-tree -r`, `diff-files`, `diff-index` and
 *   `--no-optional-locks status`;
 * - written for the stat-dirty file: `status` without `--no-optional-locks`, `diff --name-only`
 *   and `--no-optional-locks diff --name-only`;
 * - reported as changed when only touched: `diff-files` and `diff-index` (the turn-end message's commands);
 *   not reported: `status`, which compares the content of a file whose stat differs.
 *
 * So the committed changes come from `diff-tree` and the rest from `status`, which also lists the
 * untracked files. `test/core/files/changed.test.ts` repeats the measurement on every run.
 */

import { lstat, readdir } from "node:fs/promises";
import { join, sep } from "node:path";
import type { Repository } from "../../agent/seam.ts";
import { type Clock, monotonicClock } from "../../clock.ts";
import { getLogger } from "../../log.ts";
import { compareCodePoints } from "../../text.ts";
import { errorCode } from "../../values.ts";
import { TIMED_OUT, within } from "../../waiting.ts";
import { foldersWithin } from "../folders.ts";
import { ABSENT } from "../paths.ts";
import { Semaphore } from "../sessions/tasks.ts";
import { runGit } from "../turn-end.ts";
import { relativeTo } from "./paths.ts";
import { realpathLoose } from "./read.ts";

const logger = getLogger("pardner.core.files");

// What a listing of a folder may take, in seconds: it then stops with what it found.
export const LISTING_BUDGET = 2.0;
// At most this many repositories are asked at once, the rest wait their turn.
export const GIT_CHAINS = 4;

/** Answers for a repository: the one holding a directory, when git may run in it (`trustedRepository`). */
export type RepositoryLookup = (directory: string) => Promise<Repository | null>;

/** `repository` when it has a work tree git can list, else null. */
export function usable(repository: Repository | null): Repository | null {
  if (repository === null || repository.gitDir === null || repository.insideGitDir) return null;
  return repository;
}

/**
 * How the folder and the repository's root meet, as `[strip, add]`: git's paths are relative to
 * the root, and a path from the folder is that path less `strip` and with `add` before it. A
 * folder inside the repository strips its own path from the root (`""` at the root itself), a
 * repository inside the folder adds its own path from the folder, and any other pair is null.
 */
export async function relation(
  repository: Repository,
  folder: string,
): Promise<[strip: string, add: string] | null> {
  const real = await realpathLoose(folder);
  const inside = relativeTo(repository.root, real);
  if (inside !== null) return [inside.split(sep).join("/"), ""];
  const held = relativeTo(real, repository.root);
  if (held !== null) return ["", `${held.split(sep).join("/")}/`];
  return null;
}

/**
 * The paths of a NUL-separated git output that lie under `strip`, as paths from the folder, each
 * once.
 */
export function under(output: string, strip: string, add: string): string[] {
  const start = strip ? `${strip}/` : "";
  const names = output
    .split("\0")
    .filter((name) => name.startsWith(start))
    .map((name) => name.slice(start.length));
  return [...new Set(names.filter((name) => name).map((name) => `${add}${name}`))];
}

export function scoped(strip: string): string[] {
  return strip ? ["--", strip] : [];
}

/** How far below a session's folder its repositories are looked for. */
const REPOSITORY_DEPTH = 2;

/**
 * The folders at most `depth` levels under `folder`, as `/bind` lists them, that hold a `.git` entry.
 * None for a folder that cannot be listed, which `failed` is told of unless it is not there.
 */
export async function repositoryFolders(
  folder: string,
  depth = REPOSITORY_DEPTH,
  failed?: () => void,
): Promise<string[]> {
  let below: string[];
  try {
    below = await foldersWithin(folder, depth);
  } catch (error) {
    // A system error has a code.
    const code = errorCode(error);
    if (code !== undefined) {
      if (!ABSENT.has(code)) failed?.();
      return [];
    }
    throw error;
  }
  const holding = await Promise.all(
    below.map((path) =>
      path === folder
        ? false
        : lstat(join(path, ".git")).then(
            () => true,
            () => false,
          ),
    ),
  );
  return below.filter((_path, index) => holding[index]);
}

/**
 * The repositories the daemon's git may run in for a session started in `folder`: the one holding
 * the folder when `lookup` finds it usable, else the usable ones found at most two levels below
 * it (`REPOSITORY_DEPTH`), none of them inside another.
 */
export async function repositoriesOf(
  folder: string,
  lookup: RepositoryLookup,
): Promise<Repository[]> {
  const held = usable(await lookup(folder));
  if (held !== null) return [held];
  const below = await repositoryFolders(folder);
  const looked = await Promise.all(below.map((candidate) => lookup(candidate)));
  const found = new Map<string, Repository>();
  for (const repository of looked.map(usable)) {
    if (repository !== null) found.set(repository.root, repository);
  }
  return [...found.values()];
}

/**
 * The usable repositories found at most two levels below `folder` that only want the owner's
 * trust (`untrusted`, the agent's `untrustedRepository`), one per key and sorted by it: the ones
 * `repositoriesOf` leaves out for that. None when the repository holding `folder` is usable
 * (`trusted`), since `repositoriesOf` looks no further then.
 */
export async function untrustedRepositories(
  folder: string,
  trusted: RepositoryLookup,
  untrusted: RepositoryLookup,
): Promise<Repository[]> {
  if (usable(await trusted(folder)) !== null) return [];
  const below = await repositoryFolders(folder);
  const looked = await Promise.all(below.map((candidate) => untrusted(candidate)));
  // Two worktrees of one checkout share its key, and one trust covers both.
  const found = new Map<string, Repository>();
  for (const repository of looked.map(usable)) {
    if (repository !== null) found.set(repository.key, repository);
  }
  return [...found.values()].sort((a, b) => compareCodePoints(a.key, b.key));
}

/**
 * The regular files under `root` as paths from it, the shallower first: a symlink is neither
 * followed nor listed, no `.git` is entered, nor any folder in `skip` (paths). Stops when
 * `expired()` is true, with what it has found; the flag says the walk reached its end.
 */
export async function walkFiles(
  root: string,
  skip: ReadonlySet<string>,
  expired: () => boolean,
): Promise<[files: string[], complete: boolean]> {
  const found: string[] = [];
  const queue: Array<[directory: string, prefix: string]> = [[root, ""]];
  let next = 0;
  while (next < queue.length && !expired()) {
    const [directory, prefix] = queue[next] as [string, string];
    next += 1;
    try {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.name === ".git") continue;
        const path = join(directory, entry.name);
        // `Dirent` describes the entry itself: a symlink is neither a directory nor a file.
        if (entry.isDirectory()) {
          if (!skip.has(path)) queue.push([path, `${prefix}${entry.name}/`]);
        } else if (entry.isFile()) {
          found.push(`${prefix}${entry.name}`);
        }
      }
    } catch (error) {
      // A folder the daemon may not open (macOS privacy, permissions) lists nothing.
      logger.debug(`skipped an unreadable folder: ${errorCode(error)}`);
    }
  }
  return [found, next >= queue.length];
}

/**
 * The tracked files and the untracked ones that are not ignored, in the part of the repository
 * that is `folder` or inside it, as paths from `folder`; null when git fails. Not checked for
 * existence: a tracked file deleted from the work tree is listed.
 */
export async function projectFiles(
  repository: Repository,
  folder: string,
  signal?: AbortSignal,
): Promise<string[] | null> {
  const found = await relation(repository, folder);
  if (found === null) return null;
  const [strip, add] = found;
  const out = await runGit(
    repository,
    [
      // Literal: the folder's name is not a glob.
      "--literal-pathspecs",
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      ...scoped(strip),
    ],
    signal,
  );
  return out === null ? null : under(out, strip, add);
}

export interface FolderFilesOptions {
  readonly clock?: Clock;
  /** How many repositories git runs in at once. */
  readonly chains?: number;
  /** The listing of one repository, `projectFiles` unless a test says otherwise. */
  readonly list?: typeof projectFiles;
}

/**
 * The files under `folder`, as paths from it: from git inside a repository of
 * `repositories`, the folder's own disk anywhere else. Within `budget` seconds: what is found by
 * then is returned, a repository whose listing is not done adding nothing. The flag says nothing
 * was left out: no walk or git listing ran out of time or failed.
 */
export async function folderFiles(
  folder: string,
  repositories: readonly Repository[],
  budget: number,
  options: FolderFilesOptions = {},
): Promise<[files: string[], complete: boolean]> {
  const clock = options.clock ?? monotonicClock;
  const list = options.list ?? projectFiles;
  const deadline = clock.time() + budget;
  const real = await realpathLoose(folder);
  const gate = new Semaphore(options.chains ?? GIT_CHAINS);

  const listed = async (repository: Repository): Promise<[string[], boolean]> => {
    // Waiting for a turn is part of the budget: it is the listing's own.
    const found = await within(clock, budget, (signal) =>
      gate.run(() => list(repository, folder, signal), signal),
    );
    if (found === TIMED_OUT) return [[], false];
    return [found ?? [], found !== null];
  };

  let walked: string[] = [];
  let walkDone = true;
  let parts: Array<[string[], boolean]>;
  if (repositories.some((r) => relativeTo(r.root, real) !== null)) {
    // Every file of the folder is in the repository that holds it.
    parts = await Promise.all(repositories.map(listed));
  } else {
    const skip = new Set(repositories.map((r) => r.root));
    const [walk, ...listings] = await Promise.all([
      walkFiles(real, skip, () => clock.time() >= deadline),
      ...repositories.map(listed),
    ]);
    [walked, walkDone] = walk as [string[], boolean];
    parts = listings as Array<[string[], boolean]>;
  }
  const files = [...new Set([...walked, ...parts.flatMap(([found]) => found)])];
  return [files, walkDone && parts.every(([, done]) => done)];
}
