// The slowest test files of a `node --test` run, as a Markdown table in the job summary of the CI step
// that ran it, and the arguments that add this reporter to a run. It fails nothing and stores nothing.
//
// Node sends a `test:summary` event for each file when files run in processes of their own, and one more,
// with no file, for the whole run (nodejs.org/api/test.html, `test:summary`; seen on 26.15.1 and on
// Electron's 24.24.0, 2026-12-26). A file whose process died sends none: the run is red and names it.
//
// Plain JavaScript importing Node's standard library only, like the other scripts here.
import { relative } from "node:path";

const ROWS = 20;

/**
 * The arguments that add this reporter to a `node --test` run whose environment `env` names a step
 * summary: `spec` still writes to stdout, and the table goes to that file. Without one, none.
 */
export function reporterArgs(env) {
  const summary = env.GITHUB_STEP_SUMMARY;
  if (!summary) return [];
  return [
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    `--test-reporter=${import.meta.url}`,
    `--test-reporter-destination=${summary}`,
  ];
}

/** The reporter: the 20 slowest files by their test time, or nothing when no file sent its summary. */
export default async function* slowestFiles(source) {
  const files = [];
  for await (const { type, data } of source) {
    if (type === "test:summary" && data.file !== undefined) files.push(data);
  }
  if (files.length === 0) return;
  files.sort((a, b) => b.duration_ms - a.duration_ms);
  const rows = files
    .slice(0, ROWS)
    .map((file) => `| ${relative(process.cwd(), file.file)} | ${(file.duration_ms / 1000).toFixed(1)} |`);
  // The Node names the step: a job runs the suite on the floor and then on Electron's.
  yield [
    `### Slowest test files (Node ${process.versions.node})`,
    "",
    "| File | Test time (s), without the process's start and the imports |",
    "|---|---:|",
    ...rows,
    "",
    "",
  ].join("\n");
}
