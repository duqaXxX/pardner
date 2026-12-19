/**
 * The files a session wrote (`changedBy`), over synthetic transcripts of the shape Claude Code
 * writes (an `assistant` entry's `tool_use` block, a `user` entry's `tool_result` block matched by
 * `tool_use_id`; read from a real transcript, SDK 0.3.330 on 2026-11-24; the input keys are the
 * ones `touched.test.ts` already uses: `file_path` for `Edit` and `Write`, `notebook_path` for
 * `NotebookEdit`).
 */
import assert from "node:assert/strict";
import { appendFile, mkdir, realpath, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { ClaudeBackend } from "../../../src/agent/claude/backend.ts";
import { projectKey } from "../../../src/agent/claude/listing.ts";
import { TOOLS } from "../../../src/agent/claude/tools.ts";
import { type ChangedCache, changedBy } from "../../../src/agent/claude/touched.ts";
import { tempDir } from "../../support/temp.ts";

const LIMIT = { timeout: 10_000 };
const SESSION = "11111111-2222-3333-4444-555555555555";

const call = (id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });
const result = (id: string, error?: boolean) =>
  JSON.stringify({
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: id,
          content: "x",
          ...(error === undefined ? {} : { is_error: error }),
        },
      ],
    },
  });

async function workspace() {
  const root = await realpath(await tempDir("pardner-test-changed-by-"));
  const folder = join(root, "folder");
  await mkdir(folder);
  const projects = join(root, "projects");
  const project = join(projects, await projectKey(folder));
  await mkdir(project, { recursive: true });
  const write = (lines: string[], ...at: string[]) =>
    writeFile(join(project, ...at), `${lines.join("\n")}\n`);
  const cache: ChangedCache = new Map();
  const ask = () => changedBy(projects, TOOLS.writes, folder, SESSION, cache);
  return { folder, projects, project, write, ask, cache };
}

test("a call of Edit, Write or NotebookEdit that ended well is a path written", LIMIT, async () => {
  const w = await workspace();
  await w.write(
    [
      call("a", "Edit", { file_path: "/r/a.ts" }),
      result("a", false),
      call("b", "Write", { file_path: "/r/b.ts" }),
      result("b"),
      call("c", "NotebookEdit", { notebook_path: "/r/c.ipynb" }),
      result("c"),
    ],
    `${SESSION}.jsonl`,
  );
  assert.deepEqual([...((await w.ask()) ?? [])].toSorted(), ["/r/a.ts", "/r/b.ts", "/r/c.ipynb"]);
});

test("a read, a shell command or another input key is no write", LIMIT, async () => {
  const w = await workspace();
  await w.write(
    [
      call("a", "Read", { file_path: "/r/read.ts" }),
      result("a"),
      call("b", "Bash", { command: "sed -i s/a/b/ /r/shell.ts", file_path: "/r/shell.ts" }),
      result("b"),
      call("c", "Edit", { path: "/r/key.ts" }),
      result("c"),
      call("d", "Grep", { file_path: "/r/grep.ts" }),
      result("d"),
    ],
    `${SESSION}.jsonl`,
  );
  assert.deepEqual([...((await w.ask()) ?? [])], []);
});

test(
  "a failed call, a call with no result, or a result before its call is no write",
  LIMIT,
  async () => {
    const w = await workspace();
    await w.write(
      [
        call("a", "Write", { file_path: "/r/failed.ts" }),
        result("a", true),
        call("b", "Write", { file_path: "/r/open.ts" }),
        result("early"),
        call("early", "Write", { file_path: "/r/late.ts" }),
        result("other"),
      ],
      `${SESSION}.jsonl`,
    );
    assert.deepEqual([...((await w.ask()) ?? [])], []);
  },
);

test("a subagent's write counts, with a failed one beside it", LIMIT, async () => {
  const w = await workspace();
  await w.write([call("z", "Bash", { command: "ls" }), result("z")], `${SESSION}.jsonl`);
  await mkdir(join(w.project, SESSION, "subagents"), { recursive: true });
  await w.write(
    [
      call("s", "Edit", { file_path: "/r/sub.ts" }),
      result("s"),
      call("t", "Edit", { file_path: "/r/denied.ts" }),
      result("t", true),
    ],
    SESSION,
    "subagents",
    "agent-1.jsonl",
  );
  await w.write([], SESSION, "subagents", "agent-1.meta.json");
  assert.deepEqual([...((await w.ask()) ?? [])], ["/r/sub.ts"]);
});

test("a call id of one file never matches a result of another", LIMIT, async () => {
  const w = await workspace();
  await w.write([call("same", "Write", { file_path: "/r/main.ts" })], `${SESSION}.jsonl`);
  await mkdir(join(w.project, SESSION, "subagents"), { recursive: true });
  await w.write([result("same")], SESSION, "subagents", "agent-1.jsonl");
  assert.deepEqual([...((await w.ask()) ?? [])], []);
});

test(
  "a relative path or one with `..` is never a path written; repeated separators fold",
  LIMIT,
  async () => {
    const w = await workspace();
    await w.write(
      [
        call("a", "Edit", { file_path: "rel/a.ts" }),
        result("a"),
        call("b", "Edit", { file_path: "/r/out/link/../secret" }),
        result("b"),
        call("c", "Edit", { file_path: "/r//x/./c.ts" }),
        result("c"),
        call("d", "Edit", { file_path: 4 }),
        result("d"),
      ],
      `${SESSION}.jsonl`,
    );
    assert.deepEqual([...((await w.ask()) ?? [])], ["/r/x/c.ts"]);
  },
);

test("a line that is no JSON, or a record that is no entry, is skipped", LIMIT, async () => {
  const w = await workspace();
  await w.write(
    [
      "{not json",
      "null",
      JSON.stringify({
        type: "api-request-blob",
        message: {
          content: [{ type: "tool_use", id: "x", name: "Edit", input: { file_path: "/b" } }],
        },
      }),
      call("a", "Edit", { file_path: "/r/a.ts" }),
      result("a"),
    ],
    `${SESSION}.jsonl`,
  );
  assert.deepEqual([...((await w.ask()) ?? [])], ["/r/a.ts"]);
});

for (const [name, separator] of [
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
] as const) {
  test(
    `a raw ${name} inside a line does not end it: the write is still a write`,
    LIMIT,
    async () => {
      // JSON.stringify leaves the character raw, and Claude Code's transcripts hold it.
      const write = call("a", "Write", { file_path: "/r/a.ts", content: `x${separator}y` });
      const answer = JSON.stringify({
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "b", content: `one${separator}two` }],
        },
      });
      assert.ok(write.includes(separator) && answer.includes(separator));
      const w = await workspace();
      await w.write(
        [write, result("a"), call("b", "Edit", { file_path: "/r/b.ts" }), answer],
        `${SESSION}.jsonl`,
      );
      assert.deepEqual([...((await w.ask()) ?? [])].toSorted(), ["/r/a.ts", "/r/b.ts"]);
    },
  );
}

test(
  "a last line with no newline is read, and a line split across chunks is joined",
  LIMIT,
  async () => {
    const w = await workspace();
    const big = "é".repeat(100_000); // many chunks, a multi-byte character across a boundary
    await writeFile(
      join(w.project, `${SESSION}.jsonl`),
      [
        call("a", "Write", { file_path: "/r/a.ts", content: big }),
        result("a"),
        call("b", "Edit", { file_path: "/r/b.ts" }),
        result("b"),
      ].join("\n"),
    );
    assert.deepEqual([...((await w.ask()) ?? [])].toSorted(), ["/r/a.ts", "/r/b.ts"]);
  },
);

test("no transcript, or no project for the folder, is null: it cannot be read", LIMIT, async () => {
  const w = await workspace();
  assert.equal(await w.ask(), null);
  assert.equal(
    await changedBy(w.projects, TOOLS.writes, join(w.folder, "x"), SESSION, new Map()),
    null,
  );
});

test("a transcript with no write is an empty set, not null", LIMIT, async () => {
  const w = await workspace();
  await w.write([call("a", "Read", { file_path: "/r/a.ts" }), result("a")], `${SESSION}.jsonl`);
  assert.deepEqual([...((await w.ask()) ?? ["unread"])], []);
});

test("an unchanged transcript is not read again: its key is size and time", LIMIT, async () => {
  const w = await workspace();
  const main = `${SESSION}.jsonl`;
  const lines = [call("a", "Edit", { file_path: "/r/a.ts" }), result("a")];
  await w.write(lines, main);
  const at = new Date(1_790_000_000_000);
  await utimes(join(w.project, main), at, at);
  assert.deepEqual([...((await w.ask()) ?? [])], ["/r/a.ts"]);
  // Same size, same time, other content: the cache answers, so the file was not read.
  await w.write([call("a", "Edit", { file_path: "/r/b.ts" }), result("a")], main);
  await utimes(join(w.project, main), at, at);
  assert.deepEqual([...((await w.ask()) ?? [])], ["/r/a.ts"]);
  // A later time, or a longer file, is read again.
  await utimes(join(w.project, main), new Date(at.getTime() + 1000), new Date(at.getTime() + 1000));
  assert.deepEqual([...((await w.ask()) ?? [])], ["/r/b.ts"]);
  await appendFile(
    join(w.project, main),
    `${call("c", "Write", { file_path: "/r/c.ts" })}\n${result("c")}\n`,
  );
  assert.deepEqual([...((await w.ask()) ?? [])].toSorted(), ["/r/b.ts", "/r/c.ts"]);
});

test(
  "a subagent that starts, or one that writes more, makes the set read again",
  LIMIT,
  async () => {
    const w = await workspace();
    await w.write([call("z", "Bash", { command: "ls" }), result("z")], `${SESSION}.jsonl`);
    assert.deepEqual([...((await w.ask()) ?? [])], []);
    await mkdir(join(w.project, SESSION, "subagents"), { recursive: true });
    const sub = ["subagents", "agent-1.jsonl"] as const;
    await w.write([call("s", "Edit", { file_path: "/r/one.ts" }), result("s")], SESSION, ...sub);
    assert.deepEqual([...((await w.ask()) ?? [])], ["/r/one.ts"]);
    await appendFile(
      join(w.project, SESSION, ...sub),
      `${call("t", "Write", { file_path: "/r/two.ts" })}\n${result("t")}\n`,
    );
    assert.deepEqual([...((await w.ask()) ?? [])].toSorted(), ["/r/one.ts", "/r/two.ts"]);
    // A second subagent's file shows in the listing even when the first one is unchanged.
    await w.write(
      [call("u", "Edit", { file_path: "/r/three.ts" }), result("u")],
      SESSION,
      "subagents",
      "agent-2.jsonl",
    );
    assert.deepEqual([...((await w.ask()) ?? [])].toSorted(), [
      "/r/one.ts",
      "/r/three.ts",
      "/r/two.ts",
    ]);
  },
);

test("the cache keeps few sets: the oldest session leaves", LIMIT, async () => {
  const w = await workspace();
  for (let n = 0; n < 40; n++) {
    const session = `${n}`.padStart(8, "0");
    await w.write(
      [call("a", "Edit", { file_path: `/r/${n}.ts` }), result("a")],
      `${session}.jsonl`,
    );
    await changedBy(w.projects, TOOLS.writes, w.folder, session, w.cache);
  }
  assert.ok(w.cache.size <= 16, `${w.cache.size} sets kept`);
});

test("the cache evicts by use: a set asked again is the last to leave", LIMIT, async () => {
  const w = await workspace();
  const ids = [...Array(17).keys()].map((n) => `${n}`.padStart(8, "0"));
  for (const session of ids) {
    await w.write(
      [call("a", "Edit", { file_path: `/r/${session}.ts` }), result("a")],
      `${session}.jsonl`,
    );
  }
  const ask = (session: string) => changedBy(w.projects, TOOLS.writes, w.folder, session, w.cache);
  for (const session of ids.slice(0, 16)) await ask(session);
  await ask(ids[0] as string); // a hit: the oldest by insertion is now the newest by use
  await ask(ids[16] as string); // the 17th set pushes one out
  const kept = [...w.cache.keys()].map((main) => main.split("/").pop());
  assert.ok(kept.includes(`${ids[0]}.jsonl`), "the set asked again stays");
  assert.ok(!kept.includes(`${ids[1]}.jsonl`), "the least recently used leaves");
});

test("the back end answers through its projects directory and the vocabulary", LIMIT, async () => {
  const w = await workspace();
  await w.write([call("a", "Edit", { file_path: "/r/a.ts" }), result("a")], `${SESSION}.jsonl`);
  const backend = new ClaudeBackend({ projects: w.projects });
  assert.deepEqual([...((await backend.changedBy(w.folder, SESSION)) ?? [])], ["/r/a.ts"]);
  assert.equal(await backend.changedBy(w.folder, "00000000"), null);
});
