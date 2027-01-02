// The sessions board's model (sessions board design 3, 4.2 and 9, thread state design 6): the groups and their order, the chip,
// the detail and the time of each row, the horizon that cuts the done group, the counts and the header's words, over
// synthetic channels. The words of a time are `reading/naming.test.ts`'s.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutboxItem } from "../../../app/host-interface.ts";
import {
  attentionOf,
  type Board,
  boardInputs,
  buildBoard,
  byChannel,
  headingLooks,
  moved,
  shownSession,
  unreadChannels,
  unreadThreads,
  visible,
  waitingTotal,
} from "../../../app/pages/requests/board/board.ts";
import {
  isBold,
  isPill,
  type Row,
  type RowTime,
  timeWords,
} from "../../../app/pages/requests/board/rows.ts";
import type { BotsPresence } from "../../../app/pages/shared/presence.ts";
import { listedChannels, waiting } from "../../../app/pages/shared/reading/derived.ts";
import { refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import { setOwn, takeArrangement } from "../../../app/pages/shared/reading/reading.ts";
import { codePoints, LIMIT, shown, shownLine } from "../../../src/notification/marks.ts";
import {
  type Chip,
  type Detail,
  detailParts,
  detailWords,
} from "../../../src/notification/request-detail.ts";
import { subjectOf } from "../../../src/notification/subject.ts";
import { head } from "../../../src/protocol/items.ts";
import { hexOf } from "../reading/fixtures.ts";
import { task } from "../rows/session.ts";
import {
  ALICE,
  at,
  BOT,
  BOT_ID,
  bash,
  Deck,
  keyOf,
  ONE,
  ONE_ID,
  PANELS,
  question,
  type Ref,
  shell,
  TWO,
  TWO_ID,
} from "./deck.ts";
import { loadedMarks, marksHost } from "./marks-host.ts";
import { COMMAND, FILE } from "./rig.ts";

const NOW = at(1000);
const UTC = { locale: "en-GB", timeZone: "UTC" };

interface Options {
  channels?: string[];
  done?: string[];
  floors?: [string, number][];
  marks?: Parameters<typeof buildBoard>[0]["marks"];
  drawn?: string;
}

function built(deck: Deck, options: Options = {}): Board {
  const channels = options.channels ?? [ONE_ID, TWO_ID];
  return buildBoard({
    reading: deck.reading,
    channels,
    history: { done: new Set(options.done ?? channels), floors: new Map(options.floors ?? []) },
    ...(options.marks && { marks: options.marks }),
    ...(options.drawn !== undefined && { drawn: options.drawn }),
  });
}

const titles = (rows: readonly Row[]) => rows.map((row) => row.title);
const chips = (rows: readonly Row[]) => rows.map((row) => row.chip);
const times = (rows: readonly Row[]) => rows.map((row) => row.time);
const byTitle = (rows: readonly Row[]) => new Map(rows.map((row) => [row.title, row]));
const turn = (seconds?: number): RowTime => ({
  is: "turn",
  ...(seconds !== undefined && { since: at(seconds) }),
});
const waitedAt = (seconds: number): RowTime => ({ is: "waited", at: at(seconds) });
const endedAt = (seconds: number): RowTime => ({ is: "ended", at: at(seconds) });

const placeOf = (ref: Ref, channel: string) => `${channel}/${keyOf(ref)}`;

/** An ended session marked done. */
function done(deck: Deck, title: string, channel: number, start: number, end: number): Ref {
  const root = deck.ended(title, channel, start, end);
  deck.state(root, channel, "done", end);
  return root;
}

// MARK: the groups and their order

test("the groups hold the threads that wait, run and end", () => {
  const deck = new Deck();
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.waiting("beta", question("Which name?"), ONE, 2, 20);
  const gamma = deck.prompt("gamma", ONE, 4);
  deck.start(gamma, ONE, 100);
  const delta = deck.prompt("delta", ONE, 5);
  deck.start(delta, ONE, 50);
  deck.ended("epsilon", ONE, 6, 30);
  deck.ended("zeta", ONE, 8, 40);
  const board = built(deck);
  assert.deepEqual(titles(board.waiting), ["alpha", "beta"], "the one waiting longest first");
  assert.deepEqual(titles(board.running), ["delta", "gamma"], "the longest turn first");
  assert.deepEqual(titles(board.active), ["zeta", "epsilon"], "the newest last reply first");
  assert.deepEqual(
    board.waiting.map((row) => row.group),
    ["waiting", "waiting"],
  );
  assert.deepEqual(times(board.running), [turn(50), turn(100)]);
  assert.deepEqual(times(board.waiting), [waitedAt(10), waitedAt(20)]);
  assert.deepEqual(times(board.active), [endedAt(40), endedAt(30)]);
  assert.deepEqual(chips(board.running), ["Running", "Running"]);
  assert.deepEqual(chips(board.active), ["Ended", "Ended"]);
  assert.equal(board.running[0]?.bot, BOT_ID);
  assert.equal(board.active[0]?.channel, ONE_ID);
  assert.equal(board.active[0]?.place, `${ONE_ID}/${board.active[0]?.thread}`);
});

test("a message whose first line is blanks is titled by the first that holds text", () => {
  const deck = new Deck();
  deck.ended("   \nfix the build", ONE, 0, 10);
  assert.deepEqual(titles(built(deck).active), ["fix the build"]);
});

test("rows of every channel join one order, and a tie keeps the list's order", () => {
  const deck = new Deck();
  deck.ended("in-two", TWO, 0, 50);
  deck.ended("in-one", ONE, 1, 50);
  deck.ended("newer-in-two", TWO, 2, 60);
  assert.deepEqual(titles(built(deck).active), ["newer-in-two", "in-one", "in-two"]);
  assert.deepEqual(titles(built(deck, { channels: [TWO_ID, ONE_ID] }).active), [
    "newer-in-two",
    "in-two",
    "in-one",
  ]);
});

test("a prompt never run, or answered as a word, is no session", () => {
  const deck = new Deck();
  const unread = deck.prompt("unread", ONE, 0);
  deck.notRead(unread, ONE, 1);
  const word = deck.prompt("word", ONE, 2);
  deck.start(word, ONE, 3);
  const ok = { texts: ["ok"], session: false };
  deck.send("closing", ONE, BOT, ok, 3, { re: deck.turn(word), thread: word });
  const board = built(deck);
  assert.deepEqual([...board.waiting, ...board.running, ...board.active], []);
});

test("the listed channels are the reading's by id, without the Panels one", () => {
  const deck = new Deck();
  deck.waiting("hidden", bash("x"), PANELS, 0, 1);
  deck.waiting("in-two", bash("y"), TWO, 2, 3);
  deck.waiting("in-one", bash("z"), ONE, 4, 5);
  const reading = takeArrangement(deck.reading, { panels: hexOf(PANELS, 32) });
  assert.deepEqual(listedChannels(reading), [ONE_ID, TWO_ID]);
  const board = buildBoard({
    reading,
    history: { done: new Set([ONE_ID, TWO_ID]), floors: new Map() },
  });
  assert.deepEqual(titles(board.waiting), ["in-two", "in-one"]);
  assert.equal(waitingTotal(reading), 2);
});

// MARK: the groups of a thread at rest

test("a thread at rest is in the group of its state; one that waits or runs is not", () => {
  const deck = new Deck();
  deck.ended("none written", ONE, 0, 10);
  deck.state(deck.ended("checked", ONE, 2, 20), ONE, "verify", 900);
  deck.state(deck.ended("ready", ONE, 3, 25), ONE, "publish", 900);
  done(deck, "closed", ONE, 4, 30);
  deck.state(deck.ended("from a newer app", ONE, 6, 40), ONE, "shipped", 900);
  deck.state(deck.waiting("asks", bash("x"), ONE, 8, 50), ONE, "done", 900);
  const running = deck.prompt("turning", ONE, 60);
  deck.start(running, ONE, 61);
  deck.state(running, ONE, "verify", 900);
  const board = built(deck);
  assert.deepEqual(titles(board.active), ["from a newer app", "none written"]);
  assert.deepEqual(titles(board.verify), ["checked"]);
  assert.deepEqual(titles(board.publish), ["ready"]);
  assert.deepEqual(titles(board.done), ["closed"]);
  assert.deepEqual(titles(board.waiting), ["asks"]);
  assert.deepEqual(titles(board.running), ["turning"]);
  assert.deepEqual(
    [...board.active, ...board.verify, ...board.publish, ...board.done].map((row) => row.group),
    ["active", "active", "verify", "publish", "done"],
  );
});

/** This device's pick of `value` in the thread of `root`, not read back yet: what a link that is down holds. */
const pick = (root: Ref, value: string): OutboxItem => ({
  name: hexOf(0x77, 16),
  ...head("state"),
  thread: refOfKey(keyOf(root)),
  re: { device: hexOf(ALICE, 32), name: hexOf(0xf0, 16) },
  content: JSON.stringify({ state: value }).padEnd(32),
  state: "waiting",
  files: [],
});

test("a state picked on this device moves the row before it is read back", () => {
  const deck = new Deck();
  const root = deck.ended("picked", ONE, 0, 10);
  const board = buildBoard({
    reading: deck.reading,
    history: { done: new Set([ONE_ID]), floors: new Map() },
    outboxes: { [ONE_ID]: [pick(root, "done")] },
  });
  assert.deepEqual(titles(board.done), ["picked"]);
  assert.deepEqual(board.active, []);
});

test("a thread set Done while the link is down has no dot: on its row, in the sidebar's and the lists', and to its tab", async () => {
  const deck = new Deck();
  const root = deck.ended("picked", ONE, 0, 10);
  const marks = await loadedMarks(marksHost(), () => 1000);
  const thread = deck.thread(root, ONE);
  const outbox = [pick(root, "done")];
  assert.equal(attentionOf(deck.reading, ONE_ID, thread, marks, undefined), "unread");
  assert.equal(unreadThreads(deck.reading, ONE_ID, marks, undefined), thread.key);
  assert.equal(unreadChannels(deck.reading, marks, undefined), ONE_ID);

  const board = buildBoard({
    reading: deck.reading,
    history: { done: new Set([ONE_ID]), floors: new Map() },
    marks,
    outboxes: { [ONE_ID]: outbox },
  });
  assert.deepEqual(
    board.done.map((row) => row.unread),
    [false],
  );
  assert.equal(attentionOf(deck.reading, ONE_ID, thread, marks, outbox), undefined);
  assert.equal(unreadThreads(deck.reading, ONE_ID, marks, outbox), "");
  assert.equal(unreadChannels(deck.reading, marks, { [ONE_ID]: outbox }), "");
});

// MARK: running, queued and the turn's start

test("a session whose newest prompt is sent is queued in running, after a turn", () => {
  const deck = new Deck();
  deck.prompt("later", ONE, 0);
  const busy = deck.prompt("busy", ONE, 1);
  deck.start(busy, ONE, 5);
  const board = built(deck);
  assert.deepEqual(titles(board.running), ["busy", "later"]);
  assert.deepEqual(chips(board.running), ["Running", "Queued"]);
  assert.deepEqual(board.running[1]?.time, waitedAt(0));
  assert.equal(timeWords(waitedAt(0), NOW, UTC), "22:13", "the clock it was sent at");
  assert.deepEqual(board.active, []);
});

test("queued rows are ordered by the time their prompt was sent, the oldest first", () => {
  const deck = new Deck();
  const newer = deck.ended("newer reply, newer prompt", ONE, 0, 600);
  deck.prompt("again", ONE, 900, newer);
  const older = deck.ended("older reply, older prompt", ONE, 0, 100);
  deck.prompt("again", ONE, 800, older);
  const board = built(deck);
  assert.deepEqual(chips(board.running), ["Queued", "Queued"]);
  assert.deepEqual(titles(board.running), [
    "older reply, older prompt",
    "newer reply, newer prompt",
  ]);
  assert.deepEqual(times(board.running), [waitedAt(800), waitedAt(900)]);
});

test("queued rows sent together keep the newest reply first, after a turn", () => {
  const deck = new Deck();
  const a = deck.ended("a", ONE, 0, 100);
  deck.prompt("again", ONE, 800, a);
  const b = deck.ended("b", ONE, 0, 600);
  deck.prompt("again", ONE, 800, b);
  const busy = deck.prompt("busy", ONE, 700);
  deck.start(busy, ONE, 710);
  assert.deepEqual(titles(built(deck).running), ["busy", "b", "a"]);
});

/** A session answered with no start of its turn held: what a row falls back to its own calls' times for. */
function unstarted(deck: Deck, text: string, seconds: number, answered: number): Ref {
  const root = deck.prompt(text, ONE, seconds);
  deck.answer(root, root, ONE, answered);
  return root;
}

/** A scheduled run's line in the thread of `root`, written at `seconds`, of a turn no prompt opened. */
const scheduled = (deck: Deck, root: Ref, seconds: number) => {
  const run = { at: 0, title: "Running scheduled task", status: "complete" };
  const line = { ...run, scheduledAt: at(seconds) };
  deck.send("line", ONE, BOT, line, seconds, { re: [BOT, 250], thread: root });
};

const running = (startedAt: number | null) =>
  task("Run: make", {
    status: "in_progress",
    startedAt: startedAt === null ? null : at(startedAt),
  });

test("the running group is turns, rows with no turn, then queued rows, in any order of arrival", () => {
  const sessions: ((deck: Deck) => void)[] = [
    (deck) => deck.start(deck.prompt("timed", ONE, 400), ONE, 900),
    (deck) => deck.start(deck.prompt("longer", ONE, 300), ONE, 500),
    (deck) => deck.line(running(null), unstarted(deck, "background old", 0, 10), ONE, 310),
    (deck) => deck.line(running(null), unstarted(deck, "background new", 20, 30), ONE, 610),
    (deck) => deck.prompt("again", ONE, 800, deck.ended("queued sent first", ONE, 40, 100)),
    (deck) => deck.prompt("again", ONE, 900, deck.ended("queued sent last", ONE, 50, 700)),
  ];
  const expected = [
    "longer",
    "timed",
    "background new",
    "background old",
    "queued sent first",
    "queued sent last",
  ];
  for (let shift = 0; shift < sessions.length; shift++) {
    const forward = sessions.map((_, i) => (i + shift) % sessions.length);
    for (const order of [forward, [...forward].reverse()]) {
      const deck = new Deck();
      for (const index of order) sessions[index]?.(deck);
      assert.deepEqual(titles(built(deck).running), expected, `arrived as ${order}`);
    }
  }
});

test("a queued prompt counts from when it was sent", () => {
  const deck = new Deck();
  deck.prompt("again", ONE, 900, deck.ended("old", ONE, 0, 10));
  const row = built(deck).running[0];
  assert.equal(row?.chip, "Queued");
  assert.deepEqual(row?.time, waitedAt(900));
});

test("an older prompt still running keeps the row running whatever is queued", () => {
  const deck = new Deck();
  const root = deck.prompt("busy", ONE, 0);
  deck.start(root, ONE, 10);
  deck.prompt("more", ONE, 20, root);
  const row = built(deck).running[0];
  assert.equal(row?.chip, "Running");
  assert.deepEqual(row?.time, turn(10));
});

test("a prompt no start names is queued, whatever title or text the bot wrote after it", () => {
  const deck = new Deck();
  const root = deck.prompt("Reply with ok", ONE, 0);
  deck.send("title", ONE, BOT, { title: "Reply with ok" }, 600, {
    thread: root,
    field: { slot: "title", senderKind: "bot" },
  });
  assert.deepEqual(chips(built(deck).running), ["Queued"]);
  const word = new Deck();
  const thread = word.ended("old", ONE, 0, 10);
  const asked = word.prompt("/model opus", ONE, 900, thread);
  word.send("text", ONE, BOT, { say: "tell", markdown: "Model set to opus." }, 901, { thread });
  assert.deepEqual(chips(built(word).running), ["Queued"]);
  word.start(asked, ONE, 902);
  word.answer(asked, thread, ONE, 903);
  assert.deepEqual(built(word).running, []);
  assert.deepEqual(chips(built(word).active), ["Ended"]);
});

test("a prompt to another bot queues nothing of the session", () => {
  const deck = new Deck();
  const root = deck.ended("old", ONE, 0, 10);
  deck.send("prompt", ONE, ALICE, { text: "and you" }, 900, { to: 9, thread: root });
  const board = built(deck);
  assert.deepEqual(board.running, []);
  assert.deepEqual(chips(board.active), ["Ended"]);
});

test("the turn counts from the newest running prompt's start", () => {
  const deck = new Deck();
  const root = deck.ended("first", ONE, 0, 5);
  deck.start(deck.prompt("second", ONE, 100, root), ONE, 130);
  assert.deepEqual(built(deck).running[0]?.time, turn(130));
});

// MARK: the time of a running row (#577): the work the owner's prompt started, background work included

test("a background call after the prompt's turn ended counts from the prompt's start", () => {
  const deck = new Deck();
  const root = deck.ended("work", ONE, 0, 10);
  deck.line(running(5), root, ONE, 11);
  assert.deepEqual(built(deck).running[0]?.time, turn(1));
});

test("a word the bot answered while a call runs leaves the time where it was", () => {
  const deck = new Deck();
  const root = deck.ended("work", ONE, 0, 10);
  deck.line(running(5), root, ONE, 11);
  const word = deck.prompt("/status", ONE, 300, root);
  deck.start(word, ONE, 301);
  deck.answer(word, root, ONE, 302);
  assert.deepEqual(built(deck).running[0]?.time, turn(1));
});

test("a prompt sent while a turn runs does not restart the time", () => {
  const deck = new Deck();
  const root = deck.prompt("first", ONE, 0);
  deck.start(root, ONE, 1);
  deck.start(deck.prompt("second", ONE, 50, root), ONE, 51);
  assert.deepEqual(built(deck).running[0]?.time, turn(1));
});

test("a new prompt while the first prompt's call still runs counts from the first", () => {
  const deck = new Deck();
  const root = deck.ended("work", ONE, 0, 10);
  deck.line(running(5), root, ONE, 11);
  deck.start(deck.prompt("again", ONE, 300, root), ONE, 301);
  assert.deepEqual(built(deck).running[0]?.time, turn(1));
});

test("a scheduled run's line after the prompt's work started restarts the time at the run", () => {
  const deck = new Deck();
  const root = deck.ended("work", ONE, 0, 10);
  scheduled(deck, root, 500);
  deck.line(running(510), root, ONE, 511);
  assert.deepEqual(built(deck).running[0]?.time, turn(500));
});

test("an open call with no start held for its prompt counts when it is older than the prompt's turn", () => {
  const deck = new Deck();
  const root = unstarted(deck, "background", 0, 5);
  deck.line(running(10), root, ONE, 11);
  deck.start(deck.prompt("timed", ONE, 400, root), ONE, 500);
  assert.deepEqual(built(deck).running[0]?.time, turn(10));
});

test("a scheduled run's line older than the work's start leaves the time at the start", () => {
  const deck = new Deck();
  const root = deck.prompt("work", ONE, 0);
  scheduled(deck, root, 5);
  deck.start(root, ONE, 10);
  assert.deepEqual(built(deck).running[0]?.time, turn(10));
});

test("a session with no start held counts from the oldest open line's start", () => {
  const deck = new Deck();
  const root = unstarted(deck, "background", 0, 10);
  deck.line(running(300), root, ONE, 310);
  deck.line(running(320), root, ONE, 330);
  const row = built(deck).running[0];
  assert.equal(row?.chip, "Running");
  assert.deepEqual(row?.time, turn(300));
  assert.equal(timeWords(turn(300), NOW), "11m 40s");
});

test("an open line with no time leaves the row with no time, after the timed ones", () => {
  const deck = new Deck();
  deck.line(running(null), unstarted(deck, "background", 0, 10), ONE, 310);
  deck.start(deck.prompt("timed", ONE, 400), ONE, 900);
  const board = built(deck);
  assert.deepEqual(titles(board.running), ["timed", "background"]);
  assert.deepEqual(board.running[1]?.time, turn());
  assert.equal(timeWords(turn(), NOW), undefined);
});

test("the words of a time", () => {
  assert.equal(timeWords(turn(1100), NOW), "0s", "a start after now");
  assert.equal(timeWords(turn(1000 - 38), NOW), "38s");
  assert.equal(timeWords(turn(1000 - 372), NOW), "6m 12s");
  const noon = Date.UTC(2026, 10, 22, 12);
  for (const is of ["ended", "waited"] as const) {
    const words = (ms: number) => timeWords({ is, at: ms }, noon, UTC);
    assert.equal(words(Date.UTC(2026, 10, 22, 9, 5)), "09:05", is);
    assert.equal(words(Date.UTC(2026, 10, 21, 23, 10)), "yesterday 23:10", is);
    assert.equal(words(Date.UTC(2026, 10, 19, 21, 30)), "19 Nov 21:30", is);
  }
});

// MARK: the ended chip

test("the ended chip comes from the newest prompt", () => {
  const deck = new Deck();
  const cut = deck.prompt("cut", ONE, 0);
  deck.start(cut, ONE, 1);
  deck.cut(cut, ONE, 2);
  const notRead = deck.ended("later-not-read", ONE, 10, 11);
  deck.notRead(deck.prompt("second", ONE, 12, notRead), ONE, 13);
  const recovered = deck.prompt("recovered", ONE, 20);
  deck.start(recovered, ONE, 21);
  deck.cut(recovered, ONE, 22);
  const third = deck.prompt("third", ONE, 23, recovered);
  deck.start(third, ONE, 24);
  deck.answer(third, recovered, ONE, 25);
  const rows = byTitle(built(deck).active);
  assert.equal(rows.get("cut")?.chip, "Interrupted");
  assert.equal(rows.get("later-not-read")?.chip, "Not run");
  assert.equal(rows.get("recovered")?.chip, "Ended");
});

// MARK: the request of a waiting row

test("the detail of an ended row says why a removal stopped or refused its newest prompt, and keeps the chip", () => {
  const deck = new Deck();
  const cut = deck.prompt("stopped", ONE, 0);
  deck.start(cut, ONE, 1);
  deck.cut(cut, ONE, 2, { ended: "removed" });
  const notRun = deck.ended("refused", ONE, 10, 11);
  deck.notRead(deck.prompt("second", ONE, 12, notRun), ONE, 13, { why: "removed" });
  const plain = deck.prompt("plain", ONE, 20);
  deck.start(plain, ONE, 21);
  deck.cut(plain, ONE, 22);
  const unknown = deck.prompt("unknown", ONE, 30);
  deck.start(unknown, ONE, 31);
  deck.cut(unknown, ONE, 32, { ended: "a later word" });
  const rows = byTitle(built(deck).active);
  assert.equal(rows.get("stopped")?.chip, "Interrupted");
  assert.deepEqual(rows.get("stopped")?.detail, {
    text: "Stopped: the device that started it was removed.",
    monospaced: false,
  });
  assert.equal(rows.get("refused")?.chip, "Not run");
  assert.deepEqual(rows.get("refused")?.detail, {
    text: "Not run: the device that sent it was removed.",
    monospaced: false,
  });
  assert.equal(rows.get("plain")?.detail, undefined, "a cut with no reason says none");
  assert.equal(rows.get("unknown")?.detail, undefined, "nor does one with a reason it cannot read");
});

test("the chip and the detail of each kind of request", () => {
  const deck = new Deck();
  deck.waiting("permission", bash("touch control.txt"), ONE, 0, 10);
  const edit = {
    type: "permission",
    toolName: "Edit",
    input: { file_path: "a.md" },
    subject: FILE,
  };
  deck.waiting("edit", edit, ONE, 1, 11);
  deck.waiting("mcp", { type: "permission", toolName: "mcp__x__run", input: {} }, ONE, 2, 12);
  deck.waiting("shell", shell("ls -la"), ONE, 3, 13);
  deck.waiting("question", question("Which name do you prefer?"), ONE, 4, 14);
  const setup = {
    type: "setup",
    models: [],
    efforts: [],
    bypassOffered: false,
    selection: { model: "default", effort: "default", bypass: false },
  };
  deck.waiting("setup", setup, ONE, 5, 15);
  deck.waiting("hold", { type: "hold", link: "x" }, ONE, 6, 16);
  deck.waiting("terminal", { type: "terminal", state: "idle" }, ONE, 7, 17);
  deck.waiting("unknown", { type: "mystery" }, ONE, 8, 18);
  deck.waiting("no-questions", { type: "question", questions: [] }, ONE, 9, 19);
  const rows = byTitle(built(deck).waiting);
  assert.equal(rows.size, 10);
  const chip = (name: string) => rows.get(name)?.chip;
  const detail = (name: string) => rows.get(name)?.detail;
  assert.equal(chip("permission"), "Needs approval");
  assert.deepEqual(detail("permission"), {
    lead: "Bash",
    text: "touch control.txt",
    monospaced: true,
  });
  assert.equal(chip("edit"), "Needs approval");
  assert.deepEqual(detail("edit"), {
    lead: "Edit",
    text: "a.md",
    monospaced: true,
  });
  assert.deepEqual(detail("mcp"), { text: "mcp__x__run", monospaced: false });
  assert.equal(chip("shell"), "Needs approval");
  assert.deepEqual(detail("shell"), { text: "ls -la", monospaced: true });
  assert.equal(chip("question"), "Asked you");
  assert.deepEqual(detail("question"), {
    text: "\u201cWhich name do you prefer?\u201d",
    monospaced: false,
  });
  assert.equal(chip("setup"), "Waiting for you", "an older bot's setup cannot be read");
  assert.equal(chip("hold"), "Asks to send");
  assert.equal(chip("terminal"), "Asks to take over");
  for (const name of ["setup", "hold", "terminal", "unknown", "no-questions"])
    assert.equal(detail(name), undefined, name);
  assert.equal(chip("unknown"), "Waiting for you", "a request this device cannot read still waits");
  assert.equal(rows.get("unknown")?.owner, undefined);
  assert.ok(rows.get("unknown")?.request);
  assert.deepEqual(rows.get("shell")?.owner, { is: "shell", command: "ls -la", folder: "/work" });
});

test("a permission's file is written from the channel's bound folder, which a later bind changes", () => {
  const deck = new Deck();
  const edit = {
    type: "permission",
    toolName: "Edit",
    input: { file_path: "/work/demo/a.md" },
    subject: FILE,
  };
  deck.waiting("edit", edit, ONE, 0, 10);
  assert.equal(built(deck).waiting[0]?.detail?.text, "/work/demo/a.md");
  const bind = deck.send("control", ONE, ALICE, { do: "set", folder: "/work/demo" }, 20, {
    to: BOT,
  });
  const start = deck.send("started", ONE, BOT, {}, 21, { re: bind });
  deck.send(
    "control-answer",
    ONE,
    BOT,
    { markdown: "Bound.", bind: { folder: "/work/demo", state: "usable", applied: true } },
    22,
    { re: start },
  );
  assert.equal(built(deck).waiting[0]?.detail?.text, "a.md");
});

test("a tool's name that hides a character is marked as code", () => {
  const deck = new Deck();
  deck.waiting("hidden", { type: "permission", toolName: "Re\u200bad", input: {} }, ONE, 0, 10);
  assert.equal(built(deck).waiting[0]?.detail?.text, "Re[U+200B]ad");
});

test("the row shows the oldest open request", () => {
  const deck = new Deck();
  const root = deck.waiting("two requests", bash("first"), ONE, 0, 10);
  deck.request(question("later?"), root, ONE, 20);
  const row = built(deck).waiting[0];
  assert.equal(row?.detail?.text, "first");
  assert.equal(row?.owner?.is, "permission");
  assert.equal(row?.request?.time, at(10));
  assert.deepEqual(row?.time, waitedAt(10));
});

test("a command's invisible characters are written as the card writes them", () => {
  const deck = new Deck();
  const command = "echo a\u202eb\u200bc";
  deck.waiting("permission", bash(command), ONE, 0, 10);
  deck.waiting("shell", shell(command), ONE, 1, 11);
  const rows = byTitle(built(deck).waiting);
  assert.equal(rows.get("permission")?.detail?.text, shown(command));
  assert.equal(rows.get("shell")?.detail?.text, "echo a[U+202E]b[U+200B]c");
});

test("a long command is cut in the middle as the card's subject is", () => {
  const deck = new Deck();
  const command = "a".repeat(3000) + "b".repeat(3000);
  deck.waiting("long", bash(command), ONE, 0, 10);
  const text = built(deck).waiting[0]?.detail?.text ?? "";
  assert.equal(text, shownLine(command));
  assert.equal(codePoints(text).length, LIMIT + 1);
  assert.ok(text.startsWith("aaa") && text.endsWith("bbb") && text.includes("\u2026"));
});

test("a line break of a command is a visible mark on the row, and only a line feed breaks it", () => {
  const cases: [string, string, string][] = [
    ["LF", "npm run check\nrm -rf x", "npm run check \u21b5 rm -rf x"],
    // A shell takes a carriage return and the two separators for letters of a word: they are numbers, never a break.
    ["CR", "npm run check\rrm -rf x", "npm run check[U+000D]rm -rf x"],
    ["CRLF", "npm run check\r\nrm -rf x", "npm run check[U+000D] \u21b5 rm -rf x"],
    ["LS", "npm run check\u2028rm -rf x", "npm run check[U+2028]rm -rf x"],
    ["PS", "npm run check\u2029rm -rf x", "npm run check[U+2029]rm -rf x"],
    ["two in a row", "a\n\nb", "a \u21b5  \u21b5 b"],
    ["LF then CR", "a\n\rb", "a \u21b5 [U+000D]b"],
    ["at the ends", "\nrm x\n", " \u21b5 rm x \u21b5 "],
    ["a hidden character beside a break", "a\u202e\nb", "a[U+202E] \u21b5 b"],
  ];
  for (const [name, command, expected] of cases) {
    const deck = new Deck();
    deck.waiting("permission", bash(command), ONE, 0, 10);
    deck.waiting("shell", shell(command), ONE, 1, 11);
    const file = {
      type: "permission",
      toolName: "Edit",
      input: { file_path: "a\r\n/etc/passwd" },
      subject: FILE,
    };
    deck.waiting("file", file, ONE, 2, 12);
    const rows = byTitle(built(deck).waiting);
    assert.equal(rows.get("permission")?.detail?.text, expected, name);
    assert.equal(rows.get("shell")?.detail?.text, expected, name);
    assert.equal(rows.get("file")?.detail?.text, "a \u21b5 /etc/passwd", name);
  }
});

const permission = (toolName: string, input: object, more: object = {}) => ({
  type: "permission",
  toolName,
  input,
  subject: subjectOf([COMMAND, FILE], input as Record<string, unknown>),
  ...more,
});

/** The notice of the one waiting row whose request is `request`, sent under the bot's `title`. */
function noticeOf(request: object, title = "Ask") {
  const deck = new Deck();
  const root = deck.prompt("asks", ONE, 0);
  deck.start(root, ONE, 1);
  deck.request(request, root, ONE, 10, title);
  return built(deck).waiting[0]?.detail?.notice;
}

test("a permission's row names what of the input it does not draw", () => {
  const more = (count: number, names: string) => ({ fixed: `+${count} more`, names });
  const cases: [string, object, object | undefined][] = [
    ["a command alone", permission("Bash", { command: "ls" }), undefined],
    [
      "what a command carries that changes nothing it runs",
      permission("Bash", { command: "ls", description: "List", timeout: 5 }),
      undefined,
    ],
    [
      "a field that does, whatever its value",
      permission("Bash", { command: "ls", dangerouslyDisableSandbox: false }),
      more(1, "dangerouslyDisableSandbox"),
    ],
    ["a file read in part", permission("Read", { file_path: "a", offset: 1, limit: 2 }), undefined],
    ["a file written", permission("Write", { file_path: "a", content: "x" }), more(1, "content")],
    [
      "offset beside a command is not a file's",
      permission("Bash", { command: "ls", offset: 1 }),
      more(1, "offset"),
    ],
    [
      "a file beside a command",
      permission("x", { command: "ls", file_path: "a" }),
      more(1, "file_path"),
    ],
    [
      "no field is drawn: every one counts, the first three by name",
      permission("mcp__x__run", { description: "d", a: 1, b: 2, c: 3 }),
      more(4, "a, b, c, \u2026"),
    ],
    [
      "a command that is no string is not drawn",
      permission("x", { command: 1 }),
      more(1, "command"),
    ],
    ["no input", permission("mcp__x__run", {}), undefined],
    [
      "a plan stands in place of the input",
      permission("ExitPlanMode", { plan: "p", planFilePath: "/f", other: 1 }, { plan: "p" }),
      more(1, "plan"),
    ],
    [
      "a name is one line, and what is drawn of it is cut at 40 with no number split",
      permission("x", { command: "ls", "a\nb\r\u2028": 1, [`${"n".repeat(39)}\u202e-tail`]: 2 }),
      more(2, `a\u21b5b[U+000D][U+2028], ${"n".repeat(39)}\u2026`),
    ],
    [
      "every character beyond printable ASCII is a number: none passes for the dot between two parts",
      permission("x", {
        command: "ls",
        "a\u00b7\u0387\u2027": 1,
        "b\u1427\ua78f\u02d1": 2,
        "c\u{12562} \u0323": 3,
      }),
      more(3, "a[U+00B7][U+0387][U+2027], b[U+1427][U+A78F][U+02D1], c[U+12562] [U+0323]"),
    ],
    [
      "a long name of numbers takes no more room than any other",
      permission("x", { command: "ls", ["\u65e5".repeat(40)]: 1 }),
      more(1, `${"[U+65E5]".repeat(5)}\u2026`),
    ],
  ];
  for (const [name, request, expected] of cases)
    assert.deepEqual(noticeOf(request), expected, name);
});

test("the bot's title says bypass follows: the notice says it first, and the agent's own title says nothing", () => {
  const plan = permission("ExitPlanMode", { plan: "p" }, { plan: "p" });
  assert.deepEqual(noticeOf(plan, "Ready? \u00b7 then bypass"), {
    fixed: "then bypass \u00b7 +1 more",
    names: "plan",
  });
  assert.deepEqual(noticeOf(bash("ls"), "Allow Bash? \u00b7 then bypass"), {
    fixed: "then bypass",
  });
  const forged = permission("Bash", { command: "ls" }, { title: "x \u00b7 then bypass" });
  assert.equal(noticeOf(forged, "Allow Bash?"), undefined);
});

test("a detail's parts come in the order they are read, with the dot between what is left out and the subject", () => {
  const notice = { fixed: "+2 more", names: "limit, query" };
  const tool: Detail = { text: "mcp__server__search", monospaced: false, notice };
  assert.deepEqual(detailParts(tool), [
    { is: "subject", text: "mcp__server__search", monospaced: false },
    { is: "dot" },
    { is: "notice", notice },
  ]);
  const command: Detail = { lead: "Bash", text: "npm test", monospaced: true, notice };
  assert.deepEqual(detailParts(command), [
    { is: "lead", text: "Bash" },
    { is: "notice", notice },
    { is: "dot" },
    { is: "subject", text: "npm test", monospaced: true },
  ]);
  assert.deepEqual(detailParts({ lead: "Bash", text: "ls", monospaced: true }), [
    { is: "lead", text: "Bash" },
    { is: "subject", text: "ls", monospaced: true },
  ]);
  assert.deepEqual(detailParts({ text: "ls", monospaced: true }), [
    { is: "subject", text: "ls", monospaced: true },
  ]);
  // What is spoken is the same words with no joint.
  assert.deepEqual(detailWords(command), ["Bash", "+2 more: limit, query", "npm test"]);
  assert.deepEqual(detailWords(tool), ["mcp__server__search", "+2 more: limit, query"]);
});

test("a long command with line breaks is cut after they are written and keeps its end", () => {
  const deck = new Deck();
  deck.waiting("long", bash(`${"a\n".repeat(3000)}TAILMARK`), ONE, 0, 10);
  const text = built(deck).waiting[0]?.detail?.text ?? "";
  assert.ok(!text.includes("\n"));
  assert.ok(text.endsWith("TAILMARK"));
  assert.ok(codePoints(text).length <= LIMIT + 1);
});

test("a long question is cut in the middle and keeps its quotes", () => {
  const deck = new Deck();
  const text = "a".repeat(3000) + "b".repeat(3000);
  deck.waiting("long", question(text), ONE, 0, 10);
  const detail = built(deck).waiting[0]?.detail?.text ?? "";
  assert.equal(detail, `\u201c${shownLine(text)}\u201d`);
  assert.equal(codePoints(detail).length, LIMIT + 3);
});

// MARK: the horizon

/** Two channels, neither with its first message held: `ONE` floors at a message of 100 s, `TWO` at one of 200 s. */
function floored() {
  const deck = new Deck();
  deck.send("channel-name", ONE, ALICE, undefined, 0);
  deck.waiting("old open root", bash("x"), ONE, 1, 2);
  const floorOne = deck.floor(ONE, 100);
  done(deck, "one-150", ONE, 140, 150);
  done(deck, "one-210", ONE, 205, 210);
  const floorTwo = deck.floor(TWO, 200);
  done(deck, "two-250", TWO, 240, 250);
  const floors: [string, number][] = [
    [ONE_ID, deck.position(floorOne)],
    [TWO_ID, deck.position(floorTwo)],
  ];
  return { deck, floors };
}

test("the horizon is the newest floor time, which an open root below it does not lower", () => {
  const { deck, floors } = floored();
  const board = built(deck, { done: [], floors });
  assert.equal(board.horizonChannel, TWO_ID);
  assert.deepEqual(titles(board.done), ["two-250", "one-210"]);
  assert.deepEqual(titles(board.waiting), ["old open root"]);
});

test("a row hidden below the horizon shows once its channel is done", () => {
  const { deck, floors } = floored();
  const afterTwo = built(deck, { done: [TWO_ID], floors });
  assert.equal(afterTwo.horizonChannel, ONE_ID);
  assert.deepEqual(titles(afterTwo.done), ["two-250", "one-210", "one-150"]);
  const every = built(deck, { done: [ONE_ID, TWO_ID], floors });
  assert.equal(every.horizonChannel, undefined);
  assert.equal(every.done.length, 3);
});

test("a row at the horizon exactly is shown", () => {
  const deck = new Deck();
  const floor = deck.floor(ONE, 100);
  done(deck, "edge", ONE, 90, 100);
  done(deck, "below", ONE, 90, 99);
  const floors: [string, number][] = [[ONE_ID, deck.position(floor)]];
  assert.deepEqual(titles(built(deck, { channels: [ONE_ID], done: [], floors }).done), ["edge"]);
});

test("a listed channel with no floor yet leaves no done row", () => {
  const { deck, floors } = floored();
  const one = floors.slice(0, 1);
  const board = built(deck, { done: [], floors: one });
  assert.deepEqual(board.done, []);
  assert.equal(board.horizonChannel, undefined);
  assert.equal(board.waiting.length, 1);
  const two = floors.slice(1);
  assert.deepEqual(built(deck, { done: [TWO_ID], floors: two }).done, []);
  assert.equal(built(deck, { done: [ONE_ID, TWO_ID] }).done.length, 3);
});

test("a floor above every held message is no floor time", () => {
  const deck = new Deck();
  done(deck, "only", ONE, 0, 10);
  const options = {
    channels: [ONE_ID],
    done: [],
    floors: [[ONE_ID, 10_000]] as [string, number][],
  };
  assert.deepEqual(built(deck, options).done, []);
});

test("a floor tie keeps the channel listed first", () => {
  const deck = new Deck();
  const a = deck.floor(ONE, 100);
  const b = deck.floor(TWO, 100);
  const floors: [string, number][] = [
    [ONE_ID, deck.position(a)],
    [TWO_ID, deck.position(b)],
  ];
  const board = built(deck, { channels: [TWO_ID, ONE_ID], done: [], floors });
  assert.equal(board.horizonChannel, TWO_ID);
});

test("a listed channel with nothing read lacks its floor unless it is done", () => {
  const deck = new Deck();
  done(deck, "here", ONE, 0, 10);
  const none = hexOf(0x44, 32);
  const whole = built(deck, { channels: [none, ONE_ID] });
  assert.deepEqual(titles(whole.done), ["here"]);
  const lacking = built(deck, { channels: [none, ONE_ID], done: [ONE_ID] });
  assert.deepEqual(lacking.done, []);
  assert.equal(lacking.horizonChannel, undefined);
});

test("the horizon cuts no row of the other groups", () => {
  const { deck, floors } = floored();
  deck.ended("open below", ONE, 1, 3);
  deck.state(deck.ended("checked below", ONE, 4, 5), ONE, "verify", 900);
  const board = built(deck, { done: [], floors });
  assert.deepEqual(titles(board.active), ["open below"]);
  assert.deepEqual(titles(board.verify), ["checked below"]);
  assert.deepEqual(titles(built(deck, { done: [], floors: floors.slice(0, 1) }).active), [
    "open below",
  ]);
});

test("the waiting total is the sum of the channels' badges", () => {
  const deck = new Deck();
  deck.waiting("a", bash("x"), ONE, 0, 1);
  deck.waiting("b", question("q"), ONE, 2, 3);
  deck.waiting("c", bash("y"), TWO, 4, 5);
  deck.ended("done", TWO, 6, 7);
  const badges = [...deck.reading.channels.values()].map(waiting);
  assert.deepEqual(badges, [2, 1]);
  assert.equal(waitingTotal(deck.reading), 3);
  assert.equal(waitingTotal(new Deck().reading), 0);
});

// MARK: the header's words

test("the summary leaves out the parts of zero and says one channel", () => {
  const deck = new Deck();
  assert.equal(built(deck).summary, "Nothing waiting, nothing running");
  deck.ended("ended", ONE, 0, 5);
  assert.equal(built(deck).summary, "Nothing waiting, nothing running");
  deck.start(deck.prompt("r1", ONE, 10), ONE, 11);
  deck.start(deck.prompt("r2", ONE, 12), ONE, 13);
  assert.equal(built(deck).summary, "2 running \u00b7 across 1 channel");
  deck.waiting("w", bash("x"), ONE, 20, 21);
  assert.equal(built(deck).summary, "1 waiting for you \u00b7 2 running \u00b7 across 1 channel");
  deck.waiting("w2", bash("x"), TWO, 22, 23);
  assert.equal(built(deck).summary, "2 waiting for you \u00b7 2 running \u00b7 across 2 channels");
});

test("the summary with waiting alone, and with a queued session", () => {
  const waits = new Deck();
  waits.waiting("w", bash("x"), TWO, 0, 1);
  assert.equal(built(waits).summary, "1 waiting for you \u00b7 across 1 channel");
  const queued = new Deck();
  queued.prompt("queued", ONE, 0);
  assert.equal(built(queued).summary, "1 running \u00b7 across 1 channel");
});

test("only the states that add information are a pill", () => {
  const pills: Chip[] = [
    "Needs approval",
    "Asked you",
    "Interrupted",
    "Not run",
    "Queued",
    "Asks to send",
    "Asks to take over",
  ];
  for (const chip of pills) assert.equal(isPill(chip), true, chip);
  for (const chip of ["Running", "Ended", "Waiting for you"] as const)
    assert.equal(isPill(chip), false, chip);
});

// MARK: the detail of a running and of an ended row

const line = (title: string, details: string | null = null, more: object = {}) =>
  task(title, { status: "in_progress", details, startedAt: at(300), ...more });

function runningWith(fields: object): Row | undefined {
  const deck = new Deck();
  deck.line(fields, deck.ended("check", ONE, 0, 10), ONE, 310);
  return built(deck).running[0];
}

test("a running row says what the open line does as the thread draws it", () => {
  const waits = line("Wait 60 seconds", "running in background", { task: true });
  assert.deepEqual(runningWith(waits)?.detail, {
    text: "Wait 60 seconds \u00b7 running in background",
    monospaced: false,
  });
  assert.deepEqual(
    runningWith(line("Running: npx biome check --write", "$ npx biome check --write"))?.detail,
    { lead: "Running", text: "npx biome check --write", monospaced: true },
  );
});

test("a running typed agent's task is prose, not code", () => {
  const agent = line("Agent(Fix the fold)", null, {
    agent: "Fix the fold",
    agentType: "implementer",
    task: true,
  });
  assert.deepEqual(runningWith(agent)?.detail, {
    lead: "implementer",
    text: "Fix the fold",
    monospaced: false,
  });
});

test("a running row's command is one line with a mark for each line break", () => {
  const command = "echo a\nrm -rf x\r\nls\u2028pwd";
  assert.deepEqual(runningWith(line(`Running: ${command}`, `$ ${command}`))?.detail, {
    lead: "Running",
    // A running call's title comes marked from the thread's line, where U+2028 is a blank and no line end.
    text: "echo a \u21b5 rm -rf x \u21b5 ls[U+2028]pwd",
    monospaced: true,
  });
});

test("a running call with no words has no detail", () => {
  const row = runningWith(line(""));
  assert.equal(row?.chip, "Running");
  assert.equal(row?.detail, undefined);
});

test("two open lines show the newest; a turn with none, and a queued row, show no detail", () => {
  const deck = new Deck();
  const root = deck.ended("two", ONE, 0, 10);
  deck.line(line("First"), root, ONE, 310);
  deck.line(line("Second"), root, ONE, 330);
  assert.equal(built(deck).running[0]?.detail?.text, "Second");
  deck.start(deck.prompt("plain", ONE, 400), ONE, 410);
  deck.prompt("later", ONE, 420);
  const rows = byTitle(built(deck).running);
  assert.equal(rows.get("plain")?.detail, undefined);
  assert.equal(rows.get("later")?.detail, undefined);
});

/** The detail of the ended row of a session answered with `markdown`. */
function replied(markdown: string) {
  const deck = new Deck();
  const root = deck.prompt("ask", ONE, 0);
  deck.start(root, ONE, 1);
  deck.answer(root, root, ONE, 20, markdown);
  return built(deck).active[0]?.detail;
}

test("an ended row's reply drops its block marks and its inline marks", () => {
  const cases: [string, string, string][] = [
    ["paragraphs", "**The folder** has 12 entries.\n\nSecond.", "The folder has 12 entries."],
    ["fence", "```bash\nnpm test\n```", "npm test"],
    ["fence with no language", "```\nnpm test\n```\n\nafter", "npm test"],
    ["heading", "## Summary\n\nAll green.", "Summary"],
    ["setext heading", "Summary\n=======\n\nAll green.", "Summary"],
    ["quote", "> Quoted **reply**\n> and more", "Quoted reply and more"],
    ["bullet list", "- **Fixed** the bug\n- Added a test", "Fixed the bug Added a test"],
    ["numbered list", "1. First\n2. Second", "First Second"],
    ["table", "| a | b |\n|---|---|\n| 1 | 2 |", "a b 1 2"],
    ["link", "See [the guide](https://example.com/guide) now", "See the guide now"],
    ["two lines", "one line\nsecond `line`", "one line second line"],
    ["a rule before the words", "\n---\n\n\nThe tests pass.", "The tests pass."],
    ["plain", "Done.", "Done."],
  ];
  for (const [name, markdown, expected] of cases)
    assert.deepEqual(replied(markdown), { text: expected, monospaced: false }, name);
});

test("an ended row's reply is cut after its Markdown is read", () => {
  const lead = "x".repeat(233);
  const link = "[the guide](https://example.com/a/very/long/address/of/a/guide)";
  assert.equal(replied(`${lead} ${link} and the rest`)?.text, `${lead} the gu`);
});

test("an enormous paragraph is bounded, and one with no word has no detail", () => {
  const text = replied("word *and* [a link](u) ".repeat(50_000))?.text ?? "";
  assert.ok(text.startsWith("word and a link word and"));
  assert.equal(text.length, 240);
  assert.equal(replied("---\n\n***\n\n```\n```"), undefined);
});

test("an ended row says the newest reply, and one with no reply none", () => {
  const deck = new Deck();
  const root = deck.prompt("ask", ONE, 0);
  deck.start(root, ONE, 1);
  deck.answer(root, root, ONE, 20, "One.");
  const again = deck.prompt("again", ONE, 30, root);
  deck.start(again, ONE, 31);
  deck.answer(again, root, ONE, 40, "Two.");
  assert.equal(built(deck).active[0]?.detail?.text, "Two.");
  deck.cut(deck.prompt("silent", TWO, 0), TWO, 5);
  assert.equal(byTitle(built(deck).active).get("silent")?.detail, undefined);
});

test("an ended row's reply is marked as prose, a marker never cut", () => {
  const text = replied(`a\u202eb${"c".repeat(5000)}`)?.text ?? "";
  assert.ok(text.startsWith("a[U+202E]b"));
  assert.ok(text.length <= 300);
  const edge = replied(`${"x".repeat(239)}\u202eafter`)?.text;
  assert.equal(edge, `${"x".repeat(239)}[U+202E]`);
});

test("a row whose thread did not change keeps its detail", () => {
  const deck = new Deck();
  deck.ended("ask", ONE, 0, 10);
  const first = built(deck).active[0]?.detail;
  deck.ended("other", TWO, 20, 30);
  assert.equal(byTitle(built(deck).active).get("ask")?.detail, first);
});

// MARK: the folded Done group

function sessions(count: number, value?: string): Deck {
  const deck = new Deck();
  for (let n = 0; n < count; n++) {
    const root = deck.ended(`e${n}`, ONE, n * 10, n * 10 + 5);
    if (value) deck.state(root, ONE, value, 900);
  }
  return deck;
}

test("the open groups are never folded, the newest first", () => {
  const board = built(sessions(12));
  assert.equal(visible(board, 0).length, 12);
  assert.equal(visible(board, 0)[0]?.title, "e11");
});

test("no done row is on screen while Done is folded, and open it shows as many as asked", () => {
  const deck = sessions(13, "done");
  deck.ended("open", ONE, 500, 510);
  const board = built(deck);
  assert.deepEqual(titles(visible(board, 0)), ["open"]);
  assert.deepEqual(titles(visible(board, 2)), ["open", "e12", "e11"]);
  assert.equal(visible(board, 20).length, 14);
});

test("the rows on screen are waiting, running, to verify, to publish, active, then done", () => {
  const deck = new Deck();
  done(deck, "d", ONE, 30, 40);
  deck.state(deck.ended("p", ONE, 22, 27), ONE, "publish", 900);
  deck.state(deck.ended("v", ONE, 20, 25), ONE, "verify", 900);
  deck.ended("a", ONE, 10, 15);
  deck.waiting("w", bash("x"), ONE, 0, 1);
  deck.start(deck.prompt("r", ONE, 2), ONE, 3);
  assert.deepEqual(titles(visible(built(deck), 20)), ["w", "r", "v", "p", "a", "d"]);
});

test("a board of only To publish rows has rows on screen, so it is not the empty board", () => {
  const deck = new Deck();
  deck.state(deck.ended("first", ONE, 0, 10), ONE, "publish", 900);
  deck.state(deck.ended("second", ONE, 1, 20), ONE, "publish", 900);
  const board = built(deck);
  assert.deepEqual(titles(visible(board, 0)), ["second", "first"]);
  // `blank` in view.tsx is `visible(...).length === 0 && board.done.length === 0`.
  assert.equal(board.done.length, 0);
  assert.notEqual(visible(board, 0).length, 0);
});

// MARK: what the history's board go reads

test("the board go reads the listed channels, the done sessions loaded and the horizon", () => {
  const { deck, floors } = floored();
  deck.ended("open", ONE, 500, 510);
  const history = { done: new Set<string>(), floors: new Map(floors) };
  assert.deepEqual(boardInputs({ reading: deck.reading, history }), {
    channels: [ONE_ID, TWO_ID],
    shownDone: 2,
    horizonChannel: TWO_ID,
  });
});

// MARK: the unread dot

test("only a row at rest with a reply not read is unread, never the drawn thread's", async () => {
  const deck = new Deck();
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.start(deck.prompt("gamma", ONE, 4), ONE, 100);
  const epsilon = deck.ended("epsilon", ONE, 6, 30);
  const zeta = deck.ended("zeta", TWO, 8, 40);
  const marks = await loadedMarks(marksHost(), () => 1000);
  const unread = (rows: readonly Row[]) => rows.map((row) => row.unread);
  const board = built(deck, { marks });
  assert.deepEqual(unread(board.active), [true, true]);
  assert.deepEqual(unread([...board.waiting, ...board.running]), [false, false]);
  assert.deepEqual(unread(built(deck).active), [false, false], "a window with no marks");
  marks.markRead(TWO_ID, deck.thread(zeta, TWO));
  assert.deepEqual(unread(built(deck, { marks }).active), [false, true]);
  const drawn = placeOf(epsilon, ONE_ID);
  assert.deepEqual(unread(built(deck, { marks, drawn }).active), [false, false]);
  assert.equal(marks.isUnread(ONE_ID, deck.thread(epsilon, ONE)), true, "the board marks nothing");
});

test("a row of each state but `Done` carries the unread dot", async () => {
  const deck = new Deck();
  deck.state(deck.ended("checked", ONE, 0, 10), ONE, "verify", 900);
  done(deck, "closed", ONE, 2, 20);
  const marks = await loadedMarks(marksHost(), () => 1000);
  const board = built(deck, { marks });
  assert.deepEqual(
    [...board.verify, ...board.done].map((row) => row.unread),
    [true, false],
  );
});

test("the title is bold while a session waits or runs, and for one at rest not read", async () => {
  const deck = new Deck();
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.start(deck.prompt("gamma", ONE, 4), ONE, 100);
  const read = deck.ended("epsilon", ONE, 6, 30);
  deck.ended("zeta", TWO, 8, 40);
  const marks = await loadedMarks(marksHost(), () => 1000);
  marks.markRead(ONE_ID, deck.thread(read, ONE));
  const board = built(deck, { marks });
  assert.deepEqual([...board.waiting, ...board.running].map(isBold), [true, true]);
  assert.deepEqual(titles(board.active), ["zeta", "epsilon"]);
  assert.deepEqual(board.active.map(isBold), [true, false]);
});

test("a thread's attention is what its row says: waiting in the waiting group, unread when the row is marked, none otherwise", async () => {
  const deck = new Deck();
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.start(deck.prompt("gamma", ONE, 4), ONE, 100);
  deck.ended("epsilon", ONE, 6, 30);
  const read = deck.ended("zeta", ONE, 8, 40);
  const done = deck.ended("eta", ONE, 9, 50);
  deck.state(done, ONE, "done", 60);
  const marks = await loadedMarks(marksHost(), () => 1000);
  marks.markRead(ONE_ID, deck.thread(read, ONE));
  const board = built(deck, { marks });
  const rows = [
    ...board.waiting,
    ...board.running,
    ...board.active,
    ...board.verify,
    ...board.done,
  ];
  assert.equal(rows.length, 5, "every session has a row");
  const seen = new Set<string | undefined>();
  for (const row of rows) {
    const thread = deck.reading.channels.get(row.channel)?.threads.get(row.thread);
    assert.ok(thread, row.title);
    const want = row.group === "waiting" ? "waiting" : row.unread ? "unread" : undefined;
    seen.add(want);
    assert.equal(attentionOf(deck.reading, row.channel, thread, marks, undefined), want, row.title);
  }
  assert.deepEqual([...seen].sort(), ["unread", "waiting", undefined], "every kind is met");
});

test("the channels the sidebar marks unread are those with a row the board marks", async () => {
  const deck = new Deck();
  const read = deck.ended("epsilon", ONE, 6, 30);
  const other = deck.ended("zeta", TWO, 8, 40);
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  const marks = await loadedMarks(marksHost(), () => 1000);
  assert.equal(unreadChannels(deck.reading, marks, undefined), [ONE_ID, TWO_ID].join(","));
  assert.equal(unreadThreads(deck.reading, ONE_ID, marks, undefined), deck.thread(read, ONE).key);
  marks.markRead(ONE_ID, deck.thread(read, ONE));
  assert.equal(unreadThreads(deck.reading, ONE_ID, marks, undefined), "");
  assert.equal(
    unreadChannels(deck.reading, marks, undefined),
    TWO_ID,
    "a waiting session is no unread one",
  );
  const drawn = `${TWO_ID}/${deck.thread(other, TWO).key}`;
  assert.equal(
    unreadChannels(deck.reading, marks, undefined, drawn),
    "",
    "the thread on screen is read",
  );
});

// MARK: the keyboard's selection

test("the selection moves across the groups and holds at the ends", () => {
  const deck = sessions(12, "done");
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.start(deck.prompt("gamma", ONE, 4), ONE, 100);
  const board = built(deck);
  const rows = visible(board, 10).map((row) => row.place);
  assert.equal(rows.length, 12);
  assert.equal(visible(board, 20).length, 14);
  assert.equal(moved(rows[0], 1, rows), rows[1]);
  assert.equal(moved(rows[1], 1, rows), rows[2]);
  assert.equal(moved(rows[2], -1, rows), rows[1]);
  assert.equal(moved(rows[0], -1, rows), rows[0]);
  assert.equal(moved(rows[11], 1, rows), rows[11]);
  const hidden = board.done[11]?.place;
  for (const step of [1, -1]) {
    assert.equal(moved(undefined, step, rows), rows[0]);
    assert.equal(moved(hidden, step, rows), rows[0], "a row folded away is no selection");
  }
  assert.equal(moved(rows[0], 1, []), undefined);
});

// MARK: a session whose bot is offline

const presence = (
  present: readonly string[] | null,
  { light = "connected", active = [BOT_ID] }: { light?: string; active?: readonly string[] } = {},
) => ({ light, present, activeBots: new Set(active) }) as BotsPresence;

const seen = (deck: Deck, told?: BotsPresence): Board =>
  buildBoard({
    reading: deck.reading,
    history: { done: new Set([ONE_ID, TWO_ID]), floors: new Map() },
    ...(told && { presence: told }),
  });

/** A session whose turn runs a call, one the bot works on aside, one queued and one waiting. */
function mixed(): Deck {
  const deck = new Deck();
  const turning = deck.prompt("turning", ONE, 300);
  deck.start(turning, ONE, 301);
  deck.line(line("Run the tests"), turning, ONE, 310);
  const aside = deck.ended("aside", ONE, 0, 30);
  deck.working([aside], ONE, 60);
  deck.prompt("queued", TWO, 400);
  deck.waiting("asks", bash("ls"), TWO, 500, 510);
  return deck;
}

test("a thread's session is what its row says: the pick at rest, `Bot offline` for a running one whose bot is away", () => {
  const deck = mixed();
  const rested = deck.ended("rested", ONE, 600, 610);
  const outboxes = { [ONE_ID]: [pick(rested, "verify")] };
  const told = presence([]);
  const board = buildBoard({
    reading: deck.reading,
    history: { done: new Set([ONE_ID, TWO_ID]), floors: new Map() },
    presence: told,
    outboxes,
  });
  const rows = [...board.waiting, ...board.running, ...board.active, ...board.verify];
  assert.equal(rows.length, 5);
  for (const { channel: id, thread: key, place, unread: _, ...row } of rows) {
    const channel = deck.reading.channels.get(id);
    const thread = channel?.threads.get(key);
    assert.ok(channel && thread, place);
    assert.deepEqual(shownSession(thread, channel, outboxes[id], told), row, row.title);
  }
  assert.deepEqual(
    board.verify.map((row) => row.title),
    ["rested"],
  );
});

test("a running session whose bot is offline keeps its group and says so, with no detail and no running time", () => {
  const rows = byTitle(seen(mixed(), presence([])).running);
  for (const title of ["turning", "aside"]) {
    const row = rows.get(title);
    assert.equal(row?.chip, "Bot offline", title);
    assert.equal(row?.group, "running", title);
    assert.equal(row?.detail, undefined, title);
    assert.deepEqual(row?.time, turn(), title);
  }
  assert.equal(isPill("Bot offline"), true);
});

test("a queued session and a waiting one say what they said, and the counts do not change", () => {
  const deck = mixed();
  const board = seen(deck, presence([]));
  assert.equal(byTitle(board.running).get("queued")?.chip, "Queued");
  assert.deepEqual(board.waiting, seen(deck).waiting);
  assert.equal(board.summary, seen(deck).summary);
  assert.equal(board.running.length, seen(deck).running.length);
});

test("a bot that is online, of unknown light or not an active bot changes no row", () => {
  const deck = mixed();
  const plain = seen(deck).running;
  for (const told of [
    presence([BOT_ID]),
    presence(null),
    presence([], { light: "reconnecting" }),
    presence([], { active: [] }),
  ])
    assert.deepEqual(seen(deck, told).running, plain);
});

test("a removed bot's session is not running, and so is not drawn offline", () => {
  const deck = new Deck();
  deck.start(deck.prompt("turning", ONE, 300), ONE, 301);
  deck.reading = setOwn(deck.reading, new Set([hexOf(ALICE, 32)]), new Set(), new Set([BOT_ID]));
  const board = seen(deck, presence([], { active: [] }));
  assert.ok(!chips(board.running).includes("Bot offline"));
  assert.ok(!chips(board.running).includes("Running"));
});

test("a change of presence alone changes the rows of the same reading, both ways", () => {
  const deck = mixed();
  const chip = (told: BotsPresence) => byTitle(seen(deck, told).running).get("turning")?.chip;
  assert.equal(chip(presence([BOT_ID])), "Running");
  assert.equal(chip(presence([])), "Bot offline");
  assert.equal(chip(presence([BOT_ID])), "Running");
});

// MARK: the headings

test("a group's rows stand by channel, the channels in the order of their first row", () => {
  const deck = new Deck();
  deck.ended("two-older", TWO, 0, 10);
  deck.ended("one", ONE, 1, 20);
  deck.ended("two-newest", TWO, 2, 30);
  const of = (rows: readonly Row[]) =>
    byChannel(rows).map((group) => [group.channel, titles(group.rows)]);
  assert.deepEqual(of(built(deck).active), [
    [TWO_ID, ["two-newest", "two-older"]],
    [ONE_ID, ["one"]],
  ]);
  assert.deepEqual(of([]), []);
});

const SECOND_BOT = 4;
const SECOND_BOT_ID = hexOf(SECOND_BOT, 32);

/** A session of a second bot's in `channel`, ended. */
function endedBySecond(deck: Deck, title: string, channel: number, start: number): Ref {
  deck.reading = setOwn(
    deck.reading,
    new Set([hexOf(ALICE, 32)]),
    new Set([BOT_ID, SECOND_BOT_ID]),
  );
  const root = deck.send("prompt", channel, ALICE, { text: title }, start, { to: SECOND_BOT });
  const turn = deck.send("started", channel, SECOND_BOT, {}, start + 1, { re: root });
  const done = { texts: ["Done."] };
  deck.send("closing", channel, SECOND_BOT, done, start + 2, { re: turn, thread: root });
  return root;
}

test("a heading names the bot only while every session of the channel on the board is of one, Done's included", () => {
  const deck = new Deck();
  deck.ended("first", ONE, 0, 10);
  deck.ended("other channel", TWO, 1, 11);
  const botOf = (channel: string) => headingLooks(built(deck), deck.reading)(channel).bot;
  assert.equal(botOf(ONE_ID), BOT_ID);
  const second = endedBySecond(deck, "second", ONE, 20);
  assert.equal(botOf(ONE_ID), undefined, "two bots");
  assert.equal(botOf(TWO_ID), BOT_ID, "the other channel keeps its own");
  deck.state(second, ONE, "done", 30);
  assert.equal(botOf(ONE_ID), undefined, "a Done row counts, shown or not");
});

test("the sections are left out while every session of the board shares them, else each heading has its own", () => {
  const deck = new Deck();
  deck.ended("first", ONE, 0, 10);
  deck.ended("second", TWO, 1, 11);
  const sections = (list: readonly (readonly [string, readonly string[]])[]) => {
    deck.reading = takeArrangement(deck.reading, {
      sections: list.map(([name, channels], index) => ({
        id: hexOf(0x50 + index, 32),
        name,
        channels: [...channels],
      })),
    });
  };
  const paths = () => {
    const look = headingLooks(built(deck), deck.reading);
    return [look(ONE_ID).path, look(TWO_ID).path];
  };
  sections([["Work", [ONE_ID, TWO_ID]]]);
  assert.deepEqual(paths(), [[], []], "one section");
  sections([["Work", [ONE_ID]]]);
  assert.deepEqual(paths(), [["Work"], []], "one channel in no section");
  sections([
    ["Work", [ONE_ID]],
    ["Play", [TWO_ID]],
  ]);
  assert.deepEqual(paths(), [["Work"], ["Play"]]);
  const third = deck.ended("third", TWO, 2, 12);
  deck.state(third, TWO, "done", 13);
  sections([
    ["Work", [ONE_ID]],
    ["Play", [TWO_ID]],
  ]);
  assert.deepEqual(paths(), [["Work"], ["Play"]], "a Done row's channel counts");
});

test("a session with no title of its own and no text in its opening message reads Untitled session", () => {
  const deck = new Deck();
  deck.ended("", ONE, 0, 10);
  deck.ended("  \n ", ONE, 20, 30);
  deck.ended("a title", ONE, 40, 50);
  assert.deepEqual(titles(built(deck).active), ["a title", "Untitled session", "Untitled session"]);
});
