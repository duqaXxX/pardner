/** The marking chat: it marks the two writing members and leaves every other member the inner chat's. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryChat } from "../memory-chat.ts";
import { marking } from "./marking.ts";

async function built() {
  const clock = { sleep: async () => {}, time: () => 1_780_000_000 };
  const inner = await memoryChat().build({
    variables: {},
    allowedRoot: "/work",
    scratchDir: "/scratch",
    clock,
    steady: clock,
    core: () => {
      throw new Error("the memory chat never reads the core");
    },
  });
  return { inner, chat: marking(inner) };
}

test("the marking chat wraps what escape writes in <e> and what code writes in <c>", async () => {
  const { chat } = await built();
  assert.equal(chat.escape("a&b", "notice"), "<e>a&b</e>");
  assert.equal(chat.escape("a&b", "words"), "<e>a&amp;b</e>", "the inner escape is kept inside");
  assert.equal(chat.code("a`b", "notice"), "<c>a`b</c>");
  assert.equal(chat.code("", "reference"), "<c></c>");
});

test("the marking chat forwards every other member of the chat it wraps", async () => {
  const { inner, chat } = await built();
  assert.equal(chat.name, inner.name);
  assert.equal(chat.capabilities, inner.capabilities);
  assert.deepEqual(chat.identities, inner.identities);
  assert.equal(chat.channelName("work", "notice"), inner.channelName("work", "notice"));
  assert.equal(chat.openedAt({ channel: "work", thread: "1" }), null);
  for (const member of ["botState", "index", "statusMark", "tagThread"] as const) {
    assert.equal(member in chat, member in inner, member);
  }
  assert.equal(typeof chat.thread({ channel: "work", thread: "1" }).say, "function");
});
