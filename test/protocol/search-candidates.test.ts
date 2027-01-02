/**
 * The search's candidates on hand-built stubs (headers only; `candidatesOf` reads `h` and nothing else): the position of a thread's root they carry
 * (search by title, design 2026-12-22 section 2.1). A candidate names the root's position and never a `to`: the stub's `to` is the relay's word
 * until the root is fetched (stub headers design, R5), so it leaves the link only as the signed header of the opened root.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { head } from "../../src/protocol/items.ts";
import type { MessageHeader } from "../../src/protocol/messages.ts";
import type { Stub } from "../../src/protocol/reading.ts";
import { candidatesOf, type SearchCandidate } from "../../src/protocol/search.ts";
import { fields, maybe, searchable, text } from "../../src/protocol/shape.ts";
import { type RowName, TABLE } from "../../src/protocol/table.ts";

const fill = (n: number, length = 32) => new Uint8Array(length).fill(n);
const CH = fill(1);
const ALICE = fill(2);
const BOT = fill(3);
const MALLORY = fill(6);
const MBOT = fill(7);
let pos = 0;
const stub = (h: Partial<MessageHeader> & { sender: Uint8Array; name: Uint8Array }): Stub =>
  ({
    position: ++pos,
    h: { channel: CH, ...head("text"), time: 1000 + pos, ...h } as MessageHeader,
    header: new Uint8Array(),
    epochs: 1,
    length: 0,
  }) as Stub;
const ref = (device: Uint8Array, n: number) => ({ device, name: fill(n, 16) });
const rootOf = (list: SearchCandidate[], s: Stub) =>
  list.find((c) => c.position === s.position)?.root;
const prompt = (n: number, over: Partial<MessageHeader> = {}) =>
  stub({ ...head("prompt"), sender: ALICE, name: fill(n, 16), to: BOT, ...over });

test("P1: a member of a thread carries the position of its root, under every filter and in every scope, and whatever order root and member come in", () => {
  const root = prompt(1);
  const title = stub({ sender: BOT, name: fill(2, 16), thread: ref(ALICE, 1) });
  const heads = [root, title];
  assert.equal(rootOf(candidatesOf(heads, {}), title), root.position);
  assert.equal(rootOf(candidatesOf(heads, { from: [BOT] }), title), root.position, "from");
  assert.equal(rootOf(candidatesOf(heads, { since: title.h.time }), title), root.position, "since");
  assert.equal(rootOf(candidatesOf(heads, {}, ref(ALICE, 1)), title), root.position, "scope");
  // A root placed after its member: its position is still the one named.
  const late = prompt(4);
  const early = stub({ sender: BOT, name: fill(5, 16), thread: ref(ALICE, 4) });
  assert.equal(rootOf(candidatesOf([early, late], {}), early), late.position, "root after member");
});

test("P1: a root is a prompt's stub with no thread: a prompt's stub with a thread, and a decision's, a control's or an edit's stub with a `to`, are none", () => {
  const root = prompt(1);
  const inner = prompt(4, { thread: ref(ALICE, 1) });
  const chained = stub({ sender: BOT, name: fill(5, 16), thread: ref(ALICE, 4) });
  assert.equal(
    rootOf(candidatesOf([root, inner, chained], {}), chained),
    undefined,
    "a prompt with a thread of its own is no root",
  );
  for (const row of ["decision", "control", "change"] as const) {
    const notPrompt = stub({
      ...head(row),
      sender: MALLORY,
      name: fill(1, 16),
      to: MBOT,
      re: ref(MALLORY, 8),
    });
    const title = stub({ sender: MBOT, name: fill(2, 16), thread: ref(MALLORY, 1) });
    assert.equal(
      rootOf(candidatesOf([notPrompt, title], {}), title),
      undefined,
      `a ${row} stub with a to is no root`,
    );
  }
  const bare = prompt(9, { to: undefined });
  const member = stub({ sender: BOT, name: fill(2, 16), thread: ref(ALICE, 9) });
  assert.equal(
    rootOf(candidatesOf([bare, member], {}), member),
    undefined,
    "a root with no `to` is no thread",
  );
});

test("P1: two stubs claiming one key give the older as the root; two names of one sender are two threads", () => {
  const genuine = prompt(1);
  const copy = prompt(1);
  const member = stub({ sender: BOT, name: fill(2, 16), thread: ref(ALICE, 1) });
  assert.equal(rootOf(candidatesOf([genuine, copy, member], {}), member), genuine.position);
  assert.equal(
    rootOf(candidatesOf([copy, genuine, member], {}), member),
    copy.position,
    "the first of the heads: a relay that places a copy first withholds the root (A6)",
  );
  const r1 = prompt(1);
  const r2 = prompt(9, { to: MBOT });
  const m1 = stub({ sender: BOT, name: fill(2, 16), thread: ref(ALICE, 1) });
  const m2 = stub({ sender: MBOT, name: fill(3, 16), thread: ref(ALICE, 9) });
  const list = candidatesOf([r1, r2, m1, m2], {});
  assert.deepEqual([rootOf(list, m1), rootOf(list, m2)], [r1.position, r2.position]);
});

test("P1: a prompt's stub with a thread that claims the root's key is no root, even placed before it", () => {
  const fake = prompt(1, { thread: ref(ALICE, 77) });
  const genuine = prompt(1);
  const member = stub({ sender: BOT, name: fill(2, 16), thread: ref(ALICE, 1) });
  assert.equal(rootOf(candidatesOf([fake, genuine, member], {}), member), genuine.position);
});

test("P1: a root and a message of no thread carry no root, and no candidate holds a `to`", () => {
  const root = prompt(1);
  const plain = stub({ sender: ALICE, name: fill(8, 16) });
  const member = stub({ sender: BOT, name: fill(2, 16), thread: ref(ALICE, 1) });
  const list = candidatesOf([root, plain, member], {});
  assert.equal("root" in (list.find((c) => c.position === root.position) ?? {}), false);
  assert.equal("root" in (list.find((c) => c.position === plain.position) ?? {}), false);
  for (const c of list) {
    assert.equal("to" in c, false, "no `to`");
    assert.equal("bot" in c, false, "no bot");
  }
});

/** The rows of `candidatesOf` among one stub of each row of `rows`, in the order of the table. */
const found = (rows: typeof TABLE = TABLE) => {
  const names = Object.keys(rows) as RowName[];
  const heads = names.map((row, n) =>
    stub({ ...head(row), sender: BOT, name: fill(n + 1, 16), ...(rows[row].to && { to: BOT }) }),
  );
  return candidatesOf(heads, {}, undefined, rows).map((c) => c.row);
};

test("a search opens the rows of the table with a searchable field, but those the table says it leaves out (messages design 7, message search S7)", () => {
  assert.deepEqual(found(), ["prompt", "text", "closing", "line", "request", "title"]);
});

test("a searchable field added to the table alone makes its row found: nothing else lists it (messages design 7)", () => {
  const rows = {
    ...TABLE,
    "work-done": {
      ...TABLE["work-done"],
      content: fields({
        ...TABLE["work-done"].content.fields,
        label: maybe(searchable(text(20))),
      }),
    },
  } as typeof TABLE;
  assert.ok(found(rows).includes("work-done"));
  assert.equal(found().includes("work-done"), false, "control");
});
