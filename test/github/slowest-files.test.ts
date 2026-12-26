/**
 * The list of a run's slowest test files (`.github/scripts/slowest-files.mjs`): a `node --test` reporter that
 * writes a Markdown table to the job summary of a CI step, and the arguments that add it to a run.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { tempDirSync } from "../support/temp.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const MODULE = join(ROOT, ".github", "scripts", "slowest-files.mjs");

interface Reporter {
  reporterArgs: (env: Record<string, string>) => string[];
  default: (source: AsyncIterable<{ type: string; data: object }>) => AsyncIterable<string>;
}

const load = async (path = MODULE): Promise<Reporter> =>
  (await import(pathToFileURL(path).href)) as Reporter;

test("with GITHUB_STEP_SUMMARY set, a run keeps its spec output and adds the list to that file", async () => {
  const { reporterArgs } = await load();
  assert.deepEqual(reporterArgs({ GITHUB_STEP_SUMMARY: "/a b/summary.md" }), [
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    `--test-reporter=${pathToFileURL(MODULE).href}`,
    "--test-reporter-destination=/a b/summary.md",
  ]);
});

test("with GITHUB_STEP_SUMMARY unset or empty, a run takes no reporter of ours", async () => {
  const { reporterArgs } = await load();
  assert.deepEqual(reporterArgs({}), []);
  assert.deepEqual(reporterArgs({ GITHUB_STEP_SUMMARY: "" }), []);
});

/** What the reporter writes for `events`. */
async function written(events: { type: string; data: object }[]): Promise<string> {
  const { default: report } = await load();
  async function* source() {
    yield* events;
  }
  let text = "";
  for await (const chunk of report(source())) text += chunk;
  return text;
}

/**
 * The `test:summary` event of one file, as Node 26.15.1 and Electron's Node 24.24.0 send it when a file runs in a
 * process of its own (`TestSummary` of `@types/node`, and a run of each, 2026-12-26). The one of the whole run has
 * no `file`.
 */
const summary = (file: string | undefined, duration_ms: number) => ({
  type: "test:summary",
  data: { success: true, counts: { tests: 1, failed: 0 }, duration_ms, file, entryFile: file },
});

const rows = (text: string): string[] => text.split("\n").filter((line) => /^\| test/.test(line));

test("the list holds the 20 slowest files, the slowest first, by their path from the run's folder", async () => {
  const file = (n: number) => join(process.cwd(), "test", `${n}.test.ts`);
  // Files 1 to 22, each taking its number of seconds, in no order.
  const order = Array.from({ length: 22 }, (_, i) => ((i * 7) % 22) + 1);
  const text = await written([
    ...order.map((n) => summary(file(n), n * 1000 + 40)),
    { type: "test:pass", data: { name: "a test", file: file(99), duration_ms: 99_000 } },
    summary(undefined, 500_000),
  ]);
  assert.match(text, /^### Slowest test files \(Node \d+\.\d+\.\d+\)\n\n\| File \| /);
  assert.match(text, /Test time \(s\), without the process's start and the imports/);
  assert.deepEqual(
    rows(text),
    Array.from({ length: 20 }, (_, i) => `| test/${22 - i}.test.ts | ${22 - i}.0 |`),
  );
  assert.ok(text.endsWith("\n\n"), "what follows in the summary starts a block of its own");
});

test("fewer files than 20 are all listed, and a run that sends none for a file writes nothing", async () => {
  const one = await written([summary(join(process.cwd(), "test", "a dir", "é.test.ts"), 1250)]);
  assert.deepEqual(rows(one), ["| test/a dir/é.test.ts | 1.3 |"]);
  // With every file in one process (`--test-isolation=none`) there is the whole run's event alone.
  assert.equal(await written([summary(undefined, 1000)]), "");
  assert.equal(await written([]), "");
});

test("a real run writes the table, with a failed file in it and a file whose process died left out", () => {
  const root = tempDirSync("pardner-test-slowest-");
  // The module's own path holds a space and a letter outside ASCII, as a checkout's may.
  const scripts = join(root, "a dir é");
  mkdirSync(scripts);
  mkdirSync(join(root, "test"));
  copyFileSync(MODULE, join(scripts, "slowest-files.mjs"));
  const body = (code: string) =>
    `import { test } from "node:test";\ntest("t", async () => { ${code} });\n`;
  for (const [name, code] of [
    ["slow", "await new Promise((resolve) => setTimeout(resolve, 1500));"],
    ["quick", ""],
    ["red", 'throw new Error("red");'],
    ["dies", "process.exit(3);"],
  ] as const) {
    writeFileSync(join(root, "test", `${name}.test.ts`), body(code));
  }
  const file = join(root, "summary.md");
  const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_STEP_SUMMARY: file };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_OPTIONS;
  const script = `
    const { reporterArgs } = await import(${JSON.stringify(pathToFileURL(join(scripts, "slowest-files.mjs")).href)});
    const { spawnSync } = await import("node:child_process");
    const run = spawnSync(process.execPath, ["--test", ...reporterArgs(process.env), "test/*.test.ts"], { stdio: "inherit" });
    process.exit(run.status);
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "--eval", script], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(run.status, 1, run.stderr);
  // The spec reporter still says everything on stdout.
  assert.match(run.stdout, /^ℹ tests 4$/m);
  const table = rows(readFileSync(file, "utf8"));
  assert.equal(table.length, 3, table.join("\n"));
  assert.match(table[0] ?? "", /^\| test\/slow\.test\.ts \| \d+\.\d \|$/);
  assert.ok(table.some((row) => row.startsWith("| test/red.test.ts |")));
  assert.ok(!table.some((row) => row.includes("dies")));
});

test("each script that runs `node --test` adds the reporter, and Electron's gives each file a process", () => {
  for (const script of [
    ".github/scripts/run-tests.mjs",
    "desktop/build/test-desktop.ts",
    "desktop/build/test-electron-node.ts",
  ]) {
    assert.match(
      readFileSync(join(ROOT, script), "utf8"),
      /\.\.\.reporterArgs\(process\.env\)/,
      script,
    );
  }
  // The list is of the files that ran in processes of their own: with all of them in one, it is empty.
  assert.doesNotMatch(
    readFileSync(join(ROOT, "desktop/build/test-electron-node.ts"), "utf8"),
    /--test-isolation/,
  );
});
