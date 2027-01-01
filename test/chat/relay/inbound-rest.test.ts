/**
 * What the bot does at the end of a reading (messages design 5 and 6): only at the relay's end, a `not-run`
 * that a crash left unwritten included, and a decision only in its request's channel.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import type { TakenUp } from "../../../src/chat/seam.ts";
import { refKey } from "../../../src/protocol/device-reader.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { fill } from "../../protocol/sequence.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";

type Rig = ReturnType<typeof rig>;

/** The bot's own item, in the sequence and read with the next feed. */
function say(r: Rig, draft: Draft) {
  const item = r.bot.say(draft);
  r.bot.flush(r.seq, E1, inc);
  r.bot.outbox = [];
  return item;
}

/** A prompt handed on, its start in the sequence. */
async function handedOn(r: Rig) {
  r.prompt({ text: "publish" });
  await r.feed();
  await r.echo();
  const message = r.messages[0];
  assert.ok(message, "the prompt was not handed on");
  return message;
}

/** The next run, whose core takes the prompt up. */
async function takenUp(r: Rig) {
  const { id, ref } = await handedOn(r);
  r.queued.splice(0);
  r.restart();
  let taken: TakenUp | undefined;
  r.inbound.start({
    ...r.target,
    caughtUp: async () => {
      taken = r.inbound.resume(ref, [id as string], [Buffer.from(r.app.id).toString("hex")]);
      return [];
    },
  });
  await r.feed();
  assert.ok(taken && "handled" in taken);
  return taken.handled;
}

/** A request of the bot's that waits, and the app's decision on it, not yet read. */
function askAndDecide(r: Rig, channel?: Uint8Array) {
  const message = r.messages[0];
  assert.ok(message?.id);
  const started = r.seq.items.find((m) => rowOf(m.header) === "started");
  assert.ok(started);
  const thread = referenceOf(message.id);
  const asked = say(r, {
    ...head("request"),
    re: { device: r.bot.id, name: started.header.name },
    thread,
    content: JSON.stringify({ at: 0, title: "a" }),
  });
  r.inbound.expect(asked.name, { requestId: "id1", ref: message.ref, type: "hold" });
  r.app.say({
    ...head("decision"),
    to: r.bot.id,
    re: { device: r.bot.id, name: asked.name },
    thread,
    content: JSON.stringify({ answer: { type: "hold", send: true } }),
  });
  r.app.flush(r.seq, E1, inc, channel);
}

const removal = (r: Rig) =>
  r.inbound.take({ do: "removed", devices: [r.app.id], position: r.seq.items.length });
const rest = async (r: Rig) => {
  r.inbound.take({ do: "rest", first: false });
  await wait();
};

test("a mark given up in the middle of a reading hands on no decision of a device removed later in it", async () => {
  const r = rig();
  const handled = await takenUp(r);
  r.reconnect();
  askAndDecide(r);
  await r.feed(undefined, false); // a first page: no rest
  handled(false);
  await wait();
  removal(r); // the next page
  await rest(r);
  assert.deepEqual(r.answers, []);
});

test("a core that ends taking up during a later reading writes nothing in the middle of it", async () => {
  const r = rig();
  await handedOn(r);
  r.queued.splice(0);
  r.restart();
  let end!: () => void;
  const gate = new Promise<void>((done) => {
    end = done;
  });
  r.inbound.start({ ...r.target, caughtUp: () => gate.then(() => []) });
  await r.feed(); // the first rest: the core is still at work
  r.reconnect();
  askAndDecide(r);
  await r.feed(undefined, false);
  end();
  await wait();
  assert.deepEqual(r.queued, [], "nothing before the rest");
  removal(r);
  await rest(r);
  assert.deepEqual(r.answers, []);
});

test("the same reading at rest hands the decision on, and not one of a removed device", async () => {
  for (const gone of [true, false]) {
    const r = rig();
    await handedOn(r);
    r.reconnect();
    askAndDecide(r);
    await r.feed(undefined, false);
    if (gone) removal(r);
    await rest(r);
    assert.equal(r.answers.length, gone ? 0 : 1);
  }
});

test("a decision written in another channel than its request's is not handed on", async () => {
  const r = rig();
  await handedOn(r);
  askAndDecide(r, fill(44, 32));
  await r.feed();
  assert.deepEqual(r.answers, []);
  assert.equal(r.inbound.waiting.size, 1, "the request still waits");
});

for (const how of ["unreadable", "removed"] as const)
  test(`a prompt decided ${how}, stored so, the process ending before the reading does, is said not run at the next start`, async () => {
    const r = rig();
    await handedOn(r);
    r.queued.splice(0);
    r.reconnect();
    // Written while the connection was down: its file is gone.
    const files = [{ bytes: randomBytes(8), type: "image/png", name: "a.png" }];
    r.prompt({ text: "look" }, r.bot.id, how === "unreadable" ? files : undefined);
    await r.feed(undefined, false);
    if (how === "unreadable") r.fetching.asked[0]?.answer(undefined);
    else removal(r);
    await wait();
    r.messages[0]?.handled?.(true); // the turn at work ends: one write with the decisions made so far
    await wait();
    const own = r.queued.splice(0);
    const prompt = r.seq.items.at(-1)?.header;
    assert.ok(prompt);
    const key = refKey({ device: prompt.sender, name: prompt.name });
    assert.equal(r.decisions.get(key), how === "unreadable" ? "unread" : "removed");
    // The process ends here, before the rest. The closing item of the first turn is in the sequence.
    for (const { draft } of own) say(r, draft);
    r.restart();
    await r.feed();
    if (how === "removed") removal(r);
    await rest(r);
    await r.echo();
    await r.feed();
    const said = r.seq.items.filter((m) => rowOf(m.header) === "not-run");
    assert.equal(said.length, 1, "nothing in the sequence ends the prompt");
  });
