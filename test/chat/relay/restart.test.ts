/**
 * The relay's half of a restart with sessions running (#632): when the core is told to take the cut
 * work up, what it is told of a thread's devices, what `resume` refuses and what `handled` writes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../../src/chat/relay/hex.ts";
import type { ChatInbound, ThreadRef } from "../../../src/chat/seam.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { ownerLog } from "../../protocol/bot.ts";
import { fill, Party } from "../../protocol/sequence.ts";
import { inc, rig, wait } from "./inbound-rig.ts";

const rest = async (r: ReturnType<typeof rig>) => {
  r.inbound.take({ do: "rest", first: true });
  await wait();
};

/** A rig whose core records what it was told of a restart, in order, with what else it was told. */
function told() {
  const r = rig();
  const calls: string[] = [];
  const stops: ThreadRef[] = [];
  const stopping = { gate: undefined as Promise<void> | undefined };
  const core = {
    ...r.target,
    message: async (m: Parameters<NonNullable<ChatInbound["message"]>>[0]) => {
      calls.push("message");
      r.messages.push(m);
    },
    caughtUp: async () => {
      calls.push("caughtUp");
    },
    deleted: async () => {
      calls.push("deleted");
    },
    planLost: async () => {
      calls.push("planLost");
    },
    stop: async (ref: ThreadRef) => {
      stops.push(ref);
      await stopping.gate;
      return true;
    },
  } as unknown as ChatInbound;
  r.inbound.start(core);
  const removed = () =>
    r.inbound.take({ do: "removed", devices: [r.app.id], position: r.seq.items.length });
  return { r, calls, stops, stopping, core, removed };
}

/** A prompt of the app's that reached the core, its thread and its id. */
async function handedOn(t: ReturnType<typeof told>) {
  t.r.prompt({ text: "publish" });
  await t.r.feed();
  await t.r.echo();
  await wait();
  const message = t.r.messages[0];
  assert.ok(message, "the prompt was not handed on");
  return message;
}

const answers = (r: ReturnType<typeof rig>) =>
  r.queued.filter((q) => q.draft.kind === 5).map((q) => q.draft as Draft);
const cuts = (r: ReturnType<typeof rig>) => r.queued.filter((q) => q.draft.kind === 6);
const DEVICE = (party: Party) => toHex(party.id);

test("the core is told once in a run that what was written while away is read", async () => {
  const { r, calls } = told();
  await rest(r);
  r.inbound.take({ do: "incarnation", incarnation: fill(5, 16), first: false, changed: true });
  await rest(r);
  r.inbound.take({ do: "incarnation", incarnation: inc, first: false, changed: true });
  await rest(r);
  assert.deepEqual(calls, ["caughtUp"]);
});

test("it is told behind a deletion read and ahead of every prompt read later", async () => {
  const { r, calls } = told();
  r.inbound.take({
    do: "deletion",
    channel: fill(3, 16),
    deletion: { scope: "messages", targets: [] },
  } as never);
  await rest(r);
  r.prompt({ text: "hello" });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(calls, ["deleted", "caughtUp", "message"]);
});

test("a thread's origins are the devices whose prompts reached it, until a removal's stop returned", async () => {
  const t = told();
  const { ref } = await handedOn(t);
  assert.deepEqual(t.r.inbound.origins(ref), [DEVICE(t.r.app)]);
  assert.deepEqual(t.r.inbound.origins({ channel: ref.channel, thread: "other" }), []);
  let open!: () => void;
  t.stopping.gate = new Promise<void>((done) => {
    open = done;
  });
  t.removed();
  await wait();
  assert.equal(t.stops.length, 1);
  assert.deepEqual(t.r.inbound.origins(ref), [DEVICE(t.r.app)], "the stop is under way");
  open();
  await wait();
  assert.deepEqual(t.r.inbound.origins(ref), []);
});

/** The next run of the same bot, on the store and the sequence of the first. */
async function restarted() {
  const t = told();
  const message = await handedOn(t);
  t.r.queued.splice(0);
  t.r.restart();
  t.r.inbound.start(t.core);
  return { ...t, ref: message.ref, id: message.id };
}

test("a resume is answered at its end with the empty answer of each prompt it took up", async () => {
  const t = await restarted();
  const taken = t.r.inbound.resume(t.ref, [t.id], [DEVICE(t.r.app)]);
  assert.ok("handled" in taken);
  assert.deepEqual(t.r.inbound.origins(t.ref), [DEVICE(t.r.app)], "as a hand-on puts them");
  assert.deepEqual(answers(t.r), []);
  taken.handled(true);
  await wait();
  assert.deepEqual(
    answers(t.r).map((d) => [toHex(d.re?.name ?? fill(0, 1)), d.content]),
    [[t.id.slice(64), JSON.stringify({ markdown: "" })]],
  );
});

test("a mark that goes unsent takes its prompts back with no answer", async () => {
  const t = await restarted();
  const taken = t.r.inbound.resume(t.ref, [t.id], [DEVICE(t.r.app)]);
  assert.ok("handled" in taken);
  taken.handled(false);
  await wait();
  t.removed();
  await wait();
  assert.deepEqual([answers(t.r), cuts(t.r)], [[], []], "no prompt of it is at work");
  assert.equal(t.stops.length, 1, "the thread still counts as the device's");
});

test("with the chat stopped, the end of a resume writes nothing", async () => {
  const t = await restarted();
  const taken = t.r.inbound.resume(t.ref, [t.id], [DEVICE(t.r.app)]);
  assert.ok("handled" in taken);
  t.r.inbound.start(undefined);
  taken.handled(true);
  await wait();
  assert.deepEqual(answers(t.r), []);
});

test("a resume is refused for a deleted prompt, a device no longer active and a thread no device made work", async () => {
  const t = await restarted();
  const device = DEVICE(t.r.app);
  const refusal = (prompts: string[], origins: string[]) => {
    const taken = t.r.inbound.resume(t.ref, prompts, origins);
    return "refused" in taken ? taken.refused : null;
  };
  assert.equal(refusal([t.id], []), "no-device");
  assert.equal(refusal([t.id], [device, DEVICE(new Party())]), "removed-device");
  assert.equal(refusal([], [DEVICE(new Party())]), "removed-device", "with background work alone");
  // The owner's log as read now, after a removal or a new pairing that dropped the app.
  t.r.bot.place = { ...t.r.bot.place, log: ownerLog(new Party(), t.r.bot) };
  assert.equal(refusal([t.id], [device]), "removed-device");
  t.r.covering.on = true;
  assert.equal(refusal([t.id], [device]), "deleted", "a deletion says nothing, so it comes first");
  assert.deepEqual(t.r.inbound.origins(t.ref), [], "a refusal takes nothing up");
});

test("after the resume, a removal cuts the prompts it took up and writes no answer for them", async () => {
  const t = await restarted();
  const taken = t.r.inbound.resume(t.ref, [t.id], [DEVICE(t.r.app)]);
  assert.ok("handled" in taken);
  t.removed();
  await wait();
  assert.equal(t.stops.length, 1);
  assert.equal(cuts(t.r).length, 1);
  taken.handled(true);
  await wait();
  assert.deepEqual(answers(t.r), []);
});
