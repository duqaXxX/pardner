/**
 * The folders under the allowed root where a session can start: `/bind` alone, and the list the
 * bot's profile carries for the app's New channel window.
 *
 * Claude Code has no folder picker: the terminal starts in the folder it is launched from. The list
 * holds the allowed root and the folders three levels below it that Claude Code trusts, since a
 * session starts nowhere else. It never descends into a git repository: its subfolders belong to
 * that one project. The Bind button rows are the chat provider's.
 */
import type { Dirent } from "node:fs";
import { lstat, opendir, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { getLogger } from "../log.ts";
import { compareCodePoints } from "../text.ts";
import { errorCode } from "../values.ts";
import { ABSENT } from "./paths.ts";

export const logger = getLogger("pardner.core.folders");

export const FOLDER_ROWS = 20;
export const FOLDER_DEPTH = 3;
// Each trust check reads the filesystem: a batch at a time, so a root with many untrusted folders
// lists in a few rounds, and the check stops soon after the rows are filled.
export const TRUST_BATCH = 8;

async function isFolder(directory: string, name: string): Promise<boolean> {
  // A symlink could lead outside the root; hidden folders are tooling (.git, .venv, .claude).
  if (name.startsWith(".")) return false;
  try {
    // `lstat` does not follow a link: a real directory is the only thing that passes.
    return (await lstat(join(directory, name))).isDirectory();
  } catch {
    return false;
  }
}

async function descends(folder: string): Promise<boolean> {
  // `.git` is a directory in a repository and a file in a worktree. A folder that cannot be
  // searched fails here with more than "not there": it has nothing to list.
  try {
    await stat(join(folder, ".git"));
    return false;
  } catch (error) {
    return ABSENT.has(errorCode(error) ?? "");
  }
}

async function children(folder: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    // A subfolder the daemon may not open (macOS privacy, permissions) lists nothing.
    logger.debug(`skipped an unreadable folder: ${errorCode(error)}`);
    return [];
  }
  // The listing's kind only spares the `lstat` of what is no folder, nearly every entry: `isFolder` keeps the last word, as it
  // refuses a folder whose attributes cannot be read or whose path is too long, which the listing names a folder.
  const names = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted(compareCodePoints);
  const found: string[] = [];
  for (const name of names) {
    if (await isFolder(folder, name)) found.push(join(folder, name));
  }
  return found;
}

/**
 * The root, then its folders, then theirs, `depth` levels below it: the higher levels come first.
 * Rejects with the signal's reason when it aborts, checked before each folder is read.
 */
export async function foldersWithin(
  root: string,
  depth = FOLDER_DEPTH,
  signal?: AbortSignal,
): Promise<string[]> {
  // An unreadable root raises: an empty list would send the owner to trust folders instead.
  await (await opendir(root)).close();
  const levels: string[][] = [[root]];
  for (let level = 0; level < depth; level += 1) {
    const next: string[] = [];
    for (const folder of levels[levels.length - 1] as string[]) {
      signal?.throwIfAborted();
      if (await descends(folder)) next.push(...(await children(folder)));
    }
    levels.push(next);
  }
  return levels.flat();
}

/**
 * The first `limit` of `candidates` that `trusted` accepts, in their order; the checks stop there.
 * Rejects with the signal's reason when it aborts, checked before each batch.
 */
async function firstTrusted(
  candidates: readonly string[],
  trusted: (folder: string) => Promise<boolean>,
  limit: number,
  signal?: AbortSignal,
): Promise<string[]> {
  const found: string[] = [];
  for (let start = 0; start < candidates.length; start += TRUST_BATCH) {
    signal?.throwIfAborted();
    const batch = candidates.slice(start, start + TRUST_BATCH);
    const verdicts = await Promise.all(batch.map((folder) => trusted(folder)));
    found.push(...batch.filter((_folder, index) => verdicts[index]));
    if (found.length >= limit) return found.slice(0, limit);
  }
  return found;
}

/**
 * Trusted folders under `root`, the higher levels first, at most `FOLDER_ROWS + 1`: one past the
 * rows shown is enough to say that more exist, and stops the trust checks there.
 */
export async function bindableFolders(
  root: string,
  trusted: (folder: string) => Promise<boolean>,
): Promise<string[]> {
  return firstTrusted(await foldersWithin(root), trusted, FOLDER_ROWS + 1);
}

/** What the chat's app takes of the profile's list (`ChatProvider.agentFolderRules`). */
export interface FolderRules {
  /** The most folders the list holds. */
  limit: number;
  /** Whether a path can be listed at all; the ones it refuses do not count toward `limit`. */
  accepts?: (folder: string) => boolean;
}

/** Case-insensitive alphabetical order, ties by code point: `alpha`, `Zeta`, not `Zeta`, `alpha`. */
export function compareFolders(a: string, b: string): number {
  return compareCodePoints(a.toLowerCase(), b.toLowerCase()) || compareCodePoints(a, b);
}

/**
 * The trusted folders below `root`, the root itself left out, as paths relative to it in
 * case-insensitive alphabetical order, at most `rules.limit` of those `rules.accepts` takes: the
 * list in the bot's profile. Rejects when the root cannot be read (`foldersWithin`), and with the
 * signal's reason when it aborts, between two folders of the walk or two batches of trust checks.
 * `walked` is told the folders the walk found, the root and the unlisted ones included.
 */
export async function listedFolders(
  root: string,
  trusted: (folder: string) => Promise<boolean>,
  rules: FolderRules,
  signal?: AbortSignal,
  walked?: (folders: readonly string[]) => void,
): Promise<string[]> {
  const accepts = rules.accepts ?? (() => true);
  const walk = await foldersWithin(root, FOLDER_DEPTH, signal);
  walked?.(walk);
  const below = walk
    .filter((folder) => folder !== root)
    .map((folder) => relative(root, folder))
    .filter(accepts)
    .toSorted(compareFolders);
  const found = await firstTrusted(
    below.map((path) => join(root, path)),
    trusted,
    rules.limit,
    signal,
  );
  return found.map((folder) => relative(root, folder));
}
