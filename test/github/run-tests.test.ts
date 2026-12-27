/**
 * The suite's runner (`.github/scripts/run-tests.mjs`), run on small scratch suites: each run has
 * a temp folder of its own, and takes the files its arguments and variables name.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { gitEnv } from "../support/git-layouts.ts";
import { tempDirSync } from "../support/temp.ts";

const RUNNER = join(import.meta.dirname, "..", "..", ".github", "scripts", "run-tests.mjs");

interface Run {
  code: number | null;
  stderr: string;
}

/**
 * The environment of a run the way a contributor's terminal has it, whatever starts this suite: a
 * hook hands every git an absolute `GIT_DIR`, CI sets `CI`, and a test file started by
 * `node --test` carries `NODE_TEST_CONTEXT`, which makes a nested `node --test` run no tests; the
 * floor job's `PARDNER_TEST_SKIP_DIRS` would make a scratch suite refuse a directory it has not, and
 * the part a CI job takes (`PARDNER_TEST_PART`) would leave a scratch suite's files out. A CI step's
 * `GITHUB_STEP_SUMMARY` would have a scratch run write its list over the step's own.
 */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = gitEnv();
  delete env.NODE_TEST_CONTEXT;
  delete env.CI;
  // The floor job sets it for its own run, and a scratch suite has no `desktop` directory.
  delete env.PARDNER_TEST_SKIP_DIRS;
  delete env.PARDNER_TEST_PART;
  delete env.GITHUB_STEP_SUMMARY;
  return Object.assign(env, extra);
}

/** Starts the runner in `cwd`; the result settles when it exits. */
function start(
  cwd: string,
  args: string[] = [],
  env: Record<string, string> = {},
): { child: ChildProcess; done: Promise<Run> } {
  const child = spawn(process.execPath, [RUNNER, ...args], {
    cwd,
    env: cleanEnv(env),
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const done = new Promise<Run>((resolveRun) => {
    child.on("close", (code) => resolveRun({ code, stderr }));
  });
  return { child, done };
}

/** A scratch suite: a folder with the given files under `test/`; `raw` are more files, by path. */
function suite(files: Record<string, string>, raw: Record<string, string> = {}): string {
  const root = tempDirSync("pardner-test-runner-suite-");
  mkdirSync(join(root, "test"));
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(root, "test", `${name}.test.ts`), body);
  }
  for (const [path, body] of Object.entries(raw)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

/**
 * A scratch test that writes what its process sees of the temp folder to `SYNC_DIR/seen.json`. The
 * write goes by rename, so a reader that sees the file sees all of it (a plain write shows an empty
 * file first).
 */
const SEES_TMP = `
import { test } from "node:test";
import { renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("sees its temp folder", () => {
  const { TMPDIR, TMP, TEMP } = process.env;
  const file = join(process.env.SYNC_DIR, "seen.json");
  writeFileSync(\`\${file}.tmp\`, JSON.stringify({ TMPDIR, TMP, TEMP, tmpdir: tmpdir() }));
  renameSync(\`\${file}.tmp\`, file);
});
`;

/** A scratch test that waits until `SYNC_DIR/<name>` exists. */
const WAIT_FOR = `
import { existsSync as exists } from "node:fs";
import { join as joinPath } from "node:path";
async function waitFor(name) {
  const file = joinPath(process.env.SYNC_DIR, name);
  for (let i = 0; i < 600 && !exists(file); i++) await new Promise((r) => setTimeout(r, 50));
  if (!exists(file)) throw new Error(\`never saw \${name}\`);
}
`;

interface Seen {
  TMPDIR: string;
  TMP: string;
  TEMP: string;
  tmpdir: string;
}

function seen(sync: string): Seen {
  return JSON.parse(readFileSync(join(sync, "seen.json"), "utf8")) as Seen;
}

test("a run's tests get a temp folder of their own, short, and it is removed at the end", async () => {
  const sync = tempDirSync("pardner-test-runner-sync-");
  const { code } = await start(suite({ sees: SEES_TMP }), [], { SYNC_DIR: sync }).done;
  assert.equal(code, 0);
  const folder = seen(sync);
  assert.equal(folder.TMPDIR, folder.tmpdir);
  assert.equal(folder.TMP, folder.tmpdir);
  assert.equal(folder.TEMP, folder.tmpdir);
  if (process.platform === "win32") {
    assert.ok(folder.tmpdir.startsWith(tmpdir()), folder.tmpdir);
  } else {
    // Short, for the 103 usable bytes on macOS, 107 on Linux of a Unix socket path (src/core/lock.ts).
    assert.match(folder.tmpdir, /^\/tmp\/pt-[A-Za-z0-9]{6}$/);
  }
  assert.ok(!existsSync(folder.tmpdir), "the run's temp folder is left behind");
});

/**
 * A scratch test that makes a folder under `tmpdir()`, gives it `chmod 0o2700` and writes the mode
 * it reads back to `SYNC_DIR/mode`. A group the user is not a member of makes `chmod` drop setgid.
 */
const SETGID = `
import { test } from "node:test";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("keeps setgid", () => {
  const folder = mkdtempSync(join(tmpdir(), "pardner-test-setgid-"));
  try {
    chmodSync(folder, 0o2700);
    writeFileSync(join(process.env.SYNC_DIR, "mode"), String(statSync(folder).mode & 0o7777));
  } finally {
    rmSync(folder, { recursive: true });
  }
});
`;

test("a folder a test makes in the run's temp folder keeps setgid after a chmod", async (t) => {
  if (process.platform === "win32") return t.skip("Windows has no setgid bit");
  const sync = tempDirSync("pardner-test-runner-sync-");
  const { code } = await start(suite({ setgid: SETGID }), [], { SYNC_DIR: sync }).done;
  assert.equal(code, 0);
  // macOS gives a new folder its parent's group, and /tmp's is `wheel`, which the user is not in.
  assert.equal(Number(readFileSync(join(sync, "mode"), "utf8")), 0o2700);
});

/** Waits until a scratch test has written `seen.json`, then returns what it saw. */
async function seenOnceWaiting(sync: string): Promise<Seen> {
  for (let i = 0; i < 200 && !existsSync(join(sync, "seen.json")); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  return seen(sync);
}

const WAITING = `${SEES_TMP}${WAIT_FOR}\ntest("waits", () => waitFor("never"));\n`;

test("the temp folder is removed when the suite fails", async () => {
  const sync = tempDirSync("pardner-test-runner-sync-");
  const failing = `${SEES_TMP}\ntest("fails", () => { throw new Error("red"); });\n`;
  const red = await start(suite({ sees: failing }), [], { SYNC_DIR: sync }).done;
  assert.equal(red.code, 1);
  assert.ok(!existsSync(seen(sync).tmpdir), "a failed run left its temp folder");
});

test("the temp folder is removed when the run is stopped by a signal", async (t) => {
  if (process.platform === "win32") return t.skip("no POSIX signals");
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGALRM"] as const) {
    const sync = tempDirSync("pardner-test-runner-sync-");
    const run = start(suite({ sees: WAITING }), [], { SYNC_DIR: sync });
    const folder = (await seenOnceWaiting(sync)).tmpdir;
    assert.ok(existsSync(folder));
    run.child.kill(signal);
    assert.equal((await run.done).code, 1, signal);
    assert.ok(!existsSync(folder), `a run stopped by ${signal} left its temp folder`);
  }
});

/**
 * A scratch test that writes its pid to `SYNC_DIR/pid-<name>`, then keeps re-making the run's
 * temp folder for a few seconds, as a test that is still running does.
 */
const keepsRunning = (name: string) => `
import { test } from "node:test";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("keeps running", async () => {
  writeFileSync(join(process.env.SYNC_DIR, "folder"), tmpdir());
  const pid = join(process.env.SYNC_DIR, "pid-${name}");
  writeFileSync(\`\${pid}.tmp\`, String(process.pid));
  renameSync(\`\${pid}.tmp\`, pid);
  for (let i = 0; i < 100; i++) {
    mkdirSync(join(tmpdir(), "again"), { recursive: true });
    await new Promise((r) => setTimeout(r, 50));
  }
});
`;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("no test process outlives a run stopped by a signal, and the temp folder stays gone", async (t) => {
  if (process.platform === "win32") return t.skip("no POSIX signals");
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGALRM"] as const) {
    const sync = tempDirSync("pardner-test-runner-sync-");
    const run = start(suite({ a: keepsRunning("a"), b: keepsRunning("b") }), [], {
      SYNC_DIR: sync,
    });
    for (
      let i = 0;
      i < 200 && !(existsSync(join(sync, "pid-a")) && existsSync(join(sync, "pid-b")));
      i++
    ) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const pids = ["a", "b"].map((name) => Number(readFileSync(join(sync, `pid-${name}`), "utf8")));
    const folder = readFileSync(join(sync, "folder"), "utf8");
    run.child.kill(signal);
    await run.done;
    // The tests get a moment to follow their parent, which is not part of what is asserted.
    for (let i = 0; i < 60 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 50));
    const left = pids.filter(alive);
    for (const pid of left) process.kill(pid, "SIGKILL");
    assert.deepEqual(left, [], `a test process outlived a run stopped by ${signal}`);
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(!existsSync(folder), `the temp folder came back after a run stopped by ${signal}`);
  }
});

test("the temp folder is removed when the tests' process dies by a signal the runner does not send", async (t) => {
  if (process.platform === "win32") return t.skip("no POSIX signals");
  const sync = tempDirSync("pardner-test-runner-sync-");
  // The test file's parent is the `node --test` process the runner started.
  const killing = `${SEES_TMP}\ntest("kills its runner", () => { process.kill(process.ppid, "SIGKILL"); });\n`;
  const { code } = await start(suite({ sees: killing }), [], { SYNC_DIR: sync }).done;
  assert.equal(code, 1);
  assert.ok(!existsSync(seen(sync).tmpdir), "a run whose tests were killed left its temp folder");
});

test("a run says why when it cannot make its temp folder", async (t) => {
  if (process.platform === "win32") return t.skip("the folder comes from os.tmpdir()");
  const sync = tempDirSync("pardner-test-runner-sync-");
  const preload = join(sync, "no-mkdtemp.cjs");
  writeFileSync(
    preload,
    `const fs = require("node:fs");
fs.mkdtempSync = () => { throw new Error("EACCES: permission denied"); };
require("node:module").syncBuiltinESMExports();
`,
  );
  const { code, stderr } = await start(suite({ ok: PASSING }), [], {
    NODE_OPTIONS: `--require ${preload}`,
  }).done;
  assert.equal(code, 1);
  assert.match(stderr, /could not make its temp folder in \/tmp: EACCES/);
  assert.ok(!stderr.includes("    at "), `a stack trace: ${stderr}`);
});

test("a test that leaks into its own temp folder fails its run, and the folder is removed", async () => {
  const sync = tempDirSync("pardner-test-runner-sync-");
  const leaking = `${SEES_TMP}
import { mkdtempSync } from "node:fs";
test("leaks", () => { mkdtempSync(join(tmpdir(), "pardner-test-leaked-")); });
`;
  const { code, stderr } = await start(suite({ sees: leaking }), [], { SYNC_DIR: sync }).done;
  assert.equal(code, 1);
  const { tmpdir: folder } = seen(sync);
  assert.match(stderr, /The suite left 1 new entries in /);
  assert.ok(stderr.includes(folder), stderr);
  assert.match(stderr, /^ {2}pardner-test-leaked-/m);
  assert.ok(!existsSync(folder), "a leaking run left its temp folder");
});

test("two runs at the same time do not fail each other with their temp entries", async () => {
  // The shared temp folder of the machine, as the runner's own process sees it. Run A waits in it
  // while run B, another session's suite, makes a `pardner-*` entry in its temp folder, and B keeps
  // that entry until A has ended: what A's snapshots of a shared folder would have counted.
  const sync = tempDirSync("pardner-test-runner-sync-");
  const shared = join(sync, "shared");
  mkdirSync(shared);
  const env = { SYNC_DIR: sync, TMPDIR: shared, TMP: shared, TEMP: shared };
  const a = suite({
    a: `import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
${WAIT_FOR}
test("a waits for b's entry", async () => {
  writeFileSync(join(process.env.SYNC_DIR, "a-started"), "");
  await waitFor("b-made");
});
`,
  });
  const b = suite({
    b: `import { test } from "node:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
${WAIT_FOR}
test("b keeps an entry until a has ended", async () => {
  await waitFor("a-started");
  const entry = join(tmpdir(), "pardner-test-b-working");
  mkdirSync(entry);
  writeFileSync(join(process.env.SYNC_DIR, "b-made"), "");
  await waitFor("a-ended");
  rmSync(entry, { recursive: true });
});
`,
  });
  const runA = start(a, [], env);
  const runB = start(b, [], env);
  const resultA = await runA.done;
  writeFileSync(join(sync, "a-ended"), "");
  const resultB = await runB.done;
  assert.equal(resultA.code, 0, resultA.stderr);
  assert.equal(resultB.code, 0, resultB.stderr);
  // Only Windows makes the run's folder inside the machine's: nothing may stay in it there.
  if (process.platform === "win32") assert.deepEqual(readdirSync(shared), []);
});

/** A scratch file of two tests, each writing a mark file in `SYNC_DIR` when it runs. */
const TWO_MARKS = `
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
test("first one", () => { writeFileSync(join(process.env.SYNC_DIR, "ran-first"), ""); });
test("second one", () => { writeFileSync(join(process.env.SYNC_DIR, "ran-second"), ""); });
`;

test("a test flag in the arguments reaches the tests: a skipped test does not run", async () => {
  // The summary cannot show it: it leaves a skipped test out or counts its file as passed, so a mark file is read.
  const sync = tempDirSync("pardner-test-runner-sync-");
  const skipping = await start(suite({ marks: TWO_MARKS }), ["--test-skip-pattern=^first one$"], {
    SYNC_DIR: sync,
  }).done;
  assert.equal(skipping.code, 0, skipping.stderr);
  assert.ok(!existsSync(join(sync, "ran-first")), "the skipped test ran");
  assert.ok(existsSync(join(sync, "ran-second")), "the other test did not run");

  const whole = tempDirSync("pardner-test-runner-sync-");
  assert.equal((await start(suite({ marks: TWO_MARKS }), [], { SYNC_DIR: whole }).done).code, 0);
  assert.ok(existsSync(join(whole, "ran-first")) && existsSync(join(whole, "ran-second")));
});

// ---- which files a run takes, and how it ends

const PASSING = `import { test } from "node:test";\ntest("passes", () => {});\n`;

test("a temp folder a test removed does not fail a passing run", async () => {
  const sync = tempDirSync("pardner-test-runner-sync-");
  const removing = suite({
    sees: `${SEES_TMP}
import { rmSync } from "node:fs";
test("removes the run's temp folder", () => { rmSync(tmpdir(), { recursive: true }); });
`,
  });
  const result = await start(removing, [], { SYNC_DIR: sync }).done;
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!existsSync(seen(sync).tmpdir));
});

const unsetOrEmpty: Record<string, string>[] = [{}, { PARDNER_TEST_SKIP_DIRS: "" }];

const RED = `import { test } from "node:test";\ntest("x", () => { throw new Error("red"); });\n`;

test("PARDNER_TEST_SKIP_DIRS leaves a directory of test/ out", async () => {
  const files = { ok: PASSING };
  const raw = { "test/skipped/red.test.ts": RED, "test/kept/ok.test.ts": PASSING };
  // The directory is run when the variable is unset or empty.
  for (const env of unsetOrEmpty) {
    const root = suite(files, raw);
    assert.equal((await start(root, [], env).done).code, 1, JSON.stringify(env));
  }
  const skipping = suite(files, raw);
  assert.equal((await start(skipping, [], { PARDNER_TEST_SKIP_DIRS: "skipped" }).done).code, 0);
});

test("PARDNER_TEST_SKIP_DIRS naming no directory of test/ ends the run at once, naming it", async () => {
  const root = suite({ ok: PASSING }, { "test/skipped/red.test.ts": RED });
  const { code, stderr } = await start(root, [], { PARDNER_TEST_SKIP_DIRS: "skiped" }).done;
  assert.equal(code, 1);
  assert.match(stderr, /"skiped"/);
});

/** A scratch test that writes `SYNC_DIR/ran-<name>` when it runs. */
const marks = (name: string) => `import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
test("runs", () => { writeFileSync(join(process.env.SYNC_DIR, "ran-${name}"), ""); });
`;

/** A file at the root of `test/`, one in a folder of Linux's part, and one beside it for macOS. */
const PARTS = {
  "test/desktop/reading/a.test.ts": marks("reading"),
  "test/desktop/markdown/a.test.ts": marks("markdown"),
  "test/github/a.test.ts": marks("github"),
  "test/desktop/link/a.test.ts": marks("link"),
};

test("PARDNER_TEST_PART runs one part of the files", async () => {
  for (const [part, expected] of [
    ["linux", ["ran-github", "ran-markdown", "ran-reading"]],
    ["macos", ["ran-link", "ran-root"]],
    ["", ["ran-github", "ran-link", "ran-markdown", "ran-reading", "ran-root"]],
  ] as const) {
    const sync = tempDirSync("pardner-test-runner-sync-");
    const root = suite({ root: marks("root") }, PARTS);
    const { code, stderr } = await start(root, [], { SYNC_DIR: sync, PARDNER_TEST_PART: part })
      .done;
    assert.equal(code, 0, stderr);
    assert.deepEqual(readdirSync(sync).sort(), expected, `the part ${JSON.stringify(part)}`);
  }
});

test("an unknown part, or a part beside directories to skip, ends the run at once with one line", async () => {
  const refused: Record<string, string>[] = [
    { PARDNER_TEST_PART: "linus" },
    { PARDNER_TEST_PART: "linux", PARDNER_TEST_SKIP_DIRS: "github" },
  ];
  for (const env of refused) {
    const sync = tempDirSync("pardner-test-runner-sync-");
    const root = suite({ root: marks("root") }, PARTS);
    const { code, stderr } = await start(root, [], { SYNC_DIR: sync, ...env }).done;
    assert.equal(code, 1, JSON.stringify(env));
    assert.match(stderr, /^[^\n]*PARDNER_TEST_PART[^\n]*\n$/);
    assert.deepEqual(readdirSync(sync), [], "a refused run ran tests");
  }
});

test("with GITHUB_STEP_SUMMARY set, the run writes its slowest files there, and without it no file", async () => {
  const root = suite({ ok: PASSING });
  const summary = join(tempDirSync("pardner-test-runner-sync-"), "summary.md");
  assert.equal((await start(root).done).code, 0);
  assert.ok(!existsSync(summary));
  const { code, stderr } = await start(root, [], { GITHUB_STEP_SUMMARY: summary }).done;
  assert.equal(code, 0, stderr);
  assert.match(readFileSync(summary, "utf8"), /^\| test\/ok\.test\.ts \| \d+\.\d \|$/m);
});
