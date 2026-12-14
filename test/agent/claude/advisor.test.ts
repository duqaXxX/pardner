/**
 * Whether the advisor tool can run in a session: the one thing of the advisor that Claude Code's
 * settings still decide, `CLAUDE_CODE_DISABLE_ADVISOR_TOOL` (read with the SDK's `resolveSettings`,
 * declared `@alpha` in `sdk.d.ts` 0.3.312). Which model advises is the thread's own value, passed
 * as an overlay (`session.test.ts`); `resolveSettings` does not see the overlay (measured
 * 2026-12-14, SDK 0.3.341).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advisorAvailable,
  advisorOverlay,
  type ResolveSettings,
} from "../../../src/agent/claude/advisor.ts";

function settings(effective: Awaited<ReturnType<ResolveSettings>>["effective"]): {
  resolve: ResolveSettings;
  asked: Parameters<ResolveSettings>[0][];
} {
  const asked: Parameters<ResolveSettings>[0][] = [];
  return {
    asked,
    resolve: async (options) => {
      asked.push(options);
      return { effective };
    },
  };
}

test("the tool is available unless the variable turns it off, read for the session's folder and sources", async () => {
  const { resolve, asked } = settings({});
  assert.equal(await advisorAvailable("/work/app", ["user", "project"], {}, resolve), true);
  assert.deepEqual(asked, [{ cwd: "/work/app", settingSources: ["user", "project"] }]);
});

test("the variable that turns the tool off wins, from the session or the settings", async () => {
  const off = { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1" };
  assert.equal(await advisorAvailable("/work/app", ["user"], off, settings({}).resolve), false);
  const inSettings = settings({ env: off }).resolve;
  assert.equal(await advisorAvailable("/work/app", ["user"], {}, inSettings), false);
  for (const value of ["true", "YES", " on "]) {
    const env = { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: value };
    assert.equal(await advisorAvailable("/work/app", [], env, settings({}).resolve), false, value);
  }
  for (const value of ["0", "", "no"]) {
    const env = { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: value };
    assert.equal(await advisorAvailable("/work/app", [], env, settings({}).resolve), true, value);
  }
});

test("the settings' own env wins over the session's environment", async () => {
  const resolve = settings({ env: { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "0" } }).resolve;
  const off = { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1" };
  assert.equal(await advisorAvailable("/work/app", ["user"], off, resolve), true);
});

test("an advisor the settings name is no part of the answer: only the variable is read", async () => {
  const resolve = settings({ advisorModel: "opus" }).resolve;
  assert.equal(await advisorAvailable("/work/app", ["user"], {}, resolve), true);
});

test("the overlay is the model name, and the word that turns the advisor off for none", () => {
  assert.equal(advisorOverlay("opus"), "opus");
  assert.equal(advisorOverlay(null), "off");
});
