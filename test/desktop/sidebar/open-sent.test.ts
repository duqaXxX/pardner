/**
 * The wait between a send and the reading holding its thread (open sent thread design, the state table), over the shell's own choice of
 * thread and a reading a test sets. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyReading, type ReadingState } from "../../../desktop/pages/shared/reading/reading.ts";
import { createOpenSent } from "../../../desktop/pages/shell/open-sent.ts";
import { threadChoice } from "../../../desktop/pages/shell/state.ts";
import { ALICE, CHANNEL_ID, conversation, key } from "../composer/rig.ts";
import { hexOf } from "../reading/fixtures.ts";
import { channel } from "./given.ts";

const NAME = hexOf(1, 16);
const ROOT = key(ALICE, 1);
const OTHER = { channel: CHANNEL_ID, root: key(ALICE, 2) };

function system(shown = CHANNEL_ID) {
  let held: ReadingState = emptyReading();
  const listeners = new Set<() => void>();
  const thread = threadChoice();
  const opened = createOpenSent({
    thread,
    reading: {
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      snapshot: () => ({ reading: held }) as never,
    },
  });
  opened.screen(shown);
  const read = (reading = conversation()) => {
    held = reading;
    for (const listener of [...listeners]) listener();
  };
  return { thread, opened, read, listeners };
}

test("the thread is chosen once the reading holds the message, over the one that was open", () => {
  const s = system();
  s.thread.choose(OTHER);
  s.opened.sending(CHANNEL_ID)(NAME);
  assert.deepEqual(s.thread.get(), OTHER, "the open thread stays until the new one is read");
  s.read();
  assert.deepEqual(s.thread.get(), { channel: CHANNEL_ID, root: ROOT });
  assert.equal(s.listeners.size, 0, "the wait is over");
  s.thread.close();
  s.read();
  assert.equal(s.thread.get(), undefined, "no second choice of one message");
});

test("a message already read when its name arrives opens at once", () => {
  const s = system();
  const named = s.opened.sending(CHANNEL_ID);
  s.read();
  named(NAME);
  assert.deepEqual(s.thread.get(), { channel: CHANNEL_ID, root: ROOT });
});

test("what the person does meanwhile ends the wait", () => {
  const meanwhile: [string, (s: ReturnType<typeof system>) => void][] = [
    ["another channel", (s) => s.opened.screen(channel(9))],
    ["the board", (s) => s.opened.screen(undefined)],
    [
      "away and back",
      (s) => {
        s.opened.screen(channel(9));
        s.opened.screen(CHANNEL_ID);
      },
    ],
    ["another thread", (s) => s.thread.choose(OTHER)],
    ["the column closed", (s) => s.thread.close()],
    ["a panel shown", (s) => s.thread.show({ is: "files", channel: CHANNEL_ID })],
    ["the column used", (s) => s.opened.cancel()],
  ];
  for (const [what, act] of meanwhile) {
    const s = system();
    const named = s.opened.sending(CHANNEL_ID);
    act(s);
    const before = s.thread.get();
    named(NAME);
    s.read();
    assert.deepEqual(s.thread.get(), before, what);
  }
});

test("nothing is waited for with a panel open or in a channel that is not on screen", () => {
  const panel = system();
  panel.thread.show({ is: "files", channel: CHANNEL_ID });
  panel.opened.panel(true);
  panel.opened.sending(CHANNEL_ID)(NAME);
  panel.read();
  assert.equal(panel.thread.get(), undefined);
  const elsewhere = system(channel(9));
  elsewhere.opened.sending(CHANNEL_ID)(NAME);
  elsewhere.read();
  assert.equal(elsewhere.thread.get(), undefined);
});

test("the last send wins, another channel's leaves the wait, and a failed send ends it", () => {
  const s = system();
  const first = s.opened.sending(CHANNEL_ID);
  const second = s.opened.sending(CHANNEL_ID);
  s.opened.sending(channel(9))(hexOf(2, 16));
  first(hexOf(2, 16));
  second(NAME);
  s.read();
  assert.deepEqual(s.thread.get(), { channel: CHANNEL_ID, root: ROOT });
  const failed = system();
  failed.opened.sending(CHANNEL_ID)(undefined);
  failed.read();
  assert.equal(failed.thread.get(), undefined);
  assert.equal(failed.listeners.size, 0);
});

test("a prompt settled as never run opens nothing", () => {
  const s = system();
  s.opened.sending(CHANNEL_ID)(NAME);
  const reading = conversation();
  const held = reading.channels.get(CHANNEL_ID);
  assert(held);
  const root = held.threads.get(ROOT);
  assert(root);
  s.read({
    ...reading,
    channels: new Map(reading.channels).set(CHANNEL_ID, {
      ...held,
      threads: new Map(held.threads).set(ROOT, { ...root, settlement: "not-run" }),
    }),
  });
  assert.equal(s.thread.get(), undefined);
});

test("a panel asked for that the column no longer draws does not hold the thread back", () => {
  const s = system();
  s.thread.show({ is: "github", channel: CHANNEL_ID });
  s.opened.panel(false);
  s.opened.sending(CHANNEL_ID)(NAME);
  s.read();
  assert.deepEqual(s.thread.get(), { channel: CHANNEL_ID, root: ROOT });
  assert.equal(s.thread.panel(), undefined);
});
