/**
 * Where a session works and when it began (`ClaudeBackend.sessionPlace`): the newest `cwd` of the
 * transcript that still names a directory, and the SDK's `createdAt`, over synthetic transcripts of
 * the shape Claude Code writes (a `cwd` on some records and none on the last; SDK 0.3.334).
 */

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { SDKSessionInfo } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeBackend } from "../../../src/agent/claude/backend.ts";
import { projectKey } from "../../../src/agent/claude/listing.ts";
import { newestFolder } from "../../../src/agent/claude/place.ts";
import type { FilesPanel } from "../../../src/chat/seam.ts";
import { MessagesWorld, WithFolderTrust } from "../../core/flows/messages-world.ts";

const LIMIT = { timeout: 10_000 };
const SESSION = "68da9311-0000-4000-8000-0000000000b1";
const STARTED = Date.UTC(2026, 11, 1, 8, 0, 0, 0);

let root = "";
let projects = "";
let folder = "";
let project = "";

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pardner-test-place-")));
  folder = join(root, "app");
  projects = join(root, "config", "projects");
  await mkdir(folder);
  project = join(projects, await projectKey(folder));
  await mkdir(project, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const record = (type: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type, sessionId: SESSION, ...extra });

async function transcript(lines: string[], name = `${SESSION}.jsonl`) {
  await writeFile(join(project, name), `${lines.join("\n")}\n`);
}

async function dirs(...names: string[]) {
  const made: string[] = [];
  for (const name of names) {
    const path = join(root, name);
    await mkdir(path, { recursive: true });
    made.push(path);
  }
  return made;
}

const ask = () => newestFolder(projects, folder, SESSION);

test(
  "the newest record that names a folder wins, whatever the last record holds",
  LIMIT,
  async () => {
    const [first, second] = await dirs("one", "two");
    await transcript([
      record("user", { cwd: first }),
      record("assistant", { cwd: second }),
      record("summary"), // the last record often has none
    ]);
    assert.equal(await ask(), second);
  },
);

test("a folder that is no longer there is skipped for the one before it", LIMIT, async () => {
  const [kept] = await dirs("kept");
  await transcript([
    record("user", { cwd: kept }),
    record("assistant", { cwd: join(root, "removed-worktree") }),
  ]);
  assert.equal(await ask(), kept);
});

test("a folder named again counts from its last record", LIMIT, async () => {
  const [one, two] = await dirs("one", "two");
  await transcript([
    record("user", { cwd: one }),
    record("user", { cwd: two }),
    record("user", { cwd: one }),
  ]);
  assert.equal(await ask(), one);
});

test("a cwd that is a file, a non-string, empty or unparsable is no folder", LIMIT, async () => {
  const [kept] = await dirs("kept");
  await writeFile(join(root, "a-file"), "x");
  await transcript([
    record("user", { cwd: kept }),
    record("user", { cwd: join(root, "a-file") }),
    record("user", { cwd: 5 }),
    record("user", { cwd: "" }),
    '{"cwd": "broken',
    JSON.stringify([`"cwd"`]),
  ]);
  assert.equal(await ask(), kept);
});

test("no transcript, no project folder, or no cwd at all is null", LIMIT, async () => {
  assert.equal(await ask(), null);
  await transcript([record("user")]);
  assert.equal(await ask(), null);
  assert.equal(await newestFolder(join(root, "no-projects"), folder, SESSION), null);
  await transcript([record("user", { cwd: join(root, "gone") })]);
  assert.equal(await ask(), null);
});

test(
  "only the newest folders are remembered, so a long transcript holds little",
  LIMIT,
  async () => {
    const [old] = await dirs("old");
    const lines = [record("user", { cwd: old })];
    for (let i = 0; i < 100; i += 1) lines.push(record("user", { cwd: join(root, `gone-${i}`) }));
    await transcript(lines);
    assert.equal(await ask(), null); // 64 gone folders came after it
  },
);

test("the place is that folder and the session's creation time from the SDK", LIMIT, async (t) => {
  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(root, "config");
  t.after(() => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
  });
  const [there] = await dirs("there");
  await transcript([
    record("user", {
      timestamp: new Date(STARTED).toISOString(),
      uuid: "u1",
      parentUuid: null,
      cwd: there,
      message: { role: "user", content: "A question" },
    }),
    record("last-prompt"),
  ]);
  const backend = new ClaudeBackend({ home: root, projects });
  assert.deepEqual(await backend.sessionPlace(folder, SESSION), {
    folder: there,
    startedAt: STARTED,
  });
  // A session the SDK does not know has no start and no folder.
  assert.deepEqual(await backend.sessionPlace(folder, "68da9311-0000-4000-8000-0000000000ff"), {
    folder: null,
    startedAt: null,
  });
});

test(
  "a start the SDK cannot read leaves the folder found, with no start, and says it was not read",
  LIMIT,
  async () => {
    const [there] = await dirs("there");
    await transcript([record("user", { uuid: "u1", parentUuid: null, cwd: there })]);
    const backend = new ClaudeBackend({
      home: root,
      projects,
      getSessionInfo: async () => {
        throw new Error("unreadable");
      },
    });
    assert.deepEqual(await backend.sessionPlace(folder, SESSION), {
      folder: there,
      startedAt: null,
      startRead: false,
    });
  },
);

test("a place asked with no start does not read the session's info", LIMIT, async () => {
  const [there] = await dirs("there");
  await transcript([record("user", { uuid: "u1", parentUuid: null, cwd: there })]);
  let asked = 0;
  const backend = new ClaudeBackend({
    home: root,
    projects,
    getSessionInfo: async () => {
      asked += 1;
      return { createdAt: STARTED } as SDKSessionInfo;
    },
  });
  assert.deepEqual(await backend.sessionPlace(folder, SESSION, { startedAt: false }), {
    folder: there,
    startedAt: null,
  });
  assert.equal(asked, 0);
  assert.deepEqual(await backend.sessionPlace(folder, SESSION), {
    folder: there,
    startedAt: STARTED,
  });
  assert.equal(asked, 1);
});

test(
  "a panel over the Claude back end is partial when the SDK cannot read the start",
  LIMIT,
  async (t) => {
    const agent = new WithFolderTrust();
    const world = await MessagesWorld.make(t, { agent, files: true, fileLimit: 100_000 });
    const work = join(world.folder, "work");
    await mkdir(work);
    world.state.bind(world.channel, work);
    const ref = await world.opened();
    await writeFile(join(work, "a.txt"), "a");
    const backend = new ClaudeBackend({
      home: root,
      projects,
      getSessionInfo: async () => {
        throw new Error("unreadable");
      },
    });
    t.after(() => backend.close());
    agent.sessionPlace = (f, s, o) => backend.sessionPlace(f, s, o);
    const panel = await world.inbound.panelFiles?.({ channel: ref.channel, thread: ref.thread });
    assert.equal((panel as FilesPanel).partial, true);
  },
);
