/** The model on an agent's head, as a session names it from the agent's list (step detail design D1). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import { call, PLAIN_MODELS, PlainAgent } from "../../support/plain-agent.ts";
import { AskingWorld } from "../flows/asking-world.ts";

test("an agent's head carries the full name of its model, where the list gives one", async (t) => {
  const listed = PLAIN_MODELS.map((model) =>
    model.value === "big" ? { ...model, displayName: "Big", fullName: "Big 2.1" } : model,
  );
  const agent = new PlainAgent({ models: listed });
  const world = await AskingWorld.make(t, { agent });
  const { session } = world.thread();
  agent.next(call("delegate", { prompt: "look around" }, { model: "big-2" }));
  await (await session.submit("go")).done.wait();
  const written = world.chat.calls("task").map((c) => c.args[0] as TaskUpdate);
  assert.equal(written.findLast((update) => update.name === "delegate")?.model, "Big 2.1");
});
