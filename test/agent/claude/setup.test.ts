/** What `pardner setup` writes into `.env` for the Claude module, asked of nobody. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeAgent } from "../../../src/agent/claude/module.ts";

test("setup writes a command's time limit of 4 hours, in milliseconds, and no folder of a login", () => {
  assert.deepEqual(claudeAgent().setupValues, { BASH_DEFAULT_TIMEOUT_MS: "14400000" });
});
