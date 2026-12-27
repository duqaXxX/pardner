/**
 * The two steps of `desktop/build/release-tools.ts` that the wrapper of a release runs as commands, run as the wrapper runs them:
 * `wait` for a tag's CI run and `delete-artifact` for CI's copy of what was released. `gh` and the window's check are stand-ins, so
 * GitHub is not reached. The limits of the wait are tested through `release-ios.test.ts`, whose clock is its own; a run that
 * leaves the list for one answer is tested here.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { awaitRun } from "../../../desktop/build/release-tools.ts";
import { type Behavior, fakeGh } from "../../support/fake-gh.ts";
import { standIn } from "../../support/stand-ins.ts";
import { tempDirSync } from "../../support/temp.ts";

const SCRIPT = join(import.meta.dirname, "..", "..", "..", "desktop", "build", "release-tools.ts");
const SHA = "a1".repeat(20);
const WAIT = ["wait", "v1.2.3", SHA, "release-app.yml", "Release app"];
const NAME = "pardner-app-v1.2.3";
const LIST = `api repos/duqaXxX/pardner/actions/artifacts?name=${NAME}&per_page=100 --jq .artifacts[].id`;
const DELETE = "api -X DELETE repos/duqaXxX/pardner/actions/artifacts/";

const done = { databaseId: 7, status: "completed", conclusion: "success", attempt: 1, url: "u" };
const runs = (...entries: object[]) => ({ stdout: JSON.stringify(entries) });

/** Runs the command with `args`; `window` is the exit code of the window's check, `null` for none named. */
function command(
  t: TestContext,
  args: string[],
  behaviors: Record<string, Behavior>,
  window: number | null = 0,
) {
  const gh = fakeGh(t, behaviors);
  const check = standIn(tempDirSync("pardner-test-release-window-"), "check", `exit ${window}`);
  const ran = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, PARDNER_RELEASE_WINDOW_CHECK: window === null ? "" : check },
    timeout: 30_000,
  });
  return {
    code: ran.status,
    out: ran.stdout,
    err: ran.stderr,
    calls: gh.calls().map((call) => call.args.join(" ")),
  };
}

test("wait asks for the runs of the workflow on the commit, and says where the successful one is", (t) => {
  const ran = command(t, WAIT, { "run list": runs(done) });
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, "Release app succeeded: u\n");
  assert.deepEqual(ran.calls, [
    `run list --workflow release-app.yml --commit ${SHA} --json databaseId,status,conclusion,attempt,url --repo duqaXxX/pardner`,
  ]);
});

test("wait fails for a run that failed, for two runs on the commit and for a gh that fails", (t) => {
  for (const [behavior, reason] of [
    [runs({ ...done, conclusion: "failure" }), /Release app ended failure: u/],
    [runs(done, done), /v1\.2\.3 has 2 runs of Release app/],
    [{ code: 1, stderr: "no network" }, /gh run list .*failed: no network/],
  ] as const) {
    const ran = command(t, WAIT, { "run list": behavior });
    assert.equal(ran.code, 1);
    assert.match(ran.err, reason);
    assert.equal(ran.out, "");
  }
});

test("wait goes on when a run it has seen is missing from one answer after ten minutes", async () => {
  const running = { ...done, status: "in_progress", conclusion: "" };
  let asked = 0;
  const run = () => {
    asked += 1;
    const list = asked <= 44 ? [running] : asked === 45 ? [] : [done];
    return { code: 0, stdout: JSON.stringify(list), stderr: "" };
  };
  const ran = await awaitRun(
    run,
    "/",
    { workflow: "release-app.yml", title: "Release app" },
    { tag: "v1.2.3", sha: SHA },
    async () => {},
  );
  assert.equal(ran.id, 7);
});

test("delete-artifact deletes every artifact of the name, while the publish window is open", (t) => {
  const ran = command(t, ["delete-artifact", NAME], { api: { stdout: "777\n778\n" } });
  assert.equal(ran.code, 0, ran.err);
  assert.deepEqual(ran.calls, [LIST, `${DELETE}777`, `${DELETE}778`]);
  assert.match(ran.out, /deleted CI's artifact pardner-app-v1\.2\.3 \(777\)/);
});

test("delete-artifact asks for its name alone, whatever the name holds", (t) => {
  const ran = command(t, ["delete-artifact", "&x#"], { api: { stdout: "" } });
  assert.equal(ran.code, 0, ran.err);
  assert.deepEqual(ran.calls, [LIST.replace(NAME, "%26x%23")]);
});

test("delete-artifact never fails: a closed window, no window check or a gh that fails is a notice", (t) => {
  for (const [behaviors, window, notice, calls] of [
    [{}, 1, /window closed: CI's artifact pardner-app-v1\.2\.3 expires/, []],
    [{}, null, /could not delete CI's artifact pardner-app-v1\.2\.3.*WINDOW_CHECK/, []],
    [{ api: { code: 1 } }, 0, /could not list CI's artifacts: pardner-app-v1\.2\.3/, [LIST]],
    [
      { api: { stdout: "777\n" }, "api -X": { code: 1 } },
      0,
      /could not delete CI's artifact 777/,
      [LIST, `${DELETE}777`],
    ],
  ] as const) {
    const ran = command(t, ["delete-artifact", NAME], behaviors, window);
    assert.equal(ran.code, 0, ran.err);
    assert.match(ran.out, notice);
    assert.deepEqual(ran.calls, calls);
  }
});

test("another command, too few arguments or an empty one is a usage error that asks GitHub nothing", (t) => {
  // An empty name would list, and delete, every artifact of the repository.
  for (const args of [
    [],
    ["publish"],
    ["delete-artifact"],
    ["delete-artifact", ""],
    ["wait", "v1.2.3"],
  ]) {
    const ran = command(t, args, {});
    assert.equal(ran.code, 2, args.join(" "));
    assert.match(ran.err, /usage: /);
    assert.deepEqual(ran.calls, []);
  }
});
