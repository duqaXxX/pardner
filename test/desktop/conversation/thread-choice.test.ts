/**
 * Which thread the window has open (`shell/state.ts`): what the person chose, held by its channel
 * and key, and shown only while that channel is shown and holds it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Content } from "../../../app/host-interface.ts";
import { opensThread } from "../../../app/pages/shared/rows/grouping.ts";
import { createOpenSent } from "../../../app/pages/shell/open-sent.ts";
import { openThread, startShell, threadChoice } from "../../../app/pages/shell/state.ts";
import { fakeHost } from "../fake-host.ts";
import { channelId } from "../reading/sidebar-changes.ts";
import { keyOf } from "../rows/session.ts";
import { FIXTURES } from "../window/shell.ts";
import { BOT_ID, CHANNEL_ID, Talk } from "./data.ts";

const turn = () => new Promise((resolve) => setImmediate(resolve));
const OTHER = channelId(2);

test("only the message whose thread is open stands on the band", () => {
  const talk = new Talk();
  const second = talk.prompted("again");
  const open = (chosen: string | undefined) =>
    talk.channel.messages.filter((m) => opensThread(m, talk.channel, chosen)).map((m) => m.key);
  const held = { channel: CHANNEL_ID, root: keyOf(second) };
  assert.deepEqual(open(openThread(talk.state, held, CHANNEL_ID)), [keyOf(second)]);
  assert.deepEqual(open(openThread(talk.state, undefined, CHANNEL_ID)), [], "none when closed");
  const unknown = { channel: CHANNEL_ID, root: "no such thread" };
  assert.deepEqual(open(openThread(talk.state, unknown, CHANNEL_ID)), []);
});

test("the open thread is the chosen one only while its channel is shown, holds it and it is no typed word", () => {
  const talk = new Talk();
  const word = talk.word();
  const held = { channel: CHANNEL_ID, root: keyOf(talk.prompt) };
  assert.equal(openThread(talk.state, held, CHANNEL_ID), keyOf(talk.prompt));
  assert.equal(openThread(talk.state, held, OTHER), undefined);
  assert.equal(openThread(talk.state, held, undefined), undefined);
  assert.equal(openThread(new Talk().state, { ...held, channel: OTHER }, OTHER), undefined);
  assert.equal(openThread(talk.state, { ...held, root: keyOf(word) }, CHANNEL_ID), undefined);
});

test("the choice is let go only when the person's channel becomes another", () => {
  const thread = threadChoice();
  const held = { channel: CHANNEL_ID, root: "r" };
  thread.choose(held);
  thread.follow(undefined);
  assert.deepEqual(thread.get(), held, "no choice of channel yet");
  thread.follow(CHANNEL_ID);
  assert.deepEqual(thread.get(), held);
  thread.follow(OTHER);
  assert.equal(thread.get(), undefined);
  thread.follow(CHANNEL_ID);
  assert.equal(thread.get(), undefined, "it does not come back");
});

test("the person closes the choice, which a new one takes again", () => {
  const thread = threadChoice();
  let heard = 0;
  thread.subscribe(() => heard++);
  const held = { channel: CHANNEL_ID, root: "r" };
  thread.choose(held);
  thread.close();
  assert.equal(thread.get(), undefined);
  assert.equal(heard, 2);
  thread.close();
  assert.equal(thread.get(), undefined);
  thread.choose(held);
  assert.deepEqual(thread.get(), held);
});

test("a request for a row of the thread's list is held beside the thread, one number for each opening, until it is taken", () => {
  const thread = threadChoice();
  const held = { channel: CHANNEL_ID, root: "r" };
  const first = { channel: CHANNEL_ID, root: "m5" };
  const second = { channel: CHANNEL_ID, root: "m6" };
  assert.equal(thread.target(), undefined, "none unless an opening asks");
  thread.choose(held, first);
  const one = thread.target();
  assert.equal(one?.request, first);
  thread.take(one?.n as number);
  assert.equal(thread.target(), undefined, "a panel that draws again does not repeat it");
  assert.deepEqual(thread.get(), held, "the thread stays");
  thread.choose(held, first);
  assert.notEqual(thread.target()?.n, one?.n, "the same request again is a new opening");
  thread.take(one?.n as number);
  assert.notEqual(thread.target(), undefined, "a number that is not the held one takes nothing");
  thread.choose(held, second);
  assert.equal(thread.target()?.request, second);
});

test("the request goes when the thread changes or closes, when its asker lets it go, and an ordinary opening of the thread has none", () => {
  const held = { channel: CHANNEL_ID, root: "r" };
  const request = { channel: CHANNEL_ID, root: "m5" };
  const rig = () => {
    const thread = threadChoice();
    thread.choose(held, request);
    return thread;
  };
  const other = rig();
  other.choose({ channel: CHANNEL_ID, root: "other" });
  assert.equal(other.target(), undefined, "another thread chosen");
  const ordinary = rig();
  ordinary.choose(held);
  assert.equal(
    ordinary.target(),
    undefined,
    "the same thread opened with no request starts at its end",
  );
  const closed = rig();
  closed.close();
  assert.equal(closed.target(), undefined);
  const left = rig();
  left.follow(OTHER);
  assert.equal(left.target(), undefined, "the person's channel became another");
  const kept = rig();
  kept.follow(CHANNEL_ID);
  assert.notEqual(kept.target(), undefined, "the channel the thread is in");
  const dropped = rig();
  dropped.drop({ channel: CHANNEL_ID, root: "m5" });
  assert.notEqual(dropped.target(), undefined, "another request is not the one asked for");
  dropped.drop(request);
  assert.equal(dropped.target(), undefined);
  const panel = rig();
  panel.show({ is: "files", channel: CHANNEL_ID });
  assert.notEqual(panel.target(), undefined, "a panel over the thread leaves its request");
});

// What stands in the thread's place, an agent's view, gives it back at each opening, the thread already open included.
test("each opening in the column is counted, and no other change", () => {
  const thread = threadChoice();
  const held = { channel: CHANNEL_ID, root: "r" };
  assert.equal(thread.opened(), 0);
  thread.choose(held);
  thread.choose(held);
  assert.equal(thread.opened(), 2, "the same thread again");
  thread.chooseInChannel(held);
  assert.equal(thread.opened(), 3);
  thread.show({ is: "files", channel: CHANNEL_ID });
  thread.follow(OTHER);
  thread.close();
  assert.equal(thread.opened(), 3);
});

test("the shell chooses the thread the window is opened with, and hears who is present", async () => {
  const root = "ab".repeat(48);
  const fake = fakeHost({
    ...FIXTURES,
    windowContent: { kind: "main", channel: OTHER, thread: root },
  });
  const shell = startShell(fake.host, () => {});
  await turn();
  assert.deepEqual(shell.thread.get(), { channel: OTHER, root });
  // Opened again with a channel alone: the thread stays, the channel's choice decides.
  fake.set({ windowContent: { kind: "main", channel: CHANNEL_ID } });
  fake.emit("window:content-changed", undefined);
  await turn();
  assert.deepEqual(shell.thread.get(), { channel: OTHER, root });
  assert.equal(shell.link.get().present, undefined, "not heard yet");
  fake.emit("link:present", [BOT_ID]);
  assert.deepEqual(shell.link.get().present, [BOT_ID]);
  fake.emit("link:present", null);
  assert.equal(shell.link.get().present, null);
  shell.reading.stop();
});

// MARK: a thread with a window of its own (#115)

const DETACHED = "a1".repeat(48);
const ELSEWHERE = "b2".repeat(48);
const set = (...keys: string[]) => keys.map((thread) => ({ channel: CHANNEL_ID, thread }));
const own = { channel: CHANNEL_ID, root: DETACHED };
const raised = { content: { kind: "thread", channel: CHANNEL_ID, thread: DETACHED } };

/** The shell on the fake host, with `windowContent` for what the window was opened with, and the windows it asked for. */
async function started(windowContent: Content | null = null) {
  const fake = fakeHost({ ...FIXTURES, windowContent, openWindow: undefined });
  const shell = startShell(fake.host, () => {});
  await turn();
  const opened = () =>
    fake.calls.filter(({ method }) => method === "openWindow").map(({ argument }) => argument);
  return { fake, shell, opened };
}

test("a chosen thread with a window of its own raises it, at a search result's message, and leaves the column as it was", async () => {
  const { fake, shell, opened } = await started();
  fake.emit("threads:detached", set(DETACHED));
  const other = { channel: CHANNEL_ID, root: ELSEWHERE };
  assert.equal(shell.thread.choose(other), false);
  assert.equal(shell.thread.choose(own), true);
  const request = { channel: CHANNEL_ID, root: "l12" };
  shell.thread.choose(own, request, { position: 12, exact: true, words: "ls" });
  shell.thread.choose(own, request, { position: 5, exact: false });
  await turn();
  assert.deepEqual(shell.thread.get(), other);
  assert.equal(shell.thread.target(), undefined);
  assert.deepEqual(opened(), [
    raised,
    { content: { ...raised.content, position: 12, exact: true, words: "ls" } },
    { content: { ...raised.content, position: 5, exact: false } },
  ]);
  // Attached again: the column takes it.
  fake.emit("threads:detached", []);
  assert.equal(shell.thread.choose(own), false);
  assert.deepEqual(shell.thread.get(), own);
  shell.reading.stop();
});

test("a set that names the column's thread closes the column, also with a panel over the thread", async () => {
  const { fake, shell, opened } = await started();
  shell.thread.choose(own, { channel: CHANNEL_ID, root: "l12" });
  fake.emit("threads:detached", set(ELSEWHERE));
  assert.deepEqual(shell.thread.get(), own, "another thread's window");
  const panel = { is: "files", channel: CHANNEL_ID } as const;
  shell.thread.show(panel);
  fake.emit("threads:detached", set(ELSEWHERE, DETACHED));
  assert.equal(shell.thread.get(), undefined);
  assert.equal(shell.thread.target(), undefined);
  assert.equal(shell.thread.panel(), undefined);
  await turn();
  assert.deepEqual(opened(), [], "closing raises nothing");
  shell.reading.stop();
});

test("a window opened on a detached thread raises its window, but for its conversation, which opens no column", async () => {
  const target = { kind: "main", channel: CHANNEL_ID, thread: DETACHED } as const;
  const { fake, shell, opened } = await started();
  fake.emit("threads:detached", set(DETACHED));
  fake.set({ windowContent: { ...target, inChannel: true } });
  fake.emit("window:content-changed", undefined);
  await turn();
  assert.deepEqual(shell.link.get().target, { ...target, inChannel: true });
  assert.equal(shell.thread.get(), undefined);
  assert.deepEqual(opened(), []);
  fake.set({ windowContent: target });
  fake.emit("window:content-changed", undefined);
  await turn();
  assert.equal(shell.thread.get(), undefined);
  assert.deepEqual(opened(), [raised]);
  shell.reading.stop();
});

test("a new window's conversation target that opened the column before the set was heard loses it then", async () => {
  const target = { kind: "main", channel: CHANNEL_ID, thread: DETACHED, inChannel: true } as const;
  const { fake, shell, opened } = await started(target);
  assert.deepEqual(shell.thread.get(), own);
  fake.emit("threads:detached", set(DETACHED));
  assert.equal(shell.thread.get(), undefined);
  assert.deepEqual(opened(), []);
  shell.reading.stop();
});

test("the thread a sent mention opens raises its window when it has one", async () => {
  const { fake, shell, opened } = await started();
  const talk = new Talk();
  const root = keyOf(talk.prompt);
  const name = talk.channel.messages.find((message) => message.key === root)?.name as string;
  fake.emit("threads:detached", set(root));
  const openSent = createOpenSent({
    reading: {
      subscribe: () => () => {},
      snapshot: () => ({ reading: talk.state }) as ReturnType<typeof shell.reading.snapshot>,
    },
    thread: shell.thread,
  });
  openSent.screen(CHANNEL_ID);
  openSent.sending(CHANNEL_ID)(name);
  await turn();
  assert.equal(shell.thread.get(), undefined);
  assert.deepEqual(opened(), [{ content: { ...raised.content, thread: root } }]);
  shell.reading.stop();
});
