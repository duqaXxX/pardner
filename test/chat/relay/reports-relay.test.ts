/**
 * A turn no prompt opened over a restart of the bot and of the relay, on the real outbox and reading (messages design 5):
 * its start is sent whatever process or incarnation queued it, and the turn is closed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../../src/chat/relay/hex.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { fill } from "../../relay/world.ts";
import { botOn, incarnation, provider, rig, settled } from "./relay-rig.ts";

/** A bot that answered a prompt and then wrote a report nothing of which the relay took. */
async function cut() {
  const r = await rig();
  let offline = false;
  const bot = botOn(r, {
    submit: (real) => async (k, s, g) => (offline ? undefined : real(k, s, g)),
  });
  bot.connection.start();
  await bot.rested();
  await r.send({ to: r.botId, incarnation: incarnation(bot) }, { text: "hi" });
  await bot.until(() => bot.messages.length === 1);
  const [message] = bot.messages;
  assert.ok(message);
  message.handled?.(true);
  await settled(r, bot);
  offline = true;
  const report = provider(r, bot)
    .thread(message.ref)
    .openReply(() => {});
  await report.text("the report's text", { ending: true });
  assert.deepEqual(
    bot.queued().map((i) => rowOf(i)),
    ["started", "piece"],
  );
  return { r, bot };
}

test(
  "a report whose start was not sent before the restart is sent and closed",
  DARWIN,
  async () => {
    const { r, bot: first } = await cut();
    await first.stop();
    const second = botOn(r);
    try {
      second.connection.start();
      await second.rested();
      await settled(r, second);
      const own = (await r.held()).messages.filter((m) => toHex(m.sender) === toHex(r.botId));
      const piece = own.find((m) => rowOf(m) === "piece");
      assert.ok(piece?.re);
      const of = toHex(piece.re.name);
      assert.ok(
        own.some((m) => rowOf(m) === "started" && toHex(m.name) === of),
        "the start its piece names is on the relay",
      );
      assert.ok(
        own.some((m) => m.closes && m.re && toHex(m.re.name) === of),
        "its turn is closed",
      );
    } finally {
      await second.stop();
      await r.stop();
    }
  },
);

test("a new incarnation keeps the start of a report at work", DARWIN, async () => {
  const { r, bot } = await cut();
  try {
    // What the reading says once a relay that restarted is back: its incarnation is new at each start.
    const changed = { first: false, changed: true } as const;
    bot.outbox.take({ do: "incarnation", incarnation: fill(77, 16), ...changed });
    await bot.store.change(() => {}); // behind the write that drops the starts
    assert.deepEqual(
      bot.queued().map((i) => rowOf(i)),
      ["started", "piece"],
    );
  } finally {
    await bot.stop();
    await r.stop();
  }
});

test("the start of a report goes while the start of a prompt is held", DARWIN, async () => {
  const r = await rig();
  const bot = botOn(r);
  try {
    bot.connection.start();
    await bot.rested();
    await r.send({ to: r.botId, incarnation: incarnation(bot) }, { text: "hi" });
    await bot.until(() => bot.messages.length === 1);
    const [message] = bot.messages;
    assert.ok(message);
    message.handled?.(true);
    await settled(r, bot);
    bot.outbox.holdStarts = true; // a message of the sequence waits for its file
    const report = provider(r, bot)
      .thread(message.ref)
      .openReply(() => {});
    await report.text("the report's text", { ending: true });
    await report.finish([]);
    await settled(r, bot);
    const own = (await r.held()).messages.filter((m) => toHex(m.sender) === toHex(r.botId));
    assert.deepEqual(own.map((m) => rowOf(m)).slice(-3), ["started", "piece", "closing"]);
  } finally {
    await bot.stop();
    await r.stop();
  }
});
