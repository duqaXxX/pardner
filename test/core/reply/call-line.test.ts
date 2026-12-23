/** The line of a call of a subagent's record (`recordedLine`), with a vocabulary of no real agent. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { diffLine } from "../../../app/pages/shared/rows/diff.ts";
import { NO_TOOL_WORDS, type RecordEntry, type ToolVocabulary } from "../../../src/agent/seam.ts";
import { recordedLine } from "../../../src/core/reply/call-line.ts";
import { Previews } from "../../../src/core/reply/previews.ts";

const TOOLS: ToolVocabulary = {
  ...NO_TOOL_WORDS,
  previews: { patch: "Change" },
  commanded: { run: "line" },
  kinds: { run: "shell", view: "read" },
  files: { patch: "path", view: "path" },
  words: { view: ["Viewed {n} file", "Viewed {n} files"] },
  launchers: ["spawn"],
};
const PREVIEWS = new Previews(TOOLS);

type Call = Extract<RecordEntry, { type: "call" }>;
type Result = NonNullable<Call["result"]>;

const result = (over: Partial<Result> = {}): Result => ({
  isError: false,
  output: null,
  fileChange: null,
  model: null,
  ...over,
});

const call = (
  toolName: string,
  input: Record<string, unknown>,
  over: Partial<Call> = {},
): Call => ({
  type: "call",
  callId: "c1",
  toolName,
  input,
  result: result(),
  ...over,
});

const drawn = (of: Call, over = false) =>
  recordedLine(PREVIEWS, of, {
    cwd: "/srv/example",
    over,
    modelName: (id) => `named ${id}`,
  });

test("a finished call reads as its line in the thread", () => {
  const line = drawn(call("view", { path: "/srv/example/a" }));
  assert.deepEqual(
    [line.title, line.status, line.kind, line.fold, line.path, line.output, line.startedAt],
    [
      "view: /srv/example/a",
      "complete",
      "read",
      ["Viewed {n} file", "Viewed {n} files"],
      "/srv/example/a",
      null,
      null,
    ],
  );
  assert.ok(!("id" in line) && !("name" in line) && !("folded" in line));
});

test("a failed command says its exit line and its last one, and keeps its result", () => {
  const line = drawn(
    call(
      "run",
      { line: "make" },
      { result: result({ isError: true, output: "Exit code 2\nsome\nbroke" }) },
    ),
  );
  assert.deepEqual(
    [line.status, line.output, line.details, line.detail?.output],
    ["error", "Exit code 2 · broke", "$ make", "Exit code 2\nsome\nbroke"],
  );
});

test("a call with no result runs until the record is over, then is stopped", () => {
  const open = call("run", { line: "sleep 9" }, { result: null });
  assert.deepEqual([drawn(open).status, drawn(open).output], ["in_progress", null]);
  assert.deepEqual([drawn(open, true).status, drawn(open, true).output], ["error", "Stopped"]);
});

test("an agent's launch carries its head, its run and the model it ran on", () => {
  const line = drawn(
    call(
      "spawn",
      { task: "look" },
      {
        agent: { name: "Look", type: null, effort: "low", run: "s/a" },
        result: result({ output: "found it\nmore", model: "m-1" }),
      },
    ),
  );
  assert.deepEqual(
    [line.agent, line.agentType, line.effort, line.run, line.model, line.output, line.task],
    ["Look", "Agent", "low", "s/a", "named m-1", "found it", true],
  );
});

test("a launch in the background keeps no words of its answer", () => {
  const line = drawn(
    call(
      "spawn",
      { task: "look" },
      {
        background: true,
        agent: { name: "Look", type: "scout", effort: null, run: null },
        result: result({ output: "launched, output in /a/file" }),
      },
    ),
  );
  assert.deepEqual(
    [line.background, line.output, line.detail?.output, line.status],
    [true, null, undefined, "complete"],
  );
  assert.ok(!("run" in line));
});

test("a change with no line numbers is drawn as removed and added lines with none", () => {
  const texts = ["old", "  12 items", "   12 items", "\u{1f7e9} 3 boxes"];
  const line = drawn(
    call(
      "patch",
      { path: "/srv/example/a" },
      {
        result: result({
          fileChange: {
            path: "/srv/example/a",
            kind: "edited",
            content: null,
            hunks: [
              {
                oldStart: 0,
                newStart: 0,
                unnumbered: true,
                lines: [...texts.map((t) => `-${t}`), "+new"],
              },
            ],
          },
        }),
      },
    ),
  );
  assert.equal(line.preview?.summary, "Added 1 line, removed 4 lines");
  assert.equal(line.preview?.title, "Change(a)");
  const read = (line.preview?.body ?? "").split("\n").map(diffLine);
  // The app reads none of them as a numbered line, so each keeps all its words.
  assert.deepEqual(
    read.map((l) => [l.tint, l.number]),
    [...texts.map(() => ["removed", ""]), ["added", ""]],
  );
  for (const [index, text] of texts.entries()) assert.ok(read[index]?.text.endsWith(text), text);
  assert.equal(read[0]?.text, "- old");
});

test("an edit whose counts are not known states none", () => {
  const line = drawn(
    call(
      "patch",
      { path: "/srv/example/a" },
      {
        result: result({
          fileChange: {
            path: "/srv/example/a",
            kind: "edited",
            content: null,
            hunks: [{ oldStart: 0, newStart: 0, lines: ["-a", "+b"], unnumbered: true }],
            uncounted: true,
          },
        }),
      },
    ),
  );
  assert.equal(line.preview?.title, "Change(a)");
  assert.equal(line.preview?.summary, "Replaced every occurrence");
  assert.equal(line.preview?.body.split("\n").length, 2);
});
