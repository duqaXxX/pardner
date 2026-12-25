/**
 * What the owner deleted, as the chat tells it (`ChatInbound.deleted`, deletion design 3.7): the session
 * closes with its turn, the thread or channel is forgotten, and a thread that is only touched stays.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hold, PlainAgent, PlainStore, say } from "../../support/plain-agent.ts";
import { HoldWorld } from "./hold-world.ts";
import { MessagesWorld } from "./messages-world.ts";

/** A turn at work in a new thread: the session is busy, held by the agent until released. */
async function working(world: MessagesWorld) {
  const ref = await world.opened();
  (world.agent as PlainAgent).next(hold());
  await world.says("a long job", ref.thread);
  await world.settle();
  assert.equal(world.sessions.get(ref.channel, ref.thread)?.busy, true);
  return ref;
}

test("a deleted thread's session closes with its turn at work, and the thread is forgotten, with no hold left", async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await working(world);
  const session = world.sessions.get(ref.channel, ref.thread);
  await world.inbound.deleted?.({ stop: [], threads: [ref], channels: [] });
  assert.equal(session?.closed, true, "closed, not stopped: nothing is left running");
  assert.equal(world.state.thread(ref.channel, ref.thread), null);
  assert.equal(world.sessions.held(ref.channel, ref.thread), false);
});

test("a thread whose turn a deletion touches is stopped and kept: the next message opens its session again", async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await working(world);
  const session = world.sessions.get(ref.channel, ref.thread);
  await world.inbound.deleted?.({ stop: [ref], threads: [], channels: [] });
  assert.equal(session?.closed, true);
  assert.notEqual(world.state.thread(ref.channel, ref.thread), null);
  assert.equal(world.sessions.held(ref.channel, ref.thread), false);
});

test("a deleted channel closes every session in it and is forgotten whole", async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await working(world);
  const session = world.sessions.get(ref.channel, ref.thread);
  await world.inbound.deleted?.({ stop: [], threads: [], channels: [ref.channel] });
  assert.equal(session?.closed, true);
  assert.equal(world.state.channel(ref.channel), null);
  assert.equal(world.sessions.held(ref.channel, ref.thread), false);
});

test("what the core does not keep is ignored", async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await world.opened();
  await world.inbound.deleted?.({
    stop: [{ channel: ref.channel, thread: "nothing" }],
    threads: [{ channel: "no-channel", thread: "t" }],
    channels: ["no-channel"],
  });
  assert.notEqual(world.state.thread(ref.channel, ref.thread), null);
  assert.equal(world.sessions.held(ref.channel, "nothing"), false);
});

test("a thread held by a delete under way keeps its hold: that delete frees it", async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await world.opened();
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.equal(world.sessions.holdDeleted(ref.channel, ref.thread), true);
  await world.inbound.deleted?.({ stop: [ref], threads: [], channels: [] });
  assert.equal(session?.closed, false, "not closed by this call");
  assert.equal(world.sessions.held(ref.channel, ref.thread), true, "and not freed by it");
  world.sessions.free(ref.channel, ref.thread);
});

test("the owner's question that waits in a deleted thread is cancelled, so its asker ends", {
  timeout: 8000,
}, async (t) => {
  const world = await HoldWorld.make(t);
  await world.busy();
  const { ref, sending, question } = await world.held();
  assert.notEqual(world.holds.get(question.requestId), null);
  await world.inbound.deleted?.({ stop: [], threads: [ref], channels: [] });
  await sending;
  assert.equal(world.holds.get(question.requestId), null);
  assert.equal(world.state.thread(ref.channel, ref.thread), null);
});

test("a close that fails frees its own hold and keeps its thread, and the others are closed and forgotten [unit 3 row 11]", async (t) => {
  const world = await MessagesWorld.make(t);
  const good = await world.opened();
  const bad = await working(world);
  const real = world.sessions.closeHeld.bind(world.sessions);
  world.sessions.closeHeld = async (channel, thread, ...rest) => {
    if (thread === bad.thread) throw new Error("the close failed");
    return real(channel, thread, ...rest);
  };
  await world.inbound.deleted?.({ stop: [], threads: [bad, good], channels: [] });
  assert.notEqual(world.state.thread(bad.channel, bad.thread), null, "kept: it did not close");
  assert.equal(world.state.thread(good.channel, good.thread), null, "forgotten: it closed");
  assert.equal(world.sessions.held(bad.channel, bad.thread), false);
  assert.equal(world.sessions.held(good.channel, good.thread), false);
});

test("a thread a delete under way holds is not forgotten by this call [unit 3 row 12]", async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await world.opened();
  assert.equal(world.sessions.holdDeleted(ref.channel, ref.thread), true);
  await world.inbound.deleted?.({ stop: [], threads: [ref], channels: [] });
  assert.notEqual(world.state.thread(ref.channel, ref.thread), null);
  world.sessions.free(ref.channel, ref.thread);
});

test("a thread a deletion only touches keeps what /rewind remembered of it; a deleted one forgets it [unit 3 row 12]", async (t) => {
  const store = new PlainStore();
  const agent = new PlainAgent({ store, rewind: { files: true, conversation: true } });
  const world = await MessagesWorld.make(t, { agent, rewind: true });
  const remembering = async () => {
    agent.next(say("first answer"));
    const ref = await world.opened("add the first feature");
    agent.next(say("second answer"));
    await world.says("fix the second bug", ref.thread);
    await world.settle();
    return ref;
  };
  const touched = await remembering();
  await world.inbound.deleted?.({ stop: [touched], threads: [], channels: [] });
  assert.equal(world.sessions.remembered, 1, "the thread stays, with its rewind memory");
  const gone = await remembering();
  await world.inbound.deleted?.({ stop: [], threads: [gone], channels: [] });
  assert.equal(world.sessions.remembered, 1, "only the kept thread's memory is left");
});

test("a whole-thread deletion read while an earlier close of the thread runs waits for it, then forgets the thread [unit 3 row 18]", async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await working(world);
  const real = world.sessions.closeHeld.bind(world.sessions);
  world.sessions.closeHeld = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return real(...args);
  };
  const first = world.inbound.deleted?.({ stop: [ref], threads: [], channels: [] });
  await world.inbound.deleted?.({ stop: [], threads: [ref], channels: [] });
  await first;
  assert.equal(
    world.state.thread(ref.channel, ref.thread),
    null,
    "the deleted thread is forgotten",
  );
  assert.equal(world.sessions.held(ref.channel, ref.thread), false);
});

test("a thread of a deleted channel is held until the channel is forgotten, whichever sibling is slow [unit 3 row 17]", async (t) => {
  const world = await MessagesWorld.make(t);
  const slow = await world.opened();
  const quick = await working(world);
  const real = world.sessions.closeHeld.bind(world.sessions);
  world.sessions.closeHeld = async (channel, thread, ...rest) => {
    if (thread === slow.thread) await new Promise((resolve) => setTimeout(resolve, 300));
    return real(channel, thread, ...rest);
  };
  const removeChannel = world.state.removeChannel.bind(world.state);
  let heldWhenForgotten: boolean | undefined;
  world.state.removeChannel = (channel) => {
    heldWhenForgotten = world.sessions.held(quick.channel, quick.thread);
    return removeChannel(channel);
  };
  await world.inbound.deleted?.({ stop: [], threads: [], channels: [quick.channel] });
  assert.equal(
    heldWhenForgotten,
    true,
    "no session can be built in the channel before it is forgotten",
  );
  assert.equal(world.state.channel(quick.channel), null);
  assert.equal(world.sessions.held(quick.channel, quick.thread), false);
  assert.equal(world.sessions.held(slow.channel, slow.thread), false);
});

test("a channel's deletion whose close fails keeps the channel, and forgets the threads that did close [unit 3 row 19]", async (t) => {
  const world = await MessagesWorld.make(t);
  const good = await world.opened();
  const bad = await working(world);
  const real = world.sessions.closeHeld.bind(world.sessions);
  world.sessions.closeHeld = async (channel, thread, ...rest) => {
    if (thread === bad.thread) throw new Error("the close failed");
    return real(channel, thread, ...rest);
  };
  await world.inbound.deleted?.({ stop: [], threads: [], channels: [good.channel] });
  assert.notEqual(world.state.channel(good.channel), null, "kept: a close failed");
  assert.notEqual(world.state.thread(bad.channel, bad.thread), null);
  assert.equal(world.state.thread(good.channel, good.thread), null, "forgotten: it closed");
  assert.equal(world.sessions.held(good.channel, good.thread), false);
  assert.equal(world.sessions.held(bad.channel, bad.thread), false);
});
