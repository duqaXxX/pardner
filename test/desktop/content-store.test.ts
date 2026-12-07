/** What a window was opened with is held until its page takes it, once (design 3.1: no message text kept). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Content } from "../../desktop/host-interface.ts";
import { createContentStore } from "../../desktop/main/content-store.ts";

const reply: Content = { kind: "reply", title: "t", output: "the output of a tool" };
const table: Content = { kind: "table", text: "| a |", piece: 0, size: 12 };

test("a window takes its content once, and a second ask finds nothing", () => {
  const store = createContentStore();
  store.keep(1, reply);
  store.keep(2, table);
  assert.equal(store.take(1), reply);
  assert.equal(store.take(1), null, "the content is gone from the main process");
  assert.equal(store.take(2), table, "another window's content is its own");
  assert.equal(store.take(3), null, "a window that was opened with none");
});

test("a window that ends before its page took the content drops it", () => {
  const store = createContentStore();
  store.keep(1, reply);
  store.drop(1);
  assert.equal(store.take(1), null);
  store.drop(1); // a repeated drop is nothing
});
