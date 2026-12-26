/**
 * Git folders built for the trust and turn-end message tests: the layouts an owner makes, and the ones an
 * archive can carry (a `git clone` delivers no `.git` entry). Measured on git 2.54.0, 2026-10-04.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { tempDirSync } from "./temp.ts";

/**
 * A time budget, in seconds, that no test which is not about a limit uses up: real git under a
 * loaded machine can take longer than the daemon's limits.
 */
export const ROOMY = 60;

/** `ROOMY` in milliseconds: the `timeout` of a `gitState` or `gitReading`. */
export const UNHURRIED_GIT = ROOMY * 1000;

const IDENTITY = {
  GIT_AUTHOR_NAME: "alice",
  GIT_AUTHOR_EMAIL: "alice@example.com",
  GIT_COMMITTER_NAME: "alice",
  GIT_COMMITTER_EMAIL: "alice@example.com",
};

/**
 * The environment of a spawned git: no variable of an outer git (a hook), none of the Mac's git
 * config or hooks, a fixed identity; then `extra` over it.
 */
export function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  return {
    ...env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    ...IDENTITY,
    ...extra,
  };
}

/** Whether two paths are the same directory entry on disk, by device and inode. */
export function sameFile(a: string, b: string): boolean {
  const first = statSync(a, { bigint: true });
  const second = statSync(b, { bigint: true });
  return first.dev === second.dev && first.ino === second.ino;
}

/**
 * Write Claude Code's own record of trusted folders (permissions reference, 2026-09-25:
 * `projects["<path>"].hasTrustDialogAccepted` in `~/.claude.json`).
 */
export function trust(home: string, paths: readonly string[], accepted = true): void {
  const projects: Record<string, { hasTrustDialogAccepted: boolean }> = {};
  for (const path of paths) {
    projects[realpathSync(path)] = { hasTrustDialogAccepted: accepted };
  }
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ projects }));
}

/** `git` run in `cwd` with `gitEnv`; its stdout, stripped. Throws when git fails. */
export function git(cwd: string, ...args: string[]): string {
  const out = execFileSync("git", ["-c", "protocol.file.allow=always", ...args], {
    cwd,
    env: gitEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return out.trim();
}

/**
 * `git` run with the epoch second `when` as its committer and author date: the time the reflog
 * records for what it does.
 */
export function gitAt(cwd: string, when: number, ...args: string[]): void {
  const env = gitEnv({
    GIT_COMMITTER_DATE: `${when} +0000`,
    GIT_AUTHOR_DATE: `${when} +0000`,
  });
  execFileSync("git", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
}

/** Commit a new file at the epoch second `when`; the commit's id. */
export function commitAt(root: string, name: string, when: number): string {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), "x\n");
  gitAt(root, when, "add", "-A");
  gitAt(root, when, "commit", "-q", "-m", name);
  return git(root, "rev-parse", "HEAD");
}

export function gitInit(path: string): string {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  return path;
}

/** A repository on `main` with one tracked file, `README`. */
export function committed(path: string): string {
  gitInit(path);
  writeFileSync(join(path, "README"), "one\n");
  git(path, "add", "-A");
  git(path, "commit", "-q", "-m", "x");
  return path;
}

export function addWorktree(repo: string, path: string): string {
  git(repo, "commit", "-q", "--allow-empty", "-m", "x");
  git(repo, "worktree", "add", "-q", path);
  return path;
}

/** A folder that is itself a git dir: HEAD, objects, refs and a config of its own. */
export function bareLayout(path: string, config: Record<string, string> = {}): string {
  const seed = committed(join(dirname(path), `${basename(path)}-seed`));
  renameSync(join(seed, ".git"), path);
  for (const [key, value] of Object.entries(config)) {
    git(path, "config", "-f", "config", key, value);
  }
  return path;
}

/** A folder git takes for a git dir by its entries alone: a HEAD, `objects` and `refs`. */
export function gitDirAt(path: string): string {
  mkdirSync(join(path, "objects"), { recursive: true });
  mkdirSync(join(path, "refs"));
  writeFileSync(join(path, "HEAD"), "ref: refs/heads/main\n");
  return path;
}

/** Whether git, run in `folder`, answers `rev-parse <asked>` with `claimed`. */
export function gitTakesItFor(folder: string, asked: string, claimed: string): boolean {
  return sameFile(git(folder, "rev-parse", "--path-format=absolute", asked), claimed);
}

export function gitFindsARepository(folder: string): boolean {
  const found = spawnSync("git", ["rev-parse", "--git-dir"], {
    cwd: folder,
    env: gitEnv(),
    stdio: "ignore",
  });
  return found.status === 0;
}

/**
 * A repository one level down the channel's folder, which is no repository itself, on the
 * branch `feature-x`.
 */
export function repoUnder(tmpPath: string): string {
  const repo = join(tmpPath, "app");
  execFileSync("git", ["init", "-q", "-b", "feature-x", repo], { env: gitEnv() });
  return repo;
}

/**
 * Puts first on `PATH`, for the test's length, a `git` that runs `rule` (shell) first: the rule may
 * exit or print in place of git, else the machine's `git` runs as it is. Set up the repositories
 * first: the helpers here run the same `git`.
 */
export function shimGit(t: TestContext, rule: string): void {
  const earlier = process.env.PATH;
  const dir = tempDirSync("pardner-test-shim-git-");
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const quoted = `'${real.replaceAll("'", "'\\''")}'`;
  writeFileSync(join(dir, "git"), `#!/bin/sh\n${rule}\nexec ${quoted} "$@"\n`);
  chmodSync(join(dir, "git"), 0o755);
  process.env.PATH = `${dir}:${earlier}`;
  t.after(() => {
    process.env.PATH = earlier;
  });
}

/** `shimGit` that exits 128 when `subcommand` is one of the arguments. */
export function gitFailing(t: TestContext, subcommand: string): void {
  shimGit(t, `for a in "$@"; do [ "$a" = ${subcommand} ] && exit 128; done`);
}

/**
 * `git <args>` in `work` with `input` on its standard input, read from a file: `execFileSync`'s own
 * `input` is a pipe that Node's synchronous spawn feeds in pieces once it passes the pipe's size, and
 * under load it stopped feeding, leaving git asleep on its stdin for ever (seen on 2026-12-05, 4 of 4
 * runs of a 100 KiB input hung within 410 tries with 12 busy loops running; none of 12,000 from a file).
 */
export function gitReading(
  work: string,
  args: string[],
  input: string | Buffer,
  env: Record<string, string> = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), "pardner-test-stdin-"));
  const file = join(dir, "input");
  writeFileSync(file, input);
  const fd = openSync(file, "r");
  try {
    return execFileSync("git", args, {
      cwd: work,
      env: gitEnv(env),
      stdio: [fd, "pipe", "pipe"],
      encoding: "utf8",
    }).trim();
  } finally {
    closeSync(fd);
    rmSync(dir, { recursive: true, force: true });
  }
}
