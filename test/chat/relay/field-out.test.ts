/**
 * A thread's field messages on a real relay (thread fields design 4 and 5): the draft the package builds goes through the bot's
 * outbox as any message and the relay places it, and the relay places an app's field message as well. This pins the path
 * the bot's writers take (`fields-out.test.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "../../../src/chat/relay/hex.ts";
import { fieldDraft, fieldSlot } from "../../../src/protocol/fields.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { botOn, hex, incarnation, rig } from "./relay-rig.ts";

test(
  "a field draft of the bot's goes through its outbox and the relay places it; the relay places an app's field message too",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const sent = await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "go" });
      const root = { device: r.alice.first.id, name: fromHex(sent.name) };
      const draft = fieldDraft(root, { slot: "title", title: "Fix the login" });
      assert.ok(draft.ok);
      assert.equal(await b.outbox.queue(r.channel, draft.value), true, "the outbox takes it");
      const held = async () =>
        (await r.held()).messages.filter((m) => ["title", "note"].includes(rowOf(m) ?? ""));
      await b.until(async () => (await held()).length === 1);
      const [title] = await held();
      assert.ok(title);
      assert.deepEqual([title.sender, title.thread, title.re], [r.botId, root, undefined]);
      assert.equal(fieldSlot(title), "title");
      assert.deepEqual(r.body(title), {
        title: "Fix the login",
        thread: hex(root.device) + sent.name,
      });
      // The app's note, written as the app's outbox writes it: `send` fails on any result but 0.
      await r.send({ ...head("note"), thread: root }, { note: "why" });
      const note = (await held()).find((m) => fieldSlot(m) === "note");
      assert.ok(note, "the relay placed the app's note");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);
