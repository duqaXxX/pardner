/**
 * What reaches the core (design 3.7, SD 5.8) with the reader's own bytes: real sealed and signed
 * messages of `test/protocol/sequence.ts` fed to `Inbound` as the connection would, the outbox and
 * the store replaced by records. The owner-only checks (C3), a prompt with a file (Q5), the owner's
 * answer, and two channels (C7). The relay child is in `inbound-relay.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { idOf } from "../../../src/chat/relay/hex.ts";
import type { InboundMessage } from "../../../src/chat/seam.ts";
import { setLevel, setWriter } from "../../../src/log.ts";
import type { LoggedEntry } from "../../../src/protocol/device-log.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { epochOf, fill, Party } from "../../protocol/sequence.ts";
import { E1, inc, REF, rig, wait } from "./inbound-rig.ts";

const rows = (r: ReturnType<typeof rig>) => r.queued.map((q) => rowOf(q.draft));
/** The thread the requests and decisions below are in. */
const root = { device: fill(70, 32), name: fill(71, 16) };
/** A request of the bot's own, in the sequence. */
function request(r: ReturnType<typeof rig>, name: number) {
  const re = { device: r.bot.id, name: fill(60, 16) };
  const item = { ...head("request"), re, thread: root, name: fill(name, 16), content: "{}" };
  const asked = r.bot.say(item);
  r.bot.flush(r.seq, E1, inc);
  return asked;
}
/** A decision of the owner's app on the request `name`. */
function decide(r: ReturnType<typeof rig>, name: Uint8Array, answer: object) {
  const re = { device: r.bot.id, name };
  const content = JSON.stringify({ answer });
  r.app.say({ ...head("decision"), to: r.bot.id, thread: root, re, content });
  r.app.flush(r.seq, E1, inc);
}

test("a prompt of the owner reaches the core once, after its start is read back", async () => {
  const r = rig();
  r.prompt({ text: "hello" });
  await r.feed();
  assert.deepEqual([rows(r), r.messages.length], [["started"], 0]);
  await r.echo();
  assert.equal(r.messages.length, 1);
  const m = r.messages[0] as InboundMessage;
  assert.deepEqual(
    [m.text, m.topLevel, m.literal, await m.content()],
    ["hello", true, false, "hello"],
  );
  assert.equal(m.ref.thread, m.id);
  r.prompt({ text: "again", thread: m.ref.thread });
  await r.feed();
  await r.echo();
  assert.deepEqual(
    [r.messages.length, r.messages[1]?.topLevel, r.messages[1]?.ref.thread],
    [2, false, m.ref.thread],
  );
  await r.echo();
  assert.equal(r.messages.length, 2, "once each");
  assert.equal(r.decisions.size, 2);
});

test("C3: a prompt to another device, from a removed device, or of an ended epoch reaches no session and gets no start", async () => {
  const r = rig();
  r.prompt({ text: "x" }, fill(5)); // to another device
  await r.feed();
  r.prompt({ text: "y" });
  const [genesis, added] = r.bot.place.log as [LoggedEntry, LoggedEntry];
  const removal = {
    id: fill(77),
    entry: { ...genesis.entry, kind: "remove", device: r.app.id },
  } as unknown as LoggedEntry;
  await r.feed({ ...r.bot.place, log: [genesis, added, removal], length: 3 }); // its sender removed at its place
  r.prompt({ text: "z" });
  await r.feed({ ...r.bot.place, epoch: epochOf(2) }); // an epoch that has ended
  const queued = rows(r); // before the echo empties it
  await r.echo();
  assert.deepEqual([queued, r.messages, r.decisions.size], [[], [], 0]);
});

test("a prompt from a device that is not the owner's reaches no session, gets no start and is in no log line", async (t) => {
  const MARKER = "mk-stranger-5e27ad";
  const written: string[] = [];
  const earlier = setWriter((line) => written.push(line));
  setLevel("DEBUG");
  t.after(() => {
    setWriter(earlier);
    setLevel("INFO");
  });
  const r = rig();
  const stranger = new Party();
  const content = JSON.stringify({ text: `let me in ${MARKER}` });
  stranger.say({ ...head("prompt"), to: r.bot.id, content });
  stranger.flush(r.seq, E1, inc);
  r.prompt({ text: "mine" });
  await r.feed();
  assert.deepEqual(rows(r), ["started"], "one start, the owner's: none for the stranger's");
  await r.echo();
  assert.deepEqual(
    r.messages.map((m) => m.text),
    ["mine"],
    "only the owner's prompt reaches the core",
  );
  for (const line of [...written, ...r.logs]) assert.ok(!line.includes(MARKER), line);
});

test("a prompt whose file the relay does not give is said not read, and never reaches the core", async () => {
  const r = rig();
  r.app.say({
    ...head("prompt"),
    to: r.bot.id,
    content: JSON.stringify({ text: "see" }),
    files: [{ bytes: Uint8Array.of(1), type: "t", name: "a" }],
  });
  r.app.flush(r.seq, E1, inc);
  await r.feed();
  r.fetching.asked[0]?.answer(undefined);
  await wait();
  assert.deepEqual(rows(r), ["not-run"]);
  await r.echo();
  assert.equal(r.messages.length, 0);
});

test("the owner's decision on a request reaches the core once, when it has the request's type; the one taken ends its request as answered", async () => {
  const r = rig();
  const ref = REF;
  const ask = (name: number, type: "shell" | "hold") => {
    const asked = request(r, name);
    r.inbound.expect(asked.name, { requestId: `id${name}`, ref, type });
    return asked;
  };
  const one = ask(1, "shell");
  const two = ask(2, "hold");
  decide(r, one.name, { type: "shell", run: true });
  decide(r, two.name, { type: "permission", allow: true });
  await r.feed();
  assert.deepEqual(rows(r), ["outcome"], "one end, and no start and no answer");
  await r.echo();
  await r.echo();
  assert.deepEqual(
    r.answers.map(([id, a]) => [id, a.type]),
    [["id1", "shell"]],
  );
  assert.equal(r.messages.length, 0, "no prompt");
  assert.equal(r.inbound.waiting.size, 1, "the other request still waits");
});

test("C7: a message of another channel is not held by a turn that never ends", async () => {
  const r = rig();
  r.hold(new Promise(() => {}));
  r.prompt({ text: "a" });
  const other = fill(2);
  r.app.outbox = []; // what is built stays built in its channel
  r.app.say({ ...head("prompt"), to: r.bot.id, content: JSON.stringify({ text: "c" }) });
  r.app.flush(r.seq, E1, inc, other);
  await r.feed();
  await r.echo();
  assert.equal(r.messages.length, 2, "the second channel did not wait for the first");
  assert.notEqual(r.messages[0]?.ref.channel, r.messages[1]?.ref.channel);
});

test("a reconnection under the same incarnation keeps a start in flight and a waiting request", async () => {
  const r = rig();
  r.prompt({ text: "hello" });
  await r.feed();
  r.reconnect(); // dropped and dialed again; the outbox keeps the start
  await r.echo();
  assert.equal(r.messages.length, 1, "the prompt still runs");
  const asked = request(r, 1);
  r.inbound.expect(asked.name, {
    requestId: "id1",
    ref: REF,
    type: "hold",
  });
  await r.feed();
  r.reconnect();
  decide(r, asked.name, { type: "hold", send: true });
  await r.feed();
  await r.echo();
  assert.deepEqual(
    r.answers.map(([id]) => id),
    ["id1"],
  );
});

test("a new incarnation forgets a start in flight", async () => {
  const r = rig();
  r.prompt({ text: "hello" });
  await r.feed();
  r.inbound.take({ do: "incarnation", incarnation: fill(3, 16), first: false, changed: true });
  await r.echo();
  assert.equal(r.messages.length, 0, "a start of the earlier incarnation is no start of this one");
});

async function waits(r: ReturnType<typeof rig>, type: "hold" | "permission") {
  const asked = request(r, 1);
  r.inbound.expect(asked.name, { requestId: "id1", ref: REF, type });
  await r.feed();
  return (answer: object) => decide(r, asked.name, answer);
}

test("a malformed answer is not handed on, the request stays waiting, and the correct retry reaches the core", async () => {
  const r = rig();
  const reply = await waits(r, "hold");
  reply({ type: "hold" });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.answers.length, r.inbound.waiting.size], [0, 1]);
  reply({ type: "hold", send: true });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.answers.length, r.inbound.waiting.size], [1, 0]);
});

test("every field of an answer is checked by type: a string for allow is no approval", async () => {
  const r = rig();
  const reply = await waits(r, "permission");
  reply({ type: "permission", allow: "yes" });
  await r.feed();
  assert.equal(r.answers.length, 0);
  reply({ type: "permission", allow: true });
  await r.feed();
  await r.echo();
  assert.deepEqual(
    r.answers.map(([, a]) => a),
    [{ type: "permission", allow: true }],
  );
});

test("an answer the core throws on keeps the request waiting", async () => {
  const r = rig();
  const reply = await waits(r, "hold");
  r.throwing.on = true;
  reply({ type: "hold", send: true });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.answers.length, r.inbound.waiting.size], [1, 1]);
  r.throwing.on = false;
  reply({ type: "hold", send: true });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.answers.length, r.inbound.waiting.size], [2, 0]);
});

test("a prompt the bot cannot read is said not run, and never reaches the core", async () => {
  const r = rig();
  const content = JSON.stringify({ txt: "typo" });
  r.app.say({ ...head("prompt"), to: r.bot.id, content });
  r.app.flush(r.seq, E1, inc);
  await r.feed();
  assert.deepEqual(rows(r), ["not-run"]);
  assert.equal(JSON.parse(r.queued[0]?.draft.content ?? "{}").why, "unreadable");
  await r.echo();
  assert.deepEqual([r.messages.length, [...r.decisions.values()]], [0, ["unread"]]);
});

const closings = (r: ReturnType<typeof rig>) =>
  r.queued.filter((q) => rowOf(q.draft) === "closing").map((q) => JSON.parse(q.draft.content));

test("a hand-on with the provider stopped is closed as not run", async () => {
  const r = rig();
  await r.feed(); // the first rest: the core was asked what it takes up
  r.inbound.start(undefined);
  r.prompt({ text: "x" });
  await r.feed();
  await r.echo();
  assert.equal(r.messages.length, 0);
  assert.equal(closings(r).length, 1);
});

test("a decision that is not handed on says nothing", async () => {
  const stopped = rig();
  const stop = await waits(stopped, "hold");
  stopped.inbound.start(undefined);
  stop({ type: "hold", send: true });
  await stopped.feed();
  await stopped.echo();
  assert.deepEqual(rows(stopped), []);
  const threw = rig();
  const reply = await waits(threw, "hold");
  threw.throwing.on = true;
  reply({ type: "hold", send: true });
  await threw.feed();
  await threw.echo();
  assert.deepEqual(rows(threw), []);
  const gone = rig();
  const late = await waits(gone, "hold");
  gone.inbound.waiting.clear(); // a restart: no request waits
  late({ type: "hold", send: true });
  await gone.feed();
  await gone.echo();
  assert.deepEqual([rows(gone), gone.answers], [[], []]);
});

/** A question request of the bot, with its texts held by `expect`. */
async function asksQuestions(r: ReturnType<typeof rig>) {
  const asked = request(r, 1);
  r.inbound.expect(asked.name, {
    requestId: "id1",
    ref: REF,
    type: "question",
    questions: ["Which?", "Why?"],
  });
  await r.feed();
  return (answer: object) => decide(r, asked.name, answer);
}

test("an answer whose keys name no question is not handed on and the request keeps waiting", async () => {
  const r = rig();
  const reply = await asksQuestions(r);
  reply({ type: "question", answers: { "Which?": "a", Other: "b" } });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.answers.length, r.inbound.waiting.size, rows(r)], [0, 1, []]);
  reply({ type: "question", answers: { "Which?": ["a"], "Why?": "b" } });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.answers.length, r.inbound.waiting.size], [1, 0]);
});

test("a skipped question set (answers null) is still accepted", async () => {
  const r = rig();
  const reply = await asksQuestions(r);
  reply({ type: "question", answers: null });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.answers.length, r.inbound.waiting.size], [1, 0]);
});

test("an answer names at least one question, and the app's notes are not read", async () => {
  const r = rig();
  const reply = await asksQuestions(r);
  reply({ type: "question", answers: {} });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.answers.length, r.inbound.waiting.size], [0, 1]);
  reply({ type: "question", answers: { "Which?": "a" }, notes: { "Which?": "n" } });
  await r.feed();
  await r.echo();
  assert.deepEqual(r.answers[0]?.[1], {
    type: "question",
    answers: { "Which?": "a" },
    notes: {},
  });
});

test("a top-level prompt not handed on is answered as no session (#68)", async () => {
  const r = rig();
  await r.feed(); // the first rest: the core was asked what it takes up
  r.inbound.start(undefined);
  r.prompt({ text: "x" });
  await r.feed();
  await r.echo();
  assert.equal(closings(r)[0]?.session, false);
});

test("a top-level prompt answered outside its thread, with no text, says no session (#68)", async () => {
  const r = rig();
  r.prompt({ text: "/x" });
  await r.feed();
  await r.echo();
  (r.messages[0] as InboundMessage).handled?.(false);
  await wait();
  const ends = r.queued.filter((q) => rowOf(q.draft) === "ended").map((q) => q.draft.content);
  assert.deepEqual(ends, ['{"session":false}']);
});

test("a prompt of a thread not handed on is answered with no flag (#68)", async () => {
  const r = rig();
  r.prompt({ text: "first" });
  await r.feed();
  await r.echo();
  const first = r.messages[0] as InboundMessage;
  first.handled?.(true);
  await r.echo();
  r.inbound.start(undefined);
  r.prompt({ text: "y", thread: first.ref.thread });
  await r.feed();
  await r.echo();
  const answer = closings(r).at(-1) ?? {};
  assert.deepEqual(answer.texts, ["The bot did not run this prompt."]);
  assert.equal("session" in answer, false);
});

test("paged history 4.7: the bot's notices and answers of a prompt take its header's thread, and a top-level prompt's take none", async () => {
  const r = rig();
  r.prompt({ text: "first" });
  await r.feed();
  const top = r.queued.map((q) => [rowOf(q.draft), q.draft.thread]);
  assert.deepEqual(top, [["started", undefined]], "a root's start carries no thread");
  await r.echo();
  const root = (r.messages[0] as InboundMessage).ref.thread;
  r.prompt({ text: "again", thread: root });
  await r.feed();
  assert.deepEqual(
    r.queued.map((q) => [rowOf(q.draft), q.draft.thread && idOf(q.draft.thread)]),
    [["started", root]],
    "a prompt in a thread: its start is in the thread, named in the header",
  );
  for (const q of r.queued) assert.equal(q.draft.content, "{}", "the body holds none");
});

test("a closing message over the room of one is cut there and says so (messages design 5)", async () => {
  const r = rig();
  const prompt = r.prompt({ text: "p" });
  await r.feed();
  await r.echo();
  const whole = "a line of the answer\n".repeat(100_000);
  r.inbound.turnOf({ device: r.app.id, name: prompt.name })?.texts.add(whole);
  r.messages[0]?.handled?.(true);
  await wait();
  const [closing] = closings(r);
  assert.equal(closing?.cut, true);
  assert.ok((closing?.texts[0]?.length ?? 0) > 500_000 && closing.texts[0].length < whole.length);
});
