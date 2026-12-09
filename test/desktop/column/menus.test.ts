/**
 * What a row's menu holds, with no window (`MessageMenuTests` of the Swift app, and the offers of `DeletionModel.menuEntry`): the copies and
 * the deletion of a message, of an answer, of a call, of a bot's notice and of a request, each read from the reading as it stands when
 * asked. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Acts,
  actsOf,
  menuOf,
  type Spot,
} from "../../../desktop/pages/shared/column/menus.ts";
import { refKey } from "../../../desktop/pages/shared/reading/ids.ts";
import { ALICE_ID, BOT_ID, CHANNEL_ID, Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { ALICE, BOB, BOT, keyOf, type Ref } from "../rows/session.ts";

const MINE: ReadonlySet<string> = new Set([ALICE_ID, BOT_ID]);

function talked(): Talk {
  const talk = new Talk();
  talk.publishProfile();
  return talk;
}

const message = (ref: Ref, thread = keyOf(ref)): Spot => ({
  thread,
  is: "message",
  key: keyOf(ref),
});
const acts = (talk: Talk, spot: Spot, devices = MINE) =>
  actsOf(talk.state, CHANNEL_ID, spot, devices) as Acts;

/** The menu as its labels, a separator as a dash. */
const labels = (of: Acts, selected = false) =>
  menuOf(of, selected).map((item) => (item.is === "item" ? item.label : "-"));
const ids = (of: Acts, selected = false) =>
  menuOf(of, selected).flatMap((item) => (item.is === "item" ? [item.id] : []));

test("with a selection the menu offers Copy and Copy as Markdown, with none Copy as Markdown alone", () => {
  const talk = talked();
  const said = talk.said("First paragraph here.", BOB);
  const of = acts(talk, message(said));
  assert.deepEqual(labels(of, true), ["Copy", "Copy as Markdown"]);
  assert.deepEqual(ids(of, true), ["selection", "message"]);
  assert.deepEqual(labels(of), ["Copy as Markdown"]);
  assert.equal(of.copy?.text, "First paragraph here.", "the source, not what is drawn");
});

test("a row's item is Copy as Markdown where its text is drawn as Markdown, and Copy where it is not", () => {
  const talk = talked();
  const prompt = talk.prompted("**go**");
  const ofBot = talk.said("a bot's **text**", BOT);
  const answer = talk.put(5, BOT, { markdown: "done" }, { re: prompt });
  const file = talk.put(1, BOT, { say: "file", title: "a.txt" });
  const sealed = talk.put(1, ALICE, undefined);
  const label = (ref: Ref) => acts(talk, message(ref)).copy?.label;
  assert.equal(label(ofBot), "Copy as Markdown");
  assert.equal(label(prompt), "Copy as Markdown", "a person's prompt");
  assert.equal(label(talk.said("a person's", ALICE)), "Copy as Markdown");
  assert.equal(label(answer), "Copy", "a bot's body that is no text keeps its code spans only");
  assert.equal(label(file), "Copy", "a file row");
  assert.equal(label(sealed), "Copy", "an unreadable row");
  assert.deepEqual(labels(acts(talk, message(sealed)), true)[0], "Copy");
  assert.ok(
    !ids(acts(talk, message(answer)), true).includes("selection"),
    "one Copy, the whole one",
  );
  assert.equal(
    acts(talk, message(sealed)).copy?.text,
    "This message cannot be read on this device.",
  );
});

test("Copy as Markdown is the source without the mention", () => {
  const talk = talked();
  const prompt = talk.prompted("run `npm test` now");
  assert.equal(acts(talk, message(prompt)).copy?.text, "run `npm test` now");
});

test("the deletion follows the copies after a separator, where the person's devices wrote the message", () => {
  const talk = talked();
  const mine = talk.said("mine", ALICE);
  const stranger = talk.said("from nobody", BOB);
  const root = talk.prompted("a session");
  talk.put(3, BOT, {}, { re: root });
  const reply = talk.put(1, BOT, { markdown: "Hello person" }, { re: root, thread: root });
  assert.deepEqual(labels(acts(talk, message(mine))), ["Copy as Markdown", "-", "Delete…"]);
  assert.deepEqual(labels(acts(talk, message(stranger))), ["Copy as Markdown"]);
  assert.deepEqual(labels(acts(talk, message(root)), true), [
    "Copy",
    "Copy as Markdown",
    "-",
    "Delete Thread…",
  ]);
  assert.deepEqual(acts(talk, message(root)).offer?.ask.subject, "thread");
  const piece = acts(talk, message(reply));
  assert.equal(piece.offer?.title, "Delete…", "a bot's message deletes the exchange");
  assert.deepEqual(
    piece.offer?.ask.subject,
    "thread",
    "the opening prompt's exchange is the thread",
  );
  assert.deepEqual(ids(acts(talk, message(mine))), ["message", "delete"]);
  assert.equal(acts(talk, message(mine), new Set()).offer, undefined, "no device list yet");
});

/** A typed word with a call, an answer and a text under it. */
function worked() {
  const talk = talked();
  const word = talk.word("!ls");
  const line = talk.under(word, "Bash(ls)");
  talk.put(4, BOT, { markdown: "The **answer**" }, { re: [BOT, 200], thread: word });
  const thread = keyOf(word);
  const answer: Spot = {
    thread,
    is: "answer",
    key: refKey({ device: BOT_ID, name: hexOf(200, 16) }),
  };
  return { talk, word, answer, line: { thread, is: "line", key: keyOf(line) } as Spot };
}

test("an answer's segment copies the whole answer, and deletes its exchange", () => {
  const { talk, answer, word } = worked();
  talk.put(5, BOT, { markdown: " and its end" }, { re: word, thread: word });
  const of = acts(talk, answer);
  assert.deepEqual(labels(of, true).slice(0, 2), ["Copy", "Copy as Markdown"]);
  assert.match(of.copy?.text as string, /^The \*\*answer\*\*/);
  assert.equal(of.offer?.title, "Delete…");
});

test("a call, a fold or a body offers the exchange's deletion alone, and nothing for another's", () => {
  const { talk, line } = worked();
  assert.deepEqual(labels(acts(talk, line), true), ["Delete…"]);
  assert.deepEqual(labels(acts(talk, line, new Set([BOT_ID]))), [], "a prompt of another's");
});

test("what is gone when the menu answers offers nothing", () => {
  const { talk, answer, line, word } = worked();
  const gone: Spot[] = [
    { thread: keyOf(word), is: "message", key: "none" },
    { ...answer, key: "none" },
    { ...line, key: "none" },
    { ...line, thread: "none" },
  ];
  for (const spot of gone) assert.equal(actsOf(talk.state, CHANNEL_ID, spot, MINE), undefined);
  assert.equal(actsOf(talk.state, hexOf(9, 32), line, MINE), undefined, "another channel");
});

/** A session of the person's with a notice of the bot and a request of it, in the thread. */
function asked() {
  const talk = talked();
  const thread = keyOf(talk.prompt);
  const where = { re: talk.prompt, thread: talk.prompt };
  const notice = talk.put(1, BOT, { say: "notice", markdown: "Stopped. See `a`." }, where);
  const request = talk.put(9, BOT, { title: "Allow?", request: {} }, where);
  const spot = (is: "notice" | "request", ref: Ref): Spot => ({ thread, is, key: keyOf(ref) });
  return { talk, thread, notice: spot("notice", notice), request: spot("request", request) };
}

test("a bot's notice offers Copy of its whole text, with a selection too, and the deletion", () => {
  const { talk, notice } = asked();
  const of = acts(talk, notice);
  assert.deepEqual(labels(of, true), ["Copy", "-", "Delete…"]);
  assert.deepEqual(ids(of, true), ["message", "delete"]);
  assert.equal(of.copy?.text, "Stopped. See `a`.");
  assert.deepEqual(labels(acts(talk, notice, new Set())), ["Copy"], "no device list yet");
});

test("a request offers the exchange's deletion alone, and nothing for another's", () => {
  const { talk, request } = asked();
  assert.deepEqual(labels(acts(talk, request), true), ["Delete…"]);
  assert.deepEqual(acts(talk, request).offer?.ask.subject, "thread", "the opening prompt's");
  assert.deepEqual(labels(acts(talk, request, new Set([BOT_ID]))), []);
});

test("a notice or a request that is gone, or a thread that is, offers nothing", () => {
  const { talk, notice, request } = asked();
  for (const spot of [
    { ...notice, key: "none" },
    { ...request, key: "none" },
    { ...request, thread: "none" },
  ])
    assert.equal(actsOf(talk.state, CHANNEL_ID, spot, MINE), undefined);
});
