/**
 * Field messages read back (thread fields design 5): the bot's own is neither the end of a request nor a line, and
 * an app's note reaches no path that hands anything to the core, so it never reaches the agent.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { fill } from "../../protocol/sequence.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";

/** The root of the thread the fields are in. */
const root = { device: fill(9, 32), name: fill(8, 16) };

test("the bot's own field message ends no request and is no line to close", async () => {
  const r = rig();
  const say = async (item: Parameters<typeof r.bot.say>[0]) => {
    r.bot.say(item);
    r.bot.flush(r.seq, E1, inc);
    await r.feed(r.bot.place, false);
  };
  const re = { device: r.bot.id, name: fill(60, 16) };
  await say({ ...head("request"), re, thread: root, name: fill(1, 16), content: "{}" });
  await say({ ...head("title"), thread: root, content: JSON.stringify({ title: "Fix" }) });
  // A field whose content would read as an open line if it were taken for one.
  const line = { at: 0, title: "x", status: "in_progress" };
  await say({ ...head("title"), thread: root, content: JSON.stringify({ ...line, title: "Fix" }) });
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.deepEqual(
    r.queued.map((q) => rowOf(q.draft)),
    ["outcome"],
    "the request is still open and is withdrawn; no line is closed",
  );
});

test("an app's note reaches no path to the core and asks for nothing", async () => {
  const r = rig();
  const prompt = r.prompt({ text: "go" });
  await r.feed();
  await r.echo();
  assert.equal(r.messages.length, 1, "the prompt was handed on");
  const thread = { device: r.app.id, name: prompt.name };
  const queued = r.queued.length;
  const content = JSON.stringify({ note: "Fix the login, then the tests" });
  r.app.say({ ...head("note"), thread, content });
  r.app.flush(r.seq, E1, inc);
  await r.feed();
  await r.echo();
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.equal(r.messages.length, 1, "no message for the core");
  assert.deepEqual(r.answers, []);
  assert.equal(r.queued.length, queued, "no notice written");
});
