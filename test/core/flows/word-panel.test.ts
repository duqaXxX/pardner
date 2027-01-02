/**
 * `ChatInbound.panelWord`: the answer of a word the bot answers for the owner alone, where the
 * app asked it. It returns the text the channel's path would post, posts nothing and opens no
 * session.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  type Capabilities,
  type Report,
  type ReportedSession,
  ResumeRefused,
} from "../../../src/agent/seam.ts";
import type { PanelAbout, ThreadRef } from "../../../src/chat/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { PlainAgent } from "../../support/plain-agent.ts";
import { FakeUpdatesHost } from "../../support/updates.ts";
import { MessagesWorld, PLAIN_NAMES, type WorldOptions } from "./messages-world.ts";

/** The plain agent with the lists of what a session loaded. */
const loading = () =>
  new PlainAgent({
    loaded: {
      memoryFiles: [{ path: "/synthetic/AGENTS.md", tokens: 1200 }],
      skills: [{ name: "loop", source: "built-in" }],
    },
  });

/** What `panelWord` answers for `line`, typed in the channel or in `thread`. */
async function answered(world: MessagesWorld, line: string, thread?: ThreadRef) {
  const about: PanelAbout = {
    channel: world.channel,
    ...(thread !== undefined && { thread: thread.thread }),
  };
  return await world.inbound.panelWord?.(about, line);
}

/** A word typed in the channel or in `thread` by the chat's own path, and the last text it left there. */
async function typed(world: MessagesWorld, line: string, thread?: ThreadRef): Promise<string> {
  await world.says(line, thread?.thread);
  await world.settle();
  const shown = thread === undefined ? world.inChannel() : world.shown(thread);
  return shown.at(-1) ?? "";
}

/** A world whose channel holds what `panelWord` must leave as it is. */
async function untouched(t: TestContext, options: WorldOptions = {}) {
  const world = await MessagesWorld.make(t, options);
  const thread = await world.opened("Fix the turn-end message");
  const before = [world.inChannel().length, world.shown(thread).length];
  const sessions = () => (world.agent as PlainAgent).sessions.length;
  const started = sessions();
  const unchanged = () => {
    assert.deepEqual([world.inChannel().length, world.shown(thread).length], before);
    assert.equal(sessions(), started, "no session was opened");
  };
  return { world, thread, unchanged };
}

for (const line of ["/help", "/help stop", "/guide", "/status", "/memory", "/skills"]) {
  test(`${line} typed in the channel is answered with the channel's own text`, async (t) => {
    const { world, unchanged } = await untouched(t, { agent: loading() });
    const answer = await answered(world, line);
    unchanged();
    assert.equal(answer?.markdown, await typed(world, line));
  });
}

test("a word is read in any case and after blanks, as typed in the channel", async (t) => {
  const { world } = await untouched(t);
  assert.equal(
    (await answered(world, "  /Guide  "))?.markdown,
    (await answered(world, "/guide"))?.markdown,
  );
});

for (const line of ["/help", "/guide", "/status", "/memory", "/skills"]) {
  test(`${line} typed in a session's thread is answered with the thread's own text`, async (t) => {
    const { world, thread } = await untouched(t, { agent: loading() });
    const before = world.shown(thread).length;
    const answer = await answered(world, line, thread);
    assert.equal(world.shown(thread).length, before, "nothing is written in the thread");
    assert.equal(answer?.markdown, await typed(world, line, thread));
    if (line === "/memory") assert.match(answer?.markdown ?? "", /AGENTS\.md/);
  });
}

test("a thread that holds no session is answered as the channel is", async (t) => {
  const { world } = await untouched(t);
  const none = { channel: world.channel, thread: "root-of-nothing" };
  assert.equal(
    (await answered(world, "/status", none))?.markdown,
    (await answered(world, "/status"))?.markdown,
  );
});

test("a channel bound to no folder says where sessions start, and nothing is posted", async (t) => {
  const world = await MessagesWorld.make(t);
  const free = world.chat.openChannel("free");
  const answer = await world.inbound.panelWord?.({ channel: free }, "/status");
  assert.deepEqual(answer, { markdown: fill(texts.UNBOUND_ANY, { root: world.folder }) });
  assert.deepEqual(world.chat.texts(free), []);
});

test("an agent that lists nothing it loaded says so for /memory in a thread", async (t) => {
  const { world, thread } = await untouched(t);
  assert.deepEqual(await answered(world, "/skills", thread), {
    markdown: named(texts.LOADED_UNAVAILABLE, PLAIN_NAMES),
  });
});

test("/pardner with a daemon that cannot update itself answers the help", async (t) => {
  const { world } = await untouched(t);
  assert.equal(
    (await answered(world, "/pardner"))?.markdown,
    (await answered(world, "/help"))?.markdown,
  );
});

test("any other line is no word to answer, and nothing runs", async (t) => {
  const { world, thread, unchanged } = await untouched(t);
  for (const line of [
    "/bypass on",
    "/bypass-permissions on",
    "/plan",
    "/stop",
    "/unbind",
    "/bind other",
    "/terminal",
    "/open notes.txt",
    "/resume",
    "/model big",
    "/pardner update",
    "/pardner restart",
    "/pardner other",
    "/status now",
    "!ls",
    "hello",
    "",
  ]) {
    assert.equal(await answered(world, line), undefined, line);
    assert.equal(await answered(world, line, thread), undefined, `${line} in a thread`);
  }
  unchanged();
});

test("a session that cannot start is answered with the sentence the thread would show", async (t) => {
  const first = await MessagesWorld.make(t);
  const thread = await first.opened("Fix the turn-end message");
  await first.sessions.closeAll();
  const host = new FakeUpdatesHost();
  host.updating = true;
  const world = await MessagesWorld.make(t, { restartOf: first, host });
  const before = world.shown(thread).length;
  assert.deepEqual(await answered(world, "/help", thread), { markdown: texts.RESTARTING });
  assert.equal(world.shown(thread).length, before);
});

test("/pardner with a daemon that can update itself answers its state", async (t) => {
  const world = await MessagesWorld.make(t, { host: new FakeUpdatesHost() });
  const answer = await answered(world, "/pardner");
  assert.deepEqual(world.inChannel(), []);
  assert.equal(answer?.markdown, await typed(world, "/pardner"));
});

/** An agent with a command that reports on the account and one that reports on a session. */
function reporting() {
  const asked: ReportedSession[] = [];
  let accountReads = 0;
  const reports = new Map<string, Report>([
    [
      "quota",
      {
        about: "account",
        read: async () => {
          accountReads += 1;
          return "12% used";
        },
      },
    ],
    [
      "digest",
      {
        about: "session",
        read: async (session) => {
          asked.push(session);
          return "half full";
        },
      },
    ],
  ]);
  return { asked, agent: new PlainAgent({ reports }), accountReads: () => accountReads };
}

test("a command that reports on the account is answered in the channel and in a thread", async (t) => {
  const { agent } = reporting();
  const { world, thread, unchanged } = await untouched(t, { agent });
  assert.deepEqual(await answered(world, "/quota"), { markdown: "12% used" });
  assert.deepEqual(await answered(world, "  /Quota ", thread), { markdown: "12% used" });
  unchanged();
});

test("a command that reports on a session is asked about the thread's, which gets nothing", async (t) => {
  const { agent, asked } = reporting();
  const { world, thread, unchanged } = await untouched(t, { agent });
  assert.deepEqual(await answered(world, "/digest", thread), { markdown: "half full" });
  unchanged();
  const record = world.state.thread(thread.channel, thread.thread);
  assert.ok(record?.sessionId);
  assert.deepEqual(asked, [{ folder: record.directory, session: record.sessionId, model: null }]);
});

test("a report on a session is refused where there is none, and the agent is not asked", async (t) => {
  const { agent, asked } = reporting();
  const { world, unchanged } = await untouched(t, { agent });
  const none = { channel: world.channel, thread: "root-of-nothing" };
  for (const thread of [undefined, none]) {
    assert.deepEqual(await answered(world, "/digest", thread), { markdown: texts.NOT_A_SESSION });
  }
  assert.deepEqual(asked, []);
  unchanged();
});

test("a report asked with an argument, or that the agent does not name, is not answered", async (t) => {
  const { agent, asked } = reporting();
  const { world, thread, unchanged } = await untouched(t, { agent });
  for (const line of ["/quota all", "/digest all", "/other", "!quota", "quota"]) {
    assert.equal(await answered(world, line, thread), undefined, line);
  }
  assert.deepEqual(asked, []);
  unchanged();
});

test("a report the agent gave no answer to says so, and one out of time says that", async (t) => {
  const reports = new Map<string, Report>(
    (
      [
        ["broken", new Error("/broken had no answer")],
        ["slow", new DOMException("no answer in time", "TimeoutError")],
      ] as const
    ).map(([name, failure]) => [
      name,
      {
        about: "account",
        read: async () => {
          throw failure;
        },
      },
    ]),
  );
  const { world, thread } = await untouched(t, { agent: new PlainAgent({ reports }) });
  assert.deepEqual(await answered(world, "/broken", thread), {
    markdown: "The report got no answer.",
  });
  assert.deepEqual(await answered(world, "/slow"), {
    markdown: "The report did not answer in time.",
  });
});

test("a report on a session in a folder no longer trusted starts nothing", async (t) => {
  const { agent, asked } = reporting();
  let trusted = true;
  (agent as { capabilities: Capabilities }).capabilities = Object.freeze({
    ...agent.capabilities,
    folderTrust: true,
  });
  Object.assign(agent, { folderTrusted: async () => trusted });
  const { world, thread, unchanged } = await untouched(t, { agent });
  trusted = false;
  const directory = world.state.thread(thread.channel, thread.thread)?.directory ?? "";
  assert.deepEqual(await answered(world, "/digest", thread), {
    markdown: fill(named(texts.DIRECTORY_UNTRUSTED, PLAIN_NAMES), {
      directory: `\`${directory}\``,
    }),
  });
  assert.deepEqual(asked, []);
  unchanged();
});

test("no report starts a process while pardner updates, and each says so", async (t) => {
  for (const blocked of ["elsewhere", "here"] as const) {
    const { agent, asked, accountReads } = reporting();
    const host = new FakeUpdatesHost();
    const { world, thread, unchanged } = await untouched(t, { agent, host });
    if (blocked === "elsewhere") host.updating = true;
    else world.sessions.blockStarts();
    for (const line of ["/quota", "/digest"]) {
      assert.deepEqual(await answered(world, line, thread), { markdown: texts.RESTARTING }, line);
    }
    assert.deepEqual([asked, accountReads()], [[], 0], blocked);
    unchanged();
  }
});

test("a report's read has the signal of what asked it", async (t) => {
  const signals: (AbortSignal | undefined)[] = [];
  const reports = new Map<string, Report>([
    ["quota", { about: "account", read: async (signal) => (signals.push(signal), "a") }],
    ["digest", { about: "session", read: async (_, signal) => (signals.push(signal), "b") }],
  ]);
  const { world, thread } = await untouched(t, { agent: new PlainAgent({ reports }) });
  const { signal } = new AbortController();
  const about = { channel: world.channel, thread: thread.thread };
  for (const line of ["/quota", "/digest"]) await world.inbound.panelWord?.(about, line, signal);
  assert.deepEqual(signals, [signal, signal]);
});

test("a report whose asker is gone while the checks run is not read", async (t) => {
  const { agent, asked, accountReads } = reporting();
  const { world, thread } = await untouched(t, { agent });
  const checks = Promise.withResolvers<boolean>();
  world.sessions.startGate = async () => {
    await checks.promise;
    return () => false;
  };
  const aborter = new AbortController();
  const about = { channel: world.channel, thread: thread.thread };
  const pending = ["/quota", "/digest"].map((line) =>
    world.inbound.panelWord?.(about, line, aborter.signal),
  );
  await world.settle();
  aborter.abort();
  checks.resolve(true);
  assert.deepEqual(await Promise.all(pending), [undefined, undefined]);
  assert.deepEqual([asked, accountReads()], [[], 0]);
});

test("a report on a session the agent no longer has is answered as a gone session", async (t) => {
  const reports = new Map<string, Report>([
    [
      "digest",
      {
        about: "session",
        read: async () => {
          throw new ResumeRefused();
        },
      },
    ],
  ]);
  const { world, thread } = await untouched(t, { agent: new PlainAgent({ reports }) });
  assert.deepEqual(await answered(world, "/digest", thread), {
    markdown: named(texts.SESSION_GONE, PLAIN_NAMES),
  });
});

test("a stopped daemon answers nothing", async (t) => {
  const { world } = await untouched(t);
  world.stopping.abort();
  assert.equal(await answered(world, "/guide"), undefined);
});
