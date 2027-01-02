/**
 * Which messages share a head (the joining of messages, and a system event).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import { isBot } from "../../../app/pages/shared/reading/naming.ts";
import { setOwn } from "../../../app/pages/shared/reading/reading.ts";
import { showsSummary, type Thread } from "../../../app/pages/shared/reading/thread.ts";
import {
  channelJoins,
  isSystemEvent,
  joined,
  joins,
  opensThread,
} from "../../../app/pages/shared/rows/grouping.ts";
import { hexOf } from "../reading/fixtures.ts";
import { ALICE, BOB, BOT, keyOf, Session, START } from "./session.ts";

const alice = hexOf(ALICE, 32);
const bob = hexOf(BOB, 32);
const never = () => false;

/** A time on the machine's own calendar, which the rule reads. */
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 0, day, hour, minute).getTime();

test("a message joins the one above of the same author and day", () => {
  const above = { author: alice, time: at(10, 12) };
  assert.ok(joins(above, { author: alice, time: at(10, 12, 1) }));
  assert.ok(!joins(above, { author: bob, time: at(10, 12, 1) }), "another author");
  assert.ok(!joins(above, { author: alice, time: at(12, 12) }), "another day");
  assert.ok(!joins(undefined, above), "something else is drawn above, or nothing");
});

test("the day is the calendar's: a minute across midnight breaks, a whole day within it does not", () => {
  const head = (time: number) => ({ author: alice, time });
  assert.ok(!joins(head(at(10, 23, 59)), head(at(11, 0, 0))));
  assert.ok(joins(head(at(10, 0, 0)), head(at(10, 23, 59))));
  // The same day of the month, a month and a year later.
  assert.ok(!joins(head(START), head(new Date(START).setMonth(new Date(START).getMonth() + 1))));
  assert.ok(!joins(head(START), head(new Date(START).setFullYear(2030))));
  assert.ok(
    joins(head(9e15), head(9e15)),
    "a time past the calendar is on its last day, as the separators read it",
  );
});

test("the conversation joins what nothing separates, and a summary under the first stands between", () => {
  const s = new Session();
  s.typed("one");
  s.typed("two");
  s.typed("three", BOB);
  const messages = s.messages;
  assert.equal(messages.length, 3);
  const second = messages[1]?.position as number;
  assert.deepEqual([...joined(messages, never, never)], [second]);
  assert.deepEqual([...joined(messages, (m) => m.position === messages[0]?.position, never)], []);
});

test("a tinted block joins nothing and nothing joins it", () => {
  const s = new Session();
  s.typed("one");
  s.typed("two");
  s.typed("three");
  const messages = s.messages;
  const second = messages[1]?.position as number;
  assert.deepEqual([...joined(messages, never, (m) => m.position === second)], []);
  assert.deepEqual([...joined(messages, never, never)], [second, messages[2]?.position as number]);
});

test("in the channel a summary or a word's answer stands between, a plain message does not", () => {
  const s = new Session();
  // Position 1 is the session's prompt, whose summary stands under it.
  const first = s.put("text", ALICE, { markdown: "a" });
  const second = s.put("text", ALICE, { markdown: "b" });
  assert.deepEqual([...channelJoins(s.channel, undefined)], [second[1]]);
  assert.ok(!channelJoins(s.channel, undefined).has(first[1]), "the summary stands above it");
  // A prompt answered as a word has its rows under it.
  const word = s.word();
  const after = s.put("text", ALICE, { markdown: "c" });
  const joins = channelJoins(s.channel, undefined);
  const answered = s.channel.threads.get(keyOf(word)) as Thread;
  assert.ok(!showsSummary(answered, answered.root as Message), "a word, no summary");
  assert.ok(joins.has(word[1]), "the prompt joins the text above");
  assert.ok(!joins.has(after[1]), "what stands under the prompt separates the next");
});

test("the open thread's message neither joins nor is joined; a word's thread never opens", () => {
  const s = new Session();
  s.put("text", ALICE, { markdown: "a" });
  const second = s.put("text", ALICE, { markdown: "b" });
  const third = s.put("text", ALICE, { markdown: "c" });
  assert.deepEqual([...channelJoins(s.channel, keyOf(second))], []);
  assert.deepEqual([...channelJoins(s.channel, undefined)], [second[1], third[1]]);
  const [root] = s.channel.messages;
  assert.ok(root);
  assert.ok(opensThread(root, s.channel, keyOf(s.prompt)));
  assert.ok(!opensThread(root, s.channel, keyOf(second)), "another thread's key");
  assert.ok(!opensThread(root, s.channel, undefined));
  const word = s.word();
  const message = s.channel.messages.find((m) => m.key === keyOf(word));
  assert.ok(message);
  assert.ok(!opensThread(message, s.channel, keyOf(word)));
});

test("a bot's notice is a system event, by its profile or the device log; another sender's is not (#106, #177)", () => {
  const s = new Session();
  s.typed("one");
  s.say("notice", "Stopped.");
  s.text("plain");
  const [, notice, plain] = s.messages;
  assert.ok(notice && plain);
  const bot = hexOf(BOT, 32);
  assert.ok(!isBot(bot, s.state), "no profile and no device log entry");
  assert.ok(!isSystemEvent(notice, s.state));
  assert.ok(isSystemEvent(notice, setOwn(s.state, new Set(), new Set([bot]))));
  assert.ok(!isSystemEvent(notice, setOwn(s.state, new Set(), new Set([alice]))));
  s.publishProfile();
  assert.ok(isSystemEvent(notice, s.state));
  assert.ok(!isSystemEvent(plain, s.state), "an ordinary text of a bot");
});
