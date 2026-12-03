/**
 * The chat that tells its app the bot's state is told when a bind or a defaults word changes what
 * a channel holds (paged-history design 4.8): a bind asks for the folder to be checked again, a
 * defaults word does not, and a refusal says nothing.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MessagesWorld } from "./messages-world.ts";
import { ModeAgent } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };
const agentOf = () =>
  new ModeAgent({ models: true, plan: true, words: { model: "model", effort: "effort" } });
const pokes = (world: MessagesWorld) => world.chat.botStates.filter((c) => c.of === "channel");

test(
  "a defaults word tells the chat the channel's state changed, with no check of the folder asked for",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t, { agent: agentOf(), botState: true });
    await world.says("/model big");
    assert.deepEqual(pokes(world), [{ of: "channel", channel: world.channel, check: false }]);
  },
);

test("a defaults word that is refused tells the chat nothing", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t, { agent: agentOf(), botState: true });
  await world.says("/effort extreme-nonsense");
  assert.deepEqual(pokes(world), []);
});

test(
  "a bind tells the chat the channel's state changed and asks for the folder to be checked again",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t, { agent: agentOf(), botState: true });
    const next = join(world.folder, "next");
    mkdirSync(next);
    await world.says(`/bind ${next}`);
    assert.deepEqual(pokes(world), [{ of: "channel", channel: world.channel, check: true }]);
    await world.says(`/bind ${join(world.folder, "absent")}`);
    assert.equal(pokes(world).length, 1, "a refused bind changed nothing");
  },
);
