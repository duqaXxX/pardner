/**
 * `runGh`: gh run with no shell, in the folder given, its output bounded, killed by the caller's
 * signal, and its ends told apart (not installed, signed out, no remote, failed) without ever
 * returning what it printed on stdout as a message. Over a fake `gh` script on `PATH`.
 */
import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { test } from "node:test";
import { runGh } from "../../../src/code-host/github/gh.ts";
import { fakeGh, withoutGh } from "../../support/fake-gh.ts";
import { tempDirSync } from "../../support/temp.ts";

const SECOND = 1000;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (condition: () => boolean, what: string) => {
  const deadline = Date.now() + 10 * SECOND;
  while (!condition()) {
    assert.ok(Date.now() < deadline, what);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

test("gh is run with the arguments as they are, in the folder given, with no shell", async (t) => {
  const gh = fakeGh(t, { pr: { stdout: "[]" } });
  const cwd = tempDirSync("pardner-test-gh-cwd-");
  const sneaky = ["--search", "$(touch pwned); `touch pwned` && x", "--json", "a b"];
  const result = await runGh(["pr", "list", ...sneaky], { cwd });
  assert.deepEqual(result, { kind: "ok", stdout: "[]" });
  const [call] = gh.calls();
  assert.deepEqual(call?.args, ["pr", "list", ...sneaky]);
  assert.equal(call?.cwd, realpathSync(cwd));
  assert.equal(existsSync(`${cwd}/pwned`), false);
});

test("the variables that point gh or git elsewhere are removed and prompts are off", async (t) => {
  const gh = fakeGh(t, { pr: {} });
  process.env.GH_REPO = "other/repo";
  process.env.GIT_DIR = "/elsewhere";
  t.after(() => {
    delete process.env.GH_REPO;
    delete process.env.GIT_DIR;
  });
  await runGh(["pr", "list"], { cwd: tempDirSync("pardner-test-gh-cwd-") });
  assert.deepEqual(gh.calls()[0]?.env, { GH_REPO: null, GIT_DIR: null, GH_PROMPT_DISABLED: "1" });
});

test("a gh that is not installed is told apart from one that failed", async (t) => {
  withoutGh(t);
  assert.deepEqual(await runGh(["pr", "list"], { cwd: tempDirSync("pardner-test-gh-cwd-") }), {
    kind: "missing",
  });
});

test("exit 4, or the words of a refused token, is signed out; the line is stderr's first, never stdout", async (t) => {
  const SECRET = "tk-on-stdout-9f3a";
  const gh = fakeGh(t);
  const cwd = tempDirSync("pardner-test-gh-cwd-");
  for (const [behavior, code] of [
    [{ code: 4, stdout: SECRET, stderr: "To get started, run: gh auth login\nsecond line\n" }, 4],
    [{ code: 1, stdout: SECRET, stderr: "HTTP 401: Bad credentials\nsecond\n" }, 1],
  ] as const) {
    gh.behave({ pr: behavior });
    const result = await runGh(["pr", "list"], { cwd });
    assert.equal(result.kind, "signed-out");
    assert.equal("code" in result && result.code, code);
    assert.ok("line" in result && result.line.length > 0 && !result.line.includes("second"));
    assert.ok(!JSON.stringify(result).includes(SECRET), "stdout is not in the result");
  }
});

test("a repository with no GitHub remote is told, before a mention of `gh auth login` reads as signed out", async (t) => {
  const gh = fakeGh(t);
  const cwd = tempDirSync("pardner-test-gh-cwd-");
  for (const stderr of [
    "none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`\n",
    "no git remotes found\n",
  ]) {
    gh.behave({ pr: { code: 1, stderr } });
    assert.deepEqual(await runGh(["pr", "list"], { cwd }), { kind: "no-remote" });
  }
});

test("any other failure carries its exit code and one clean line of stderr, cut", async (t) => {
  fakeGh(t, {
    pr: { code: 1, stderr: `boom\u001b[31m${"x".repeat(500)}\nnot this line\n` },
  });
  const result = await runGh(["pr", "list"], { cwd: tempDirSync("pardner-test-gh-cwd-") });
  assert.equal(result.kind, "failed");
  assert.ok("line" in result);
  assert.equal(result.code, 1);
  assert.match(result.line, /^boom {1}\[31mx+$/);
  assert.equal(result.line.length, 200);
});

test("stdin reaches gh whole, and a gh that never reads it is no crash", async (t) => {
  const gh = fakeGh(t, { issue: { stdout: "https://example.com/o/r/issues/1\n" } });
  const cwd = tempDirSync("pardner-test-gh-cwd-");
  const input = "line one\né 中 😀\nlast";
  await runGh(["issue", "create"], { cwd, input });
  assert.equal(gh.calls()[0]?.stdin, input);
  gh.behave({ issue: { skipStdin: true } });
  const result = await runGh(["issue", "create"], { cwd, input: "y".repeat(4 * 1024 * 1024) });
  assert.ok(result.kind === "ok" || result.kind === "failed");
});

test("the signal kills a gh that never ends and the run rejects", {
  timeout: 20 * SECOND,
}, async (t) => {
  const gh = fakeGh(t, { pr: { hang: true } });
  const cwd = tempDirSync("pardner-test-gh-cwd-");
  const stop = new AbortController();
  t.after(() => stop.abort());
  const run = runGh(["pr", "list"], { cwd, signal: stop.signal });
  // The signal comes once the child is up: a loaded machine starts it later than any time fixed here.
  await until(() => gh.pids().length > 0, "the fake gh never started");
  stop.abort();
  await assert.rejects(run, { name: "AbortError" });
  const [pid] = gh.pids();
  assert.ok(pid !== undefined);
  await until(() => !alive(pid), "the child is still running");
});

test("a list of 2 MiB, larger than a default buffer, is read whole", async (t) => {
  const list = JSON.stringify([{ body: "x".repeat(2 * 1024 * 1024) }]);
  fakeGh(t, { issue: { stdout: list } });
  const result = await runGh(["issue", "list"], { cwd: tempDirSync("pardner-test-gh-cwd-") });
  assert.deepEqual(result, { kind: "ok", stdout: list });
});

for (const stream of ["stdout", "stderr"] as const) {
  test(`a gh that prints without end on ${stream} is killed once it passes the cap`, async (t) => {
    fakeGh(t, { pr: { flood: stream } });
    const result = await runGh(["pr", "list"], {
      cwd: tempDirSync("pardner-test-gh-cwd-"),
      signal: AbortSignal.timeout(30 * SECOND),
    });
    assert.deepEqual(result, { kind: "too-large" });
  });
}
