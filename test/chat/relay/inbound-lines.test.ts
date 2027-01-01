/**
 * The bot's own lines and requests read back (turn work C2, 3.4; messages design 6): one an earlier process
 * left open is ended at each rest of the reading; one closed, or written by this process, is left alone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../../src/chat/relay/hex.ts";
import { head, rowOf, writeItem } from "../../../src/protocol/items.ts";
import type { OutboxItem } from "../../../src/protocol/outbox.ts";
import { fill } from "../../protocol/sequence.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";

type Rig = ReturnType<typeof rig>;

/** The root of the thread the lines are in: the header's `thread`, which the body no longer holds. */
const root = { device: fill(9, 32), name: fill(8, 16) };

const line = (status: string) => ({
  at: 0,
  title: "Run the tests",
  status,
  details: "npm test",
  output: null,
});

const stopped = { status: "error", output: "Stopped: the bot restarted", details: null };

/** The turn the items below are of. */
const turn = (r: Rig) => ({ device: r.bot.id, name: fill(61, 16) });

/** The bot's own item, read back from the journal with no rest after it. */
async function wrote(r: Rig, item: Parameters<Rig["bot"]["say"]>[0]) {
  r.bot.say(item);
  r.bot.flush(r.seq, E1, inc);
  await r.feed(r.bot.place, false);
}
const opens = (r: Rig, name: number, status: string) =>
  wrote(r, {
    ...head("line"),
    re: turn(r),
    name: fill(name, 16),
    thread: root,
    content: JSON.stringify(line(status)),
  });
const changes = (r: Rig, name: number, content: object, closes = true) =>
  wrote(r, {
    ...head("line-change", closes),
    re: { device: r.bot.id, name: fill(name, 16) },
    thread: root,
    content: JSON.stringify(content),
  });
const asks = (r: Rig, name: number) =>
  wrote(r, {
    ...head("request"),
    re: turn(r),
    name: fill(name, 16),
    thread: root,
    content: "{}",
  });

async function rest(r: Rig) {
  r.inbound.take({ do: "rest", first: false });
  await wait();
}
/** Has the core take up what a restart cut, from which the bot writes what it owes. */
async function begin(r: Rig) {
  r.inbound.take({ do: "rest", first: true });
  await wait();
}
const ends = (r: Rig) =>
  r.queued.map((q) => ({
    row: rowOf(q.draft),
    re: q.draft.re && toHex(q.draft.re.name),
    thread: q.draft.thread,
    content: JSON.parse(q.draft.content),
  }));
const ended = (row: string, name: number, content: object) => ({
  row,
  re: toHex(fill(name, 16)),
  thread: root,
  content,
});

test("a line the journal holds open is ended at the rest, as stopped, once", async () => {
  const r = rig();
  await opens(r, 1, "pending");
  await changes(r, 1, { status: "in_progress" }, false);
  assert.deepEqual(ends(r), [], "nothing before the rest");
  await begin(r);
  assert.deepEqual(ends(r), [ended("line-change", 1, stopped)]);
  assert.equal(r.queued[0]?.draft.closes, true);
  await rest(r);
  assert.equal(r.queued.length, 1, "ended once: the line left the map when queued");
});

test("a line that had ended and has no closing change is closed with nothing changed", async () => {
  const r = rig();
  await opens(r, 1, "in_progress");
  await changes(r, 1, { status: "complete" }, false);
  await begin(r);
  assert.deepEqual(ends(r), [ended("line-change", 1, {})]);
});

test("a line read closed is left alone", async () => {
  const r = rig();
  await opens(r, 2, "in_progress");
  await changes(r, 2, { status: "complete" });
  await begin(r);
  assert.deepEqual(ends(r), []);
});

test("a request left open is withdrawn, one with its outcome is left alone", async () => {
  const r = rig();
  await asks(r, 3);
  await asks(r, 4);
  await wrote(r, {
    ...head("outcome"),
    re: { device: r.bot.id, name: fill(4, 16) },
    thread: root,
    content: writeItem("outcome", { answered: true }),
  });
  await begin(r);
  assert.deepEqual(ends(r), [ended("outcome", 3, { withdrawn: true })]);
});

test("a line and a request this process wrote are never ended", async () => {
  const r = rig();
  r.inbound.mine.add(toHex(fill(4, 16)));
  r.inbound.expect(fill(5, 16), {
    requestId: "id",
    ref: { channel: "c", thread: "t" },
    type: "hold",
  });
  await opens(r, 4, "in_progress");
  await asks(r, 5);
  await begin(r);
  assert.deepEqual(ends(r), []);
});

test("an end that waits in the outbox is not written again", async () => {
  const r = rig();
  await opens(r, 1, "in_progress");
  const re = { device: r.bot.id, name: fill(1, 16) };
  const waiting = { ...head("line-change", true), re, name: fill(2, 16), content: "{}", files: [] };
  r.store.saved.outboxes.set("channel", [waiting as OutboxItem]);
  await begin(r);
  assert.deepEqual(ends(r), []);
});

test("an end the outbox refuses stays for the next rest", async () => {
  const r = rig();
  await opens(r, 1, "in_progress");
  r.refusing.on = true;
  await begin(r);
  assert.deepEqual(ends(r), [], "refused");
  r.refusing.on = false;
  await rest(r);
  assert.equal(r.queued.length, 1, "ended at the next rest");
});
