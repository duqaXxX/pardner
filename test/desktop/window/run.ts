/**
 * Runs Electron for a test: one process group, a time limit that kills the whole group, and a
 * folder of the run's own for the data folder, the result and the network log.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { electronBinary } from "../../../desktop/build/electron-binary.ts";
import type { Options } from "../../../desktop/main/app.ts";
import { tempDirSync } from "../../support/temp.ts";

const HERE = import.meta.dirname;

/** How long one run may take before its whole process group is killed. */
export const LIMIT_MS = 60_000;
/** How long past that limit a run waits before it ends itself: the test that started it may have been killed. */
export const SELF_END_GRACE_MS = 5_000;

export interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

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
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}

/** Starts an executable as the leader of a process group of its own; `stdin` is open for a driver that is sent commands. */
export function launch(
  file: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
  stdin: "ignore" | "pipe" = "ignore",
): ChildProcess {
  return spawn(file, args, {
    detached: true,
    stdio: [stdin, "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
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
  const folder = tempDirSync("pardner-window-");
  const userData = scenario.userData ?? join(folder, "data");
  const result = join(folder, "result.json");
  const run = {
    options: { userData, hidden: true, ...scenario.options },
    scenario: join(HERE, "scenarios", `${scenario.name}.ts`),
    params: scenario.params,
    limitMs: (scenario.limitMs ?? LIMIT_MS) + SELF_END_GRACE_MS,
    holdReady: scenario.holdReady,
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
  const done = finish(child, scenario.limitMs).then((exit) => {
    let parsed: unknown = { error: `no result: ${exit.stderr.slice(-400)}` };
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
