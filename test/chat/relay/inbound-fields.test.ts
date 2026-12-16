/**
 * Field messages read back (thread fields design 5): the bot's own is neither the end of a request nor a line, and
 * an app's note reaches no path that hands anything to the core, so it never reaches the agent.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { refKey } from "../../../src/protocol/device-reader.ts";
import { fieldName } from "../../../src/protocol/fields.ts";
import { fill } from "../../protocol/sequence.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";

/** The root of the thread the fields are in. */
const root = { device: fill(9, 32), name: fill(8, 16) };

test("the bot's own field message ends no request, even one its name names, and is no line to close", async () => {
  const r = rig();
  // A name no request has in practice: the field name of the root's title, given to a request so that an end would show.
  const name = fieldName(r.bot.platform, root, "title");
  r.bot.say({
    kind: 9,
    re: { device: r.app.id, name: fill(60, 16) },
    thread: root,
    name,
    content: JSON.stringify({ request: { type: "permission" }, title: "Allow" }),
  });
  r.bot.flush(r.seq, E1, inc);
  await r.feed();
  const at = refKey({ device: r.bot.id, name });
  assert.equal(r.inbound.waiting.has(at), true, "the request read back waits");
  const field = async (content: object) => {
    r.bot.say({
      kind: 11,
      thread: root,
      re: { device: r.bot.id, name },
      content: JSON.stringify(content),
    });
    r.bot.flush(r.seq, E1, inc);
    await r.feed();
  };
  await field({ title: "Fix" });
  assert.equal(r.inbound.waiting.has(at), true, "the field ended nothing");
  // A field whose content would read as an open line if it were taken for one.
  await field({ title: "Fix", task: { title: "x", status: "in_progress" } });
  r.inbound.take({ do: "rest", first: false });
  await wait();
  assert.deepEqual(
    r.queued.filter((q) => q.draft.kind === 11),
    [],
    "no line closed",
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
  for (const to of [undefined, r.bot.id]) {
    r.app.say({
      kind: 11,
      ...(to ? { to } : {}),
      thread,
      re: { device: r.app.id, name: fieldName(r.app.platform, thread, "note") },
      content: JSON.stringify({ note: "Fix the login, then the tests" }),
    });
    r.app.flush(r.seq, E1, inc);
  }
  await r.feed();
  await r.echo();
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.equal(r.messages.length, 1, "no message for the core");
  assert.deepEqual(r.answers, []);
  assert.equal(r.queued.length, queued, "no notice written");
});
