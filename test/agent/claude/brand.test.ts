/** The Claude module's brand words (invariant 6): a bot built on Claude Code may not carry its name. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { BRAND } from "../../../desktop/bot-name-rule.ts";
import { WORDS } from "../../../src/agent/claude/backend.ts";
import { configuredProfile } from "../../../src/chat/relay/module.ts";

test("the module declares Claude Code as a name a bot may not carry", () => {
  assert.deepEqual(WORDS.brand, ["Claude Code"]);
});

// The app checks a display name against the same words (invariant 6; bot handle and display name design, D-2). It
// holds them as a constant of its rule, and this test is what notices a drift between the two lists.
test("the Electron app's brand list is the module's", () => {
  assert.deepEqual(BRAND, [...(WORDS.brand ?? [])]);
});

// The app's rule cases, over the real list.
test("a handle holding the module's brand is refused, as the app refuses a display name", () => {
  const handle = (name: string) =>
    configuredProfile(
      { variables: { PARDNER_BOT_HANDLE: name }, brand: WORDS.brand },
      "mini.local",
    );
  for (const name of [
    "Claude Code",
    "my claude_code",
    "claude.code-2",
    "CLAUDECODE",
    "Claude  Code",
  ]) {
    assert.throws(() => handle(name), /may not hold "Claude Code"/, name);
  }
  for (const name of ["Claude", "Code", "claudette code"]) {
    assert.deepEqual(handle(name), { name }, name);
  }
});
