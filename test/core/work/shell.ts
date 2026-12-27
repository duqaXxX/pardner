/**
 * Shell commands run for the tests of the thread's mark: with a mark's variables they are a
 * thread's, without them the owner's in a terminal. Real git, with no configuration of the
 * machine's; every run ends within a time limit with its process group.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { gitEnv } from "../../support/git-layouts.ts";

/** The most a command of a test may run before its group is killed. */
const LIMIT_MS = 60_000;

/** A script whose git commands all succeed or end it: the files and commits are named `name`. */
export const commit = (name: string, message = name): string =>
  `echo ${name} > ${name}; git add ${name}; git commit -qm '${message}'`;

/**
 * The variables of a commit made an hour ago. git's log counts whole seconds, so a commit a test
 * makes before a thread's, in the same second, is one the design gives to the thread.
 */
export const anHourAgo = (): Record<string, string> => {
  const date = `${Math.floor(Date.now() / 1000) - 3600} +0000`;
  return { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
};

export interface Running {
  /** Resolves once the shell has exited: what it left behind runs on. */
  readonly done: Promise<{ readonly code: number | null; readonly stderr: string }>;
  /** Kills the shell's whole process group, and resolves once none of it is left. */
  kill(): Promise<void>;
}

/** Starts `script` in `cwd`, in a process group of its own, with `env` over a git environment. */
export function shell(script: string, cwd: string, env: Record<string, string> = {}): Running {
  const child = spawn("/bin/sh", ["-ec", script], {
    cwd,
    env: gitEnv(env),
    detached: true,
    stdio: ["ignore", "ignore", "pipe"],
  });
  const group = child.pid as number;
  const killGroup = () => {
    try {
      process.kill(-group, "SIGKILL");
    } catch {
      // Ended already.
    }
  };
  const limit = setTimeout(killGroup, LIMIT_MS);
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const done = new Promise<{ code: number | null; stderr: string }>((resolve) => {
    child.on("exit", (code) => {
      clearTimeout(limit);
      // Its last words may still be in the pipe, which a process left behind can hold open.
      setImmediate(() => {
        child.stderr.destroy();
        resolve({ code, stderr });
      });
    });
  });
  return {
    done,
    async kill() {
      killGroup();
      await done;
      await until(() => {
        try {
          process.kill(-group, 0);
          return false;
        } catch {
          return true;
        }
      }, "the group ends");
    },
  };
}

/** The owner's own command, in a terminal: no mark. */
export function terminal(script: string, cwd: string, env: Record<string, string> = {}): void {
  execFileSync("/bin/sh", ["-ec", script], {
    cwd,
    env: gitEnv(env),
    stdio: ["ignore", "ignore", "pipe"],
    timeout: LIMIT_MS,
  });
}

/** Waits for `ready`, checked often, for 30 seconds at most. */
export async function until(ready: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!ready()) {
    assert.ok(Date.now() < deadline, `waited too long: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * A program that holds git while a test acts: run with `HOLD` naming a folder, it says it started
 * (`started`) and waits for `go`, once; without `HOLD` it does nothing. A hook, an editor, a
 * signing program or an `--exec` of a rebase.
 */
export function holdScript(path: string): string {
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      '[ -n "$HOLD" ] && [ ! -e "$HOLD/started" ] || exit 0',
      'touch "$HOLD/started"',
      'n=0; while [ ! -e "$HOLD/go" ] && [ $n -lt 1200 ]; do sleep 0.05; n=$((n+1)); done',
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return path;
}

/** Waits for the program `holdScript` wrote to be holding git. */
export const held = (folder: string): Promise<void> =>
  until(() => existsSync(join(folder, "started")), "git is held");

export const release = (folder: string): void => writeFileSync(join(folder, "go"), "");

/** What a command can write to a socket by itself; resolves once the reader has closed it. */
export const send = (socket: string, text: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const client = connect(socket, () => client.end(text));
    client.on("error", reject);
    client.on("close", () => resolve());
    client.resume();
  });
