/**
 * What git says of a repository for a thread's register (code host design of 2026-12-24, 5.1): the
 * entries of a worktree's log of `HEAD` that made a commit, where its branches are,
 * and which of them hold commits. Every command is one that writes nothing, and reads the same
 * whether the repository keeps its refs in files or in reftables. None needs a git later than 2.13.
 */
import { strip } from "../../text.ts";
import { COMMIT_HASH } from "./register.ts";

/** git on one repository: what it printed, or null when it failed. */
export type Run = (args: readonly string[]) => Promise<string | null>;

/** Reads the URL `origin` names, `url.<base>.insteadOf` applied as git does when it connects. */
export const ORIGIN_URL: readonly string[] = ["remote", "get-url", "origin"];

/** `origin` could not be read, which is no sign that there is none. */
export class OriginUnread extends Error {
  override name = "OriginUnread";
}

/** What `origin` names (`ORIGIN_URL`), or null in a repository with none; throws `OriginUnread` when it could not be read. */
export async function originUrl(run: Run): Promise<string | null> {
  const url = await run(ORIGIN_URL);
  if (url !== null) return url;
  // The repository's own config, by which git takes a remote as its own: `git remote` also
  // lists an `origin` the global config says something of, in a repository that has none.
  const keys = await run(["config", "--local", "--includes", "--name-only", "--list"]);
  if (keys === null || keys.split("\n").includes("remote.origin.url")) throw new OriginUnread();
  return null;
}

/**
 * The branch checked out in the work tree `run` is on; null with `HEAD` detached, or no answer. The
 * Files panel asks `rev-parse` instead, which names no branch before the first commit.
 */
export async function currentBranch(run: Run): Promise<string | null> {
  // Fails with `HEAD` detached. The whole name: a short one is `heads/x` beside a tag `x`.
  const ref = strip((await run(["symbolic-ref", "--quiet", "HEAD"])) ?? "");
  return ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
}

/** An entry of the log of `HEAD`: the commit it moved to, and when, in seconds since the epoch. */
export interface LogEntry {
  readonly hash: string;
  readonly time: number;
  /** The first word of the entry's reason: the command that wrote it, as `rebase`. */
  readonly action: string;
  /** All of the reason before its message, as `commit (amend)` or `pull --rebase (pick)`. */
  readonly form: string;
}

/** The refs `holdingBranches` looks through: every branch, local and remote-tracking. */
export const ANY_BRANCH: readonly string[] = [
  "--refs=refs/heads/*",
  "--refs=refs/remotes/*",
  "--exclude=refs/remotes/*/HEAD",
];
/** The remote-tracking branches alone: what holds a pushed commit. */
export const REMOTE_BRANCHES: readonly string[] = ANY_BRANCH.slice(1);
/** The branches of `origin`, or with a name that one alone. */
export const originBranches = (branch?: string): readonly string[] =>
  branch === undefined
    ? ["--refs=refs/remotes/origin/*", "--exclude=refs/remotes/origin/HEAD"]
    : [`--refs=refs/remotes/origin/${branch}`];
/** One local branch alone. A branch's name holds no character of a pattern (git-check-ref-format(1)). */
export const localBranch = (branch: string): readonly string[] => [`--refs=refs/heads/${branch}`];

/** How many commits one `name-rev` is given, to keep its arguments short. */
const NAMED_AT_ONCE = 500;

/**
 * Whether an entry with this reason made a commit: a `commit` in any form, a `cherry-pick`,
 * `revert` or `am`, a merge or pull that made a merge commit, or any step of a rebase that writes
 * one, whatever stands before the step (`pull --rebase (pick)`). The action ends at the first colon
 * with a space or nothing after it (a URL's has neither): an entry with none made no commit
 * (`am --abort`), and `cherry-pick --ff` only moved to one made before.
 */
export function makesCommit(reason: string): boolean {
  const form = formOf(reason);
  if (form === null || reason === "cherry-pick: fast-forward") return false;
  if (/^(commit|cherry-pick|revert|am)\b/.test(form)) return true;
  if (/ \((pick|squash|fixup|reword|edit|continue|merge)\)$/.test(form)) return true;
  return /^(merge|pull)\b/.test(form) && reason.includes("Merge made by");
}

/** A reason without its message; null for one with none. */
function formOf(reason: string): string | null {
  const colon = /:( |$)/.exec(reason);
  return colon === null ? null : reason.slice(0, colon.index);
}

/**
 * The commits the log of `HEAD` of the worktree `run` is on says were made at or after `since`
 * (seconds), the oldest first. Empty with no commit yet, and where git keeps no log. The log is
 * read by the command, never its file: a reftable repository has none.
 */
export async function commitsSince(run: Run, since: number): Promise<LogEntry[]> {
  const out = await run([
    "reflog",
    "show",
    "--no-show-signature",
    "--date=unix",
    "--format=%H%x1f%gd%x1f%gs",
    "HEAD",
    "--",
  ]);
  // Whole lines alone: a log cut at the cap ends inside one. The newest come first.
  const lines = out === null ? [] : out.slice(0, out.lastIndexOf("\n") + 1).split("\n");
  return lines.toReversed().flatMap((line) => {
    const [hash, selector, reason = ""] = line.split("\u001f");
    const time = Number(/@\{(\d+)\}$/.exec(selector ?? "")?.[1]);
    if (hash === undefined || !COMMIT_HASH.test(hash) || !(time >= since)) return [];
    if (!makesCommit(reason)) return [];
    const form = formOf(reason) as string;
    return [{ hash, time, action: /^[\w-]*/.exec(form)?.[0] ?? "", form }];
  });
}

/** The subject of each of `hashes` that git still has, by hash; none when git does not answer. */
export async function subjects(run: Run, hashes: readonly string[]): Promise<Map<string, string>> {
  const out = await run([
    "log",
    "--no-walk",
    "--ignore-missing",
    "--no-show-signature",
    // Whatever `i18n.logOutputEncoding` says.
    "--encoding=UTF-8",
    "--format=%H %s",
    ...hashes,
    "--",
  ]);
  // Whole lines alone, as above.
  const lines = out === null ? [] : out.slice(0, out.lastIndexOf("\n") + 1).split("\n");
  return new Map(
    lines.flatMap((line): [string, string][] => {
      const at = line.indexOf(" ");
      return at < 0 ? [] : [[line.slice(0, at), line.slice(at + 1)]];
    }),
  );
}

/**
 * The commit each branch is at, local and remote-tracking, by the ref's name; null when git did
 * not list them all.
 */
export async function branchTips(run: Run): Promise<Map<string, string> | null> {
  const out = await run([
    "for-each-ref",
    "--format=%(objectname) %(refname)",
    "refs/heads",
    "refs/remotes",
  ]);
  // A list cut at the cap ends inside a line.
  if (out === null || (out !== "" && !out.endsWith("\n"))) return null;
  return new Map(
    out.split("\n").flatMap((line): [string, string][] => {
      const [hash, ref] = line.split(" ");
      // A remote's `HEAD` names another of its branches, and `ANY_BRANCH` leaves it out.
      if (hash === undefined || ref === undefined || /^refs\/remotes\/.*\/HEAD$/.test(ref))
        return [];
      return [[ref, hash]];
    }),
  );
}

/**
 * Of `hashes`, the ones a ref of `refs` holds, each with that ref's branch: the nearest, when
 * several do. A commit git no longer has is held by none.
 */
export async function holdingBranches(
  run: Run,
  refs: readonly string[],
  hashes: readonly string[],
): Promise<Map<string, string>> {
  const held = new Map<string, string>();
  for (let at = 0; at < hashes.length; at += NAMED_AT_ONCE) {
    // `name-rev` says nothing of an object it does not have, and `undefined` of one no ref holds.
    const out = await run(["name-rev", ...refs, ...hashes.slice(at, at + NAMED_AT_ONCE)]);
    if (out === null) throw new Error("git named no commit");
    for (const line of out.split("\n")) {
      const [hash, name] = line.split(" ");
      if (hash === undefined || name === undefined || name === "undefined") continue;
      // `main~2`, `remotes/origin/main^2~1`; `heads/x` where `x` alone would be ambiguous.
      held.set(hash, name.replace(/[~^].*$/, "").replace(/^(heads\/|remotes\/[^/]+\/)/, ""));
    }
  }
  return held;
}

/**
 * Of `commits`, the branch each is held by: in `own` its own, where a ref `refsOf` names for that
 * branch holds it (null for a branch not to look through); else in `nearest` the nearest of the
 * refs `others`. A commit git no longer has, or that none holds, is in neither.
 */
export async function branchesOf(
  run: Run,
  commits: readonly { readonly hash: string; readonly branch: string | null }[],
  refsOf: (branch: string) => readonly string[] | null,
  others: readonly string[],
): Promise<{ own: Map<string, string>; nearest: Map<string, string> }> {
  const byBranch = new Map<string, string[]>();
  for (const { hash, branch } of commits) {
    if (branch !== null) byBranch.set(branch, [...(byBranch.get(branch) ?? []), hash]);
  }
  const own = new Map<string, string>();
  for (const [branch, hashes] of byBranch) {
    const refs = refsOf(branch);
    if (refs === null) continue;
    for (const hash of (await holdingBranches(run, refs, hashes)).keys()) own.set(hash, branch);
  }
  const rest = commits.filter(({ hash }) => !own.has(hash)).map(({ hash }) => hash);
  return { own, nearest: await holdingBranches(run, others, rest) };
}
