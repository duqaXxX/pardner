/**
 * What a message's files, a call's images and a call's path open in the file viewer (P8 plan 4, "The viewer card"):
 * the target of each, which the viewer's arrows must find in the thread's files, and
 * when there is none. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { neighbourOf, type ViewerTarget } from "../../../app/pages/panels/viewer/model.ts";
import {
  agentOpens,
  imageOpens,
  messageOpens,
  type Openers,
  pathOpens,
} from "../../../app/pages/panels/viewer/openers.ts";
import { titledImages } from "../../../app/pages/shared/files/rules.ts";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import type { FileInfo } from "../../../app/pages/shared/reading/message.ts";
import type { WorkLine } from "../../../app/pages/shared/reading/thread.ts";
import { CHANNEL_ID, Talk } from "../conversation/data.ts";
import { fileView, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";

const BOT_ID = hexOf(BOT, 32);
const ALICE_ID = hexOf(ALICE, 32);

function openers(more: Partial<Openers> = {}) {
  const opened: ViewerTarget[] = [];
  const opens: Openers = {
    open: (target) => void opened.push(target),
    bots: new Set([BOT_ID]),
    devices: new Set([ALICE_ID, BOT_ID]),
    ...more,
  };
  return { opens, opened };
}

const line = (talk: Talk, ref: Ref): WorkLine => {
  const key = keyOf(ref);
  const found = talk.thread.items.find((item) => item.item === "line" && refKey(item.ref) === key);
  assert.ok(found?.item === "line");
  return found;
};

test("a message's file opens as sent, with the message's sender and time and its thread", () => {
  const talk = new Talk();
  const ref = talk.put(
    "text",
    ALICE,
    { markdown: "look" },
    { inThread: true, files: [fileView(0x21, "a.txt", "text/plain")] },
  );
  const message = talk.message(ref);
  const { opens, opened } = openers();
  const use = messageOpens(opens, CHANNEL_ID, talk.thread.key, message);
  assert.equal(use.preview, true);
  use.onOpen?.(message.files[0] as FileInfo);
  assert.deepEqual(opened, [
    {
      from: "sent",
      channel: CHANNEL_ID,
      thread: talk.thread.key,
      blob: hexOf(0x21, 32),
      name: "a.txt",
      type: "text/plain",
      sender: ALICE_ID,
      at: message.time,
    },
  ]);
  // Outside a thread the target names none.
  messageOpens(opens, CHANNEL_ID, undefined, message).onOpen?.(message.files[0] as FileInfo);
  assert.equal(opened[1]?.from === "sent" ? opened[1].thread : "none", undefined);
});

test("a sender that is no active device of the account shows no first lines; with no opener nothing is clickable", () => {
  const talk = new Talk();
  const ref = talk.put(
    "text",
    ALICE,
    { markdown: "look" },
    { inThread: true, files: [fileView(0x21, "a.txt")] },
  );
  const message = talk.message(ref);
  const { opens } = openers({ devices: new Set([BOT_ID]) });
  assert.equal(messageOpens(opens, CHANNEL_ID, undefined, message).preview, false);
  assert.deepEqual(messageOpens(undefined, CHANNEL_ID, undefined, message), {});
  assert.equal(
    imageOpens(undefined, CHANNEL_ID, talk.thread.key, line(talk, talk.line("x"))),
    undefined,
  );
});

test("the arrows find the targets that a message's file and a call's image open", () => {
  const talk = new Talk();
  const sent = talk.put(
    "text",
    ALICE,
    { markdown: "look" },
    { inThread: true, files: [fileView(0x21, "one.png")] },
  );
  const call = talk.line("Read: /work/shot.png", { path: "/work/shot.png" });
  talk.image(call);
  const after = talk.put(
    "text",
    BOT,
    { markdown: "", say: "tell", title: "r" },
    { inThread: true, files: [fileView(0x23, "r.txt")] },
  );
  const { opens, opened } = openers();
  const message = talk.message(sent);
  messageOpens(opens, CHANNEL_ID, talk.thread.key, message).onOpen?.(message.files[0] as FileInfo);
  const work = line(talk, call);
  const [image] = titledImages(talk.thread.images.get(refKey(work.ref)) ?? [], work.fields.path);
  imageOpens(opens, CHANNEL_ID, talk.thread.key, work)?.(image as FileInfo);
  const bot = talk.message(after);
  messageOpens(opens, CHANNEL_ID, talk.thread.key, bot).onOpen?.(bot.files[0] as FileInfo);
  const [first, second, third] = opened as [ViewerTarget, ViewerTarget, ViewerTarget];
  assert.equal(second.from === "sent" && second.name, "shot.png", "the name from the call's path");
  assert.equal(second.from === "sent" && second.sender, BOT_ID);
  assert.deepEqual(neighbourOf(talk.state, first, 1), second);
  assert.deepEqual(neighbourOf(talk.state, second, 1), third);
  assert.deepEqual(neighbourOf(talk.state, third, -1), second);
});

test("an image of a finished call is timed at its end", () => {
  const talk = new Talk();
  const call = talk.line("Read: /work/shot.png", { status: "in_progress", path: "/work/shot.png" });
  talk.edit(call, "Read: /work/shot.png", { path: "/work/shot.png" });
  talk.image(call);
  const work = line(talk, call);
  assert.notEqual(work.ended, undefined);
  const { opens, opened } = openers();
  const [image] = talk.thread.images.get(refKey(work.ref)) ?? [];
  imageOpens(opens, CHANNEL_ID, talk.thread.key, work)?.(image as FileInfo);
  assert.equal(opened[0]?.from === "sent" && opened[0].at, work.ended);
});

test("a finished call's path of an active bot opens in the call's thread", () => {
  const talk = new Talk();
  const call = talk.line("Edit: /work/a.ts", { status: "in_progress", path: "/work/a.ts" });
  talk.edit(call, "Edit: /work/a.ts", { path: "/work/a.ts" });
  const work = line(talk, call);
  const { opens, opened } = openers();
  pathOpens(opens, CHANNEL_ID, talk.thread.key, work)?.();
  assert.deepEqual(opened, [
    {
      from: "call",
      channel: CHANNEL_ID,
      root: { device: talk.thread.key.slice(0, 64), name: talk.thread.key.slice(64) },
      bot: BOT_ID,
      path: "/work/a.ts",
      lineEnd: work.ended,
    },
  ]);
});

test("a running, failed or pathless call, a bot that is not active and no opener give no click", () => {
  const talk = new Talk();
  const { opens } = openers();
  const of = (fields: Record<string, unknown>) => line(talk, talk.line("Read: x", fields));
  const key = () => talk.thread.key;
  for (const status of ["pending", "in_progress", "error"]) {
    const work = of({ status, path: "/work/x" });
    assert.equal(pathOpens(opens, CHANNEL_ID, key(), work), undefined, status);
  }
  assert.equal(pathOpens(opens, CHANNEL_ID, key(), of({})), undefined, "no path");
  const done = of({ path: "/work/x" });
  assert.notEqual(pathOpens(opens, CHANNEL_ID, key(), done), undefined);
  const { opens: others } = openers({ bots: new Set() });
  assert.equal(pathOpens(others, CHANNEL_ID, key(), done), undefined, "not an active bot");
  assert.equal(pathOpens(undefined, CHANNEL_ID, key(), done), undefined);
});

test("an agent's step of an active bot shows its agent; another bot's, or with no opener, gives no click", () => {
  const talk = new Talk();
  const work = line(talk, talk.line("look", { task: true, agent: "look" }));
  const asked: unknown[] = [];
  const open = (argument: unknown) => void asked.push(argument);
  const { opens } = openers();
  agentOpens(opens, open, work)?.();
  assert.deepEqual(asked, [work]);
  const { opens: others } = openers({ bots: new Set() });
  assert.equal(agentOpens(others, open, work), undefined, "not an active bot");
  assert.equal(agentOpens(undefined, open, work), undefined);
  assert.equal(agentOpens(opens, undefined, work), undefined);
});

test("openers with no viewer open an agent's step alone: no file, path or picture, and no text file's preview", () => {
  const talk = new Talk();
  const sent = talk.put(
    "text",
    ALICE,
    { markdown: "look" },
    { inThread: true, files: [fileView(0x21, "a.txt", "text/plain")] },
  );
  const read = talk.line("Read", { path: "/srv/example/a.txt" });
  const agent = talk.line("Check the docs", {
    task: true,
    kind: "agent",
    agent: "Check the docs",
    run: "session/agent",
  });
  const opens: Openers = { bots: new Set([BOT_ID]), devices: new Set([ALICE_ID, BOT_ID]) };
  assert.deepEqual(messageOpens(opens, CHANNEL_ID, talk.thread.key, talk.message(sent)), {});
  assert.equal(imageOpens(opens, CHANNEL_ID, talk.thread.key, line(talk, read)), undefined);
  assert.equal(pathOpens(opens, CHANNEL_ID, talk.thread.key, line(talk, read)), undefined);
  const shown: WorkLine[] = [];
  agentOpens(opens, (of) => void shown.push(of), line(talk, agent))?.();
  assert.deepEqual(shown, [line(talk, agent)]);
});
