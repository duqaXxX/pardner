/** `finish` of `run.ts`: what it reads of a run's output, and its limit. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { finish, launch } from "./run.ts";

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
