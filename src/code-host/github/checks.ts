/** The checks of a pull request, read from gh's `statusCheckRollup`, for the panel's row and the item's card. */
import type { Check, Checks } from "../seam.ts";
import { object, text } from "./read.ts";

const FAILED = new Set([
  "FAILURE",
  "ERROR",
  "TIMED_OUT",
  "CANCELLED",
  "STARTUP_FAILURE",
  "ACTION_REQUIRED",
]);
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/**
 * The newest run of each check, as `gh pr checks` keeps them (cli/cli `pkg/cmd/pr/checks/aggregate.go`,
 * `eliminateDuplicates`, trunk 9171e63e, 2026-12-03): a status context by its `context`, a check run
 * by its name, workflow and event; the latest `startedAt` wins, a run with none is the oldest, and of
 * equal starts the first in the list stays. `gh --json statusCheckRollup`, which the lists and the
 * cards read, carries no event: there a run is kept by its name and workflow.
 */
export function newestRuns(rollup: readonly unknown[]): Record<string, unknown>[] {
  const started = (check: Record<string, unknown>) => Date.parse(text(check.startedAt)) || 0;
  const seen = new Set<string>();
  const kept: Record<string, unknown>[] = [];
  for (const check of rollup.map(object).sort((a, b) => started(b) - started(a))) {
    const context = text(check.context);
    const run = `run:${text(check.name)}/${text(check.workflowName)}/${text(check.event)}`;
    const key = context === "" ? run : `status:${context}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(check);
  }
  return kept;
}

/** A check's state in GitHub's words: a status context has a `state`; a check run is done when it has a `conclusion`. */
function rawState(check: Record<string, unknown>): string {
  if (check.__typename === "StatusContext") return text(check.state);
  return text(check.status) === "COMPLETED" ? text(check.conclusion) : "PENDING";
}

/** The state of one check of the rollup, as the contract names it. */
export function checkStateOf(check: Record<string, unknown>): Check["state"] {
  const raw = rawState(check);
  if (FAILED.has(raw)) return "fail";
  if (!PASSED.has(raw)) return "pending";
  return raw === "SKIPPED" ? "skipped" : raw === "NEUTRAL" ? "neutral" : "pass";
}

/** The newest run of each check of a rollup, and their count. */
function tally(rollup: unknown): { runs: Record<string, unknown>[]; checks: Checks } {
  const runs = Array.isArray(rollup) ? newestRuns(rollup) : [];
  const states = runs.map(checkStateOf);
  const failing = states.filter((state) => state === "fail").length;
  const pending = states.filter((state) => state === "pending").length;
  const passed = states.length - failing - pending;
  return { runs, checks: { failing, pending, passed, all: states.length } };
}

/** A pull request's checks from gh's `statusCheckRollup`, counted over the newest run of each. */
export function countChecks(rollup: unknown): Checks {
  return tally(rollup).checks;
}

/**
 * `countChecks`, with `endedAt`: when the newest of those checks ended, in milliseconds, from the
 * `completedAt` of each. Absent with no check, while one is pending, and when one says no time, or
 * one before 1970, which the protocol's count refuses as a negative value.
 */
export function checksWithEnd(rollup: unknown): Checks {
  const { runs, checks } = tally(rollup);
  if (checks.all === 0 || checks.pending > 0) return checks;
  const ends = runs.map((run) => Date.parse(text(run.completedAt)));
  // NaN, of a time that is missing or does not parse, is not 0 or more.
  return ends.every((end) => end >= 0) ? { ...checks, endedAt: Math.max(...ends) } : checks;
}
