/**
 * A prompt's `beside` (#575): the owner's word not to be asked before writing beside another thread of the folder is handed to the core
 * as `InboundMessage.beside`, in a new thread and in one; anything but `true` stops the prompt, as a start that does not read does.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { rowOf } from "../../../src/protocol/items.ts";
import { rig } from "./inbound-rig.ts";

type R = ReturnType<typeof rig>;

/** Why each prompt the bot does not run is said so. */
const unread = (r: R) =>
  r.queued.filter((q) => rowOf(q.draft) === "not-run").map((q) => JSON.parse(q.draft.content).why);

/** The prompt of `content`, fed, started and echoed back as the connection would; returns why it was said not run. */
async function sent(r: R, content: object) {
  r.prompt(content);
  await r.feed();
  const why = unread(r); // said at the end of the reading, before the outbox is sent
  await r.echo();
  return why;
}

test("a prompt's beside is handed on, at the top of a channel and in a thread, and absent without it", async () => {
  const r = rig();
  await sent(r, { text: "first", beside: true });
  const thread = r.messages[0]?.ref.thread;
  assert.ok(thread);
  await sent(r, { text: "more", thread, beside: true });
  await sent(r, { text: "plain", thread });
  assert.deepEqual(
    r.messages.map((m) => [m.text, m.beside, "beside" in m]),
    [
      ["first", true, true],
      ["more", true, true],
      ["plain", undefined, false],
    ],
  );
  assert.deepEqual(unread(r), []);
});

test("a beside that is not true stops the prompt, at the top of a channel and in a thread", async () => {
  for (const beside of ["yes", false, 1, null, {}]) {
    const top = rig();
    const why = await sent(top, { text: "go", beside });
    assert.equal(top.messages.length, 0, JSON.stringify(beside));
    assert.deepEqual(why, ["unreadable"], JSON.stringify(beside));
  }
  const r = rig();
  await sent(r, { text: "first" });
  const thread = r.messages[0]?.ref.thread;
  const why = await sent(r, { text: "go", thread, beside: "yes" });
  assert.equal(r.messages.length, 1, "the thread's prompt reaches no session");
  assert.deepEqual(why, ["unreadable"]);
});
