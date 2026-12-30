/** `/advisor` is no word of the daemon's (#601): typed, it is one more command of Claude Code's. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaudeBackend } from "../../../src/agent/claude/backend.ts";
import { parseCommand } from "../../../src/core/commands.ts";
import { defaultsWord } from "../../../src/core/flows/defaults.ts";

test("a typed /advisor is passed to Claude Code as any command: the daemon sets nothing by it", () => {
  const command = parseCommand("/advisor opus");
  assert.deepEqual(command, { kind: "passthrough", text: "advisor opus" });
  assert.ok(command?.kind === "passthrough");
  assert.equal(defaultsWord(command, new ClaudeBackend(), "/advisor opus"), null);
});
