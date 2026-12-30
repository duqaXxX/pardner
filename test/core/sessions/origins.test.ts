/** `Origins` (#771): the rule that no flow can show apart, since a parent still alive covers its subagent's task. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Origins } from "../../../src/core/sessions/origins.ts";

test("a subagent's task takes its parent's senders, not the running turn's, and keeps them when the parent is gone", () => {
  const origins = new Origins();
  origins.wrote(["phone"]);
  origins.turnStarts(["phone"], [], false);
  origins.taskStarts("parent", null, []);
  origins.turnEnds(["parent"], true);
  origins.wrote(["mac"]);
  origins.turnStarts(["mac"], [], false);
  origins.taskStarts("child", "parent", []);
  origins.turnEnds(["child"], true);
  assert.deepEqual([...origins.ofTasks(["child"])], ["phone"]);
});
