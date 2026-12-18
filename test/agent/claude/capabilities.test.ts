/**
 * What the Claude back end declares: table 4.4 of the seams design, column "Claude". The
 * permission modes are the SDK's own names for them (`PermissionMode`, TypeScript SDK 0.3.296).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPABILITIES } from "../../../src/agent/claude/capabilities.ts";

test("the Claude back end declares what the core adapts to", () => {
  assert.deepEqual(CAPABILITIES, {
    effortLevels: ["low", "medium", "high", "xhigh", "max"],
    effortDefault: "auto",
    liveEffort: true,
    permissionModes: {
      default: "default",
      auto: "auto",
      bypass: "bypassPermissions",
      plan: "plan",
      names: {
        acceptEdits: "accept edits on",
        auto: "auto mode on",
        dontAsk: "don't ask on",
        plan: "plan mode on",
        bypassPermissions: "bypass permissions on",
      },
    },
    subagents: true,
    backgroundTasks: true,
    foldedNotifications: true,
    compaction: true,
    declaredState: true,
    declaredTasks: true,
    questions: true,
    usageLimits: true,
    models: true,
    commands: true,
    promptDuringTurn: true,
    sessionListing: true,
    folderTrust: true,
    sessionTags: true,
    sessionTitles: true,
    sessionForks: true,
    sessionRename: true,
    fileRestore: true,
    conversationRewind: true,
    goals: true,
    scheduledJobs: true,
    shellCommands: true,
    sessionHolders: true,
    foreignTurns: true,
    advisor: true,
    loadedContext: true,
    nextPrompts: true,
    daemonActions: true,
    images: {
      types: ["image/jpeg", "image/png", "image/gif", "image/webp"],
      bytes: 7_500_000,
      side: 8000,
      count: 10,
      total: 15_728_640,
    },
  });
});

test("the declared capabilities cannot be changed by who reads them", () => {
  assert.ok(Object.isFrozen(CAPABILITIES));
  assert.ok(Object.isFrozen(CAPABILITIES.permissionModes));
  assert.ok(Object.isFrozen(CAPABILITIES.permissionModes.names));
  assert.ok(Object.isFrozen(CAPABILITIES.images));
  assert.ok(Object.isFrozen(CAPABILITIES.images?.types));
});

test("every mode the SDK names but the plain one has the owner's word, of 1 to 64 characters", () => {
  // `PermissionMode` of `sdk.d.ts`, SDK 0.3.351; `default` has none: the terminal's `manual mode on` is the plain case.
  const modes = ["acceptEdits", "bypassPermissions", "plan", "dontAsk", "auto"];
  const names = CAPABILITIES.permissionModes.names ?? {};
  assert.deepEqual(Object.keys(names).sort(), [...modes].sort());
  for (const name of Object.values(names))
    assert.ok([...name].length >= 1 && [...name].length <= 64);
});
