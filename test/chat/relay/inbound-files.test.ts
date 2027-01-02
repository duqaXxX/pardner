/**
 * A prompt with files reaches the core only once the bot holds them (design 3.3 of the attachments design):
 * real sealed messages of `test/protocol/sequence.ts` fed to `Inbound` as the connection would, and each
 * blob fetch answered by the test. Everything the Reading gives after a waiting message waits too, in order.
 * The same flow against a real relay and `Link` is in `inbound-files-relay.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { head, rowOf } from "../../../src/protocol/items.ts";
import type { Message } from "../../../src/protocol/messages.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { Bot, hex } from "../../protocol/bot.ts";
import { fill } from "../../protocol/sequence.ts";
import { E1, rig, wait } from "./inbound-rig.ts";

const png = (n: number) => ({ bytes: Uint8Array.of(n), type: "image/png", name: `${n}.png` });
const rows = (r: ReturnType<typeof rig>) => r.queued.map((q) => rowOf(q.draft));
type Item = { files: { id: Bytes; blob: Bytes }[] };
/** Answers the fetch `at` asked for with the blob of `item` it names, or with `undefined`. */
const answer = async (r: ReturnType<typeof rig>, item: Item, at = 0, bytes = true) => {
  const asked = r.fetching.asked[at];
  assert.ok(asked);
  const file = item.files.find((f) => hex(f.id) === hex(asked.blob));
  assert.ok(file);
  asked.answer(bytes ? file.blob : undefined);
  await wait();
};

test("a prompt with a file reaches the core only after its blob is fetched, by the sealed size", async () => {
  const r = rig();
  const p = r.prompt({ text: "see" }, r.bot.id, [png(1)]);
  await r.feed();
  assert.equal(r.fetching.asked.length, 1);
  assert.equal(r.fetching.asked[0]?.size, 1 + 16, "the file's size and the seal's 16 bytes");
  assert.deepEqual([rows(r), r.decisions.size], [[], 0], "nothing decided meanwhile");
  await answer(r, p);
  assert.deepEqual(rows(r), ["started"]);
  assert.equal(r.fetching.pumped, 1, "the end of the wait lets the starts held go");
  await r.echo();
  assert.deepEqual([r.messages.length, r.messages[0]?.text], [1, "see"]);
  assert.equal(r.fetching.asked.length, 1, "fetched once");
});

test("a prompt with two files fetches them one at a time and runs once", async () => {
  const r = rig();
  const p = r.prompt({ text: "two" }, r.bot.id, [png(1), png(2)]);
  await r.feed();
  assert.equal(r.fetching.asked.length, 1);
  await answer(r, p, 0);
  assert.deepEqual(
    [r.fetching.asked.length, rows(r)],
    [2, []],
    "the second is asked after the first",
  );
  await answer(r, p, 1);
  assert.equal(r.fetching.asked.length, 2);
  assert.deepEqual(rows(r), ["started"]);
  await r.echo();
  await r.echo();
  assert.equal(r.messages.length, 1);
});

test("a later message, of any channel, waits for the fetch and is read in the Reading's order", async () => {
  const r = rig();
  const p = r.prompt({ text: "first" }, r.bot.id, [png(1)]);
  r.prompt({ text: "second" }, r.bot.id, undefined, fill(2));
  await r.feed();
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.deepEqual([rows(r), r.fetching.pumped], [[], 0], "the second is not read");
  await answer(r, p);
  assert.deepEqual(rows(r), ["started", "started"]);
  assert.deepEqual(
    r.queued.map((q) => hex(q.channel)),
    [hex(fill(1)), hex(fill(2))],
  );
});

test("a message behind a fetch that waits again for a file of its own waits for that one too", async () => {
  const r = rig();
  const a = r.prompt({ text: "a" }, r.bot.id, [png(1)]);
  const b = r.prompt({ text: "b" }, r.bot.id, [png(2)]);
  await r.feed();
  await answer(r, a, 0);
  assert.deepEqual([r.fetching.asked.length, rows(r)], [2, []], "the reading has not ended");
  assert.equal(r.fetching.pumped, 0, "a start stays held while a message waits");
  await answer(r, b, 1);
  assert.deepEqual([rows(r), r.fetching.pumped], [["started", "started"], 1]);
});

test("a relay restart during a fetch gives the prompt its notice and no start, and the old fetch's end changes nothing", async () => {
  const r = rig();
  const q = r.prompt({ text: "q" }, r.bot.id, [png(1)]);
  await r.feed();
  const next = fill(2, 16);
  r.inbound.take({ do: "incarnation", incarnation: next, first: false, changed: true });
  assert.equal(r.fetching.pumped, 1, "the wait ended");
  // The Reading gives the pass again under the new incarnation: the prompt is of the earlier one.
  const out = { do: "message" as const, message: r.seq.items[0] as Message, place: r.bot.place };
  r.inbound.take({ ...out, position: 0 });
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.deepEqual(rows(r), ["not-run"]);
  await answer(r, q);
  assert.deepEqual(
    [rows(r), r.fetching.asked.length],
    [["not-run"], 1],
    "the dropped get is ignored",
  );
});

test("the end of a dropped fetch does not end the wait of the message read after it", async () => {
  const r = rig();
  const q = r.prompt({ text: "q" }, r.bot.id, [png(1)]);
  await r.feed();
  const next = fill(2, 16);
  r.inbound.take({ do: "incarnation", incarnation: next, first: false, changed: true });
  const m = r.app.say({
    ...head("prompt"),
    to: r.bot.id,
    content: JSON.stringify({ text: "m" }),
    files: [png(2)],
  });
  r.app.flush(r.seq, E1, next); // placed under the new incarnation
  r.inbound.take({
    do: "message",
    message: r.seq.items[1] as Message,
    place: r.bot.place,
    position: 1,
  });
  r.inbound.take({
    do: "message",
    message: r.seq.items[0] as Message,
    place: r.bot.place,
    position: 0,
  });
  assert.equal(r.fetching.asked.length, 2, "a new fetch beside the dropped one");
  await answer(r, q, 0); // the dropped get ends
  assert.deepEqual(
    [rows(r), r.fetching.pumped],
    [[], 1],
    "M still waits, and holds what is behind it",
  );
  await answer(r, m, 1);
  assert.deepEqual(rows(r), [], "the reading has not ended");
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.deepEqual(rows(r).sort(), ["not-run", "started"], "Q is of the earlier incarnation");
});

test("a start of an earlier run read behind a fetch gives today's notices", async () => {
  const r = rig();
  const old = fill(1, 16);
  const earlier = new Bot(old, new Map(), r.bot).owns(r.app); // the same bot in an earlier run, under the earlier incarnation
  r.app.say({ ...head("prompt"), to: r.bot.id, content: JSON.stringify({ text: "p" }) });
  r.app.flush(r.seq, E1, old);
  earlier.read(r.seq); // its start of P
  const q = r.prompt({ text: "q" }, r.bot.id, [png(1)]);
  earlier.flush(r.seq, E1, old); // lands after Q
  await r.feed();
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.deepEqual(rows(r), [], "nothing is read past Q, nor said at the rest");
  await answer(r, q);
  assert.deepEqual(
    rows(r),
    ["started", "ended"],
    "Q is started, P is said cut: not 'not run' as well",
  );
});

test("a drop of the connection mid-fetch leaves the fetch waiting, and its end runs the prompt", async () => {
  const r = rig();
  const p = r.prompt({ text: "x" }, r.bot.id, [png(1)]);
  await r.feed();
  r.reconnect();
  await wait();
  assert.deepEqual([rows(r), r.fetching.asked.length], [[], 1]);
  await answer(r, p);
  assert.deepEqual(rows(r), ["started"]);
});

test("a restart mid-fetch reads the prompt again and fetches it again, and it runs once", async () => {
  const r = rig();
  const p = r.prompt({ text: "x" }, r.bot.id, [png(1)]);
  await r.feed();
  assert.equal(r.decisions.size, 0, "not decided: nothing to restore");
  r.restart();
  await r.feed();
  assert.equal(r.fetching.asked.length, 2);
  await answer(r, p, 1);
  assert.deepEqual(rows(r), ["started"]);
  await r.echo();
  await r.echo();
  assert.equal(r.messages.length, 1);
});

test("a bot that stops during a fetch decides nothing", async () => {
  const r = rig();
  r.prompt({ text: "x" }, r.bot.id, [png(1)]);
  await r.feed();
  r.inbound.start(undefined); // the provider's stop, before the link ends and answers the get
  r.fetching.asked[0]?.answer(undefined);
  await wait();
  assert.deepEqual([rows(r), r.decisions.size], [[], 0]);
});

test("a blob the relay does not give says the prompt is not read, once, and never reaches the core", async () => {
  const r = rig();
  const p = r.prompt({ text: "x" }, r.bot.id, [png(1), png(2)]);
  await r.feed();
  await answer(r, p, 0);
  await answer(r, p, 1, false);
  assert.deepEqual([rows(r), r.decisions.size], [["not-run"], 1]);
  await r.echo();
  assert.equal(r.messages.length, 0);
});

test("a blob that does not open with the key the message gives says the prompt is not read", async () => {
  const r = rig();
  r.prompt({ text: "x" }, r.bot.id, [png(1)]);
  await r.feed();
  r.fetching.asked[0]?.answer(Uint8Array.of(9, 9, 9, 9));
  await wait();
  assert.deepEqual(rows(r), ["not-run"]);
});

test("a prompt with no file fetches nothing, and a message that is not for this bot is not fetched for", async () => {
  const r = rig();
  r.prompt({ text: "x" }, fill(5), [png(1)]); // to another device
  r.prompt({ text: "y" });
  await r.feed();
  assert.deepEqual([r.fetching.asked.length, rows(r)], [0, ["started"]]);
});
