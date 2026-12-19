/**
 * What a failing hook leaves in a transcript, as events: `hook_non_blocking_error` and
 * `hook_blocking_error` attachments, which carry the call's id for a PreToolUse or a PostToolUse
 * hook. The entries are scrubbed copies of persisted sessions probed on Claude Code 2.1.352
 * (2026-12-19, SDK 0.3.352; `test/fixtures/sdk/hook-failures-store.json`), except the PreToolUse
 * exit 2 of an agent, whose failed `tool_result` is the shape the stream recorded (`hook-exit2`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hookEvents, transcriptEvents } from "../../../src/agent/claude/goals.ts";
import { Translator } from "../../../src/agent/claude/translate.ts";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import { type Json, type JsonObject, sdkJson } from "../../support/fixtures.ts";

const SETS = sdkJson("hook-failures-store") as Record<string, JsonObject[]>;
const set = (name: string): JsonObject[] => SETS[name] as JsonObject[];
const failures = (events: readonly SessionEvent[]) =>
  events.filter((event) => event.type === "hook_failed");

const attachment = (body: JsonObject): JsonObject => ({
  type: "attachment",
  entrypoint: "sdk-ts",
  attachment: { hookEvent: "PreToolUse", hookName: "PreToolUse:Bash", ...body },
});
const nonBlocking = (stderr: string, more: JsonObject = {}): JsonObject =>
  attachment({
    type: "hook_non_blocking_error",
    toolUseID: "toolu_X",
    exitCode: 1,
    stderr: `Failed with non-blocking status code: ${stderr}`,
    stdout: "",
    ...more,
  });

test("a PreToolUse exit 1 is a failure of its call, the prefix removed", () => {
  assert.deepEqual(failures(transcriptEvents(set("preToolUseExit1"))), [
    {
      type: "hook_failed",
      hook: "PreToolUse:Bash",
      callId: "toolu_01Hook0001",
      line: "TypeError: boom",
      text: "TypeError: boom",
    },
  ]);
});

test("a PostToolUse exit 1 and exit 2 are failures of their calls", () => {
  assert.deepEqual(
    failures(transcriptEvents(set("postToolUseExit1"))).map((e) => [e.hook, e.callId, e.text]),
    [["PostToolUse:Bash", "toolu_01Hook0002", "TypeError: boom"]],
  );
  // The blocking record's words are `[<command>]: <stderr>`: the command's brackets go.
  assert.deepEqual(
    failures(transcriptEvents(set("postToolUseExit2"))).map((e) => [e.hook, e.callId, e.text]),
    [["PostToolUse:Bash", "toolu_01Hook0003", "TypeError: boom"]],
  );
});

test("hook_success gives nothing", () => {
  const entries = set("preToolUseExit1");
  assert.ok(entries.some((e) => (e.attachment as JsonObject | undefined)?.type === "hook_success"));
  assert.equal(
    failures(
      transcriptEvents(
        entries.filter(
          (e) => e.type !== "attachment" || (e.attachment as JsonObject).type === "hook_success",
        ),
      ),
    ).length,
    0,
  );
});

test("a Stop hook's record gives no failure: its summary shows it once", () => {
  const events = transcriptEvents(set("stopExit1"));
  assert.deepEqual(failures(events), []);
  assert.deepEqual(
    events.filter((event) => event.type === "stop_hooks_ran").map((e) => e.errors),
    [["Failed with non-blocking status code: TypeError: boom"]],
  );
});

test("a SessionStart failure names no call of the session: its id is the hook's own", () => {
  const [failure] = failures(transcriptEvents(set("sessionStart")));
  assert.equal(failure?.hook, "SessionStart:startup");
  assert.equal(failure?.text, "TypeError: boom");
  assert.match(failure?.callId ?? "", /^00000000-/);
});

test("the line is the last non-empty line of the text, whole; the text is all of it", () => {
  const stderr = "Traceback (most recent call last):\n  File x\nTypeError: unsupported operand\n\n";
  const [failure] = failures(transcriptEvents([nonBlocking(stderr)]));
  assert.equal(failure?.line, "TypeError: unsupported operand");
  assert.equal(failure?.text, stderr.trimEnd());
  const long = "e".repeat(2000);
  assert.equal(failures(transcriptEvents([nonBlocking(long)]))[0]?.line, long);
});

test("a failure with no words says its exit code", () => {
  assert.equal(
    failures(transcriptEvents([nonBlocking("", { exitCode: 3 })]))[0]?.text,
    "No output (exit code 3)",
  );
  assert.equal(
    failures(transcriptEvents([nonBlocking("  \n")]))[0]?.line,
    "No output (exit code 1)",
  );
  // A blocking record names no code: blocking means 2.
  const blocking = attachment({
    type: "hook_blocking_error",
    toolUseID: "toolu_X",
    blockingError: { blockingError: "[/work/h.sh]: \n", command: "/work/h.sh" },
  });
  assert.equal(failures(transcriptEvents([blocking]))[0]?.text, "No output (exit code 2)");
});

test("a blocking record keeps a command's own brackets and colons out of the words", () => {
  const blocking = attachment({
    type: "hook_blocking_error",
    toolUseID: "toolu_X",
    blockingError: { blockingError: "[/work/[a]: b.sh]: boom: [x]: y", command: "/work/[a]: b.sh" },
  });
  assert.equal(failures(transcriptEvents([blocking]))[0]?.text, "boom: [x]: y");
});

test("an entry that is no whole record gives no failure", () => {
  const bad: unknown[] = [
    null,
    "x",
    { type: "attachment" },
    attachment({ type: "hook_non_blocking_error", hookName: 3, stderr: "x" }),
    attachment({ type: "hook_non_blocking_error", stderr: 3 }),
    attachment({ type: "hook_blocking_error", toolUseID: "t" }),
    attachment({ type: "hook_error_unknown", stderr: "x" }),
  ];
  assert.deepEqual(failures(transcriptEvents(bad as never)), []);
  // A record that names no call still tells the failure, with no call.
  const [failure] = failures(transcriptEvents([nonBlocking("x", { toolUseID: 7 })]));
  assert.equal(failure?.callId, null);
});

test("an agent's file gives its failures alone: its messages are not the session's", () => {
  const entries = set("agentPreToolUseExit1");
  assert.ok(transcriptEvents(entries).some((event) => event.type === "message_saved"));
  assert.deepEqual(hookEvents(entries), [
    {
      type: "hook_failed",
      hook: "PreToolUse:Bash",
      callId: "toolu_01Hook0004",
      line: "TypeError: boom",
      text: "TypeError: boom",
    },
  ]);
});

test("an agent's PreToolUse exit 2 is read from its call's failed result", () => {
  assert.deepEqual(hookEvents(set("agentPreToolUseExit2")), [
    {
      type: "hook_failed",
      hook: "PreToolUse:Bash",
      callId: "toolu_01Hook0005",
      line: "TypeError: boom",
      text: "TypeError: boom",
    },
  ]);
});

test("a result is a hook failure only when it failed with the hook's words", () => {
  const result = (content: Json, isError: boolean): JsonObject => ({
    type: "user",
    entrypoint: "sdk-ts",
    message: {
      content: [{ type: "tool_result", tool_use_id: "toolu_Y", is_error: isError, content }],
    },
  });
  const words = "PreToolUse:Bash hook error: [/work/h.sh]: nope\n";
  assert.equal(hookEvents([result(words, false)]).length, 0);
  assert.equal(hookEvents([result("Error: something else", true)]).length, 0);
  assert.equal(hookEvents([result([{ type: "text", text: words }], true)]).length, 0);
  assert.equal(hookEvents([result(words, true)]).length, 1);
  // A PostToolUse hook that blocks wrote its own record: the result is not read twice.
  assert.equal(
    hookEvents([result("PostToolUse:Bash hook error: [/work/h.sh]: nope", true)]).length,
    0,
  );
  // The main transcript's own results are not read: the stream's call already fails with these words.
  assert.equal(failures(transcriptEvents([result(words, true)])).length, 0);
});

// The stream's own hook records name no call and carry no failure of a PreToolUse or PostToolUse
// hook (design 11): the transcript's attachment is the one source, so that nothing shows twice.
test("the stream's hook_started and hook_response records give no event, a failed one included", () => {
  const translator = new Translator();
  const ids = { uuid: "00000000-0000-4000-8000-000000000103", session_id: "s" };
  const started = {
    type: "system",
    subtype: "hook_started",
    hook_id: "h1",
    hook_name: "PostToolUse:Bash",
    hook_event: "PostToolUse",
    ...ids,
  };
  const response = {
    ...started,
    subtype: "hook_response",
    output: "boom",
    stdout: "",
    stderr: "boom",
    exit_code: 1,
    outcome: "error",
  };
  assert.deepEqual(translator.translate(started), []);
  assert.deepEqual(translator.translate(response), []);
  assert.deepEqual(translator.translate({ ...response, exit_code: 2 }), []);
});
