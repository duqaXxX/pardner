/**
 * The bot's guess at the next prompt, drawn in the empty field of the owner's session thread (composer design 8, step E1 design 3.2):
 * the guess, and what the reading does with it (the reading's
 * own rules are its parity scenarios), and what a guess that is a bot's text must never do.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isSendable } from "../../../desktop/composer-rules.ts";
import { STACK_NOTICE, stackRefused } from "../../../desktop/pages/composer/model/notice.ts";
import type { Row } from "../../../desktop/pages/composer/model/rows.ts";
import { plan } from "../../../desktop/pages/composer/model/send.ts";
import { suggestion } from "../../../desktop/pages/composer/model/suggestion.ts";
import { STACK_LIMIT } from "../../../desktop/pages/shared/markdown/marks.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  ALICE,
  BOBS,
  CHANNEL_PLACE,
  context,
  conversation,
  draft,
  id,
  MINE,
  MINI,
  PEOPLE,
  REMOVED,
  threadPlace,
} from "./rig.ts";
import { hinted, put, where } from "./world.ts";

const guess = (
  text: unknown = "run the tests",
  place = threadPlace(MINE),
  typed = "",
  rows: Row[] = [],
) => suggestion(where(hinted(conversation(), text), place), typed, rows)?.text;
const row = (status: Row["status"], to?: string): Row => ({
  id: "r",
  text: "x",
  files: [],
  status,
  ...(to && { to }),
});

test("the guess stands in the empty field of the owner's session thread", () => {
  assert.equal(guess(), "run the tests");
  const made = suggestion(where(hinted(conversation()), threadPlace(MINE)), "", []);
  assert.deepEqual(made, { text: "run the tests", shown: "run the tests" });
});

test("a typed character replaces the guess and emptying the field brings it back", () => {
  assert.equal(guess("run the tests", threadPlace(MINE), "r"), undefined);
  assert.equal(guess("run the tests", threadPlace(MINE), ""), "run the tests");
});

test("a Character past the mark limit is neither shown nor taken, one at the limit is", () => {
  const tower = `e${"\u0301".repeat(100_000)}`;
  const start = Date.now();
  assert.equal(guess(tower), undefined);
  assert.ok(Date.now() - start < 15_000, "the walk is linear in the marks");
  assert.equal(STACK_LIMIT, 30);
  const atTheLimit = `e${"\u0301".repeat(STACK_LIMIT)}`;
  assert.equal(guess(atTheLimit), atTheLimit);
  assert.equal(guess(`e${"\u0301".repeat(STACK_LIMIT + 1)}`), undefined);
});

test("another member's app never shows the guess, nor a removed bot's thread, nor the channel's composer", () => {
  assert.equal(
    guess("x", threadPlace(BOBS)),
    undefined,
    "the thread's bot is not one of this person's",
  );
  assert.equal(guess("x", threadPlace(REMOVED)), undefined, "a removed bot's thread takes no text");
  assert.equal(guess("x", threadPlace(PEOPLE)), undefined);
  assert.equal(guess("x", CHANNEL_PLACE), undefined, "the channel's composer has none");
});

test("nothing is shown before the device list or the thread's root is read", () => {
  assert.equal(
    suggestion(where(hinted(conversation()), threadPlace(MINE), null), "", []),
    undefined,
  );
});

test("a prompt of this device that the relay did not echo takes the guess away, a failed or plain one does not", () => {
  const place = threadPlace(MINE);
  const of = (rows: Row[]) => guess("run the tests", place, "", rows);
  assert.equal(of([row({ is: "sending" }, id(MINI))]), undefined, "calling or waiting");
  assert.equal(of([row({ is: "sent" }, id(MINI))]), undefined, "sent and not read back");
  assert.equal(of([row({ is: "not-sent", line: "x" }, id(MINI))]), "run the tests");
  assert.equal(of([row({ is: "not-delivered" }, id(MINI))]), "run the tests");
  assert.equal(of([row({ is: "sending" })]), "run the tests", "a text to people is no prompt");
  assert.equal(of([]), "run the tests");
});

test("a later message in the thread takes the guess away", () => {
  const later = put(hinted(conversation()), {
    kind: 2,
    sender: ALICE,
    thread: [ALICE, 1],
    to: MINI,
    text: { thread: MINE, text: "never mind" },
  });
  assert.equal(suggestion(where(later, threadPlace(MINE)), "", []), undefined);
});

test("a guess that begins with / or ! goes as a daemon word or a shell command: a prompt to the thread's bot", () => {
  for (const hint of ["/status", "!ls -la"]) {
    const text = guess(hint);
    assert.equal(text, hint);
    const made = plan(context(threadPlace(MINE)), draft(text ?? ""));
    assert.equal(made.is, "send", hint);
    assert.ok(made.is === "send");
    assert.equal(made.kind, 2);
    assert.equal(made.message.text, hint);
    assert.equal(made.message.is === "prompt" && made.message.bot, id(MINI));
    assert.equal(isSendable({ ...made.message, files: [] }), true);
  }
});

test("a guess that is no text is no guess", () => {
  for (const bad of [1, null, { a: 1 }, ["x"]]) assert.equal(guess(bad), undefined);
});

test("a hostile guess stays a text: markup is text and a stack of marks hides the whole guess", () => {
  const markup = `<img src=x onerror="alert(1)"><script>x</script>&amp; [a](javascript:x)`;
  const made = suggestion(where(hinted(conversation(), markup), threadPlace(MINE)), "", []);
  assert.equal(made?.text, markup, "what Tab puts in the field is the bot's text, untouched");
  assert.equal(made?.shown, markup, "and what is drawn is the same characters as a text node");
  assert.equal(
    guess(`e${"\u0301".repeat(STACK_LIMIT + 1)}<b>x</b>`),
    undefined,
    "a stack of marks hides the whole guess",
  );
});

test("a guess that holds a hidden code point is not offered: what Tab would put in the field is what is drawn", () => {
  for (const hidden of [
    "run \u202Etset\u2069 \u2066x",
    "run the tests\u{E0049}\u{E0067}",
    "run\u{E0041}tests",
    "a\u200Bb",
    "a\u2060b",
    "a\uFEFFb",
    "a\u0000b",
    "a\rb",
  ])
    assert.equal(guess(hidden), undefined, JSON.stringify(hidden));
});

test("a guess with an emoji, a script's joiner, a blank or a right to left text is offered as it is", () => {
  for (const text of [
    "ship \u{1F468}\u200D\u{1F469} \u2764\uFE0F",
    "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645",
    "run\u00A0the\u3000tests\ttwice\nthen stop",
    "\u05E9\u05DC\u05D5\u05DD \u0645\u0631\u062D\u0628\u0627",
  ]) {
    const made = suggestion(where(hinted(conversation(), text), threadPlace(MINE)), "", []);
    assert.equal(made?.text, text, JSON.stringify(text));
    assert.equal(made?.shown, text, JSON.stringify(text));
  }
});

test("no model file of the composer reaches a markup path", () => {
  const dir = join(import.meta.dirname, "../../../desktop/pages/composer/model");
  const forbidden =
    /innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML|insertHTML|DOMParser|createContextualFragment/;
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const source = readFileSync(join(dir, name), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    assert.doesNotMatch(source, forbidden, name);
  }
});

test("the notice of a text refused whole for a stack of marks, with the limit in its words", () => {
  assert.equal(
    STACK_NOTICE,
    "That text was not added: one of its characters carries more than 30 combining marks.",
  );
  assert.equal(stackRefused("plain text"), undefined);
  assert.equal(
    stackRefused(`e${"\u0301".repeat(STACK_LIMIT)}`),
    undefined,
    "at the limit it goes in",
  );
  assert.equal(stackRefused(`ok e${"\u0301".repeat(STACK_LIMIT + 1)}`), STACK_NOTICE);
  assert.equal(stackRefused(""), undefined);
});

void hexOf;
