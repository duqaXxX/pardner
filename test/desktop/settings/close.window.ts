/**
 * The first check of the profile and the bot form (P9 design 4.5): a call a page posts as its window
 * goes is accepted by the main process and reaches the link, which the router refuses when the sender's
 * frame is gone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScenario } from "../window/run.ts";

test("a name typed and not committed is sent when its window is closed", async () => {
  const outcome = await runScenario({ name: "settings-close" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, {
    sent: [
      { channel: "profile:set", argument: { name: "At close" } },
      { channel: "bots:set-note", argument: { bot: "02".repeat(32), name: "At close" } },
    ],
  });
});
