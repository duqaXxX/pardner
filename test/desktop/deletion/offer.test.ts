/**
 * What a menu offers to delete and what the question about it says (deletion design 3.8): which message offers
 * what, the five subjects with their words, the sentence of a turn at work, and what each deletion lists.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DevicesState } from "../../../app/host-interface.ts";
import { askText, askTitle } from "../../../app/pages/shared/deletion/ask.ts";
import {
  channelAsk,
  type Offer,
  offerFor,
  offerForAnswer,
  offerForReply,
  offerForThread,
  personDevices,
} from "../../../app/pages/shared/deletion/offer.ts";
import type { Ref } from "../../../app/pages/shared/reading/ids.ts";
import { queued } from "../../../app/pages/shared/reading/thread.ts";
import { filled } from "../reading/fixtures.ts";
import { ref } from "../reading/history-rig.ts";
import { ALICE, BOT, CHANNEL, device, Fixture, REMOVED, WORKING } from "./fixture.ts";

const STRANGER = 9;
const OLD_APP = 7;
const ALL = new Set([device(ALICE), device(BOT)]);
const BOT_ONLY = new Set([device(BOT)]);

const ofMessage = (f: Fixture, at: Ref, devices: ReadonlySet<string> = ALL): Offer | undefined =>
  offerFor(f.channel, f.message(at), devices);

/** The question an offer asks, which the test says is there. */
function asked(offer: Offer | undefined) {
  assert.ok(offer?.ask, "the entry is offered and asks");
  const { ask } = offer;
  return { ...ask, title: askTitle(ask), text: askText(ask), entry: offer.title };
}

const works = (offer: Offer | undefined): boolean => asked(offer).text.endsWith(WORKING);

test("a message offers a deletion only when one of the person's devices wrote it", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.put({ sender: BOT, thread: root, content: { markdown: "Done." } });
  const note = f.put({ sender: BOT, content: { markdown: "hello" } });
  const word = f.put({ sender: STRANGER, content: { markdown: "hi" } });
  assert.equal(ofMessage(f, root)?.title, "Delete Thread…", "the root of a thread offers it");
  assert.equal(ofMessage(f, note)?.title, "Delete…", "a bot's message counts as the person's");
  assert.equal(ofMessage(f, note, new Set([device(ALICE)])), undefined, "no bot the log names");
  assert.equal(ofMessage(f, word), undefined, "nobody's of the person's");
});

const deviceRow = (byte: number, active: boolean): DevicesState["rows"][number] => ({
  id: device(byte),
  kind: "app",
  shortForm: "synthetic",
  adder: { is: "none" },
  position: byte,
  active,
  isThisMac: false,
  addedWhileRemoving: false,
  isEarlierKeys: false,
});

test("a removed device's message offers deletion: the rule reads every row of the device list", () => {
  const f = new Fixture();
  const old = f.put({ sender: OLD_APP, content: { markdown: "from an app since removed" } });
  const list: DevicesState = {
    rows: [deviceRow(ALICE, true), deviceRow(OLD_APP, false)],
    pendingEntry: false,
    removing: [],
    seenTogether: false,
    notes: {},
    avatars: {},
    cards: {},
  };
  assert.equal(f.reading.ownApps.has(device(OLD_APP)), false, "the reading counts active apps");
  assert.equal(ofMessage(f, old, personDevices(list))?.title, "Delete…");
  const without = { ...list, rows: [deviceRow(ALICE, true)] };
  assert.equal(ofMessage(f, old, personDevices(without)), undefined);
});

test("a text that opened no thread offers the message, and one with replies the thread", () => {
  const f = new Fixture();
  const alone = f.put({ content: { markdown: "just a note" } });
  const opened = f.put({ content: { markdown: "a question" } });
  f.put({ thread: opened, content: { markdown: "a reply" } });
  assert.equal(asked(ofMessage(f, alone)).subject, "message");
  assert.equal(ofMessage(f, alone)?.title, "Delete…");
  assert.equal(asked(ofMessage(f, opened)).subject, "thread");
  assert.equal(ofMessage(f, opened)?.title, "Delete Thread…");
});

test("a prompt with no reply yet offers its thread", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  assert.equal(ofMessage(f, root)?.title, "Delete Thread…");
});

test("the five subjects have the titles and texts of the design", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  const again = f.prompt("and more", root);
  const note = f.put({ content: { markdown: "just a note" } });

  const prompt = asked(ofMessage(f, again));
  assert.deepEqual(
    [prompt.subject, prompt.title, prompt.text],
    ["prompt", "Delete this message?", `The bot's answer is deleted with it. Both are ${REMOVED}`],
  );
  const thread = asked(ofMessage(f, root));
  assert.deepEqual(
    [thread.subject, thread.title, thread.text],
    [
      "thread",
      "Delete this thread?",
      `Every message in it, the bot's answers included, is ${REMOVED}`,
    ],
  );
  const channel = channelAsk(f.channel);
  assert.deepEqual(
    [channel.subject, askTitle(channel), askText(channel), channel.targets, channel.channel],
    [
      "channel",
      "Delete this channel?",
      `Every thread and message in it is ${REMOVED} Your project files and Claude Code's own history on the bot's computer stay.`,
      [],
      CHANNEL,
    ],
  );
  const message = asked(ofMessage(f, note));
  assert.deepEqual(
    [message.subject, message.title, message.text, message.targets],
    ["message", "Delete this message?", `It is ${REMOVED}`, [note]],
  );
  const exchange = asked(offerForReply(f.thread(root), again, ALL));
  assert.deepEqual(
    [exchange.subject, exchange.title, exchange.text],
    ["exchange", "Delete this exchange?", `Your prompt is deleted with it. Both are ${REMOVED}`],
  );
});

test("a thread at work, or waiting for the person, says that deleting stops it, and so does its channel", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  assert.equal(works(ofMessage(f, root)), false, "nothing runs yet");
  assert.equal(channelAsk(f.channel).working, false);
  f.start(root);
  assert.equal(works(ofMessage(f, root)), true, "a thread at work");
  assert.ok(askText(channelAsk(f.channel)).endsWith(WORKING), "a channel with a thread at work");

  const w = new Fixture();
  const asks = w.prompt("fix it");
  const request = {
    thread: asks.device + asks.name,
    title: "Allow?",
    request: { type: "permission" },
  };
  w.put({ kind: 9, sender: BOT, re: asks, thread: asks, content: request });
  assert.equal(works(ofMessage(w, asks)), true, "a request waits");
  assert.equal(channelAsk(w.channel).working, true);
});

test("an answer being written in a thread at work is at work; one whose turn was cut, or that is whole, is not", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  const answer = f.part("Run", root, root);
  const writing = asked(offerForAnswer(f.thread(root), f.group(root), BOT_ONLY));
  assert.deepEqual(writing.targets, [answer], "the answer's own name, which its parts name");
  assert.equal(writing.subject, "message");
  assert.ok(writing.text.endsWith(WORKING));
  f.put({ kind: 6, sender: BOT, re: root, content: {} });
  assert.equal(works(offerForAnswer(f.thread(root), f.group(root), BOT_ONLY)), false, "cut");

  const g = new Fixture();
  const first = g.prompt("fix it");
  g.start(first);
  g.answer(first, first);
  g.start(g.prompt("and more", first), first);
  assert.equal(works(offerForAnswer(g.thread(first), g.group(first), BOT_ONLY)), false, "whole");
});

test("a thread's deletion lists its root alone", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  f.prompt("more", root);
  assert.deepEqual(asked(ofMessage(f, root)).targets, [root]);
});

test("a piece of a reply to the opening prompt deletes the thread", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  f.line("Edit(a.swift)", root, root);
  f.answer(root, root);
  const thread = f.thread(root);
  const line = thread.items.find((item) => item.item === "line");
  assert.ok(line?.item === "line");
  const ofLine = asked(offerForReply(thread, line.prompt, ALL));
  assert.equal(ofLine.entry, "Delete…");
  assert.equal(ofLine.title, "Delete this thread?", "the root's exchange is the whole thread");
  assert.equal(ofLine.text, `Every message in it, the bot's answers included, is ${REMOVED}`);
  assert.deepEqual(ofLine.targets, [root]);
  assert.equal(asked(offerForAnswer(thread, f.group(root), ALL)).title, "Delete this thread?");
  assert.equal(offerForReply(thread, root, BOT_ONLY), undefined, "the prompt is not the person's");
  assert.equal(offerForReply(thread, undefined, ALL), undefined, "a piece tied to no prompt");
  assert.equal(offerForReply(thread, ref(99), ALL), undefined, "no prompt of this thread");
});

test("a piece of a reply to a later prompt deletes that prompt and what follows from it", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  f.answer(root, root);
  const again = f.prompt("and more", root);
  f.start(again, root);
  const later = asked(offerForReply(f.thread(root), again, ALL));
  assert.equal(later.title, "Delete this exchange?");
  assert.deepEqual(later.targets, [again], "the prompt alone, as its own Delete… lists");
  assert.ok(later.text.endsWith(WORKING), "its turn is at work");
  const opening = asked(offerForReply(f.thread(root), root, ALL));
  assert.equal(opening.title, "Delete this thread?", "the root takes the thread");
  assert.deepEqual(opening.targets, [root]);
});

test("an answer being written is tied to its prompt by its name", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  f.part("Run", root, root);
  assert.equal(f.group(root).done, false);
  const offer = asked(offerForAnswer(f.thread(root), f.group(root), ALL));
  assert.equal(offer.title, "Delete this thread?");
  assert.ok(offer.text.endsWith(WORKING));
});

test("with one prompt at work and one queued, the first's answer offers the first's exchange", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  const first = f.part("Run", root, root);
  const again = f.prompt("and more", root);
  // The bot starts every prompt it reads: this one runs in the app's reading, and is queued in the bot.
  f.start(again, root);
  const thread = f.thread(root);
  assert.equal(thread.prompts.get(again.device + again.name), "running");
  assert.deepEqual([...queued(thread)], [again.device + again.name]);
  assert.deepEqual(f.group(root).ref, first);
  const offer = asked(offerForAnswer(thread, f.group(root), ALL));
  assert.equal(offer.title, "Delete this thread?", "the first prompt is the root");
  assert.deepEqual(offer.targets, [root]);
  assert.ok(offer.text.endsWith(WORKING));
  assert.equal(works(ofMessage(f, again)), true, "deleting a queued prompt stops the turn");
  const exchange = asked(offerForReply(thread, again, ALL));
  assert.deepEqual(exchange.targets, [again]);
  assert.ok(exchange.text.endsWith(WORKING));
});

test("an answer being written to a later prompt takes that prompt, not the one queued after it", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  f.answer(root, root);
  const second = f.prompt("and more", root);
  f.start(second, root);
  f.part("Run", second, root);
  f.start(f.prompt("and again", root), root);
  const offer = asked(offerForAnswer(f.thread(root), f.group(root), ALL));
  assert.equal(offer.title, "Delete this exchange?");
  assert.deepEqual(offer.targets, [second]);
  assert.ok(offer.text.endsWith(WORKING));
});

test("a cut answer is tied to its own prompt while a later one is at work", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  f.answer(root, root);
  const second = f.prompt("and more", root);
  f.start(second, root);
  f.part("Run", second, root);
  f.put({ kind: 6, sender: BOT, re: second, thread: root, content: {} });
  const third = f.prompt("and again", root);
  f.start(third, root);
  const thread = f.thread(root);
  assert.equal(thread.prompts.get(second.device + second.name), "cut");
  assert.equal(thread.prompts.get(third.device + third.name), "running");
  const offer = asked(offerForAnswer(thread, f.group(root), ALL));
  assert.equal(offer.title, "Delete this exchange?");
  assert.deepEqual(offer.targets, [second], "by its name, not by the prompt that runs");
  assert.equal(offer.text.endsWith(WORKING), false, "a cut prompt is no work");
});

test("an answer whose name no prompt of the thread gives is deleted alone", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  const named = { device: device(BOT), name: "aa".repeat(16) };
  f.put({ kind: 4, sender: BOT, re: named, thread: root, content: { markdown: "Run" } });
  const offer = asked(offerForAnswer(f.thread(root), f.group(root), ALL));
  assert.equal(offer.title, "Delete this message?");
  assert.deepEqual(offer.targets, [named]);
  assert.equal(
    offerForAnswer(f.thread(root), f.group(root), new Set([device(ALICE)])),
    undefined,
    "an answer of a bot the log does not name",
  );
});

test("a bot's piece whose prompt is not the person's keeps its own deletion, and a person's text has no exchange", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  const notice = f.put({
    sender: BOT,
    re: root,
    thread: root,
    content: { markdown: "Stopped.", say: "notice" },
  });
  const parts = f.part("Run", root, root);
  const aside = f.put({ re: root, thread: root, content: { markdown: "a thought" } });
  const alone = asked(ofMessage(f, notice, BOT_ONLY));
  assert.equal(alone.title, "Delete this message?", "the prompt is Alice's, not the person's here");
  assert.deepEqual(alone.targets, [notice]);
  const answer = asked(offerForAnswer(f.thread(root), f.group(root), BOT_ONLY));
  assert.equal(answer.title, "Delete this message?");
  assert.deepEqual(answer.targets, [parts]);
  const own = asked(ofMessage(f, aside));
  assert.equal(own.title, "Delete this message?", "a person's own text is no piece of the reply");
  assert.deepEqual(own.targets, [aside]);
});

test("another bot's message in the thread is no piece of the session's reply", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  const other = f.put({ sender: 5, re: root, thread: root, content: { markdown: "me too" } });
  const offer = asked(ofMessage(f, other, new Set([device(ALICE), device(5)])));
  assert.equal(offer.subject, "message");
  assert.deepEqual(offer.targets, [other]);
  assert.equal(ofMessage(f, other), undefined, "and none at all when the log does not name it");
});

test("a closed fold of finished calls takes the exchange of its lines' prompt", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  const again = f.prompt("and more", root);
  f.start(again, root);
  f.line("Bash: ls 0", root, again);
  f.line("Bash: ls 1", root, again);
  const lines = f.thread(root).items.filter((item) => item.item === "line");
  assert.equal(lines.length, 2);
  const offer = asked(offerForReply(f.thread(root), lines[0]?.prompt, ALL));
  assert.equal(offer.title, "Delete this exchange?");
  assert.deepEqual(offer.targets, [again]);
});

test("a bot's message that names its prompt offers the exchange, and one that names none itself", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  f.start(root);
  const line = f.line("Edit(a.swift)", root, root);
  const notice = f.put({
    sender: BOT,
    thread: root,
    content: { markdown: "Stopped.", say: "notice" },
  });
  assert.equal(asked(ofMessage(f, line)).title, "Delete this thread?", "the line answers the root");
  const alone = asked(ofMessage(f, notice));
  assert.equal(alone.title, "Delete this message?", "no `re`, so no prompt to tie it to");
  assert.deepEqual(alone.targets, [notice]);
});

test("after the exchange is deleted no thread is left running", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  const start = f.start(root);
  const line = f.line("Edit(a.swift)", root, root);
  const answer = f.part("Run", root, root);
  const part = { device: device(BOT), name: "04".repeat(16) };
  const offer = asked(offerForReply(f.thread(root), root, ALL));
  assert.deepEqual(offer.targets, [root], "the root alone: the link tells what the closure covers");
  const covered = [root, start, line, part, answer].map((r) => ({
    device: Buffer.from(r.device, "hex"),
    name: Buffer.from(r.name, "hex"),
  }));
  const channel = filled(1, 32);
  f.take({ do: "deletion", channel, scope: "messages", covered });
  assert.equal(channelAsk(f.channel).working, false, "nothing is held running");
  assert.equal(f.channel.threads.get(root.device + root.name), undefined);
});

test("the thread panel's menu offers Delete Thread where the person's devices wrote the root", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  const offer = asked(offerForThread(f.thread(root), ALL));
  assert.equal(offer.entry, "Delete Thread…");
  assert.equal(offer.title, "Delete this thread?");
  assert.deepEqual(offer.targets, [root]);
  assert.equal(offerForThread(f.thread(root), BOT_ONLY), undefined);
});

// A page of a thread can be held before its root is (paged history). Only the root names the thread's bot, so no line and no answer is made.
test("a thread whose root is not held has no piece of a bot and offers nothing for one", () => {
  const f = new Fixture();
  const root = ref(99);
  const prompt = f.prompt("more", root);
  f.start(prompt, root);
  f.part("Run", prompt, root);
  f.line("Edit(a.swift)", root, prompt);
  const thread = f.thread(root);
  assert.equal(thread.root, undefined);
  assert.equal(thread.bot, undefined);
  assert.equal(
    thread.items.some((item) => item.item !== "message"),
    false,
  );
  assert.equal(offerForReply(thread, prompt, ALL), undefined);
  assert.equal(offerForThread(thread, ALL), undefined);
});

test("no device list yet: nothing is offered", () => {
  const f = new Fixture();
  const root = f.prompt("fix it");
  assert.equal(ofMessage(f, root, new Set()), undefined);
  assert.equal(offerForThread(f.thread(root), new Set()), undefined);
});
