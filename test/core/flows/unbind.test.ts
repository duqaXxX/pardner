/**
 * `/unbind` (issue #118): the channel's folder is removed and nothing else; a new session waits for
 * `/bind`, a thread keeps working in its own folder, and the words that read the channel's folder
 * (`/status`, `/resume`, `/fork`, the old-folder notice) say what a channel with none holds.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SessionClosed } from "../../../src/core/sessions/errors.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill } from "../../../src/core/texts.ts";
import { ticked } from "../../support/memory-chat/marking.ts";
import { hold, type PlainAgent } from "../../support/plain-agent.ts";
import { MessagesWorld } from "./messages-world.ts";
import { ModeAgent } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };
const pokes = (world: MessagesWorld) => world.chat.botStates.filter((c) => c.of === "channel");

test(
  "/unbind removes the folder, says so, and tells the chat's app without a new check",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t, { botState: true });
    await world.says("/unbind");
    assert.equal(world.inChannel().at(-1), texts.UNBIND_OK);
    assert.equal(world.state.channel(world.channel)?.directory, null);
    assert.equal(world.state.channel(world.channel)?.last, world.folder);
    assert.deepEqual(pokes(world), [{ of: "channel", channel: world.channel, check: false }]);
  },
);

test("/unbind in a channel with no folder says so and changes nothing", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t, { botState: true });
  await world.says("/unbind");
  await world.says("/unbind");
  assert.equal(world.inChannel().at(-1), texts.UNBIND_NONE);
  assert.equal(pokes(world).length, 1, "nothing changed the second time");
  const free = world.chat.openChannel("free");
  await world.send({
    ref: { channel: free, thread: "root-1" },
    id: "root-1",
    topLevel: true,
    text: "/unbind",
  });
  assert.deepEqual(world.chat.texts(free), [texts.UNBIND_NONE], "a channel never bound too");
  assert.equal(world.state.channel(free), null, "and it gets no record");
});

test("/unbind inside a thread is refused and removes nothing", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await world.opened();
  await world.says("/unbind", ref.thread);
  assert.ok(
    world.shown(ref).includes(fill(texts.WORD_IN_THREAD, { word: "unbind" })),
    world.shown(ref).join("\n"),
  );
  assert.equal(world.state.channel(world.channel)?.directory, world.folder);
});

test("/unbind with anything after it is a mistyped word and removes nothing", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  await world.says("/unbind now");
  assert.equal(world.state.channel(world.channel)?.directory, world.folder);
});

test(
  "a new message after /unbind starts no session and gets the UNBOUND notice",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t);
    await world.says("/unbind");
    await world.says("hello");
    await world.settle();
    assert.equal(world.inChannel().at(-1), fill(texts.UNBOUND_ANY, { root: world.folder }));
    assert.equal(world.state.threads().length, 0, "no thread entry");
    assert.deepEqual(await world.prompts(), [], "nothing reached the agent");
  },
);

test("a thread open before /unbind keeps working in its own folder", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await world.opened("one");
  await world.says("/unbind");
  await world.says("two", ref.thread);
  assert.deepEqual(await world.prompts(), ["one", "two"]);
  assert.equal(world.state.thread(ref.channel, ref.thread)?.directory, world.folder);
  assert.ok(
    !world.shown(ref).some((line) => line.startsWith("This session works in")),
    "no old-folder notice: there is no channel folder to compare",
  );
});

test("a turn at work goes on when /unbind arrives, and /bind waits for it", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await world.opened();
  (world.agent as PlainAgent).next(hold());
  await world.says("a long job", ref.thread);
  await world.settle();
  assert.equal(world.sessions.get(ref.channel, ref.thread)?.busy, true);
  await world.says("/unbind");
  assert.equal(world.inChannel().at(-1), texts.UNBIND_OK, "not refused while a session works");
  assert.equal(world.sessions.get(ref.channel, ref.thread)?.busy, true, "the turn goes on");
  const docs = join(world.folder, "docs");
  mkdirSync(docs);
  await world.says(`/bind ${docs}`);
  assert.equal(world.inChannel().at(-1), texts.BIND_BUSY);
  assert.equal(world.state.channel(world.channel)?.directory, null);
});

test("/bind after /unbind binds again, to the last folder too", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  await world.says("/unbind");
  await world.says(`/bind ${world.folder}`);
  assert.equal(world.inChannel().at(-1), fill(texts.BIND_OK, { directory: ticked(world.folder) }));
  assert.equal(world.state.channel(world.channel)?.directory, world.folder);
  await world.says("hello");
  await world.settle();
  assert.deepEqual(await world.prompts(), ["hello"]);
});

test("/status says no folder, and each thread line names its own folder", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  await world.opened("one");
  await world.says("/unbind");
  await world.says("/status");
  const [header, row = ""] = world.inChannel().at(-1)?.split("\n") ?? [];
  assert.equal(header, texts.STATUS_CHANNEL_NO_FOLDER);
  assert.ok(
    row.includes(fill(texts.STATUS_CHANNEL_FOLDER, { directory: ticked(world.folder) })),
    row,
  );
});

test("/resume in a channel with no folder gets the UNBOUND notice", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  await world.says("/unbind");
  await world.says("/resume");
  await world.says("/resume some-session");
  const notice = fill(texts.UNBOUND_ANY, { root: world.folder });
  assert.equal(world.inChannel().filter((line) => line === notice).length, 2);
});

test(
  "/fork after /unbind is refused as a fork into a folder the channel no longer has",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t);
    const origin = await world.opened("the first task");
    await world.says("/unbind");
    await world.says("/fork look into it", origin.thread);
    await world.settle();
    assert.ok(world.shown(origin).includes(texts.FORK_OLD_FOLDER), world.shown(origin).join("\n"));
    assert.equal(world.state.threads().length, 1, "no copy's thread");
  },
);

test("/help lists /unbind", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  await world.says("/help");
  assert.ok(world.inChannel().at(-1)?.includes("`/unbind`"));
});

test(
  "/model in a channel with no folder still sets what its next thread starts with",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({
      models: true,
      plan: true,
      words: { model: "model", effort: "effort" },
    });
    const world = await MessagesWorld.make(t, { agent, botState: true });
    await world.says("/unbind");
    await world.says("/model big");
    assert.equal(world.state.channel(world.channel)?.defaults?.model, "big");
    assert.equal(
      world.state.channel(world.channel)?.directory,
      null,
      "and the folder stays removed",
    );
    assert.deepEqual(pokes(world).at(-1), { of: "channel", channel: world.channel, check: false });
  },
);

test(
  "/bind to another folder after /unbind still names the folders the old threads keep working in",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t);
    await world.opened("one");
    await world.says("/unbind");
    const docs = join(world.folder, "docs");
    mkdirSync(docs);
    await world.says(`/bind ${docs}`);
    assert.equal(
      world.inChannel().at(-1),
      fill(texts.BIND_OK_ELSEWHERE, { directory: ticked(docs), old: ticked(world.folder) }),
    );
  },
);

test(
  "once a stop closed the sessions /unbind removes nothing and the chat is told nothing",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t, { botState: true });
    await world.sessions.closeAll();
    assert.throws(() => world.sessions.unbind(world.channel), SessionClosed);
    assert.equal(world.state.channel(world.channel)?.directory, world.folder);
    assert.deepEqual(pokes(world), []);
  },
);
