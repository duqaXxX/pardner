/**
 * The question before a restart (design of 2026-12-22, #632, section 2) as `/pardner restart`
 * asks it: the card, its options, what each answer does and when the card goes. The core runs over
 * the memory chat, the plain agent and a host that signals nothing (`FakeUpdatesHost`).
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { repair } from "../../../src/core/flows/repair.ts";
import { StateStore } from "../../../src/core/state.ts";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { call, hold, PlainAgent, say } from "../../support/plain-agent.ts";
import { STATE_MODULES } from "../../support/state-modules.ts";
import { FakeUpdatesHost } from "../../support/updates.ts";
import { MessagesWorld, type WorldOptions } from "./messages-world.ts";

const { fill } = texts;

async function updating(t: TestContext, options: WorldOptions = {}) {
  const host = new FakeUpdatesHost();
  const world = await MessagesWorld.make(t, { host, ...options });
  return { world, host };
}

/** A thread whose turn has begun and waits in the agent until the world closes. */
async function working(world: MessagesWorld, prompt = "hello") {
  const ref = await world.opened("one");
  (world.agent as PlainAgent).next(say("on it"), hold());
  await world.says(prompt, ref.thread);
  await world.settle();
  return ref;
}

/** A second channel, on a folder of its own, with a thread at work. */
async function workingElsewhere(world: MessagesWorld) {
  const other = world.chat.openChannel("other");
  const folder = join(world.folder, "other");
  mkdirSync(folder);
  world.state.bind(other, folder);
  (world.agent as PlainAgent).next(say("on it"), hold());
  await world.chat.as(OWNER).says(other, "busy elsewhere");
  await world.settle();
}

/** The cards that can still be answered. */
function cards(world: MessagesWorld) {
  return world.chat
    .requests()
    .filter((open) => open.title === texts.RESTART_CARD && open.request.type === "question");
}

function theCard(world: MessagesWorld) {
  const [card, ...more] = cards(world);
  assert.ok(card !== undefined, "a card is open");
  assert.equal(more.length, 0, "one card at a time");
  assert.ok(card.request.type === "question");
  const [question] = card.request.questions;
  assert.ok(question !== undefined);
  return { ...card, question, lines: question.text.split("\n") };
}

/** The owner types `/pardner restart` and the card comes up. */
async function asked(world: MessagesWorld) {
  const word = await world.says("/pardner restart");
  await world.settle();
  return { word, card: theCard(world) };
}

async function pick(world: MessagesWorld, card: ReturnType<typeof theCard>, label: string | null) {
  await world.chat.as(OWNER).answers(card.requestId, {
    type: "question",
    answers: label === null ? null : { [card.question.text]: label },
    notes: {},
  });
  await world.settle();
}

/** What the daemon asked of the host that would restart it. */
function restarts(host: FakeUpdatesHost) {
  return host.calls.filter((made) => made === "restart" || made === "restartNow");
}

test("with no work at all, `/pardner restart` asks nothing and restarts", async (t) => {
  const { world, host } = await updating(t);
  await world.opened("one");
  await world.says("/pardner restart");
  await world.settle();
  assert.equal(cards(world).length, 0);
  assert.equal(world.inChannel().at(-1), texts.UPDATE_RESTART);
  assert.deepEqual(restarts(host), ["restart"]);
});

test("with work running, `/pardner restart` asks in the message's thread and restarts nothing", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const { word, card } = await asked(world);
  assert.deepEqual(card.ref, word.ref);
  assert.deepEqual(card.lines, [
    fill(texts.RESTART_CARD_ROW, { title: "one", hold: texts.RESTART_HOLD_TURN }),
    texts.RESTART_CARD_WARNING,
  ]);
  assert.equal(card.question.multiSelect, false);
  assert.deepEqual(
    card.question.options.map((option) => [option.label, option.description]),
    [
      ["Restart now", "Cuts the work and resumes it after the restart"],
      ["Wait", "Restarts once the work has finished"],
      ["Cancel", "Does not restart"],
    ],
  );
  assert.deepEqual(restarts(host), []);
  assert.ok(!world.inChannel().includes(texts.UPDATE_RESTART));
});

test("the card's words are the design's", () => {
  assert.equal(texts.RESTART_CARD, "Restart now?");
  assert.equal(
    texts.RESTART_CARD_WARNING,
    "A command cut in the middle may run twice. Restart now cuts what runs when you press it.",
  );
  assert.equal(texts.notSentWords(2), "2 messages not sent yet will have to be sent again.");
  assert.equal(texts.notSentWords(0), null);
});

test("a row names the call that runs", async (t) => {
  const { world } = await updating(t);
  const ref = await world.opened("one");
  const runs = new AsyncEvent();
  (world.agent as PlainAgent).next(
    call("run", { line: "npm test" }, { permission: true, asksAfter: runs.wait() }),
  );
  await world.says("run the tests", ref.thread);
  await world.settle();
  try {
    const { card } = await asked(world);
    assert.equal(card.lines[0], "• one: a turn is running");
    assert.match(card.lines[1] ?? "", /^ {2}\S.*npm test/);
    assert.equal(card.lines[2], texts.RESTART_CARD_WARNING);
  } finally {
    // The call is let go, or the sessions of a failed test could not close.
    runs.set();
  }
});

test("`Restart now` cuts: it says so, records the line and asks the stop that cuts", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const { card } = await asked(world);
  await pick(world, card, "Restart now");
  assert.equal(world.inChannel().at(-1), "Restarting pardner now.");
  assert.deepEqual(restarts(host), ["restartNow"]);
  const line = world.chat.messages(world.channel).find((m) => m.text === texts.RESTART_NOW_LINE);
  assert.deepEqual(world.state.restartNotice, {
    channel: world.channel,
    message: line?.id,
    version: null,
  });
  assert.equal(cards(world).length, 0, "the card keeps the answer and takes no other");
  assert.ok(world.shown(card.ref).some((text) => text.includes("Restart now")));
});

test("`Wait` restarts as today, once the work has finished", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const { card } = await asked(world);
  await pick(world, card, "Wait");
  assert.equal(world.inChannel().at(-1), texts.UPDATE_RESTART);
  assert.deepEqual(restarts(host), ["restart"]);
  assert.ok(world.state.restartNotice !== null);
});

for (const [said, label] of [
  ["`Cancel`", "Cancel"],
  ["`Skip`", null],
  ["typed words", "restart it tomorrow"],
] as const) {
  test(`${said} on the card restarts nothing, and the word can be typed again`, async (t) => {
    const { world, host } = await updating(t);
    await working(world);
    const { card } = await asked(world);
    const before = world.inChannel().length;
    await pick(world, card, label);
    assert.deepEqual(restarts(host), []);
    assert.equal(world.inChannel().length, before);
    assert.equal(world.state.restartNotice, null);
    assert.equal(cards(world).length, 0);
    const again = await asked(world);
    await pick(world, again.card, "Wait");
    assert.deepEqual(restarts(host), ["restart"]);
  });
}

test("a card skipped before its post has returned leaves no record", async (t) => {
  const posted = new AsyncEvent();
  const { world } = await updating(t, { gates: { ask: posted } });
  await working(world);
  const word = world.says("/pardner restart");
  await world.settle();
  await pick(world, theCard(world), null);
  posted.set();
  await word;
  await world.settle();
  assert.equal(cards(world).length, 0);
  assert.equal(world.state.restartCard, null);
});

test("a skipped card the chat would not remove stays recorded for the next start", async (t) => {
  const { world } = await updating(t);
  await working(world);
  const { card } = await asked(world);
  world.chat.refuse("withdraw", card.message);
  await pick(world, card, null);
  assert.equal(world.state.restartCard?.message, card.message);
});

test("`/pardner restart` typed again replaces the card still open", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const first = await asked(world);
  const second = await asked(world);
  assert.notEqual(second.card.requestId, first.card.requestId);
  assert.deepEqual(second.card.ref, second.word.ref);
  assert.deepEqual(world.shown(first.word.ref), ["/pardner restart"], "the first card is gone");
  await pick(world, second.card, "Restart now");
  assert.deepEqual(restarts(host), ["restartNow"]);
});

test("a second card asked while the first is still being posted removes the first", async (t) => {
  const posted = new AsyncEvent();
  const { world } = await updating(t, { gates: { ask: posted } });
  await working(world);
  const first = world.says("/pardner restart");
  await world.settle();
  const second = world.says("/pardner restart");
  await world.settle();
  posted.set();
  const [one, two] = await Promise.all([first, second]);
  await world.settle();
  assert.deepEqual(theCard(world).ref, two.ref);
  assert.deepEqual(world.shown(one.ref), ["/pardner restart"]);
});

test("during a wait the card offers `Restart now` and `Keep waiting`", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const cut = new AbortController();
  const drain = world.sessions.drain(cut.signal);
  await world.settle();
  const { card } = await asked(world);
  assert.deepEqual(
    card.question.options.map((option) => [option.label, option.description]),
    [
      ["Restart now", "Cuts the work and resumes it after the restart"],
      ["Keep waiting", "Restarts once the work has finished"],
    ],
  );
  await pick(world, card, "Keep waiting");
  assert.deepEqual(restarts(host), []);
  const again = await asked(world);
  await pick(world, again.card, "Restart now");
  assert.deepEqual(restarts(host), ["restartNow"]);
  assert.ok(!world.inChannel().includes(texts.RESTART_NOW_LINE), "the stop is under way already");
  cut.abort();
  await drain;
});

test("in a channel the other channels' threads are counted and not named", async (t) => {
  const { world } = await updating(t);
  await working(world);
  await workingElsewhere(world);
  const { card } = await asked(world);
  assert.deepEqual(card.lines, [
    fill(texts.RESTART_CARD_ROW, { title: "one", hold: texts.RESTART_HOLD_TURN }),
    fill(texts.RESTART_WAITS_ELSEWHERE, { count: 1 }),
    texts.RESTART_CARD_WARNING,
  ]);
});

test("with work in other channels alone the card only counts it", async (t) => {
  const { world } = await updating(t);
  await workingElsewhere(world);
  const { card } = await asked(world);
  assert.deepEqual(card.lines, [
    fill(texts.RESTART_WAITS_ELSEWHERE, { count: 1 }),
    texts.RESTART_CARD_WARNING,
  ]);
});

test("the card says how many messages in a queue will have to be sent again", async (t) => {
  const { world } = await updating(t);
  const ref = await working(world);
  await world.says("and then this", ref.thread);
  await world.settle();
  const one = await asked(world);
  assert.equal(one.card.lines.at(-1), "1 message not sent yet will have to be sent again.");
  await world.says("and this", ref.thread);
  await world.settle();
  const two = await asked(world);
  assert.equal(two.card.lines.at(-1), "2 messages not sent yet will have to be sent again.");
});

test("an install under way, another process's update and a daemon no service runs ask nothing", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  host.updating = true;
  await world.says("/pardner restart");
  assert.equal(world.inChannel().at(-1), texts.UPDATE_ELSEWHERE);
  host.updating = false;
  host.service = false;
  await world.says("/pardner restart");
  await world.settle();
  assert.equal(cards(world).length, 0);
  assert.deepEqual(restarts(host), []);
});

for (const label of ["Restart now", "Wait"] as const) {
  test(`\`${label}\` answered while another process updates restarts nothing and says so`, async (t) => {
    const { world, host } = await updating(t);
    await working(world);
    const { card } = await asked(world);
    host.updating = true;
    await pick(world, card, label);
    assert.equal(world.inChannel().at(-1), texts.UPDATE_ELSEWHERE);
    assert.deepEqual(restarts(host), []);
  });
}

test("`Wait` answered once a stop has begun says pardner is restarting", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const { card } = await asked(world);
  const cut = new AbortController();
  const drain = world.sessions.drain(cut.signal);
  await world.settle();
  await pick(world, card, "Wait");
  assert.equal(world.inChannel().at(-1), texts.RESTARTING);
  assert.deepEqual(restarts(host), []);
  cut.abort();
  await drain;
});

test("a stop begun another way takes the card with it, and an answer then does nothing", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const { word, card } = await asked(world);
  await world.restartQuestion.withdraw();
  await world.settle();
  assert.equal(cards(world).length, 0);
  assert.deepEqual(world.shown(word.ref), ["/pardner restart"]);
  assert.deepEqual(restarts(host), []);
});

test("once closed no card is put: the word is answered that pardner is restarting", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  await world.restartQuestion.close();
  const cut = new AbortController();
  const drain = world.sessions.drain(cut.signal);
  await world.settle();
  await world.says("/pardner restart");
  await world.settle();
  assert.equal(cards(world).length, 0);
  assert.equal(world.inChannel().at(-1), texts.RESTARTING);
  assert.deepEqual(restarts(host), []);
  cut.abort();
  await drain;
});

test("the card counts a message sent to the agent whose turn has not begun", async (t) => {
  const { world } = await updating(t, { agent: new PlainAgent({ promptDuringTurn: true }) });
  const ref = await working(world);
  await world.says("and then this", ref.thread);
  await world.settle();
  const { card } = await asked(world);
  assert.equal(card.lines.at(-1), "1 message not sent yet will have to be sent again.");
});

// ---- the card against a stop that begins while it is put

/** Holds the titles the card reads until the returned event is set. */
function heldTitles(world: MessagesWorld): AsyncEvent {
  const gate = new AsyncEvent();
  const agent = world.agent as PlainAgent;
  const list = agent.listSessions.bind(agent);
  agent.listSessions = async (folder: string) => {
    await gate.wait();
    return list(folder);
  };
  return gate;
}

/** The stop the daemon makes at a `SIGTERM`: the open card goes, then the drain. */
function stop(world: MessagesWorld): () => Promise<void> {
  void world.restartQuestion.withdraw();
  const cut = new AbortController();
  const drain = world.sessions.drain(cut.signal);
  return async () => {
    cut.abort();
    await drain;
  };
}

const labels = (world: MessagesWorld) =>
  theCard(world).question.options.map((option) => option.label);

test("a stop that begins while the card is put leaves it with `Restart now` and `Keep waiting`", async (t) => {
  const { world } = await updating(t);
  await working(world);
  const gate = heldTitles(world);
  const word = world.says("/pardner restart");
  await world.settle();
  const end = stop(world);
  await world.settle();
  gate.set();
  await word;
  await world.settle();
  try {
    assert.deepEqual(labels(world), ["Restart now", "Keep waiting"]);
  } finally {
    await end();
  }
});

test("a restart asked by `Wait` while a second card is put leaves that one no `Cancel`", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const first = await asked(world);
  const gate = heldTitles(world);
  const word = world.says("/pardner restart");
  await world.settle();
  await pick(world, first.card, "Wait");
  assert.deepEqual(restarts(host), ["restart"]);
  // Asked of the daemon, and no drain yet.
  gate.set();
  await word;
  await world.settle();
  assert.deepEqual(labels(world), ["Restart now", "Keep waiting"]);
});

test("the chat does not stop before a card still being posted is taken away", async (t) => {
  const posted = new AsyncEvent();
  const { world } = await updating(t, { gates: { ask: posted } });
  await working(world);
  const word = world.says("/pardner restart");
  await world.settle();
  let closed = false;
  const closing = world.restartQuestion.close().then(() => {
    closed = true;
  });
  await world.settle();
  assert.equal(closed, false, "the card is still being posted");
  posted.set();
  await closing;
  assert.equal(cards(world).length, 0);
  world.stopping.abort(); // what follows: the chat has stopped
  await word;
});

// ---- a second word, or an answer, while a first word is still deciding

/** Holds the next look for another process's update until the returned event is set. */
function heldDeciding(host: FakeUpdatesHost): AsyncEvent {
  const gate = new AsyncEvent();
  const held = host.updateHeld.bind(host);
  let first = true;
  host.updateHeld = async () => {
    if (first) {
      first = false;
      await gate.wait();
    }
    return held();
  };
  return gate;
}

test("a second `/pardner restart` while the first only decides restarts, and is told nothing of a restart", async (t) => {
  const { world, host } = await updating(t);
  await world.opened("one");
  const gate = heldDeciding(host);
  const first = world.says("/pardner restart");
  await world.settle();
  await world.says("/pardner restart");
  await world.settle();
  assert.equal(world.inChannel().at(-1), texts.UPDATE_RESTART);
  assert.deepEqual(restarts(host), ["restart"]);
  gate.set();
  await first;
  await world.settle();
  assert.equal(world.inChannel().at(-1), texts.RESTARTING);
  assert.deepEqual(restarts(host), ["restart"], "asked once");
});

test("`Restart now` while another word only decides says so and records its line", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const { card } = await asked(world);
  const gate = heldDeciding(host);
  const word = world.says("/pardner restart");
  await world.settle();
  await pick(world, card, "Restart now");
  assert.equal(world.inChannel().at(-1), texts.RESTART_NOW_LINE);
  assert.ok(world.state.restartNotice !== null);
  assert.deepEqual(restarts(host), ["restartNow"]);
  gate.set();
  await word;
});

for (const [label, expected] of [
  ["Wait", [] as string[]],
  ["Restart now", ["restartNow"]],
] as const) {
  test(`\`${label}\` whose stop began while it was checked records no line of its own`, async (t) => {
    const { world, host } = await updating(t);
    await working(world);
    const { card } = await asked(world);
    const gate = heldDeciding(host);
    await pick(world, card, label);
    const end = stop(world);
    await world.settle();
    gate.set();
    await world.settle();
    try {
      assert.deepEqual(restarts(host), expected);
      assert.equal(world.state.restartNotice, null);
      assert.ok(!world.inChannel().includes(texts.RESTART_NOW_LINE));
      assert.ok(!world.inChannel().includes(texts.UPDATE_RESTART));
    } finally {
      await end();
    }
  });
}

// ---- the card a process that ended left open

/** The next start over the same record: what it repairs before it connects. */
async function nextStart(world: MessagesWorld): Promise<StateStore> {
  const state = new StateStore(join(world.folder, "state.json"), { modules: STATE_MODULES });
  await repair(world.provider, state);
  return state;
}

test("a card left open is withdrawn at the next start, in a thread with no entry", async (t) => {
  const { world } = await updating(t);
  await working(world);
  const { word, card } = await asked(world);
  assert.equal(world.state.thread(world.channel, word.ref.thread), null, "no session there");
  assert.deepEqual(world.state.restartCard, {
    channel: world.channel,
    thread: word.ref.thread,
    message: card.message,
  });
  const state = await nextStart(world);
  assert.deepEqual(world.shown(word.ref), ["/pardner restart"]);
  assert.equal(state.restartCard, null);
});

test("a card the chat would not withdraw at a start is kept for the next one", async (t) => {
  const { world } = await updating(t);
  await working(world);
  const { card } = await asked(world);
  world.chat.refuse("withdraw", card.message);
  const state = await nextStart(world);
  assert.equal(state.restartCard?.message, card.message);
});

test("an answered, a replaced and a withdrawn card leave nothing for the next start", async (t) => {
  const { world } = await updating(t);
  await working(world);
  const first = await asked(world);
  await pick(world, first.card, "Cancel");
  assert.equal(world.state.restartCard, null, "answered");
  await asked(world);
  const second = await asked(world);
  assert.partialDeepStrictEqual(world.state.restartCard, { message: second.card.message }); // the newer one
  await world.restartQuestion.withdraw();
  assert.equal(world.state.restartCard, null, "withdrawn");
  await asked(world);
  const third = await asked(world);
  await pick(world, third.card, "Restart now");
  assert.equal(world.state.restartCard, null, "the answer is on it");
});

test("a card whose answer the chat cannot keep is removed, and forgotten", async (t) => {
  const { world, host } = await updating(t);
  await working(world);
  const { word, card } = await asked(world);
  const real = world.provider.thread.bind(world.provider);
  t.mock.method(world.provider, "thread", (ref: Parameters<typeof real>[0]) => {
    const thread = real(ref);
    thread.keepAnswers = async () => {
      throw new Error("not queued");
    };
    return thread;
  });
  await pick(world, card, "Restart now");
  assert.deepEqual(world.shown(word.ref), ["/pardner restart"]);
  assert.equal(world.state.restartCard, null);
  assert.deepEqual(restarts(host), ["restartNow"], "the owner's word still counts");
});
