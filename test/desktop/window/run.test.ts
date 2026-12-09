/** `run.ts`: what `finish` reads of a run's output, its limit, and a run whose test is gone. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { finish, launch } from "./run.ts";

const alive = (group: number) => {
  try {
    process.kill(-group, 0);
    return true;
  } catch {
    return false;
  }
};

test("a character of several bytes that arrives in two chunks is read whole", async () => {
  // The euro sign is three bytes; the child writes it in two writes with a pause between them.
  const script = `const w = (b) => process.stdout.write(Buffer.from(b));
    w([0xe2, 0x82]); setTimeout(() => { w([0xac, 0x0a]); process.stderr.write(Buffer.from([0xc3])); setTimeout(() => process.stderr.write(Buffer.from([0xa8])), 50); }, 50);`;
  const exit = await finish(launch(process.execPath, ["-e", script]), 10_000);
  assert.equal(exit.stdout, "€\n");
  assert.equal(exit.stderr, "è");
  assert.equal(exit.code, 0);
});

test("a run that overruns its limit is killed with its group, and says so", async () => {
  const exit = await finish(launch(process.execPath, ["-e", "setInterval(() => {}, 1000)"]), 300);
  assert.equal(exit.timedOut, true);
  assert.equal(exit.signal, "SIGKILL");
});

/** The guard shells of `group` that are running: each has it as its last argument. */
const guards = (group: number) =>
  execFileSync("ps", ["-A", "-o", "args="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.startsWith("/bin/sh -c read") && line.endsWith(` sh ${group}`)).length;

const IDLE = "setInterval(() => {}, 1000)";
// A run whose leader ends and leaves in its group a process that holds none of its pipes.
const LEAVES = `require("node:child_process")
  .spawn(process.execPath, ["-e", ${JSON.stringify(IDLE)}], { stdio: "ignore" }).unref();`;

// The run's group is not the test's: a `timeout` around the tests signals theirs and does not reach it.
for (const [what, run, closed] of [
  ["a run", IDLE, false],
  ["what a closed run left in its group", LEAVES, true],
] as const) {
  test(`${what} does not outlive a test process that is killed`, async (t) => {
    const runner = pathToFileURL(join(import.meta.dirname, "run.ts")).href;
    // A test process of its own that starts a run, says its group and stays up.
    const script = `const { launch } = await import(${JSON.stringify(runner)});
      const { once } = await import("node:events");
      const run = launch(process.execPath, ["-e", ${JSON.stringify(run)}]);
      run.stdout.resume(); run.stderr.resume();
      if (${closed}) await once(run, "close");
      console.log(run.pid);
      // Gone with this test, also when a signal ends the test before \`end\` runs.
      process.stdin.on("end", () => process.exit()).resume();`;
    const parent = spawn(process.execPath, ["--input-type=module", "-e", script], {
      detached: true,
      stdio: ["pipe", "pipe", "inherit"],
    });
    let group = 0;
    // The whole of the test process's group, as `timeout` signals it.
    const end = () => {
      if (parent.pid !== undefined && alive(parent.pid)) process.kill(-parent.pid, "SIGTERM");
    };
    t.after(() => {
      end();
      if (group !== 0 && alive(group)) process.kill(-group, "SIGKILL");
    });
    const [line] = await once(parent.stdout, "data", { signal: AbortSignal.timeout(10_000) });
    group = Number(String(line));
    assert.ok(alive(group), "the run is up");
    end();
    for (const until = Date.now() + 10_000; alive(group) && Date.now() < until; ) await delay(20);
    assert.equal(alive(group), false, "the run's group is still there 10 s after its test");
  });
}

// A guard that stayed would signal the group's number when the test process ends, whoever has it then.
test("a run that was finished leaves no guard, also when it left a process in its group", async () => {
  const child = launch(process.execPath, ["-e", LEAVES]);
  const group = child.pid as number;
  await finish(child, 10_000);
  for (const until = Date.now() + 10_000; guards(group) > 0 && Date.now() < until; )
    await delay(20);
  assert.equal(guards(group), 0);
});
