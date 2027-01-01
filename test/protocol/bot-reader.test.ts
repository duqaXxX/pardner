/**
 * What a bot acts on (security design 5.8, with 5.6 and 5.12) on real bytes: sealed and signed
 * messages in a sequence that devices write and a bot reads in order. A test named after one of the
 * model's ends with ` [model]`; the others hold a sentence of 5.8 or a decision the model does not
 * state.
 *
 * Carried in step 3 (the relay and the scripted device), since they need a relay: the fail-closed
 * tests of R7 and R4-D, the model's tests of a relay restored or lost (5.10, 5.11), the relay's
 * blob duties (5.12 points 3, 5, 8), and the random runs. Their reader halves are here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { BotReader, type Notice, type Place } from "../../src/protocol/bot-reader.ts";
import { bytesEqual } from "../../src/protocol/bytes.ts";
import type { LoggedEntry } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { fieldDraft } from "../../src/protocol/fields.ts";
import { head, rowOf } from "../../src/protocol/items.ts";
import { type Message, openMessage } from "../../src/protocol/messages.ts";
import type { OutboxItem } from "../../src/protocol/outbox.ts";
import { Run, rebuild } from "../../src/protocol/outbox.ts";
import { WORK_STATES } from "../../src/protocol/words.ts";
import { answered, asks, Bot, hex } from "./bot.ts";
import { promptState } from "./prompt-state.ts";
import { Seen } from "./seen.ts";
import { channel, epochOf, fill, Party, Sequence } from "./sequence.ts";

const inc = fill(9, 16);
const E1 = epochOf(1);
const rows = (seq: Sequence) => seq.items.map((m) => rowOf(m.header));
/** The name of the first start the sequence holds that names `prompt`. */
const startOf = (seq: Sequence, prompt: OutboxItem): Uint8Array => {
  const start = seq.items.find(
    (m) =>
      rowOf(m.header) === "started" && m.header.re && hex(m.header.re.name) === hex(prompt.name),
  );
  assert.ok(start);
  return start.header.name;
};
/** The row of each message of `items` and the name its `re` gives, what a turn's end and a `not-run` are told by. */
const named = (items: readonly (OutboxItem | Notice)[]) =>
  items.map((n) => [rowOf(n), n.re && hex(n.re.name)]);
/** How a turn's end says it ended, or why a prompt was not run. */
const whys = (notices: readonly Notice[]) =>
  notices.map((n) => {
    const { ended, why } = JSON.parse(n.content) as { ended?: string; why?: string };
    return [rowOf(n), ended ?? why];
  });
const ref = (app: Party, prompt: OutboxItem) => ({ device: app.id, name: prompt.name });
function world() {
  const app = new Party();
  const bot = new Bot(inc).owns(app);
  return { app, bot, seq: new Sequence() };
}
/** The devices write and read until nothing is left to send, as the relay and a connection would. */
function settle(seq: Sequence, app: Party, ...bots: Bot[]) {
  for (let i = 0; i < 4; i++) {
    app.flush(seq, E1, inc);
    for (const b of bots) {
      b.read(seq);
      b.flush(seq, E1, b.incarnation);
    }
  }
  for (const b of bots) b.read(seq);
}
const states = (seq: Sequence, prompt: Message, active = true) =>
  promptState(seq.items, prompt, active);

test("a prompt is run once, and the bot's start and answer are in the sequence", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p1") });
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p1"]);
  assert.deepEqual(rows(seq), ["prompt", "started", "closing"]);
  assert.equal(states(seq, seq.items[0] as Message), "answered");
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p1"]);
});

test("5.8 condition 4: a prompt addressed to one bot is not run by another bot of the owner [model]", () => {
  const { app, bot, seq } = world();
  const other = new Bot(inc).owns(app);
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.say({ ...head("prompt"), to: other.id, content: asks("q") });
  settle(seq, app, bot, other);
  assert.deepEqual([bot.ran, other.ran], [["p"], ["q"]]);
  assert.equal(rows(seq).filter((k) => k === "closing").length, 2);
});

test("5.8 condition 2: a bot does not run a prompt of an ended epoch", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.place = { ...bot.place, epoch: epochOf(2) };
  bot.read(seq);
  bot.flush(seq, E1, inc);
  assert.deepEqual([bot.ran, rows(seq), bot.outbox.length], [[], ["prompt"], 0]);
});

test("5.8 condition 3: a bot does not run a prompt from a device its owner's log does not show active, whoever's app it is", () => {
  const { app, bot, seq } = world();
  const second = new Party(); // another person's app, active in its own log
  second.say({ ...head("prompt"), to: bot.id, content: asks("from the second person") });
  second.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc);
  assert.deepEqual(
    [bot.ran, rows(seq), bot.outbox.length],
    [[], ["prompt"], 0],
    "no notice either",
  );
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p"]);
});

test("5.8 conditions 2 and 3: a bot does not run a prompt of an ended epoch, nor one from a device its log shows as removed [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  const prompt = seq.items[0] as Message;
  const [genesis, added] = bot.place.log as [LoggedEntry, LoggedEntry];
  // An entry that removes the app, after the bot was added; the reader only reads whom it shows active.
  const removal = {
    id: fill(77),
    entry: { ...genesis.entry, kind: "remove", device: app.id },
  } as unknown as LoggedEntry;
  const said = (place: Place) => {
    const reader = new BotReader(bot.platform, bot.id, inc, new Run(bot.platform));
    reader.read(prompt, place, bot.fetch);
    return reader.caughtUp().notices.map((n) => rowOf(n));
  };
  const at = (length: number, epoch = E1): Place => ({
    ...bot.place,
    epoch,
    log: [genesis, added, removal],
    length,
  });
  assert.deepEqual(said(at(2)), ["started"], "active before the removal");
  assert.deepEqual(said(at(3)), [], "removed at this position");
  assert.deepEqual(said(at(0)), [], "nothing read yet: no one is active");
  assert.deepEqual(said(at(2, epochOf(2))), [], "an epoch that is not the current one");
});

test("5.8, invariant 1: a bot reads no prompt against a device log that does not name it", () => {
  const { bot, seq } = world();
  const other = new Party(); // another person: an app and a bot of its own
  const theirs = new Bot(inc).owns(other);
  other.say({ ...head("prompt"), to: bot.id, content: asks("from another person") });
  other.flush(seq, E1, inc);
  bot.place = { ...bot.place, log: theirs.place.log, length: 2 }; // their log: the app is active in it
  bot.read(seq);
  bot.flush(seq, E1, inc);
  assert.deepEqual([bot.ran, rows(seq), bot.outbox.length], [[], ["prompt"], 0]);
});

test("5.8: a prompt in an epoch whose key the bot was not given is said by the bot as not read, and is never run later [model]", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  const place = bot.place;
  bot.place = { ...place, key: undefined };
  bot.read(seq);
  assert.deepEqual(bot.ran, []);
  const said = bot.outbox[0];
  assert.deepEqual(named(bot.outbox), [["not-run", hex(p.name)]]);
  assert.ok(said);
  bot.place = place; // the key arrives
  bot.restart();
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, []);
  assert.equal(states(seq, seq.items[0] as Message), "unread");
  assert.equal(rows(seq).filter((k) => k === "not-run").length, 1, "said once");
});

test("5.8 condition 2: a prompt of an epoch its bot is not a recipient of, which a device sends again after a re-base, is said not read [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  app.outbox = app.outbox.map(rebuild); // a re-base: a new epoch the bot is not yet a recipient of
  app.flush(seq, epochOf(2), inc);
  bot.place = { ...bot.place, epoch: epochOf(2), member: false };
  bot.read(seq);
  assert.deepEqual([bot.ran, bot.outbox.map((i) => rowOf(i))], [[], ["not-run"]]);
});

test("5.8 condition 5: a bot acts only once it has read its own start back [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  assert.deepEqual([bot.ran, bot.outbox.map((i) => rowOf(i))], [[], ["started"]]);
  bot.flush(seq, E1, inc);
  bot.read(seq);
  assert.deepEqual(bot.ran, ["p"]);
});

test("bot-profile design 3.1: another bot's profile in the sequence makes a bot do nothing", () => {
  const { app, bot, seq } = world();
  const other = new Bot(inc).owns(app);
  other.say({ ...head("profile"), content: '{"name":"studio"}' });
  other.flush(seq, E1, inc);
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, []);
  assert.deepEqual(rows(seq), ["profile"]);
});

test("5.8: a start of another bot's does not start the bot's run", () => {
  const { app, bot, seq } = world();
  const stranger = new Party(fill(5));
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  stranger.say({ ...head("started"), re: ref(app, p), content: "{}" });
  stranger.flush(seq, E1, inc);
  bot.read(seq);
  assert.deepEqual(bot.ran, []);
});

test("5.8 condition 5: a start of an earlier run in the sequence means that run was cut, and the prompt is not run [model]", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc); // its start is in the sequence
  bot.restart(); // before it read the start back
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, []);
  assert.deepEqual(rows(seq).sort(), ["ended", "prompt", "started"], "a turn is started once");
  assert.equal(states(seq, seq.items[0] as Message), "cut");
  const ended = seq.items.find((m) => rowOf(m.header) === "ended");
  assert.equal(hex(ended?.header.re?.name as Uint8Array), hex(startOf(seq, p)), "the first start");
});

test("5.8 condition 5: a bot that restarts before its start reached the relay still runs the prompt [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq); // the start is in the outbox only
  bot.restart();
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p"]);
  assert.deepEqual(rows(seq), ["prompt", "started", "closing"]);
});

test("5.8: a crash between the start and the act cuts the run, and no run again of the prompt [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  bot.crashAfterStart = true;
  settle(seq, app, bot);
  bot.crashAfterStart = false;
  assert.deepEqual(bot.ran, []);
  assert.ok([...bot.reader.decided.values()].includes("cut"));
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, []);
  assert.equal(states(seq, seq.items[0] as Message), "cut");
});

test("5.8 condition 5: every device shows a cut prompt as cut, and an answer in the sequence wins over it [model]", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  const prompt = seq.items[0] as Message;
  const start = bot.say({ ...head("started"), re: ref(app, p), content: "{}" });
  const turn = { re: { device: bot.id, name: start.name }, thread: ref(app, p) };
  bot.say({ ...head("ended"), ...turn, content: "{}" });
  bot.flush(seq, E1, inc);
  assert.equal(states(seq, prompt), "cut");
  bot.say({ ...head("closing"), ...turn, content: "late answer" });
  bot.flush(seq, E1, inc);
  assert.equal(states(seq, prompt), "answered");
});

test("5.8: a prompt its bot ran before being removed, the answer unsent, is shown as not answered, which does not say it was not run [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc);
  bot.read(seq); // it runs the prompt; the answer waits in its outbox
  assert.deepEqual([bot.ran, rows(seq)], [["p"], ["prompt", "started"]]);
  assert.equal(states(seq, seq.items[0] as Message, false), "removed");
});

test("5.8: a removed bot with no answer shows the prompt as not answered, whatever notice it said", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  const start = bot.say({ ...head("started"), re: ref(app, p), content: "{}" });
  bot.say({
    ...head("ended"),
    re: { device: bot.id, name: start.name },
    thread: ref(app, p),
    content: "{}",
  });
  bot.say({ ...head("not-run"), re: ref(app, p), content: "{}" });
  bot.flush(seq, E1, inc);
  assert.equal(states(seq, seq.items[0] as Message, false), "removed");
  assert.equal(states(seq, seq.items[0] as Message, true), "cut");
});

test("5.8: a prompt whose bot is removed before answering is shown by every device as not answered [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  assert.equal(states(seq, seq.items[0] as Message, true), "open");
  assert.equal(states(seq, seq.items[0] as Message, false), "removed");
});

test("5.8: a prompt its bot ran before being removed, the answer sent, is shown as answered", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  settle(seq, app, bot);
  assert.equal(states(seq, seq.items[0] as Message, false), "answered");
});

test("5.8: an answer counts only from the bot its prompt is addressed to [model]", () => {
  const { app, bot, seq } = world();
  const stranger = new Party(fill(5));
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  const start = stranger.say({ ...head("started"), re: ref(app, p), content: "{}" });
  stranger.say({
    ...head("closing"),
    re: { device: stranger.id, name: start.name },
    content: "fake",
  });
  stranger.flush(seq, E1, inc);
  assert.equal(states(seq, seq.items[0] as Message), "open");
});

test("5.8: a notice that a prompt was not read counts only from the bot the prompt names [model]", () => {
  const { app, bot, seq } = world();
  const stranger = new Party(fill(5));
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  const start = stranger.say({ ...head("started"), re: ref(app, p), content: "{}" });
  stranger.say({ ...head("not-run"), re: ref(app, p), content: "{}" });
  stranger.say({ ...head("ended"), re: { device: stranger.id, name: start.name }, content: "{}" });
  stranger.flush(seq, E1, inc);
  settle(seq, app, bot);
  assert.equal(states(seq, seq.items[0] as Message), "answered", "the bot ran it");
  assert.deepEqual(bot.ran, ["p"]);
});

test("section 3, 5.8: a bot's folder put back from a copy made before it ran a prompt does not run it again [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p"]);
  const back = new Bot(inc, new Map(), bot); // the folder before the run: nothing decided, nothing in its outbox
  back.place = bot.place;
  settle(seq, app, back);
  assert.deepEqual(back.ran, [], "the prompt ran twice");
  assert.equal(states(seq, seq.items[0] as Message), "answered");
});

test("5.8: a bot whose store went back says once that it does not run a prompt from before a restart of the relay [model]", () => {
  const { app, seq } = world();
  const later = fill(2, 16); // the relay's incarnation the bot reads under now
  const bot = new Bot(later).owns(app);
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc); // built under the earlier incarnation
  for (const m of seq.items) bot.reader.read(m, bot.place, bot.fetch);
  assert.equal(bot.outbox.length, 0, "nothing is said before it has read to the end");
  const { notices } = bot.reader.caughtUp();
  assert.deepEqual(named(notices), [["not-run", hex(p.name)]]);
  assert.deepEqual(bot.reader.caughtUp().notices, []);
  for (const n of notices) bot.write(n);
  bot.flush(seq, E1, later);
  bot.restart();
  bot.read(seq);
  assert.deepEqual(bot.outbox, [], "said again after a restart");
  assert.deepEqual(bot.ran, []);
});

test("5.8, 5.10: a relay put back while a bot holds a start it decided under the earlier incarnation does not run the prompt twice (review round 4, R4-A) [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  const q = app.say({
    ...head("prompt"),
    to: bot.id,
    content: asks("q"),
    files: [{ bytes: Uint8Array.of(1), type: "t", name: "f" }],
  });
  const file = q.files[0];
  assert.ok(file);
  bot.blobs.set(hex(file.id), file.blob);
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p", "q"]);
  const later = fill(2, 16);
  const copy = new Sequence(); // the relay's directory copy: P and Q only
  copy.items.push(...seq.items.slice(0, 2));
  // The bot's folder before P: nothing decided. It reads P under the first incarnation and queues
  // its start, then stops at Q, whose file does not come.
  const again = new Bot(inc, new Map(), bot).owns(app);
  again.blobs.set(hex(file.id), file.blob);
  again.fetch = () => "wait";
  again.read(seq);
  assert.deepEqual(again.outbox, [], "nothing is written before the reading ends");
  // The relay is put back (P and Q kept, the start lost): a new incarnation, read from the start.
  again.reader.newIncarnation(later);
  again.incarnation = later;
  again.fetch = (file) => again.blobs.get(hex(file.blob)) ?? "gone";
  again.seen = new Seen();
  again.cursor = 0;
  again.read(copy);
  for (let i = 0; i < 3; i++) {
    again.flush(copy, E1, later);
    again.read(copy);
  }
  assert.deepEqual(again.ran, [], "the bot ran a prompt twice");
  assert.equal(rows(copy).filter((k) => k === "not-run").length, 2, "P and Q are said not run");
});

test("5.10: a bot whose store holds the decision does not run the prompt of an earlier incarnation again", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p"]);
  const later = fill(2, 16);
  const back = new Sequence(); // put back: the prompt kept, the bot's start lost; a new incarnation
  back.submit((app.outbox[0] as OutboxItem).built?.signed as Uint8Array);
  const again = new Bot(later, bot.reader.decided, bot).owns(app); // its store holds what it decided
  again.read(back);
  assert.deepEqual([again.ran, again.outbox], [[], []], "the bot ran P twice");
  assert.equal(states(seq, seq.items[0] as Message), "answered");
});

test("5.10: a start the bot decided under the earlier incarnation, read back under a new one, is a cut and the prompt is not run twice", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq); // pending, its start in the outbox
  const later = fill(2, 16);
  bot.reader.newIncarnation(later); // served under a new incarnation: every start decided and not read back is forgotten
  bot.incarnation = later;
  bot.flush(seq, E1, later); // the start still goes out
  bot.read(seq);
  bot.flush(seq, E1, later);
  assert.deepEqual(bot.ran, []);
  assert.deepEqual(rows(seq).sort(), ["ended", "prompt", "started"]);
});

test('5.8: a start of an earlier run, read back after the bot said "not run", has its turn ended [model]', () => {
  const { app, seq } = world();
  const later = fill(2, 16);
  const earlier = new Bot(inc).owns(app);
  const bot = new Bot(later, new Map(), earlier).owns(app);
  app.say({ ...head("prompt"), to: earlier.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  assert.deepEqual(
    bot.outbox.map((i) => rowOf(i)),
    ["not-run"],
  );
  earlier.read(seq);
  earlier.flush(seq, E1, inc); // its start lands after the notice
  bot.read(seq);
  assert.deepEqual(bot.ran, []);
  assert.deepEqual(
    bot.outbox.map((i) => rowOf(i)),
    ["not-run", "ended"],
  );
});

test("5.8, 5.11: a bot that holds a cut in its folder, and reads its prompt though the relay lost its start, runs nothing and has no turn to close [messages design 5]", () => {
  const { app, seq } = world();
  const decided = new Map<string, "cut">();
  const bot = new Bot(inc, decided).owns(app);
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  decided.set(refKey(ref(app, p)), "cut");
  app.flush(seq, E1, inc);
  bot.read(seq);
  assert.deepEqual([bot.ran, rows(seq), bot.outbox.length], [[], ["prompt"], 0]);
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "cut");
});

test("5.12: a bot reads past a prompt only once it holds its file, and does not call it unread meanwhile [model]", () => {
  const { app, bot, seq } = world();
  const p = app.say({
    ...head("prompt"),
    to: bot.id,
    content: asks("see"),
    files: [{ bytes: Uint8Array.of(1, 2), type: "image/png", name: "f.png" }],
  });
  app.flush(seq, E1, inc);
  bot.fetch = () => "wait"; // the relay does not answer
  bot.read(seq);
  assert.deepEqual([bot.cursor, bot.outbox.length, bot.reader.decided.size], [0, 0, 0]);
  const file = (p as OutboxItem).files[0];
  assert.ok(file);
  bot.blobs.set(hex(file.id), file.blob);
  bot.fetch = (file) => bot.blobs.get(hex(file.blob)) ?? "gone";
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["see"]);
});

test("5.12: the callback is given the file's entry, and a wait on it decides nothing", () => {
  const { app, bot, seq } = world();
  const p = app.say({
    ...head("prompt"),
    to: bot.id,
    content: asks("two"),
    files: [
      { bytes: Uint8Array.of(1, 2), type: "image/png", name: "a.png" },
      { bytes: Uint8Array.of(3), type: "application/pdf", name: "b.pdf" },
    ],
  });
  app.flush(seq, E1, inc);
  const prompt = seq.items[0] as Message;
  const asked: { blob: string; size: number; type: string }[] = [];
  const step = bot.reader.read(prompt, bot.place, (file) => {
    asked.push({ blob: hex(file.blob), size: file.size, type: file.type });
    return "wait";
  });
  const named = (p as OutboxItem).files.map((f) => ({
    blob: hex(f.id),
    size: f.size,
    type: f.type,
  }));
  named.sort((a, b) => a.blob.localeCompare(b.blob)); // the body lists its files sorted by blob
  assert.equal(step.wait, true);
  assert.deepEqual(asked, [named[0]], "the first file only: the reader stops at a wait");
  assert.equal(bot.reader.decided.size, 0);
});

test("5.12: a prompt whose file does not open with the key its message gives is not run, and the bot says so [model]", () => {
  const { app, bot, seq } = world();
  const p = app.say({
    ...head("prompt"),
    to: bot.id,
    content: asks("see"),
    files: [{ bytes: Uint8Array.of(1, 2), type: "image/png", name: "f.png" }],
  });
  const file = p.files[0];
  assert.ok(file);
  bot.blobs.set(hex(file.id), file.blob);
  app.outbox = [{ ...p, files: [{ ...file, key: fill(1) }] }]; // the message names a key that does not open it
  settle(seq, app, bot);
  assert.deepEqual([bot.ran, rows(seq)], [[], ["prompt", "not-run"]]);
});

test("5.12: a prompt whose file the relay no longer holds is said not read, never run [model]", () => {
  const { app, bot, seq } = world();
  app.say({
    ...head("prompt"),
    to: bot.id,
    content: asks("see"),
    files: [{ bytes: Uint8Array.of(1), type: "image/png", name: "f.png" }],
  });
  settle(seq, app, bot);
  assert.deepEqual([bot.ran, rows(seq)], [[], ["prompt", "not-run"]]);
});

test("a restart after the answer cuts nothing and starts nothing", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  settle(seq, app, bot);
  bot.restart();
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p"]);
  assert.deepEqual(rows(seq), ["prompt", "started", "closing"]);
});

test("5.8, R7: the one case outside the promise: a bot and a relay put back by hand run a prompt again when no device read past it (decided 2026-11-15)", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p"], "a first run");
  const back = new Sequence(); // the relay's directory put back: the prompt, no start of the bot's, no answer
  back.submit((app.outbox[0] as OutboxItem).built?.signed as Uint8Array);
  const again = new Bot(inc, new Map(), bot).owns(app); // the bot's folder put back to before it ran
  settle(back, app, again);
  assert.deepEqual(again.ran, ["p"], "a second run");
});

test("a BotReader of a run starts with nothing decided", () => {
  const { bot } = world();
  assert.equal(bot.reader instanceof BotReader, true);
  assert.equal(bot.reader.decided.size, 0);
});

test("5.6, 5.8, R7: a prompt the relay took and its sender never read back is not run again after the bot and the relay are put back together by hand, with no device that read further (review of the package design, R1-A) [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc); // taken; the app reads nothing back, P stays in its outbox as built
  bot.read(seq);
  bot.flush(seq, E1, inc);
  bot.read(seq);
  assert.deepEqual(bot.ran, ["p"]);
  const later = fill(2, 16);
  const back = new Sequence(); // the relay put back: nothing of P
  const again = new Bot(later, new Map(), bot).owns(app); // the bot's folder put back, reading under the new incarnation
  app.flush(back, E1, later); // the identical bytes, under the incarnation they were built in
  again.read(back);
  assert.deepEqual([again.ran, again.outbox.map((i) => rowOf(i))], [[], ["not-run"]]);
});

test("round 4, finding 1: a lost acknowledgement and a closed epoch do not run a prompt twice [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc); // the relay takes it, the answer never comes back
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p"]);
  app.outbox = app.outbox.map(rebuild); // another device closed the epoch
  app.flush(seq, epochOf(2), inc);
  bot.place = { ...bot.place, epoch: epochOf(2) };
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["p"], "the second copy ran again");
  const copies = seq.items.filter((m) => rowOf(m.header) === "prompt");
  assert.equal(copies.length, 2, "the relay holds both copies");
  assert.ok(bytesEqual(copies[0]?.header.name as Uint8Array, copies[1]?.header.name as Uint8Array));
});

test("section 3, 5.6: an app's folder put back from a copy sends a prompt again under its name: shown once, run once [model]", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("a prompt written before the copy") });
  const copy = structuredClone(app.outbox);
  settle(seq, app, bot);
  app.outbox = copy;
  app.run = new Run(app.platform);
  app.flush(seq, E1, inc); // before it has read anything
  settle(seq, app, bot);
  const prompts = seq.items.filter((m) => rowOf(m.header) === "prompt");
  assert.equal(prompts.length, 2, "the relay holds two copies");
  const seen = new Seen();
  const verdicts = prompts.map((m) => {
    const v = seen.check(m.header);
    seen.add(m.header);
    return v;
  });
  assert.deepEqual(verdicts, ["first", "copy"], "shown once");
  assert.deepEqual(bot.ran, ["a prompt written before the copy"]);
});

test("section 3, 5.12: an app whose folder is put back from a copy sends its file again with its prompt: shown once, run once [model]", () => {
  const { app, bot, seq } = world();
  const p = app.say({
    ...head("prompt"),
    to: bot.id,
    content: asks("see"),
    files: [{ bytes: Uint8Array.of(5, 5), type: "image/png", name: "s.png" }],
  });
  const copy = structuredClone(app.outbox);
  const file = p.files[0];
  assert.ok(file);
  bot.blobs.set(hex(file.id), file.blob);
  settle(seq, app, bot);
  app.outbox = copy;
  app.run = new Run(app.platform);
  app.flush(seq, E1, inc);
  settle(seq, app, bot);
  assert.equal(seq.items.filter((m) => rowOf(m.header) === "prompt").length, 2);
  assert.deepEqual(bot.ran, ["see"]);
  const [a, b] = seq.items.filter((m) => rowOf(m.header) === "prompt");
  assert.deepEqual(a?.header.blobs, b?.header.blobs, "one blob under both copies");
});

test("a bot built from a store that holds a start it never finished says the cut, with no call to restart (crash)", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc);
  for (const m of seq.items) bot.reader.read(m, bot.place, bot.fetch); // its start read back: "started", the process dies
  assert.deepEqual([...bot.reader.decided.values()], ["started"]);
  const reader = new BotReader(
    bot.platform,
    bot.id,
    inc,
    new Run(bot.platform),
    new Map(bot.reader.decided),
  );
  for (const m of seq.items) reader.read(m, bot.place, bot.fetch);
  const { notices } = reader.caughtUp();
  assert.deepEqual(named(notices), [["ended", hex(startOf(seq, p))]]);
  assert.equal(reader.decided.get(refKey(ref(app, p))), "cut");
});

test("5.12: the files a prompt was started with come with the run, opened, and are not fetched again", () => {
  const { app, bot, seq } = world();
  const p = app.say({
    ...head("prompt"),
    to: bot.id,
    content: asks("see"),
    files: [{ bytes: Uint8Array.of(7, 8, 9), type: "image/png", name: "s.png" }],
  });
  const file = p.files[0];
  assert.ok(file);
  bot.blobs.set(hex(file.id), file.blob);
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc);
  bot.fetch = () => "wait"; // the relay no longer answers
  const step = bot.reader.read(seq.items.at(-1) as Message, bot.place, bot.fetch);
  assert.equal(step.wait, undefined);
  assert.deepEqual(Array.from(step.run?.files[0] ?? []), [7, 8, 9]);
});

test("5.12: a prompt whose first file fails is said not read without asking for the next, and a decided prompt never waits", () => {
  const { app, bot, seq } = world();
  app.say({
    ...head("prompt"),
    to: bot.id,
    content: asks("see"),
    files: [
      { bytes: Uint8Array.of(1), type: "t", name: "a" },
      { bytes: Uint8Array.of(2), type: "t", name: "b" },
    ],
  });
  app.flush(seq, E1, inc);
  const asked: string[] = [];
  bot.fetch = (file) => {
    asked.push(hex(file.blob));
    return asked.length === 1 ? "gone" : "wait";
  };
  bot.read(seq);
  assert.equal(asked.length, 1);
  assert.deepEqual(
    bot.outbox.map((i) => rowOf(i)),
    ["not-run"],
  );
});

// A decision (messages design 5): `to` the bot, `re` a request of its own. It starts no turn and the
// bot writes nothing for it; the reader gives it at the end of the reading, and the caller takes it to
// the request it asked and still waits for, which is what the rig does.
const request = (bot: Bot) =>
  bot.ask({ ...head("request"), re: { device: bot.id, name: fill(60, 16) }, content: "{}" });
const reply = (app: Party, bot: Bot, asked: OutboxItem, content: string, over = {}) =>
  app.say({
    ...head("decision"),
    to: bot.id,
    re: { device: bot.id, name: asked.name },
    content: answered(content),
    ...over,
  });

test("decision: an answer to a request this run asked is taken once, with no start and nothing written [model]", () => {
  const { app, bot, seq } = world();
  const asked = request(bot);
  settle(seq, app, bot);
  reply(app, bot, asked, "yes");
  app.flush(seq, E1, inc);
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["yes"]);
  assert.deepEqual(rows(seq), ["request", "decision"]);
  assert.equal(bot.reader.decided.size, 0, "nothing of a decision is stored");
});

test("decision: it is given at the end of the reading alone, and `replying` says so until then", () => {
  const { app, bot, seq } = world();
  const asked = request(bot);
  settle(seq, app, bot);
  reply(app, bot, asked, "yes");
  app.flush(seq, E1, inc);
  const step = bot.reader.read(seq.items.at(-1) as Message, bot.place, bot.fetch);
  const re = { device: bot.id, name: asked.name };
  assert.deepEqual([step, bot.reader.replying(re)], [{}, true]);
  const { decisions } = bot.reader.caughtUp();
  assert.deepEqual(
    decisions.map((d) => d.answers && hex(d.answers.name)),
    [hex(asked.name)],
  );
  assert.deepEqual([bot.reader.replying(re), bot.reader.caughtUp().decisions], [false, []]);
});

test("decision: after a restart the request is not this run's, so its answer does nothing: the request is withdrawn [model]", () => {
  const { app, bot, seq } = world();
  const asked = request(bot);
  settle(seq, app, bot);
  reply(app, bot, asked, "yes");
  app.flush(seq, E1, inc);
  bot.restart();
  settle(seq, app, bot);
  assert.deepEqual([bot.ran, rows(seq)], [[], ["request", "decision", "outcome"]]);
});

test("decision, 5.8 condition 4: one addressed to one bot is not taken by another bot of the owner [model]", () => {
  const app = new Party();
  const [bot, other] = [new Bot(inc).owns(app), new Bot(inc).owns(app)];
  const seq = new Sequence();
  const asked = request(bot);
  settle(seq, app, bot, other);
  reply(app, bot, asked, "yes");
  app.flush(seq, E1, inc);
  settle(seq, app, bot, other);
  assert.deepEqual([bot.ran, other.ran], [["yes"], []]);
});

test("decision, 5.8 conditions 2 and 3: one of an ended epoch, or from a device the log shows removed, is not taken [model]", () => {
  const { app, bot, seq } = world();
  const asked = request(bot);
  settle(seq, app, bot);
  const m = () => seq.items.at(-1) as Message;
  reply(app, bot, asked, "yes");
  app.flush(seq, E1, inc);
  bot.reader.read(m(), { ...bot.place, epoch: epochOf(2) }, bot.fetch);
  const log = bot.place.log.slice(0, bot.place.length - 1) as LoggedEntry[];
  bot.reader.read(m(), { ...bot.place, log, length: 0 }, bot.fetch);
  assert.deepEqual(bot.reader.caughtUp().decisions, []);
});

test("decision: one read before its sender's removal is not taken at the end of the reading", () => {
  const { app, bot, seq } = world();
  const asked = request(bot);
  settle(seq, app, bot);
  reply(app, bot, asked, "yes");
  app.flush(seq, E1, inc);
  bot.reader.read(seq.items.at(-1) as Message, bot.place, bot.fetch);
  bot.reader.removed([app.id]);
  assert.deepEqual(bot.reader.caughtUp().decisions, []);
});

test("decision, messages design 11: one the bot cannot open, or whose answer it does not know, does nothing and says nothing", () => {
  const { app, bot, seq } = world();
  const asked = request(bot);
  settle(seq, app, bot);
  reply(app, bot, asked, "yes");
  app.flush(seq, E1, inc);
  bot.reader.read(seq.items.at(-1) as Message, { ...bot.place, key: undefined }, bot.fetch);
  reply(app, bot, asked, "x", { content: JSON.stringify({ answer: { type: "later" } }) });
  app.flush(seq, E1, inc);
  bot.reader.read(seq.items.at(-1) as Message, bot.place, bot.fetch);
  assert.deepEqual(bot.reader.caughtUp(bot.outbox, { item: () => true }), {
    notices: [],
    decisions: [],
  });
});

// Messages design 6: at a restart every turn is closed exactly once, and only at the end of the reading.
/** A turn of `bot` cut by a restart: its start is in the sequence and nothing closed it. */
function cutTurn() {
  const w = world();
  const prompt = w.app.say({ ...head("prompt"), to: w.bot.id, content: asks("p") });
  w.app.flush(w.seq, E1, inc);
  w.bot.read(w.seq);
  w.bot.flush(w.seq, E1, inc);
  w.bot.crashAfterStart = true;
  w.bot.read(w.seq); // its start read back: handed on, and the process dies
  w.bot.crashAfterStart = false;
  return { ...w, prompt, start: startOf(w.seq, prompt) };
}
const piece = (bot: Bot, start: Uint8Array, at: number, markdown: string) =>
  bot.say({
    ...head("piece"),
    re: { device: bot.id, name: start },
    thread: root,
    content: JSON.stringify({ at, markdown }),
  });
/** Reads what the sequence holds, without ending the reading. */
const readAll = (bot: Bot, seq: Sequence) => {
  for (const m of seq.items) bot.reader.read(m, bot.place, bot.fetch);
};

test("restart: nothing is written until the reading has ended, and then the cut turn is closed once, however often the bot restarts", () => {
  const { app, bot, seq } = cutTurn();
  bot.restart();
  const before = bot.outbox.length;
  for (const m of seq.items) assert.deepEqual(bot.reader.read(m, bot.place, bot.fetch), {});
  assert.equal(bot.outbox.length, before);
  const { notices } = bot.reader.caughtUp(bot.outbox);
  assert.deepEqual(whys(notices), [["ended", "restart"]]);
  assert.deepEqual(bot.reader.caughtUp(bot.outbox).notices, [], "said once in a run");
  for (const n of notices) bot.write(n);
  for (let i = 0; i < 3; i++) {
    bot.restart();
    settle(seq, app, bot);
  }
  assert.equal(rows(seq).filter((r) => r === "ended").length, 1);
});

test("restart: a closing item still in the outbox closes its turn", () => {
  const { bot, seq, start } = cutTurn();
  bot.restart();
  bot.say({ ...head("closing"), re: { device: bot.id, name: start }, thread: root, content: "{}" });
  readAll(bot, seq);
  assert.deepEqual(bot.reader.caughtUp(bot.outbox).notices, []);
});

test("restart: a turn that wrote texts is closed by one message that holds them, those still in the outbox too", () => {
  const { app, bot, seq, start } = cutTurn();
  piece(bot, start, 0, "one, ");
  piece(bot, start, 0, "and more");
  bot.flush(seq, E1, inc);
  bot.restart();
  piece(bot, start, 1, "two"); // queued, not sent
  readAll(bot, seq);
  const { notices } = bot.reader.caughtUp(bot.outbox);
  assert.deepEqual(named(notices), [["closing", hex(start)]]);
  assert.deepEqual(JSON.parse(notices[0]?.content as string), {
    texts: ["one, and more", "two"],
    ended: "restart",
  });
  for (const n of notices) bot.write(n);
  settle(seq, app, bot);
  assert.equal(rows(seq).filter((r) => r === "closing").length, 1);
});

test("restart: with a piece it cannot open the bot closes with no text, so that the pieces stay in view", () => {
  const { bot, seq, start } = cutTurn();
  piece(bot, start, 0, "one");
  bot.flush(seq, E1, inc);
  bot.restart();
  for (const m of seq.items) {
    const key = rowOf(m.header) === "piece" ? undefined : bot.place.key;
    bot.reader.read(m, { ...bot.place, key }, bot.fetch);
  }
  assert.deepEqual(whys(bot.reader.caughtUp(bot.outbox).notices), [["ended", "restart"]]);
});

test("restart: a turn the caller holds open, its work taken up again, is not closed", () => {
  const { app, bot, seq, prompt } = cutTurn();
  bot.restart();
  readAll(bot, seq);
  const running = { prompt: (p: { name: Uint8Array }) => hex(p.name) === hex(prompt.name) };
  assert.deepEqual(bot.reader.caughtUp(bot.outbox, running).notices, []);
  assert.deepEqual(bot.reader.turn(ref(app, prompt))?.texts, []);
  assert.deepEqual(whys(bot.reader.caughtUp(bot.outbox).notices), [["ended", "restart"]]);
});

test("restart: a turn taken up again keeps its start and its texts, those in the outbox included, over a new incarnation", () => {
  const { app, bot, seq, prompt, start } = cutTurn();
  piece(bot, start, 0, "one");
  bot.flush(seq, E1, inc);
  bot.restart();
  readAll(bot, seq);
  piece(bot, start, 1, "two"); // queued, not sent
  const taken = ref(app, prompt);
  bot.reader.newIncarnation(fill(2, 16), {
    prompt: (of) => hex(of.name) === hex(taken.name),
  });
  const turn = bot.reader.turn(taken, bot.outbox);
  assert.deepEqual([turn && hex(turn.start.name), turn?.texts], [hex(start), ["one", "two"]]);
  bot.reader.newIncarnation(fill(3, 16));
  assert.equal(bot.reader.turn(taken, bot.outbox), undefined, "not at work: read again");
});

test("a closing item the sequence no longer holds under a new incarnation is written again", () => {
  const { bot, seq, start } = cutTurn();
  bot.restart();
  readAll(bot, seq);
  const [end] = bot.reader.caughtUp(bot.outbox).notices;
  assert.ok(end);
  bot.write(end);
  bot.flush(seq, E1, inc);
  readAll(bot, seq);
  assert.deepEqual(bot.reader.caughtUp(bot.outbox).notices, [], "closed");
  seq.items.pop(); // the relay is back from before the closing item
  bot.outbox = [];
  bot.reader.newIncarnation(fill(2, 16));
  readAll(bot, seq);
  assert.deepEqual(named(bot.reader.caughtUp(bot.outbox).notices), [["ended", hex(start)]]);
});

for (const [ended, then] of [
  ["restart", "cut"],
  [undefined, "done"],
] as const)
  test(`a closing message read back with ended ${ended} leaves a cut prompt ${then}`, () => {
    const { app, bot, seq, prompt, start } = cutTurn();
    bot.say({
      ...head("closing"),
      re: { device: bot.id, name: start },
      thread: root,
      content: JSON.stringify({ texts: ["a"], ended }),
    });
    bot.flush(seq, E1, inc);
    bot.restart();
    readAll(bot, seq);
    assert.equal(bot.reader.decided.get(refKey(ref(app, prompt))), then);
  });

test("restart: a turn with no prompt that the caller does not hold open is closed, of whatever run its start is", () => {
  const { bot, seq } = world();
  const old = bot.say({ ...head("started"), thread: root, content: "{}" });
  bot.flush(seq, E1, inc);
  bot.restart();
  const mine = bot.say({ ...head("started"), content: "{}" });
  bot.flush(seq, E1, inc);
  readAll(bot, seq);
  const report = (start: { name: Uint8Array }) => hex(start.name) === hex(mine.name);
  const { notices } = bot.reader.caughtUp(bot.outbox, { report });
  assert.deepEqual(named(notices), [["ended", hex(old.name)]]);
  assert.deepEqual(notices[0]?.thread, root);
});

test("restart, #739: a bot that lost its store writes nothing for a prompt it answered", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  settle(seq, app, bot);
  const lost = new Bot(inc, new Map(), bot).owns(app);
  settle(seq, app, lost);
  assert.deepEqual([lost.ran, lost.outbox.map((i) => rowOf(i))], [[], []]);
});

test("restart: a tombstone of the bot's says that a prompt is over, or that a turn needs no end", () => {
  const { app, bot, seq } = world();
  const prompt = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.reader.tombstone({ sender: bot.id, re: ref(app, prompt) }); // its start, deleted
  readAll(bot, seq);
  assert.deepEqual(bot.reader.caughtUp().notices, []);

  const cut = cutTurn();
  cut.bot.restart();
  readAll(cut.bot, cut.seq);
  cut.bot.reader.tombstone({ sender: cut.bot.id, re: { device: cut.bot.id, name: cut.start } });
  assert.deepEqual(cut.bot.reader.caughtUp().notices, []);
});

test("messages design 11: an item addressed to the bot that it does not know, a prompt of a later version included, is said not run", () => {
  const later = JSON.stringify({ text: "p", later: true, needed: ["later"] });
  for (const [content, topic] of [
    [asks("p"), 200],
    [later, 0],
  ] as const) {
    const { app, bot, seq } = world();
    const item = app.say({ ...head("prompt"), to: bot.id, content });
    app.outbox = [{ ...item, topic }];
    settle(seq, app, bot);
    assert.deepEqual(bot.ran, []);
    const said = seq.items.filter((m) => rowOf(m.header) === "not-run");
    assert.equal(said.length, 1);
    assert.equal(hex(said[0]?.header.re?.name as Uint8Array), hex(item.name));
    assert.equal(bot.reader.decided.get(refKey(ref(app, item))), "unread");
  }
});

test("a pending prompt knows its channel, and forgetIf drops what the caller names: its start, read back, finds nothing to run", () => {
  const { app, bot, seq } = world();
  const other = fill(7, 32);
  app.say({ ...head("prompt"), to: bot.id, content: asks("in A") });
  app.flush(seq, E1, inc);
  app.say({ ...head("prompt"), to: bot.id, content: asks("in B") });
  app.flush(seq, E1, inc, other);
  bot.read(seq); // both pending, a start each in the outbox
  const channels: Uint8Array[] = [];
  bot.reader.forgetIf((prompt) => {
    channels.push(prompt.channel);
    return bytesEqual(prompt.channel, other);
  });
  assert.deepEqual(
    channels.map(hex).sort(),
    [hex(channel), hex(other)].sort(),
    "each prompt is asked with the channel its message is in",
  );
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["in A"], "the prompt forgotten is not run, the other is");
});

test("a prompt handed on is no longer pending: forgetIf has nothing to ask about it", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc);
  const step = bot.reader.read(seq.items[seq.items.length - 1] as Message, bot.place, bot.fetch); // its start read back
  assert.equal(step.run?.body.content, asks("p"));
  const asked: unknown[] = [];
  bot.reader.forgetIf((prompt) => {
    asked.push(prompt);
    return false;
  });
  assert.deepEqual(asked, []);
});

/** The root of a thread the prompts below are in (paged-history design 4.7). */
const root = { device: fill(40, 32), name: fill(41, 16) };
/** The `thread` of each message of `row` whose `re` gives `name`, in the sequence's order; `null` for a header with none. */
const threadsOf = (seq: Sequence, row: string, name: Uint8Array) =>
  seq.items
    .filter(
      (m) =>
        rowOf(m.header) === row && m.header.re !== undefined && hex(m.header.re.name) === hex(name),
    )
    .map((m) =>
      m.header.thread ? [hex(m.header.thread.device), hex(m.header.thread.name)] : null,
    );
const threadHex = (r: { device: Uint8Array; name: Uint8Array }) => [hex(r.device), hex(r.name)];

test("paged history 4.7, messages design 8: the bot's start and answer of a prompt in a thread carry its thread; of a root prompt the start carries none, and what names the start carries the prompt", () => {
  const { app, bot, seq } = world();
  const inside = app.say({ ...head("prompt"), to: bot.id, thread: root, content: asks("in") });
  const top = app.say({ ...head("prompt"), to: bot.id, content: asks("top") });
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["in", "top"]);
  assert.deepEqual(threadsOf(seq, "started", inside.name), [threadHex(root)]);
  assert.deepEqual(threadsOf(seq, "closing", startOf(seq, inside)), [threadHex(root)]);
  assert.deepEqual(threadsOf(seq, "started", top.name), [null]);
  assert.deepEqual(threadsOf(seq, "closing", startOf(seq, top)), [threadHex(ref(app, top))]);
});

test("paged history 4.7, messages design 8: a turn's end takes the thread of its prompt, the prompt itself for a root, and a not-read notice the thread of the prompt it names", () => {
  for (const thread of [root, undefined]) {
    const cut = world();
    const prompt = cut.app.say({ ...head("prompt"), to: cut.bot.id, thread, content: asks("p") });
    cut.bot.crashAfterStart = true;
    settle(cut.seq, cut.app, cut.bot);
    cut.bot.crashAfterStart = false;
    settle(cut.seq, cut.app, cut.bot);
    assert.deepEqual(
      threadsOf(cut.seq, "ended", startOf(cut.seq, prompt)),
      [threadHex(thread ?? ref(cut.app, prompt))],
      "the cut",
    );
  }
  const unread = world();
  const unreadPrompt = unread.app.say({
    ...head("prompt"),
    to: unread.bot.id,
    thread: root,
    content: asks("p"),
  });
  unread.app.flush(unread.seq, E1, inc);
  unread.bot.place = { ...unread.bot.place, key: undefined }; // the body cannot be opened: the header can be read
  unread.bot.read(unread.seq);
  unread.bot.flush(unread.seq, E1, inc);
  assert.deepEqual(threadsOf(unread.seq, "not-run", unreadPrompt.name), [threadHex(root)]);
});

// A removed device's authority (design 2026-12-22, M2; advisory GHSA-6w55-5m3h-wwr7).
test("removal: a pending prompt of a removed device is decided `removed` and said not read, with its own channel; its start, read back, runs nothing [model]", () => {
  const { app, bot, seq } = world();
  const other = fill(7, 32);
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc, other);
  bot.reader.read(seq.items[0] as Message, bot.place, bot.fetch); // pending, not started
  assert.deepEqual(bot.reader.removed([app.id]).map(hex), [hex(app.id)]);
  const { notices } = bot.reader.caughtUp();
  assert.deepEqual(named(notices), [["not-run", hex(p.name)]]);
  assert.equal(hex(notices[0]?.channel as Uint8Array), hex(other), "the prompt's own channel");
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "removed");
});

test("removal: a prompt whose start was already given is not also said not run, though the start is not yet in the outbox", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.reader.read(seq.items[0] as Message, bot.place, bot.fetch);
  assert.deepEqual(named(bot.reader.caughtUp().notices), [["started", hex(p.name)]]);
  bot.reader.removed([app.id]);
  assert.deepEqual(bot.reader.caughtUp().notices, []);
});

test("removal: only the devices not yet removed are returned, a replay of the removal says nothing more, and a new incarnation keeps the set", () => {
  const { app, bot } = world();
  const other = new Party();
  assert.deepEqual(bot.reader.removed([app.id]).map(hex), [hex(app.id)]);
  assert.deepEqual(bot.reader.removed([app.id, other.id]).map(hex), [hex(other.id)]);
  bot.reader.newIncarnation(fill(2, 16));
  assert.deepEqual(bot.reader.removed([app.id, other.id]), [], "a rewind says it again");
});

test("removal: a prompt another incarnation left aside is decided `removed` too, and keeps its channel", () => {
  const { app, seq } = world();
  const later = fill(2, 16);
  const bot = new Bot(later).owns(app);
  const other = fill(7, 32);
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc, other); // built under the earlier incarnation
  bot.reader.read(seq.items[0] as Message, bot.place, bot.fetch);
  bot.reader.removed([app.id]);
  const { notices } = bot.reader.caughtUp();
  assert.deepEqual(whys(notices), [["not-run", "removed"]]);
  assert.equal(hex(notices[0]?.channel as Uint8Array), hex(other));
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "removed");
  assert.deepEqual(
    bot.reader.caughtUp().notices,
    [],
    "said once, and not again as a plain not-read",
  );
});

test("removal: what the store already decided is left as it is", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.reader.decided.set(refKey(ref(app, p)), "cut"); // a deletion's cutNow can leave the key pending
  bot.reader.removed([app.id]);
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "cut");
});

test("removal: a prompt of a device that is not removed is not touched", () => {
  const { app, bot, seq } = world();
  const second = new Party();
  const q = app.say({ ...head("prompt"), to: bot.id, content: asks("q") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.reader.removed([second.id]);
  assert.equal(bot.reader.decided.get(refKey(ref(app, q))), undefined);
});

test("removal: the decision `removed` survives a restart, and the start of the earlier run read after it is no cut", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.reader.removed([app.id]);
  bot.flush(seq, E1, inc); // the start of this run lands
  bot.restart();
  bot.reader.removed([app.id]); // the reading says the removal again
  bot.read(seq);
  assert.deepEqual(bot.ran, []);
  assert.deepEqual(
    bot.outbox.map((i) => [rowOf(i), JSON.parse(i.content).ended]),
    [["ended", "removed"]],
    "read again under a new run: the turn its start opened is closed as removed",
  );
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "removed");
});

test("removal: `refuse` at the hand-on decides `removed` in place of `started` and gives the notice; a prompt of an active device is not refused", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc);
  const step = bot.reader.read(seq.items[seq.items.length - 1] as Message, bot.place, bot.fetch);
  const run = step.run;
  assert.ok(run, "its start read back: handed on, decided started");
  assert.equal(bot.reader.refuse(run), undefined, "its sender is active");
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "started");
  bot.reader.removed([app.id]);
  assert.deepEqual(named(bot.reader.refuse(run) ?? []), [["ended", hex(startOf(seq, p))]]);
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "removed");
  assert.deepEqual(bot.reader.refuse(run), [], "said once: a second call has nothing to say");
});

test("removal: `refuse` leaves a cut as it is and says nothing for it", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc);
  const run = bot.reader.read(seq.items[seq.items.length - 1] as Message, bot.place, bot.fetch).run;
  assert.ok(run);
  bot.reader.cutNow(run.ref);
  bot.reader.removed([app.id]);
  assert.deepEqual(bot.reader.refuse(run), []);
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "cut");
});

test("removal: a start read back for a prompt whose sender is removed is refused when the removal came first (a pass read again)", () => {
  const { app, bot, seq } = world();
  const p = app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc);
  bot.reader.removed([app.id]); // the removal of an earlier pass, whose set a rewind keeps
  bot.read(seq); // the prompt at its place, where the log still shows its sender active
  bot.flush(seq, E1, inc);
  const step = bot.reader.read(seq.items[seq.items.length - 1] as Message, bot.place, bot.fetch);
  assert.equal(step.run, undefined, "not handed on");
  assert.deepEqual(whys(bot.reader.caughtUp().notices), [["ended", "removed"]]);
  assert.equal(bot.reader.decided.get(refKey(ref(app, p))), "removed");
});

/** The run of one prompt of the app, handed on. */
function handedOn() {
  const w = world();
  w.app.say({ ...head("prompt"), to: w.bot.id, content: asks("p") });
  w.app.flush(w.seq, E1, inc);
  w.bot.read(w.seq);
  w.bot.flush(w.seq, E1, inc);
  const run = w.bot.reader.read(
    w.seq.items[w.seq.items.length - 1] as Message,
    w.bot.place,
    w.bot.fetch,
  ).run;
  assert.ok(run, "handed on");
  return { ...w, run };
}

test("removal: a turn the bot's own close ended says how: stopped, or removed", () => {
  const plain = handedOn();
  assert.deepEqual(whys(plain.bot.reader.cutNow(plain.run.ref)), [["ended", "stopped"]]);
  const removed = handedOn();
  assert.deepEqual(whys(removed.bot.reader.cutNow(removed.run.ref, "removed")), [
    ["ended", "removed"],
  ]);
});

test("a turn that wrote texts ends with a message that holds them, however the bot's own close ends it", () => {
  const closed = (notices: readonly Notice[]) =>
    notices.map((n) => [rowOf(n), JSON.parse(n.content as string)]);
  for (const how of ["stopped", "removed", "refused"] as const) {
    const { app, bot, seq, run } = handedOn();
    const start = startOf(seq, seq.items[0]?.header as unknown as OutboxItem);
    piece(bot, start, 0, "read back");
    bot.flush(seq, E1, inc);
    bot.reader.read(seq.items.at(-1) as Message, bot.place, bot.fetch);
    piece(bot, start, 1, "still queued");
    const ended = how === "stopped" ? "stopped" : "removed";
    if (how === "refused") bot.reader.removed([app.id]);
    const notices =
      how === "refused"
        ? (bot.reader.refuse(run, bot.outbox) ?? [])
        : bot.reader.cutNow(run.ref, ended, bot.outbox);
    assert.deepEqual(
      closed(notices),
      [["closing", { texts: ["read back", "still queued"], ended }]],
      how,
    );
  }
});

test("a turn whose closing item waits in the outbox is not closed again by the bot's own close", () => {
  const { bot, seq, run } = handedOn();
  const start = startOf(seq, seq.items[0]?.header as unknown as OutboxItem);
  bot.say({ ...head("closing"), re: { device: bot.id, name: start }, thread: root, content: "{}" });
  assert.deepEqual(bot.reader.cutNow(run.ref, "stopped", bot.outbox), []);
});

test("removal: a prompt with no start read back is said not run, and one whose start is in the sequence has its turn ended, both with the reason", () => {
  const { app, bot, seq } = world();
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc, fill(7, 32));
  bot.reader.read(seq.items[0] as Message, bot.place, bot.fetch);
  bot.reader.removed([app.id]);
  assert.deepEqual(whys(bot.reader.caughtUp().notices), [["not-run", "removed"]]);
  const hand = handedOn();
  hand.bot.reader.removed([hand.app.id]);
  assert.deepEqual(whys(hand.bot.reader.refuse(hand.run) ?? []), [["ended", "removed"]]);
  const after = world();
  after.app.say({ ...head("prompt"), to: after.bot.id, content: asks("p") });
  after.app.flush(after.seq, E1, inc);
  after.bot.reader.removed([after.app.id]);
  after.bot.read(after.seq);
  after.bot.flush(after.seq, E1, inc);
  const step = after.bot.reader.read(
    after.seq.items[after.seq.items.length - 1] as Message,
    after.bot.place,
    after.bot.fetch,
  );
  assert.equal(step.run, undefined);
  assert.deepEqual(whys(after.bot.reader.caughtUp().notices), [["ended", "removed"]]);
});

test("removal: a prompt another incarnation left aside is said not run with the reason, and one said at the end for any other reason has none", () => {
  const { app, seq } = world();
  const bot = new Bot(fill(2, 16)).owns(app);
  app.say({ ...head("prompt"), to: bot.id, content: asks("p") });
  app.flush(seq, E1, inc, fill(7, 32)); // built under the earlier incarnation
  bot.reader.read(seq.items[0] as Message, bot.place, bot.fetch);
  bot.reader.removed([app.id]);
  assert.deepEqual(whys(bot.reader.caughtUp().notices), [["not-run", "removed"]]);
  const other = world();
  const later = new Bot(fill(2, 16)).owns(other.app);
  other.app.say({ ...head("prompt"), to: later.id, content: asks("p") });
  other.app.flush(other.seq, E1, inc);
  for (const m of other.seq.items) later.reader.read(m, later.place, later.fetch);
  assert.deepEqual(whys(later.reader.caughtUp().notices), [["not-run", "relay-restarted"]]);
});

test("thread state design 4: a state field of an app, whatever its value, reaches no turn at the bot's reader, and the bot writes nothing back", () => {
  for (const state of WORK_STATES) {
    const { app, bot, seq } = world();
    const draft = fieldDraft(root, { slot: "state", state });
    assert.ok(draft.ok, state);
    app.say(draft.value);
    settle(seq, app, bot);
    assert.deepEqual(bot.ran, [], state);
    assert.deepEqual(rows(seq), ["state"], state);
  }
});

/** A control of the app's, as `do` says. */
const control = (to: Uint8Array, content: object = { do: "stop" }) => ({
  ...head("control"),
  to,
  content: JSON.stringify(content),
});
test("messages design 6: a control has a start like a prompt, and runs once", () => {
  const { app, bot, seq } = world();
  app.say(control(bot.id));
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["stop"]);
  assert.deepEqual(rows(seq), ["control", "started", "control-answer"]);
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, ["stop"]);
});

test("messages design 6: a control cut by a restart is answered that it is not known whether it was done", () => {
  const { app, bot, seq } = world();
  const c = app.say(control(bot.id));
  bot.crashAfterStart = true;
  settle(seq, app, bot);
  bot.crashAfterStart = false;
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, []);
  assert.deepEqual(rows(seq), ["control", "started", "control-answer"]);
  const answer = seq.items.at(-1) as Message;
  assert.equal(answer.header.re && hex(answer.header.re.name), hex(startOf(seq, c)));
  assert.equal(answer.header.thread && hex(answer.header.thread.name), hex(c.name));
});

/** What the answer of the one control of `asked`, cut by a restart, holds. */
function cutByRestart(asked: object, warning?: Bot["warning"]) {
  const { app, bot, seq } = world();
  if (warning) bot.warning = warning;
  app.say(control(bot.id, asked));
  bot.crashAfterStart = true;
  settle(seq, app, bot);
  bot.crashAfterStart = false;
  settle(seq, app, bot);
  const answer = seq.items.at(-1) as Message;
  assert.equal(rowOf(answer.header), "control-answer");
  assert.ok(bot.place.key);
  const opened = openMessage(bot.platform, bot.place.key, answer);
  assert.ok(opened.ok);
  return JSON.parse(opened.value.content);
}

test("a cut control's answer says the bot does not know, in a field and in words", () => {
  assert.deepEqual(cutByRestart({ panel: "files" }), {
    markdown: "Not known whether it was done.",
    unknown: true,
  });
});

test("a cut control's answer adds what the caller says of that control", () => {
  const warn = (control: { panel?: string | undefined }) =>
    control.panel === "issue" ? "Look first." : undefined;
  assert.deepEqual(cutByRestart({ panel: "issue", title: "t", body: "b" }, warn), {
    markdown: "Not known whether it was done. Look first.",
    unknown: true,
  });
});

test("messages design 6: the bot's own close of a control says the same, whatever ended it", () => {
  const { app, bot, seq } = world();
  app.say(control(bot.id));
  app.flush(seq, E1, inc);
  bot.read(seq);
  bot.flush(seq, E1, inc);
  const run = bot.reader.read(seq.items.at(-1) as Message, bot.place, bot.fetch).run;
  assert.ok(run?.control);
  for (const why of ["removed", "stopped"] as const) {
    const reader = new BotReader(bot.platform, bot.id, inc, new Run(bot.platform));
    for (const m of seq.items) reader.read(m, bot.place, bot.fetch);
    assert.deepEqual(
      reader.cutNow(run.ref, why).map((n) => [rowOf(n), JSON.parse(n.content)]),
      [["control-answer", { markdown: "Not known whether it was done.", unknown: true }]],
    );
  }
});

test("messages design 11: a control with a word this version does not know is said to need a newer bot", () => {
  const { app, bot, seq } = world();
  app.say(control(bot.id, { do: "restart-everything" }));
  settle(seq, app, bot);
  assert.deepEqual(bot.ran, []);
  assert.deepEqual(rows(seq), ["control", "not-run"]);
});
