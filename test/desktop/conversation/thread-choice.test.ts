/**
 * Which thread the window has open (`shell/state.ts`; the Swift `MainWindow`'s `openThread`): what the person chose, held by its channel
 * and key, and shown only while that channel is shown and holds it (`SelectedMessageTests`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { opensThread } from "../../../desktop/pages/shared/rows/grouping.ts";
import { openThread, startShell, threadChoice } from "../../../desktop/pages/shell/state.ts";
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
