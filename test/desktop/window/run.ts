/**
 * Runs Electron for a test: one process group, a time limit that kills the whole group, a guard
 * that kills it when the test process is gone, and a folder of the run's own for the data folder,
 * the result and the network log.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Socket } from "node:net";
import { join } from "node:path";
import { electronBinary } from "../../../desktop/build/electron-binary.ts";
import type { Options } from "../../../desktop/main/app.ts";
import { alive } from "../../support/processes.ts";
import { tempDirSync } from "../../support/temp.ts";

const HERE = import.meta.dirname;

/** How long one run may take before its whole process group is killed. */
export const LIMIT_MS = 180_000;
/** How long past that limit a run waits before it ends itself, when its caller has not ended it. */
export const SELF_END_GRACE_MS = 5_000;

export interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** The guard of each run, for `finish` to dismiss. */
const guards = new WeakMap<ChildProcess, ChildProcess>();

/** Waits for the child, and ends its group (the helper processes) when it ends or overruns. */
export function finish(child: ChildProcess, limitMs = LIMIT_MS): Promise<Exit> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    // A character of several bytes may arrive in two chunks.
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    const kill = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {}
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, limitMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      kill();
      // The group was just killed: nothing is left for the guard.
      guards.get(child)?.kill("SIGKILL");
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}

/**
 * Kills `child`'s group once this process is gone, however it ended: a `timeout` around the tests
 * does not reach that group, and a main process that hangs runs none of its own timers. The guard
 * is a shell in a group of its own, so that the same `timeout` does not reach it either; its `read`
 * returns when the pipe from this process closes.
 */
function guard(child: ChildProcess, group: number): void {
  const watcher = spawn(
    "/bin/sh",
    ["-c", 'read -r _; kill -s KILL -- "-$1"', "sh", String(group)],
    { detached: true, stdio: ["pipe", "ignore", "ignore"] },
  );
  // Neither the shell nor its pipe holds this process up.
  watcher.unref();
  (watcher.stdin as Socket).unref();
  guards.set(child, watcher);
  // With nothing left in the group, the guard goes before the group's number can be another's. A member
  // that holds none of the pipes outlives `close`, and the guard stays for it.
  child.once("close", () => {
    if (!alive(-group)) watcher.kill("SIGKILL");
  });
}

/**
 * Starts an executable as the leader of a process group of its own, which does not outlive this
 * process; `stdin` is open for a driver that is sent commands.
 */
export function launch(
  file: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
  stdin: "ignore" | "pipe" = "ignore",
): ChildProcess {
  const child = spawn(file, args, {
    detached: true,
    stdio: [stdin, "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
  if (child.pid !== undefined) guard(child, child.pid);
  return child;
}

export interface Scenario {
  /** The scenario's file in `scenarios/`, without its extension. */
  name: string;
  options?: Options;
  /** What the scenario is told: the page to load, for one. */
  params?: unknown;
  /** Chromium switches, such as `--log-net-log=<file>`. */
  switches?: string[];
  /** The data folder; a folder of the run's own when not given. */
  userData?: string;
  limitMs?: number;
  /** The app waits after `ready` for a second instance before it goes on (see `entry.ts`). */
  holdReady?: boolean;
  /** The scenario reads commands from its stdin (the page driver's). */
  interactive?: boolean;
  /** The Electron executable, in place of the installed one: a copy with an identifier of its own has its own preferences. */
  binary?: string;
}

/** The limit of a scenario's run. */
const limitOf = (scenario: Scenario): number => scenario.limitMs ?? LIMIT_MS;

export interface Outcome {
  exit: Exit;
  result: unknown;
  userData: string;
}

/**
 * Starts `scenario.name` in a hidden window of a fresh data folder and leaves it to the caller, who
 * ends its process group: for a test that ends the app's main process alone and watches what stays.
 */
export function spawnScenario(scenario: Scenario): {
  userData: string;
  child: ChildProcess;
  /** The file the scenario's return is written to. */
  result: string;
} {
  const folder = tempDirSync("pardner-test-window-");
  const userData = scenario.userData ?? join(folder, "data");
  const result = join(folder, "result.json");
  const run = {
    options: { userData, hidden: true, ...scenario.options },
    scenario: join(HERE, "scenarios", `${scenario.name}.ts`),
    params: scenario.params,
    limitMs: limitOf(scenario) + SELF_END_GRACE_MS,
    holdReady: scenario.holdReady,
    interactive: scenario.interactive,
    result,
  };
  const child = launch(
    scenario.binary ?? electronBinary(),
    [join(HERE, "entry.ts"), ...(scenario.switches ?? [])],
    { PARDNER_TEST_RUN: JSON.stringify(run) },
    scenario.interactive ? "pipe" : "ignore",
  );
  return { userData, child, result };
}

/** Starts `scenario.name` in a hidden window of a fresh data folder; `done` has what it wrote. */
export function startScenario(scenario: Scenario): {
  userData: string;
  done: Promise<Outcome>;
  child: ChildProcess;
} {
  const { userData, child, result } = spawnScenario(scenario);
  const limitMs = limitOf(scenario);
  const done = finish(child, limitMs).then((exit) => {
    // The end of the standard error alone reads as the cause: a run that passed its limit says that first.
    const killed = exit.timedOut ? `killed at its limit of ${limitMs} ms\n` : "";
    let parsed: unknown = { error: `no result: ${killed}${exit.stderr.slice(-400)}` };
    try {
      parsed = JSON.parse(readFileSync(result, "utf8"));
    } catch {}
    return { exit, result: parsed, userData };
  });
  return { userData, done, child };
}

/** Runs `scenario.name` to its end and returns what it wrote. */
export function runScenario(scenario: Scenario): Promise<Outcome> {
  return startScenario(scenario).done;
}
