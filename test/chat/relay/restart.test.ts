/**
 * The relay's half of a restart with sessions running (#632): when the core is told to take the cut
 * work up, what a removal tells it, what `resume` refuses and what `handled` writes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { referenceOf, senderOf, toHex } from "../../../src/chat/relay/hex.ts";
import type { ChatInbound, TakenUp, ThreadRef } from "../../../src/chat/seam.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import type { OutboxItem } from "../../../src/protocol/outbox.ts";
import { ownerLog } from "../../protocol/bot.ts";
import { epochOf, fill, Party } from "../../protocol/sequence.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";

const rest = async (r: ReturnType<typeof rig>) => {
  r.inbound.take({ do: "rest", first: true });
  await wait();
};

/** A rig whose core records what it was told of a restart, in order, with what else it was told. */
function told() {
  const r = rig();
  const calls: string[] = [];
  const removals: string[][] = [];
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
    removed: (origins: ReadonlySet<string>) => {
      removals.push([...origins]);
      return [];
    },
  } as unknown as ChatInbound;
  r.inbound.start(core);
  const removed = () =>
    r.inbound.take({ do: "removed", devices: [r.app.id], position: r.seq.items.length });
  return { r, calls, removals, core, removed };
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

/** The items queued that close a turn, as their row and content. */
const closed = (r: ReturnType<typeof rig>) =>
  r.queued
    .filter((q) => rowOf(q.draft) === "closing" || rowOf(q.draft) === "ended")
    .map((q) => [rowOf(q.draft), JSON.parse(q.draft.content)]);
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

test("a removal tells the core the removed devices, by the name `originOf` gives them", async () => {
  const t = told();
  const { id } = await handedOn(t);
  t.removed();
  await wait();
  assert.deepEqual(t.removals, [[DEVICE(t.r.app)]]);
  assert.equal(senderOf(id as string), DEVICE(t.r.app));
});

/**
 * The next run of the same bot, on the store and the sequence of the first, up to the rest that has the core
 * take up `takes`, a prompt whose turn was cut.
 */
async function restarted(
  takes?: (t: ReturnType<typeof told>, ref: ThreadRef, id: string) => readonly string[] | undefined,
) {
  const t = told();
  const message = await handedOn(t);
  await t.r.echo(); // its start and nothing more: the run ends here
  t.r.queued.splice(0);
  t.r.restart();
  const { ref, id } = message as { ref: ThreadRef; id: string };
  const core = {
    ...t.core,
    caughtUp: async () => takes?.(t, ref, id) ?? [],
  } as ChatInbound;
  t.r.inbound.start(core);
  await t.r.feed();
  return { ...t, ref, id };
}

/** `restarted` with the prompt taken up: what `handled` of its resume is, too. */
async function takenUp() {
  let taken: TakenUp | undefined;
  const t = await restarted((t, ref, id) => {
    taken = t.r.inbound.resume(ref, [id], [DEVICE(t.r.app)]);
    return undefined;
  });
  assert.ok(taken && "handled" in taken);
  return { ...t, handled: taken.handled };
}

test("a turn a restart cut, and nothing takes up, is closed at the first rest, once", async () => {
  const t = await restarted();
  assert.deepEqual(closed(t.r), [["ended", { ended: "restart" }]]);
  await t.r.echo();
  t.r.restart();
  t.r.queued.splice(0);
  await t.r.feed();
  assert.deepEqual(closed(t.r), [], "a second restart closes it no more");
});

test("a turn taken up again stays open, and ends with the resume", async () => {
  const t = await takenUp();
  assert.deepEqual(closed(t.r), []);
  t.handled(true);
  await wait();
  assert.deepEqual(closed(t.r), [["ended", {}]]);
});

test("a rest that comes while the end of a resume is being queued closes nothing a second time", async () => {
  const t = await takenUp();
  const queue = t.r.outbox.queue.bind(t.r.outbox);
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  t.r.outbox.queue = async (...given) => {
    await gate;
    return queue(...given);
  };
  t.handled(true);
  await wait();
  t.r.inbound.take({ do: "rest", first: false });
  await wait();
  open();
  await wait();
  assert.deepEqual(closed(t.r), [["ended", {}]]);
});

/** The run before the next one wrote `markdown` as a piece of the turn of `id`, under `epoch`. */
async function wrotePiece(t: ReturnType<typeof told>, id: string, markdown: string, epoch = E1) {
  const started = t.r.seq.items.find((m) => rowOf(m.header) === "started");
  assert.ok(started);
  t.r.bot.say({
    ...head("piece"),
    re: { device: t.r.bot.id, name: started.header.name },
    thread: referenceOf(id),
    content: JSON.stringify({ at: 0, markdown }),
  });
  t.r.bot.flush(t.r.seq, epoch, inc);
  t.r.bot.outbox = [];
  await t.r.feed();
}

/** A prompt handed on, the pieces of its turn written, and the next run that takes it up. */
async function takenUpAfter(...pieces: [markdown: string, epoch?: Uint8Array][]) {
  const t = told();
  const { ref, id } = (await handedOn(t)) as { ref: ThreadRef; id: string };
  for (const [markdown, epoch] of pieces) await wrotePiece(t, id, markdown, epoch);
  t.r.queued.splice(0);
  t.r.restart();
  let taken: TakenUp | undefined;
  const core = {
    ...t.core,
    caughtUp: async () => {
      taken = t.r.inbound.resume(ref, [id], [DEVICE(t.r.app)]);
      return [];
    },
  } as ChatInbound;
  t.r.inbound.start(core);
  await t.r.feed();
  assert.ok(taken && "handled" in taken);
  return { ...t, ref, id, handled: taken.handled };
}

test("a resumed turn with a piece the bot cannot open ends with no message that would hide it", async () => {
  const t = await takenUpAfter(["half"], ["unreadable", epochOf(2)]);
  t.handled(true);
  await wait();
  assert.deepEqual(closed(t.r), [["ended", {}]]);
});

test("a resumed turn that wrote nothing new is counted as a new row by its closing message", async () => {
  const t = await takenUpAfter(["half the work"]);
  t.handled(true);
  await wait();
  assert.deepEqual(closed(t.r), [["closing", { texts: ["half the work"] }]]);
  const [end] = t.r.queued.filter((q) => rowOf(q.draft) === "closing");
  assert.ok(end?.draft.name, "named, so that the tracker finds it read back");
});

test("a turn already closed, still in the mark, is not taken up nor closed a second time", async () => {
  const t = told();
  const message = await handedOn(t);
  const { ref, id } = message as { ref: ThreadRef; id: string };
  message.handled?.(true); // answered: its closing item is queued
  await wait();
  // Counting the outbox, before the closing item is read back.
  const [{ channel, draft }] = t.r.queued as [(typeof t.r.queued)[number]];
  t.r.store.saved.outboxes.set("c", [{ ...draft, name: fill(5, 16), files: [] } as OutboxItem]);
  assert.deepEqual(t.r.inbound.resume(ref, [id], [DEVICE(t.r.app)]), { refused: "deleted" });
  t.r.store.saved.outboxes.clear();
  t.r.queued.splice(0);
  t.r.bot.say(draft);
  t.r.bot.flush(t.r.seq, E1, inc, channel);
  t.r.restart(); // the mark was not dropped before the process died
  let taken: TakenUp | undefined;
  t.r.inbound.start({
    ...t.core,
    caughtUp: async () => {
      taken = t.r.inbound.resume(ref, [id], [DEVICE(t.r.app)]);
      return [];
    },
  } as ChatInbound);
  await t.r.feed();
  assert.deepEqual(taken, { refused: "deleted" });
  assert.deepEqual(closed(t.r), []);
});

test("a prompt the core left for the next start keeps its turn open, at this rest and at the next", async () => {
  const t = await restarted();
  t.r.queued.splice(0);
  t.r.restart();
  t.r.inbound.start({ ...t.core, caughtUp: async () => [t.id] } as ChatInbound);
  await t.r.feed();
  assert.deepEqual(closed(t.r), []);
  await t.r.feed();
  assert.deepEqual(closed(t.r), []);
});

test("a deletion that takes a turn taken up again leaves it no end to write", async () => {
  const t = await takenUp();
  t.r.covering.on = true;
  const { channel } = t.r.covering;
  const deletion = { scope: "channel", targets: [] };
  t.r.inbound.take({ do: "deletion", channel, deletion, position: 99 } as never);
  await wait();
  t.r.inbound.take({ do: "rest", first: false });
  await wait();
  assert.deepEqual(closed(t.r), []);
});

test("a mark given up closes its turns", async () => {
  const t = await takenUp();
  t.handled(false);
  await wait();
  assert.deepEqual(closed(t.r), [["ended", { ended: "restart" }]]);
});

test("a mark that waits for the next start keeps its turns open", async () => {
  const t = await takenUp();
  t.handled(false, true);
  await t.r.feed();
  assert.deepEqual(closed(t.r), []);
});

test("with the chat stopped, the end of a resume writes nothing", async () => {
  const t = await takenUp();
  t.r.inbound.start(undefined);
  t.handled(true);
  await wait();
  assert.deepEqual(closed(t.r), []);
});

test("a resume is refused for a deleted prompt, a device no longer active and a thread no device made work", async () => {
  // Left for the next start: its turn is still open when `resume` is asked about it.
  const t = await restarted((_, __, id) => [id]);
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
  t.r.queued.splice(0);
  t.removed();
  await wait();
  assert.deepEqual(closed(t.r), [], "a refusal takes nothing up");
});

test("after the resume, a removal cuts the prompts it took up and writes no answer for them", async () => {
  const t = await takenUp();
  t.removed();
  await wait();
  assert.equal(t.removals.length, 1);
  assert.deepEqual(closed(t.r), [["ended", { ended: "removed" }]]);
  t.handled(true);
  await wait();
  assert.equal(closed(t.r).length, 1);
});
