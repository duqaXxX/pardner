/**
 * What the conversation's column reads of the model (`conversation/model.ts`, `shared/presence.ts`): the words a summary speaks,
 * the notes of a prompt and what a block reads of its senders; and
 * the offline line of `shared/rows/sender.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  promptQueued,
  sameSenders,
  sendersOf,
  spokenSummary,
} from "../../../app/pages/conversation/model.ts";
import { botLight, type Presence, runsAway } from "../../../app/pages/shared/presence.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import { botName } from "../../../app/pages/shared/reading/naming.ts";
import {
  setBotAvatars,
  setBotCards,
  setBotLabels,
  setBotNames,
  setOwn,
  takeNames,
} from "../../../app/pages/shared/reading/reading.ts";
import { offlineBot } from "../../../app/pages/shared/rows/sender.ts";
import { filled, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { ALICE_ID, BOT_ID, Talk } from "./data.ts";

const LIGHTS = ["reconnecting", "unreached", "ended", "other-key"] as const;
const away: Presence = { light: "connected", present: [] };

/** The offline line's bot for the prompt `ref` of the thread `root`. */
const line = (
  talk: Talk,
  ref: Ref,
  { root = ref, presence = away, active = new Set([BOT_ID]) } = {},
) => {
  const thread = talk.channel.threads.get(keyOf(root));
  return offlineBot(talk.message(ref), thread, { ...presence, activeBots: active }, talk.state);
};

test("a bot's light is unknown unless the link is connected and the set has arrived", () => {
  assert.equal(botLight(BOT_ID, { light: "connected", present: [BOT_ID] }), "online");
  assert.equal(botLight(BOT_ID, away), "offline");
  assert.equal(botLight(BOT_ID, { light: "connected", present: null }), "unknown");
  assert.equal(botLight(BOT_ID, { light: "connected", present: undefined }), "unknown");
  for (const light of LIGHTS) {
    assert.equal(botLight(BOT_ID, { light, present: [BOT_ID] }), "unknown", light);
    assert.equal(botLight(BOT_ID, { light, present: [] }), "unknown", light);
  }
});

test("a prompt the bot has not taken says its bot is offline while its light is offline", () => {
  const talk = new Talk();
  const prompt = talk.prompted();
  assert.equal(line(talk, prompt), botName(BOT_ID, talk.state));
});

test("the offline line names a bot known only by its pairing label in quotes", () => {
  const talk = new Talk();
  const prompt = talk.prompted();
  const thread = talk.channel.threads.get(keyOf(prompt));
  const reading = setBotLabels(talk.state, new Map([[BOT_ID, "studio"]]));
  const seen = { ...away, activeBots: new Set([BOT_ID]) };
  assert.equal(offlineBot(talk.message(prompt), thread, seen, reading), "\u201cstudio\u201d");
});

test("nothing is drawn while the light is online or unknown", () => {
  const talk = new Talk();
  const prompt = talk.prompted();
  assert.equal(
    line(talk, prompt, { presence: { light: "connected", present: [BOT_ID] } }),
    undefined,
  );
  for (const light of LIGHTS)
    assert.equal(line(talk, prompt, { presence: { light, present: [] } }), undefined, light);
  assert.equal(line(talk, prompt, { presence: { light: "connected", present: null } }), undefined);
});

test("the line goes when the bot starts or answers", () => {
  const talk = new Talk();
  const prompt = talk.prompted();
  assert.notEqual(line(talk, prompt), undefined);
  talk.put("started", BOT, {}, { re: prompt });
  assert.equal(line(talk, prompt), undefined, "started");
});

test("a word's line goes with the bot's start, not with a text of the bot after it", () => {
  const talk = new Talk();
  talk.answer();
  const word = talk.typed("@bot /model opus");
  const of = () => {
    const message = talk.messages.find((m) => m.key === keyOf(word)) as Message;
    return offlineBot(message, talk.thread, { ...away, activeBots: new Set([BOT_ID]) }, talk.state);
  };
  assert.notEqual(of(), undefined, "no sign of the bot yet");
  talk.say("tell", "Model set to opus.");
  assert.notEqual(of(), undefined, "no start names it yet");
  talk.put("started", BOT, {}, { re: word });
  assert.equal(of(), undefined, "started");
});

test("a bot that is not among the person's active bots draws nothing", () => {
  const talk = new Talk();
  const prompt = talk.prompted();
  assert.equal(line(talk, prompt, { active: new Set() }), undefined);
  assert.equal(line(talk, prompt, { active: new Set([hexOf(9, 32)]) }), undefined);
});

test("a message that is no prompt, or has no thread, draws nothing", () => {
  const talk = new Talk();
  const text = talk.said("hi", BOT);
  const message = talk.message(text);
  const presence = { ...away, activeBots: new Set([BOT_ID]) };
  assert.equal(offlineBot(message, undefined, presence, talk.state), undefined);
  assert.equal(offlineBot(message, talk.threadAt(text), presence, talk.state), undefined);
});

test("a prompt behind one that still runs is queued, the one that runs is not", () => {
  const talk = new Talk();
  const later = talk.typed("and then");
  assert.equal(promptQueued(talk.message(later), talk.thread), true);
  assert.equal(promptQueued(talk.message(talk.prompt), talk.thread), false);
  assert.equal(promptQueued(talk.message(later), undefined), false);
});

// MARK: what a summary speaks

const TITLE = { slot: "title", senderKind: "bot" } as const;

const spoken = (talk: Talk) => {
  const senders = sendersOf(talk.message(talk.prompt), talk.thread, talk.state);
  return spokenSummary(talk.thread, senders.session?.name);
};

test("the summary speaks the session's title first", () => {
  const talk = new Talk();
  talk.answer();
  const before = spoken(talk);
  talk.put("title", BOT, { title: "Fix the turn-end message" }, { inThread: true, field: TITLE });
  assert.equal(spoken(talk), `Fix the turn-end message, ${before}`);
});

test("the summary speaks the title as the row draws it", () => {
  const talk = new Talk();
  const marks = "\u{0301}";
  talk.put(
    "title",
    BOT,
    { title: `Fix e${marks.repeat(31)} \u{202E}` },
    { inThread: true, field: TITLE },
  );
  const written = `e${marks.repeat(30)}[U+0301]`;
  assert.ok(spoken(talk).startsWith(`Fix ${written} [U+202E], `), spoken(talk));
});

test("with no title the summary speaks the bot first, then the replies, the last reply and the state", () => {
  const talk = new Talk();
  talk.answer();
  talk.publishProfile();
  assert.match(spoken(talk), /^alpha, 1 reply, Last reply \d\d:\d\d( [AP]M)?$/);
  talk.typed("more");
  const turn = talk.put("started", BOT, {}, { re: [ALICE, talk.position - 1], inThread: true });
  assert.match(spoken(talk), /^alpha, 2 replies, Last reply [^,]+, Running$/);
  talk.put(
    "request",
    BOT,
    { at: 0, title: "Allow?", request: { type: "permission" } },
    { re: turn, inThread: true },
  );
  assert.match(spoken(talk), /, Waiting for you$/);
});

test("a thread between people speaks no bot and no state", () => {
  const talk = new Talk();
  const root = talk.said("lunch?");
  talk.put("text", ALICE, { markdown: "yes" }, { thread: root });
  const thread = talk.threadAt(root);
  assert.equal(sendersOf(talk.message(root), thread, talk.state).session, undefined);
  assert.match(spokenSummary(thread, undefined), /^1 reply, Last reply [^,]+$/);
});

// MARK: what a block reads of its senders

test("the same reading gives the same senders, a new name, picture or kind does not", () => {
  const talk = new Talk();
  const prompt = talk.prompted();
  const of = (state = talk.state) => sendersOf(talk.message(prompt), talk.threadAt(prompt), state);
  const before = of();
  assert.ok(sameSenders(before, of()));
  assert.equal(before.by.get(keyOf(prompt))?.mention, `@${botName(BOT_ID, talk.state)}`);
  const named = takeNames(talk.state, {
    names: [{ row: "person", target: filled(8, 32), name: "Alice", icon: null }],
  });
  assert.ok(sameSenders(before, of(named)), "no app of the person's is known yet");
  const own = setOwn(named, new Set([ALICE_ID]), new Set([BOT_ID]));
  assert.ok(!sameSenders(before, of(own)), "the person's name");
  const renamed = setBotNames(talk.state, new Map([[BOT_ID, "mini"]]));
  assert.ok(!sameSenders(before, of(renamed)), "the mention and the summary's bot");
  const drawn = setBotAvatars(talk.state, new Map([[BOT_ID, filled(1, 4)]]));
  assert.ok(!sameSenders(before, of(drawn)), "the bot's picture");
  const described = setBotCards(talk.state, new Map([[BOT_ID, { description: "Writes docs." }]]));
  assert.ok(!sameSenders(before, of(described)), "the bot's description");
});

test("the senders of what stands under a typed word are read too, and only there", () => {
  const talk = new Talk();
  const word = talk.word();
  talk.put("text", BOT, { markdown: "Commands." }, { thread: word });
  const under = sendersOf(talk.message(word), talk.threadAt(word), talk.state);
  assert.equal(under.by.size, 2);
  assert.equal(under.session, undefined, "a word has no summary");
  const session = sendersOf(talk.message(talk.prompt), talk.thread, talk.state);
  assert.deepEqual([...session.by.keys()], [keyOf(talk.prompt)]);
  assert.equal(session.session?.bot, true);
});

// MARK: a session whose bot is offline

test("a session runs away from its bot while it runs and its bot, one of the active ones, reads offline", () => {
  const talk = new Talk();
  const of = (presence: Presence, active: readonly string[] = [BOT_ID]) =>
    runsAway(talk.thread, { ...presence, activeBots: new Set(active) });
  assert.equal(of(away), true);
  assert.equal(of({ light: "connected", present: [BOT_ID] }), false, "online");
  assert.equal(of({ light: "connected", present: null }), false, "no set");
  for (const light of LIGHTS) assert.equal(of({ light, present: [] }), false, light);
  assert.equal(of(away, []), false, "not an active bot");
  talk.answer();
  assert.equal(of(away), false, "a session at rest");
});

test("a session that waits for the owner is not drawn offline", () => {
  const talk = new Talk();
  talk.put(
    "request",
    BOT,
    { at: 0, title: "Allow?", request: {} },
    { re: talk.turn, inThread: true },
  );
  assert.equal(runsAway(talk.thread, { ...away, activeBots: new Set([BOT_ID]) }), false);
});

test("the summary speaks Bot offline in place of the state word", () => {
  const talk = new Talk();
  const senders = sendersOf(talk.message(talk.prompt), talk.thread, talk.state);
  const plain = spokenSummary(talk.thread, senders.session?.name);
  assert.match(plain, /, Running$/);
  assert.equal(
    spokenSummary(talk.thread, senders.session?.name, true),
    plain.replace(/Running$/, "Bot offline"),
  );
});
