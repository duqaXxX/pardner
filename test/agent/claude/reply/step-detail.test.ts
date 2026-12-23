/**
 * What a call's step opens to (step detail design D1), drawn from recorded Claude streams: no line
 * keeps a launch text of a task in the background, which names a path of the bot's machine.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEvent } from "../../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../../src/chat/seam.ts";
import { type Sink, TurnRenderer } from "../../../../src/core/reply/renderer.ts";
import { CLAUDE_PREVIEWS } from "../../../support/claude-tools.ts";
import { NAMES } from "../../../support/names.ts";
import { recordedEvents, translated } from "../../../support/replay.ts";

/** Every write of every line a recorded stream draws, with its turns closed as they end. */
async function drawn(events: readonly SessionEvent[]): Promise<TaskUpdate[]> {
  const writes: TaskUpdate[] = [];
  const write = async (update: TaskUpdate) => {
    writes.push(update);
  };
  const sink: Sink = {
    text: async () => undefined,
    task: write,
    step: write,
    finish: async (left) => {
      writes.push(...left);
    },
    closeOut: async () => true,
    waitLanded: async () => true,
    settle: async () => true,
  };
  const renderer = new TurnRenderer(sink, NAMES, CLAUDE_PREVIEWS);
  for (const event of events) {
    await renderer.feed(event);
    if (event.type === "turn_ended") await renderer.close();
  }
  await renderer.close();
  return writes;
}

// The words of a background launch in each recording below (Claude Code 2.1.283 to 2.1.330).
const LAUNCH = /Output is being written to/;

// The recordings whose results hold that text.
const RECORDINGS = [
  "auto-compact-report-turn",
  "background",
  "background-forms",
  "monitor-ended-in-turn",
  "monitor-expired-in-turn",
  "prompt-replay-after-tools",
  "prompt-replay-at-init",
  "prompt-replay-before-notification",
  "prompt-replay-during-tool",
  "prompt-replay-stop-queued",
  "session-state-shell",
  "subagent-handback",
  "subagent-nested-background",
  "subagent-nested-background-mid-turn",
  "subagent-resume-after-restart",
];

test("no step keeps the launch text of a task in the background", async () => {
  let commands = 0;
  for (const name of RECORDINGS) {
    for (const update of await drawn(recordedEvents(name))) {
      assert.doesNotMatch(update.detail?.output ?? "", LAUNCH, `${name}: ${update.title}`);
      if (update.kind === "shell" && update.detail?.input !== undefined) commands += 1;
    }
  }
  assert.ok(commands > 0, "the recordings draw commands, which keep their input");
});

test("a command moved to the background that ended before its result keeps none", async () => {
  // The records of a command waited for and then moved, in the shapes of `background.jsonl` and
  // of the SDK's `task_updated`, with the task's end ahead of the call's result.
  const launch =
    "Command running in background with ID: b1. Output is being written to: /private/tmp/x/b1.output";
  const events = translated([
    {
      type: "assistant",
      parent_tool_use_id: null,
      message: {
        id: "msg-1",
        role: "assistant",
        content: [{ type: "tool_use", id: "c1", name: "Bash", input: { command: "make" } }],
      },
    },
    {
      type: "system",
      subtype: "task_started",
      task_id: "b1",
      task_type: "local_bash",
      tool_use_id: "c1",
      description: "make",
      is_backgrounded: false,
    },
    { type: "system", subtype: "task_updated", task_id: "b1", patch: { is_backgrounded: true } },
    {
      type: "system",
      subtype: "task_notification",
      task_id: "b1",
      tool_use_id: "c1",
      status: "completed",
      summary: "done",
      output_file: "",
    },
    {
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "c1", content: launch }],
      },
      tool_use_result: { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "b1" },
    },
  ]);
  const writes = await drawn(events);
  assert.deepEqual(writes.at(-1)?.detail, { input: "make" });
});

test("an advisor's step has nothing to open", async () => {
  const writes = await drawn(recordedEvents("advisor"));
  const advisor = writes.filter((update) => update.title === "advisor");
  assert.ok(advisor.length > 1);
  assert.ok(advisor.every((update) => !("detail" in update) && update.output === null));
});

test("a command the owner's stop cut opens to its command and Stopped", async () => {
  const writes = await drawn(recordedEvents("interrupt"));
  const cut = writes.findLast((update) => update.kind === "shell" && update.output === "Stopped");
  assert.ok(cut !== undefined);
  assert.match(cut.detail?.input ?? "", /\S/);
  assert.equal(cut.detail?.output, "Stopped");
});
