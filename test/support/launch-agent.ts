/**
 * What the tests of the LaunchAgents share: a `Run` that records its calls, and a temporary home.
 * Nothing real runs.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run } from "../../src/host/service/seam.ts";

export interface Call {
  command: string;
  args: readonly string[];
}

/** A `Run` that records every call; what `answer` leaves out is status 0 with no output. */
export function recordingRun(
  answer: (command: string, args: readonly string[]) => Partial<ReturnType<Run>> | undefined,
): Run & { calls: Call[] } {
  const calls: Call[] = [];
  const run: Run = (command, args) => {
    calls.push({ command, args });
    return { status: 0, stdout: "", stderr: "", ...answer(command, args) };
  };
  return Object.assign(run, { calls });
}

/**
 * A temporary folder that stands for the owner's home, or `inside` it, removed after the test. A
 * test that took the rights of `Library` or `LaunchAgents` away gets them back before the removal.
 */
export function home(t: { after(fn: () => void): void }, inside = ""): string {
  const root = mkdtempSync(join(tmpdir(), "pardner-test-home-"));
  const path = join(root, inside);
  mkdirSync(path, { recursive: true });
  t.after(() => {
    for (const folder of [join(path, "Library"), join(path, "Library", "LaunchAgents")]) {
      if (existsSync(folder)) chmodSync(folder, 0o700);
    }
    rmSync(root, { recursive: true, force: true });
  });
  return path;
}
