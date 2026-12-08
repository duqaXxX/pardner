/**
 * `reuse` and `Draft` (`share.ts`) on their own, with the values the model gives them: what the parity cases reach only by the folds that make them
 * (reading plan 4): an old part is kept where the new one is equal, a record written with nothing new is the record it started from.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Draft, equal, reuse } from "../../../desktop/pages/shared/reading/share.ts";

const ref = (name: string) => ({ device: "d".repeat(64), name });

test("a list of answers and of lines is read by the identity of its items, an answer by its place too", () => {
  const answers = [
    { item: "answer", ref: ref("a"), position: 1, markdown: "x" },
    { item: "answer", ref: ref("a"), position: 5, markdown: "y" },
  ];
  const lines = [
    { item: "line", ref: ref("a"), status: "done" },
    { item: "line", ref: ref("b"), status: "done" },
  ];
  for (const old of [answers, lines]) {
    const copy = old.map((item) => ({ ...item, ref: { ...item.ref } }));
    assert.equal(reuse(old, copy), old, "equal in every item: the old list");
    const swapped = [copy[1], copy[0]];
    const result = reuse(old, swapped);
    assert.notEqual(result, old, "an item that moved is not at its old place");
    assert.deepEqual(result, swapped);
    assert.equal(result[0], old[1], "and each is the old object of its identity");
    assert.equal(result[1], old[0]);
  }
});

test("bytes are equal by their length and their bytes, and a part that differs gives the fresh value", () => {
  const old = new Uint8Array([1, 2]);
  assert.equal(reuse(old, new Uint8Array([1, 2])), old);
  const longer = new Uint8Array([1, 2, 3]);
  assert.equal(reuse(old, longer), longer, "a prefix is not the same bytes");
  const shorter = new Uint8Array([1]);
  assert.equal(reuse(old, shorter), shorter);
});

test("a record and a collection are never taken for one another, and a field gone is gone", () => {
  const record = { 0: 1 };
  assert.equal(reuse([1], record), record);
  const list = [1];
  assert.equal(reuse({ 0: 1 }, list), list);
  const held = { v: 1 };
  const written = reuse({ a: 1, b: { x: 1 }, c: held }, { a: 2, c: { v: 1 } });
  assert.deepEqual(written, { a: 2, c: { v: 1 } });
  assert.equal(written.c, held, "a part that is equal is the old one, in a record made anew");
  assert.equal("b" in written, false, "a field the new value lacks is not kept as undefined");
  const fresh = { a: 2, inner: { v: 1 } };
  assert.equal(
    reuse({ a: 1, inner: { v: 2 } }, fresh),
    fresh,
    "no part is equal: the fresh value itself",
  );
  const kept = { v: 1 };
  const mixed = reuse({ a: 1, inner: kept }, { a: 2, inner: { v: 1 } });
  assert.equal(mixed.inner, kept, "a part that is equal is the old one");
  assert.equal(equal({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true);
  assert.equal(equal({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }), false);
});

interface Held {
  map: ReadonlyMap<string, { n: number }>;
  set: ReadonlySet<string>;
  list: readonly string[];
  field: { n: number };
}

const base = (): Held => ({
  map: new Map([["a", { n: 1 }]]),
  set: new Set(["x"]),
  list: ["p", "q"],
  field: { n: 1 },
});

test("a draft that wrote nothing new, or wrote what the record holds, gives the record back", () => {
  const held = base();
  const draft = new Draft(held);
  draft.put("map", "a", { n: 1 });
  draft.drop("map", "absent");
  draft.add("set", "x");
  draft.remove("list", (v) => v === "none");
  draft.set("field", { n: 1 });
  assert.equal(
    draft.result(),
    held,
    "an equal value, an absent key, a present member, nothing removed",
  );
  assert.equal(draft.now.map, held.map, "no collection was copied");
});

test("every kind of write gives a record of its own and leaves the one it started from", () => {
  const writes: [string, (d: Draft<Held>) => void, (r: Held) => void][] = [
    ["put", (d) => d.put("map", "b", { n: 2 }), (r) => assert.equal(r.map.get("b")?.n, 2)],
    ["put over", (d) => d.put("map", "a", { n: 9 }), (r) => assert.equal(r.map.get("a")?.n, 9)],
    ["drop", (d) => d.drop("map", "a"), (r) => assert.equal(r.map.size, 0)],
    ["add", (d) => d.add("set", "y"), (r) => assert.ok(r.set.has("y"))],
    ["push", (d) => d.push("list", "r"), (r) => assert.deepEqual(r.list, ["p", "q", "r"])],
    ["remove", (d) => d.remove("list", (v) => v === "p"), (r) => assert.deepEqual(r.list, ["q"])],
    ["set", (d) => d.set("field", { n: 2 }), (r) => assert.equal(r.field.n, 2)],
  ];
  for (const [name, write, check] of writes) {
    const held = base();
    const draft = new Draft(held);
    write(draft);
    const result = draft.result();
    assert.notEqual(result, held, `${name}: a record of its own`);
    check(result);
    assert.deepEqual(held, base(), `${name}: the record it started from is as it was`);
  }
});

test("a collection is copied the first time it is written and once", () => {
  const held = base();
  const draft = new Draft(held);
  draft.put("map", "b", { n: 2 });
  const copy = draft.now.map;
  assert.notEqual(copy, held.map);
  draft.put("map", "c", { n: 3 });
  draft.drop("map", "b");
  assert.equal(draft.now.map, copy, "the second write is on the copy");
  assert.equal(draft.result().map, copy);
  assert.equal(held.map.size, 1);
});

test("a set is the old one only when it holds the same members", () => {
  const old = new Set(["a"]);
  assert.equal(reuse(old, new Set(["a"])), old);
  const other = new Set(["b"]);
  assert.equal(reuse(old, other), other, "one member, another one");
  const wider = new Set(["a", "b"]);
  assert.equal(reuse(old, wider), wider);
  const swapped = new Set(["a", "c"]);
  assert.equal(reuse(new Set(["a", "b"]), swapped), swapped, "two members, one of them another");
});

test("a map is the old one only when it holds the same keys, whatever the values are", () => {
  const old = new Map([["a", undefined]]);
  const other = new Map([["b", undefined]]);
  assert.equal(reuse(old, other), other, "an undefined value under another key");
  const same = new Map([["a", undefined]]);
  assert.equal(reuse(old, same), old);
  const oldValues = new Map([
    ["a", { n: 1 }],
    ["b", { n: 2 }],
  ]);
  const moved = new Map([
    ["a", { n: 1 }],
    ["c", { n: 2 }],
  ]);
  const result = reuse(oldValues, moved);
  assert.deepEqual([...result.keys()], ["a", "c"]);
  assert.equal(result.get("a"), oldValues.get("a"), "a part that is equal is the old one");
});

test("an entry of a thread is no item: a list of entries is read by place, and an unchanged one is the old list", () => {
  const message = (key: string) => ({ item: "message", key, body: { is: "text" } });
  const entry = (key: string) => ({ is: "item", item: message(key) });
  const old = [entry("k1"), entry("k2")];
  assert.equal(reuse(old, [entry("k1"), entry("k2")]), old, "equal in every entry: the old list");
  const swapped = [entry("k2"), entry("k1")];
  assert.deepEqual(reuse(old, swapped), swapped);
  const unreadable = { is: "unreadable", count: 2, first: message("k3") };
  const mixed = [entry("k1"), unreadable];
  assert.equal(reuse(mixed, [entry("k1"), { ...unreadable }]), mixed);
});
