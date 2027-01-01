/**
 * What the thread tracker keeps (relay reply-last design 3.2): nothing that holds a reply, and no tail for a
 * thread no reply wrote in.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { fromHex, referenceOf } from "../../../src/chat/relay/hex.ts";
import { Order } from "../../../src/chat/relay/order.ts";
import { head } from "../../../src/protocol/items.ts";

const order = () =>
  new Order({ self: new Uint8Array(32), open: () => undefined, dropped: () => false });
const ref = { channel: "aa", thread: "bb" };

/** `gc()` with no `--expose-gc` on the command line: the flag is set at run time and read from a fresh context. */
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

test("a reply the core let go of is collected although its thread's chat is open", async () => {
  const tracker = order();
  const refs: WeakRef<object>[] = [];
  for (let i = 0; i < 50; i++) {
    // A reply object standing for a closed reply: its closure holds its lines and names (here 1 MB each).
    const reply = { held: new Uint8Array(1 << 20) };
    tracker.queued(ref, Uint8Array.from([i, 1, 2, 3]), reply);
    refs.push(new WeakRef(reply));
  }
  for (let i = 0; i < 5; i++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // The thread's tail names its newest reply: that one stays, the 49 before it go.
  const alive = refs.filter((w) => w.deref() !== undefined).length;
  assert.ok(alive <= 1, `${alive} of 50 closed replies are still in memory`);
});

test("overtaken answers from the queue order of the replies, as the tracker keeps it", () => {
  const tracker = order();
  const a = {};
  const b = {};
  tracker.queued(ref, Uint8Array.from([1]), a);
  assert.equal(tracker.overtaken(ref, a), false);
  tracker.queued(ref, Uint8Array.from([2]), b);
  assert.deepEqual([tracker.overtaken(ref, a), tracker.overtaken(ref, b)], [true, false]);
  tracker.queued(ref, Uint8Array.from([3]), undefined);
  assert.deepEqual([tracker.overtaken(ref, a), tracker.overtaken(ref, b)], [true, false]);
  tracker.queued(ref, Uint8Array.from([4]), a);
  assert.deepEqual([tracker.overtaken(ref, a), tracker.overtaken(ref, b)], [false, true]);
});

test("a thread only the bot's own thread-level rows were written in keeps no tail once they are read", () => {
  const tracker = order();
  const name = Uint8Array.from([9, 9]);
  tracker.queued(ref, name, undefined);
  assert.equal(tracker.size, 1, "pending: the row lands below whatever is read meanwhile");
  tracker.take({
    do: "message",
    message: { header: { name, sender: new Uint8Array(32), kind: 1 } },
  } as never);
  assert.equal(tracker.size, 0);
  const refused = Uint8Array.from([8, 8]);
  tracker.queued(ref, refused, undefined);
  tracker.refused(ref, refused);
  assert.equal(tracker.size, 0, "a refused row leaves none either");
});

test("a thread a reply wrote in keeps its tail, which overtaken reads, until its chat closes", () => {
  const tracker = order();
  const a = {};
  tracker.queued(ref, Uint8Array.from([1]), a);
  tracker.queued(ref, Uint8Array.from([2]), {});
  tracker.queued(ref, Uint8Array.from([3]), undefined);
  assert.equal(tracker.size, 1);
  assert.equal(tracker.overtaken(ref, a), true);
  tracker.forget(ref);
  assert.equal(tracker.size, 0);
});

test("another sender's mark of a work's end takes no thread's tail: it draws no row", () => {
  const thread = referenceOf("ab".repeat(48));
  assert.ok(thread);
  for (const [row, content, taken] of [
    ["work-done", { durationMs: 4000 }, false],
    ["text", { markdown: "4s" }, true],
    ["closing", { texts: ["done"] }, false], // another bot's answer, which the app draws nowhere
  ] as const) {
    const tracker = new Order({
      self: new Uint8Array(32),
      open: () => JSON.stringify(content),
      dropped: () => false,
    });
    const at = { channel: "aa".repeat(32), thread: "ab".repeat(48) };
    const own = {};
    const mine = Uint8Array.from([1]);
    tracker.queued(at, mine, own);
    tracker.take({
      do: "message",
      message: { header: { name: mine, sender: new Uint8Array(32), ...head("text") } },
    } as never);
    tracker.take({
      do: "message",
      message: {
        header: {
          name: Uint8Array.from([2]),
          sender: new Uint8Array(32).fill(9),
          channel: new Uint8Array(32).fill(0xaa),
          thread,
          ...head(row),
        },
      },
    } as never);
    assert.equal(tracker.last(at, own), !taken, JSON.stringify(content));
  }
});

// Another bot's rows, which the relay rig cannot send: a person's device writes none of them.
test("of another bot's items, a text, a work's end with a length and a scheduled run are rows", () => {
  const self = new Uint8Array(32);
  const other = new Uint8Array(32).fill(1);
  const thread = referenceOf(`${"ab".repeat(32)}${"cd".repeat(16)}`);
  const at = { channel: "aa", thread: `${"ab".repeat(32)}${"cd".repeat(16)}` };
  let content = "";
  const tracker = new Order({ self, open: () => content, dropped: () => false });
  const cases: [Parameters<typeof head>[0], object, boolean][] = [
    ["text", { markdown: "a" }, true],
    ["work-done", { duration: "1s" }, true],
    ["work-done", { durationMs: 1 }, false],
    ["work-done", {}, false],
    ["line", { at: 0, title: "Running", status: "complete", scheduledAt: 1 }, true],
    ["line", { at: 0, title: "Bash(ls)", status: "complete" }, false],
    ["title", { title: "A title" }, false],
  ];
  cases.forEach(([row, body, counted], i) => {
    content = JSON.stringify(body);
    const owner = {};
    const name = Uint8Array.from([i, 1]);
    const send = (sender: Uint8Array, header: object) =>
      tracker.take({ do: "message", message: { header: { ...header, sender } } } as never);
    tracker.queued(at, name, owner);
    send(self, { ...head("piece"), name, channel: fromHex(at.channel) }); // read back
    send(other, { ...head(row), name: other, channel: fromHex(at.channel), thread });
    assert.equal(tracker.last(at, owner), !counted, `${row} ${content}`);
  });
});
