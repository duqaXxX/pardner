/** Which input of a Claude Code call a permission shows (`TOOLS.subjects`), by the input keys of the SDK's `sdk-tools.d.ts` (0.3.356). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLAUDE_PREVIEWS, CLAUDE_TOOLS } from "../../support/claude-tools.ts";

test("a command, a file or a notebook is the subject, with the inputs that change nothing of what runs", () => {
  const subject = (input: Record<string, unknown>, tool = "Read") =>
    CLAUDE_PREVIEWS.subject(tool, input);
  assert.deepEqual(subject({ command: "ls", description: "List", file_path: "/a" }, "Bash"), {
    key: "command",
    is: "command",
    quiet: ["description", "timeout"],
  });
  assert.deepEqual(subject({ file_path: "/a", offset: 1 }), {
    key: "file_path",
    is: "file",
    quiet: ["offset", "limit"],
  });
  assert.deepEqual(subject({ notebook_path: "/n.ipynb", new_source: "x" }), {
    key: "notebook_path",
    is: "file",
    quiet: [],
  });
  assert.equal(subject({ plan: "p" }), null);
  // A call that writes its file says no more: nothing a device shows depends on it.
  assert.deepEqual(subject({ file_path: "/a", content: "b" }, "Write"), {
    key: "file_path",
    is: "file",
    quiet: ["offset", "limit"],
  });
});

// What a quiet key changes is known for the agent's own tools alone: another's `description` may say what it does.
test("an input is quiet only for a tool the vocabulary names with that key", () => {
  const quiet = (tool: string, input: Record<string, unknown>) =>
    CLAUDE_PREVIEWS.subject(tool, input)?.quiet;
  for (const [tool, key] of Object.entries({ ...CLAUDE_TOOLS.commanded, ...CLAUDE_TOOLS.files }))
    assert.notEqual(quiet(tool, { [key]: "/a" }), undefined, tool);
  assert.deepEqual(quiet("mcp__jira__transition", { command: "close", description: "Delete" }), []);
  assert.deepEqual(quiet("mcp__db__restore", { file_path: "/dump", offset: 0, limit: 1 }), []);
  assert.deepEqual(quiet("Read", { command: "ls", description: "List" }), []);
});

// A tool added to `files` or `commanded` alone would have no subject on its permission.
test("every input the vocabulary names as a file or a command is a subject of that kind", () => {
  const kinds = new Map(CLAUDE_TOOLS.subjects.map(({ key, is }) => [key, is]));
  for (const key of Object.values(CLAUDE_TOOLS.files)) assert.equal(kinds.get(key), "file", key);
  for (const key of Object.values(CLAUDE_TOOLS.commanded))
    assert.equal(kinds.get(key), "command", key);
});
