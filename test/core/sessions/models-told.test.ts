/**
 * The models the agent lists reach the chat when a session connects (`ChatProvider.agentModels`),
 * as they are listed: a chat that tells its app what the bot's agent offers takes them from there.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelInfo } from "../../../src/agent/seam.ts";
import { PlainAgent } from "../../support/plain-agent.ts";
import { MessagesWorld } from "../flows/messages-world.ts";

const SMALL: ModelInfo = {
  value: "small",
  isDefault: false,
  resolvedModel: null,
  displayName: "Small 1",
  description: null,
  supportsEffort: false,
  supportedEffortLevels: [],
};

test("a session that connects hands the chat the models its agent lists", async (t) => {
  const world = await MessagesWorld.make(t, { agent: new PlainAgent({ models: [SMALL] }) });
  const ref = await world.opened();
  await world.says("hello", ref.thread);
  await world.settle();
  assert.ok(world.chat.modelLists.length >= 1);
  assert.ok(world.chat.modelLists.every((list) => list.length === 1 && list[0]?.value === "small"));
});

test("an agent that lists no model hands the chat nothing", async (t) => {
  const world = await MessagesWorld.make(t, { agent: new PlainAgent({ models: [] }) });
  const ref = await world.opened();
  await world.says("hello", ref.thread);
  await world.settle();
  assert.deepEqual(world.chat.modelLists, []);
});

test("a connect tells the chat the account before the models, so that a bot's profile takes both in one write", async (t) => {
  const world = await MessagesWorld.make(t, {
    agent: new PlainAgent({ models: [SMALL], account: { name: "alice@example.com", plan: "Pro" } }),
  });
  const ref = await world.opened();
  await world.says("hello", ref.thread);
  await world.settle();
  assert.deepEqual(world.chat.told.slice(0, 2), ["account", "models"]);
});

const OTHER: ModelInfo = { ...SMALL, value: "other", displayName: "Other 2" };

test("models read with no thread fill the list /model is checked against, and a session's list is never replaced by them", async (t) => {
  const world = await MessagesWorld.make(t, { agent: new PlainAgent({ models: [SMALL] }) });
  const values = () => world.sessions.models.map((m) => m.value);
  assert.deepEqual(values(), []);
  world.sessions.modelsRead([OTHER]);
  assert.deepEqual(values(), ["other"]);
  const ref = await world.opened();
  await world.says("hello", ref.thread);
  await world.settle();
  assert.deepEqual(values(), ["small"], "a session's list is the newer");
  world.sessions.modelsRead([OTHER]);
  assert.deepEqual(values(), ["small"]);
});
