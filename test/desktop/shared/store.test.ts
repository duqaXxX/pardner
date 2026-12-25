/** The round of a store's listeners (#699): who is told, in which order, and what each reads. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  callEach,
  held,
  heldValue,
  joined,
  listenerSet,
  type Subscribe,
} from "../../../app/pages/shared/store.ts";

interface Value {
  n: number;
}

interface Store {
  get(): Value;
  put(next: Value): void;
  subscribe: Subscribe;
}

const STORES: readonly (readonly [string, () => Store])[] = [
  ["held", () => held<Value>({ n: 0 })],
  ["heldValue", () => heldValue<Value>({ n: 0 })],
];

for (const [name, make] of STORES) {
  /** A store whose listeners write down their name and the value they read. */
  const watched = () => {
    const store = make();
    const calls: string[] = [];
    const hear = (who: string, then?: () => void) => () => {
      calls.push(`${who}:${store.get().n}`);
      then?.();
    };
    return { store, calls, hear };
  };

  test(`${name}: listeners are told in the order they subscribed, after the value is written`, () => {
    const { store, calls, hear } = watched();
    store.subscribe(hear("a"));
    store.subscribe(hear("b"));
    store.subscribe(hear("c"));
    store.put({ n: 1 });
    assert.deepEqual(calls, ["a:1", "b:1", "c:1"]);
  });

  test(`${name}: a listener removed by an earlier one is told once more and never again`, () => {
    const { store, calls, hear } = watched();
    let offB = () => {};
    store.subscribe(hear("a", () => offB()));
    offB = store.subscribe(hear("b"));
    store.put({ n: 1 });
    store.put({ n: 2 });
    assert.deepEqual(calls, ["a:1", "b:1", "a:2"]);
  });

  test(`${name}: a listener added in a round is told from the next`, () => {
    const { store, calls, hear } = watched();
    const late = hear("late");
    store.subscribe(hear("a", () => void store.subscribe(late)));
    store.put({ n: 1 });
    store.put({ n: 2 });
    assert.deepEqual(calls, ["a:1", "a:2", "late:2"]);
  });

  test(`${name}: a write inside a round runs a whole round, then the outer one goes on`, () => {
    const { store, calls, hear } = watched();
    store.subscribe(hear("a"));
    store.subscribe(
      hear("b", () => {
        if (store.get().n === 1) store.put({ n: 2 });
      }),
    );
    store.subscribe(hear("c"));
    store.put({ n: 1 });
    assert.deepEqual(calls, ["a:1", "b:1", "a:2", "b:2", "c:2", "c:2"]);
  });

  test(`${name}: a listener that throws ends its own call alone, and the first error reaches the writer`, () => {
    const { store, calls, hear } = watched();
    const first = new Error("first");
    store.subscribe(hear("a"));
    store.subscribe(
      hear("b", () => {
        throw first;
      }),
    );
    store.subscribe(
      hear("c", () => {
        throw new Error("second");
      }),
    );
    store.subscribe(hear("d"));
    assert.throws(
      () => store.put({ n: 1 }),
      (error) => error === first,
    );
    assert.deepEqual(calls, ["a:1", "b:1", "c:1", "d:1"]);
    assert.equal(store.get().n, 1, "the value stays written");
  });

  test(`${name}: the same function subscribed twice is told once, and one unsubscribe removes it`, () => {
    const { store, calls, hear } = watched();
    const twice = hear("a");
    const off = store.subscribe(twice);
    store.subscribe(twice);
    store.put({ n: 1 });
    off();
    store.put({ n: 2 });
    off();
    assert.deepEqual(calls, ["a:1"]);
  });

  test(`${name}: an equal value is told again`, () => {
    const { store, calls, hear } = watched();
    store.subscribe(hear("a"));
    store.put({ n: 0 });
    store.put(store.get());
    assert.deepEqual(calls, ["a:0", "a:0"]);
  });
}

test("held merges a change into its object, and heldValue replaces its value", () => {
  const merged = held<{ a?: number; b?: number }>({ a: 1 });
  const before = merged.get();
  merged.put({ b: 2 });
  assert.deepEqual(merged.get(), { a: 1, b: 2 });
  assert.notEqual(merged.get(), before, "a new object, which a view compares by identity");
  const replaced = heldValue<{ a?: number; b?: number }>({ a: 1 });
  const next = { b: 2 };
  replaced.put(next);
  assert.equal(replaced.get(), next);
  const none = heldValue<string | undefined>(undefined);
  none.put("set");
  none.put(undefined);
  assert.equal(none.get(), undefined);
});

test("clear inside a round: the round goes on with those it began with, and no later one tells them", () => {
  for (const make of [() => held<Value>({ n: 0 }), () => listenerSet()]) {
    const source = make();
    const round = "put" in source ? () => source.put({ n: 1 }) : source.tell;
    const calls: string[] = [];
    source.subscribe(() => {
      calls.push("a");
      source.clear();
    });
    source.subscribe(() => calls.push("b"));
    round();
    round();
    assert.deepEqual(calls, ["a", "b"]);
    source.subscribe(() => calls.push("c"));
    round();
    assert.deepEqual(calls, ["a", "b", "c"], "one that subscribes after a clear is heard");
  }
});

test("a listener set tells nobody when it has nobody", () => {
  assert.doesNotThrow(() => listenerSet().tell());
});

test("joined subscribes the listener to every source, and its answer leaves every one", () => {
  const first = held<Value>({ n: 0 });
  const second = heldValue(0);
  let calls = 0;
  const off = joined(first, second)(() => calls++);
  first.put({ n: 1 });
  second.put(1);
  assert.equal(calls, 2);
  off();
  first.put({ n: 2 });
  second.put(2);
  assert.equal(calls, 2);
  assert.doesNotThrow(() => joined()(() => {})());
});

test("callEach leaves out the listeners met while skip says so", () => {
  const calls: string[] = [];
  let stopped = false;
  callEach(
    [
      () => {
        calls.push("a");
        stopped = true;
      },
      () => calls.push("b"),
    ],
    () => stopped,
  );
  assert.deepEqual(calls, ["a"]);
});
