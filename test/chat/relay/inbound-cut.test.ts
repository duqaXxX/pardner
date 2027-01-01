/**
 * A turn the bot's own close ends (messages design 5): a removal or a deletion stops its work, and the turn that
 * had written a text ends with a message that holds it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";

type Rig = ReturnType<typeof rig>;

/** A prompt handed on, its start in the sequence, with a piece of its turn after it. */
async function working(r: Rig) {
  r.prompt({ text: "publish" });
  await r.feed();
  await r.echo();
  const id = r.messages[0]?.id as string;
  const start = r.seq.items.find((m) => rowOf(m.header) === "started")?.header.name as Uint8Array;
  r.bot.say({
    ...head("piece"),
    re: { device: r.bot.id, name: start },
    thread: referenceOf(id),
    content: JSON.stringify({ at: 0, markdown: "half the work" }),
  });
  r.bot.flush(r.seq, E1, inc);
  r.bot.outbox = [];
  await r.feed();
  return id;
}

const closing = (r: Rig) =>
  r.queued
    .filter((q) => q.draft.closes)
    .map((q) => [rowOf(q.draft), JSON.parse(q.draft.content as string)]);

for (const how of ["removed", "stopped"] as const)
  test(`a turn with a text, ${how}, ends with a closing message that holds it`, async () => {
    const r = rig();
    const id = await working(r);
    if (how === "removed") {
      r.inbound.take({ do: "removed", devices: [r.app.id], position: r.seq.items.length });
    } else {
      r.inbound.start({ ...r.target, deleted: async () => {} });
      // The deletion names the thread's root and covers no item of the turn: the bot says how it ended.
      r.inbound.take({
        do: "deletion",
        channel: r.covering.channel,
        position: 99,
        deletion: { scope: "messages", targets: [referenceOf(id) as never] } as never,
      });
    }
    await wait();
    assert.deepEqual(closing(r), [["closing", { texts: ["half the work"], ended: how }]]);
  });

test("a prompt whose start was erased is not run again by a bot without its state", async () => {
  const r = rig();
  const prompt = r.prompt({ text: "publish" });
  // What stays of the start, unsigned: it says by its `re` that the prompt was started.
  r.inbound.take({
    do: "tombstone",
    header: {
      sender: r.bot.id,
      name: new Uint8Array(16),
      re: { device: r.app.id, name: prompt.name },
    },
  });
  await r.feed();
  assert.deepEqual([r.messages, r.queued], [[], []]);
});
