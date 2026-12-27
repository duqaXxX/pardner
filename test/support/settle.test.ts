/** `settle.ts`: what a test counts as work the daemon has under way. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { ThreadMarks } from "../../src/core/work/marks.ts";
import { realWorkDone } from "./settle.ts";
import { tempDirSync } from "./temp.ts";

// Stands in for the reader of git's traces and answers late, as a worker that is still starting on a
// loaded machine does: far later than the few turns of the event loop a wait at rest takes.
const LATE_READER = `
const { parentPort } = require("node:worker_threads");
parentPort.on("message", ({ id }) => {
  setTimeout(() => parentPort.postMessage({ type: "listening", id }), 200);
});
`;

test("the wait covers the answer of a worker thread the daemon waits on", async (t) => {
  const marks = new ThreadMarks({
    stateDir: tempDirSync("pardner-test-settle-"),
    spawn: () => new Worker(LATE_READER, { eval: true }),
  });
  t.after(() => marks.close());
  // A session asks its mark before it starts its process: until the answer, no file call or process
  // is in flight.
  let marked = false;
  void marks.mark({ channel: "chan-work", thread: "thread-1" }).then(() => {
    marked = true;
  });
  await realWorkDone();
  assert.ok(marked, "at rest while the daemon waited for its worker");
});
