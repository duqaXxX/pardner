/** ThreadTitle over a state file and a chat and an agent that are a few functions each. */

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentBackend } from "../../../src/agent/seam.ts";
import { ChatError, type ChatProvider } from "../../../src/chat/seam.ts";
import { logger, publishTitles, ThreadTitle } from "../../../src/core/sessions/title.ts";
import { StateStore } from "../../../src/core/state.ts";
import { STATE_MODULES } from "../../support/state-modules.ts";
import { tempDirSync } from "../../support/temp.ts";

const CHANNEL = "chan-1";
const THREAD = "thread-1";

type Keep = ((text: string) => void | Promise<void>) | undefined;

function setup(
  t: { mock: { method: (...args: never[]) => unknown } },
  titleThread: (title: string, keep: Keep) => Promise<void>,
  options: { title?: () => Promise<string | null> } = {},
) {
  (t.mock.method as (o: object, m: string, f: () => void) => unknown)(logger, "warning", () => {});
  const dir = tempDirSync("pardner-test-title-");
  const state = new StateStore(join(dir, "state.json"), { modules: STATE_MODULES });
  state.bind(CHANNEL, dir);
  state.openThread(CHANNEL, THREAD, "session-1");
  const agent = {
    capabilities: { sessionTitles: true },
    sessionTitle: options.title ?? (async () => "Fix the turn-end message"),
  } as unknown as AgentBackend;
  const chat = {
    capabilities: { threadTitles: true },
    titleThread: async (_ref: unknown, title: string, keep: Keep) => titleThread(title, keep),
  } as unknown as ChatProvider;
  let stopped = false;
  const make = () => new ThreadTitle({ agent, chat, state }, CHANNEL, THREAD, dir, () => stopped);
  return {
    state,
    make,
    stop: () => {
      stopped = true;
    },
  };
}

test("a second session object reading an already titled root keeps nothing over the first", async (t) => {
  let calls = 0;
  let firstKept = () => {};
  const afterFirst = new Promise<void>((resolve) => {
    firstKept = resolve;
  });
  const world = setup(t, async (_title, keep) => {
    calls += 1;
    // Both are handed `keep`: the state held no prompt when each was asked. The chat runs them
    // one after another: the first reads the owner's words, the second the title it wrote.
    if (calls === 1) {
      await keep?.("the owner's words");
      firstKept();
    } else {
      await afterFirst;
      await keep?.("Fix the turn-end message");
    }
  });
  await Promise.all([world.make().refresh(), world.make().refresh()]);
  assert.equal(calls, 2);
  assert.equal(world.state.thread(CHANNEL, THREAD)?.rootPrompt, "the owner's words");
});

test("an edit refused for good after the words were kept clears them: the root still holds them", async (t) => {
  const world = setup(t, async (_title, keep) => {
    await keep?.("the owner's words");
    throw new ChatError("cant_update_message", { permanent: true });
  });
  await world.make().refresh();
  assert.equal(world.state.thread(CHANNEL, THREAD)?.rootPrompt, null);
});

test("a transient refusal after the words were kept keeps them", async (t) => {
  const world = setup(t, async (_title, keep) => {
    await keep?.("the owner's words");
    throw new ChatError("ratelimited");
  });
  await world.make().refresh();
  assert.equal(world.state.thread(CHANNEL, THREAD)?.rootPrompt, "the owner's words");
});

test("a permanent refusal that came before keep clears nothing that was stored earlier", async (t) => {
  const world = setup(t, async () => {
    throw new ChatError("thread_not_found", { permanent: true });
  });
  world.state.setRootPrompt(CHANNEL, THREAD, "earlier words");
  await world.make().refresh();
  assert.equal(world.state.thread(CHANNEL, THREAD)?.rootPrompt, "earlier words");
});

test("a title read that resolves after the stop touches neither the chat nor the state", async (t) => {
  let asked = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const world = setup(
    t,
    async (_title, keep) => {
      asked += 1;
      await keep?.("words");
    },
    {
      title: async () => {
        await gate;
        return "Fix the turn-end message";
      },
    },
  );
  const refreshing = world.make().refresh();
  await new Promise((resolve) => setImmediate(resolve));
  world.stop();
  release();
  await refreshing;
  assert.equal(asked, 0, "no call to the chat");
  assert.equal(world.state.thread(CHANNEL, THREAD)?.rootPrompt, null, "no write");
});

test("a refresh that rejects does not stop the later ones", async (t) => {
  let calls = 0;
  const world = setup(t, async () => {});
  // Clearing the kept words after a refusal for good writes the state file, which can throw (a
  // full disk): the chain of refreshes must not stay rejected and skip every later one.
  let broken = true;
  const clear = world.state.clearRootPrompt.bind(world.state);
  t.mock.method(world.state, "clearRootPrompt", (channel: string, thread: string) => {
    if (broken) throw new Error("disk");
    clear(channel, thread);
  });
  const titles = ["First", "Second"];
  const title = new ThreadTitle(
    {
      agent: {
        capabilities: { sessionTitles: true },
        sessionTitle: async () => titles.shift() ?? null,
      } as unknown as AgentBackend,
      chat: {
        capabilities: { threadTitles: true },
        titleThread: async (_ref: unknown, _title: string, keep: Keep) => {
          calls += 1;
          if (calls === 1) {
            await keep?.("the owner's words");
            throw new ChatError("edit_window_closed", { permanent: true });
          }
        },
      } as unknown as ChatProvider,
      state: world.state,
    },
    CHANNEL,
    THREAD,
    "/work",
  );
  await title.refresh();
  broken = false;
  await title.refresh();
  assert.equal(calls, 2, "the second refresh still reached the chat");
});

test("a chat that never calls keep stores nothing of the root", async (t) => {
  const titles: string[] = [];
  const world = setup(t, async (title) => {
    titles.push(title);
  });
  await world.make().refresh();
  assert.deepEqual(titles, ["Fix the turn-end message"]);
  assert.equal(world.state.thread(CHANNEL, THREAD)?.rootPrompt, null);
});

test("a title shown through a chat that also publishes titles marks the thread's title published; one through another chat does not", async (t) => {
  const world = setup(t, async () => {});
  await world.make().refresh();
  assert.equal(world.state.thread(CHANNEL, THREAD)?.titlePublished, false, "no publishTitle");
  const published = setup(t, async () => {});
  const title = new ThreadTitle(
    {
      agent: {
        capabilities: { sessionTitles: true },
        sessionTitle: async () => "Fix the login",
      } as unknown as AgentBackend,
      chat: {
        capabilities: { threadTitles: true },
        titleThread: async () => {},
        publishTitle: async () => assert.fail("a shown title is published by titleThread"),
      } as unknown as ChatProvider,
      state: published.state,
    },
    CHANNEL,
    THREAD,
    "/work",
  );
  await title.refresh();
  assert.equal(published.state.thread(CHANNEL, THREAD)?.titlePublished, true);
});

/** The titles published, and a world of threads: `thread-1` with a session, `thread-2` with none, `thread-3` titled by none. */
function backfill(
  t: { mock: { method: (...args: never[]) => unknown } },
  options: {
    path?: string;
    publish?: (title: string) => Promise<void>;
    title?: (folder: string, session: string) => Promise<string | null>;
  } = {},
) {
  (t.mock.method as (o: object, m: string, f: () => void) => unknown)(logger, "warning", () => {});
  const dir = tempDirSync("pardner-test-title-");
  const path = options.path ?? join(dir, "state.json");
  const fresh = options.path === undefined;
  const state = new StateStore(path, { modules: STATE_MODULES });
  if (fresh) {
    state.bind(CHANNEL, dir);
    state.openThread(CHANNEL, THREAD, "session-1");
    state.openThread(CHANNEL, "thread-2");
    state.openThread(CHANNEL, "thread-3", "session-3");
  }
  const asked: [string, string][] = [];
  const published: [string, string][] = [];
  const agent = {
    capabilities: { sessionTitles: true },
    sessionTitle: async (folder: string, session: string) => {
      asked.push([folder, session]);
      if (options.title) return options.title(folder, session);
      return session === "session-1" ? "Fix the login" : null;
    },
  } as unknown as AgentBackend;
  const chat = {
    capabilities: { threadTitles: true },
    publishTitle: async (ref: { thread: string }, title: string) => {
      await options.publish?.(title);
      published.push([ref.thread, title]);
      return true;
    },
  } as unknown as ChatProvider;
  return { dir, path, state, agent, chat, asked, published };
}

test("the titles of threads with a session are published once, read from the agent: a second start publishes nothing", async (t) => {
  const first = backfill(t);
  await publishTitles(first, new AbortController().signal);
  assert.deepEqual(first.published, [[THREAD, "Fix the login"]]);
  assert.deepEqual(
    first.asked,
    [
      [first.dir, "session-1"],
      [first.dir, "session-3"],
    ],
    "the thread's folder and session; none for a thread with no session",
  );
  assert.equal(first.state.thread(CHANNEL, THREAD)?.titlePublished, true);
  assert.equal(
    first.state.thread(CHANNEL, "thread-3")?.titlePublished,
    false,
    "nothing to publish",
  );
  const second = backfill(t, { path: first.path });
  await publishTitles(second, new AbortController().signal);
  assert.deepEqual(second.published, [], "the second start writes nothing");
});

test("a title the agent cannot read, or the chat does not take, is left for the next start", async (t) => {
  const unread = backfill(t, {
    title: async () => {
      throw new Error("ENOENT");
    },
  });
  await publishTitles(unread, new AbortController().signal);
  assert.deepEqual(unread.published, []);
  assert.equal(unread.state.thread(CHANNEL, THREAD)?.titlePublished, false);
  const refused = backfill(t, {
    publish: async () => {
      throw new ChatError("relay_not_queued");
    },
  });
  await publishTitles(refused, new AbortController().signal);
  assert.equal(refused.state.thread(CHANNEL, THREAD)?.titlePublished, false);
  const next = backfill(t, { path: refused.path });
  await publishTitles(next, new AbortController().signal);
  assert.deepEqual(next.published, [[THREAD, "Fix the login"]]);
  const empty = backfill(t, { title: async () => "" });
  await publishTitles(empty, new AbortController().signal);
  assert.deepEqual(empty.published, [], "an empty title is no title");
});

test("nothing is read or published by a chat without publishTitle, an agent without titles, or after the stop", async (t) => {
  const noChat = backfill(t);
  await publishTitles(
    { ...noChat, chat: { capabilities: { threadTitles: true } } as unknown as ChatProvider },
    new AbortController().signal,
  );
  assert.deepEqual(noChat.asked, []);
  const noAgent = backfill(t);
  await publishTitles(
    { ...noAgent, agent: { capabilities: { sessionTitles: false } } as unknown as AgentBackend },
    new AbortController().signal,
  );
  assert.deepEqual(noAgent.published, []);
  const stop = new AbortController();
  const stopped = backfill(t, {
    title: async () => {
      stop.abort();
      return "Fix the login";
    },
  });
  await publishTitles(stopped, stop.signal);
  assert.deepEqual(stopped.published, [], "a read that ends after the stop publishes nothing");
  assert.equal(stopped.asked.length, 1, "and no thread is read after it");
});

test("a thread whose turn published its title while the agent was read is not published again", async (t) => {
  const world = backfill(t, {
    title: async (_folder, session) => {
      if (session !== "session-1") return null;
      world.state.markTitlePublished(CHANNEL, THREAD);
      return "Fix the login";
    },
  });
  await publishTitles(world, new AbortController().signal);
  assert.deepEqual(world.published, []);
});
