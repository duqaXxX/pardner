import assert from "node:assert/strict";
import { test } from "node:test";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { fill } from "../../relay/world.ts";
import { botOn, hex, incarnation, rig, settled } from "./relay-rig.ts";
import { storedDecisions } from "./stored.ts";

test(
  "the owner's prompt reaches the core once, with a start written and read back first",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "/bind /tmp/x" });
      await b.until(() => b.messages.length === 1);
      await settled(r, b);
      assert.deepEqual(
        [b.messages.length, b.messages[0]?.text, b.messages[0]?.topLevel],
        [1, "/bind /tmp/x", true],
      );
      const held = await r.held();
      assert.deepEqual(
        held.messages.map((m) => rowOf(m)),
        ["prompt", "started"], // the prompt, and one start: no second
      );
      assert.equal(storedDecisions(b.store).size, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("the owner's answer to a request reaches the core", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    b.connection.start();
    await b.rested();
    const name = fill(8, 16);
    b.inbound.expect(name, {
      requestId: "hold-1",
      ref: { channel: hex(r.channel), thread: hex(r.alice.first.id) + hex(fill(6, 16)) },
      type: "hold",
    });
    await b.outbox.queue(r.channel, {
      ...head("request"),
      re: { device: r.botId, name: fill(7, 16) }, // the request's turn
      name,
      content: "{}",
    });
    await b.until(async () => (await r.held()).messages.length === 1);
    await r.send(
      { ...head("decision"), to: r.botId, re: { device: r.botId, name } },
      { answer: { type: "hold", send: true } },
    );
    await b.until(() => b.answers.length === 1);
    await settled(r, b);
    await b.until(async () => (await r.held()).messages.length === 3);
    assert.deepEqual(
      (await r.held()).messages.map((m) => rowOf(m)),
      ["request", "decision", "outcome"], // a decision has no turn of its own: its request ends
    );
    assert.deepEqual(b.answers[0]?.[0], "hold-1");
    assert.deepEqual(b.messages, []);
  } finally {
    await b.stop();
    await r.stop();
  }
});
