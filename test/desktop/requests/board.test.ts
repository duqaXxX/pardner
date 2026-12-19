// The sessions board's model (sessions board design 3, 4.2 and 9): the groups and their order, the chip,
// the detail and the time of each row, the horizon that cuts the ended group, Recent's completeness, the counts and the header's words, over
// synthetic channels. The words of a time are `reading/naming.test.ts`'s.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Board,
  boardInputs,
  buildBoard,
  endedCount,
  listedChannels,
  moved,
  recentIsComplete,
  regrouped,
  showMoreWords,
  unreadChannels,
  unreadThreads,
  visible,
  waitingTotal,
} from "../../../desktop/pages/requests/board/board.ts";
import {
  type Chip,
  isBold,
  isPill,
  type Row,
  type RowTime,
  timeWords,
} from "../../../desktop/pages/requests/board/rows.ts";
import { LIMIT, shownLine, toolSubject } from "../../../desktop/pages/requests/cards/text.ts";
import { codePoints, shown } from "../../../desktop/pages/shared/markdown/marks.ts";
import type { BotsPresence } from "../../../desktop/pages/shared/presence.ts";
import { waiting } from "../../../desktop/pages/shared/reading/derived.ts";
import { setOwn, takeArrangement } from "../../../desktop/pages/shared/reading/reading.ts";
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

const HOUR = 3600;
const NOW = at(1000);
/** A day after the deck's first minutes: its ended rows are older than Recent's six hours. */
const LATER = at(1000 + 86_400);

interface Options {
  channels?: string[];
  done?: string[];
  floors?: [string, number][];
  now?: number;
  marks?: Parameters<typeof buildBoard>[0]["marks"];
  drawn?: string;
}

function built(deck: Deck, options: Options = {}): Board {
  const channels = options.channels ?? [ONE_ID, TWO_ID];
  return buildBoard({
    reading: deck.reading,
    channels,
    history: { done: new Set(options.done ?? channels), floors: new Map(options.floors ?? []) },
    now: options.now ?? LATER,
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
  assert.deepEqual(titles(board.ended), ["zeta", "epsilon"], "the newest last reply first");
  assert.deepEqual(
    board.waiting.map((row) => row.group),
    ["waiting", "waiting"],
  );
  assert.deepEqual(times(board.running), [turn(50), turn(100)]);
  assert.deepEqual(times(board.waiting), [waitedAt(10), waitedAt(20)]);
  assert.deepEqual(times(board.ended), [endedAt(40), endedAt(30)]);
  assert.deepEqual(chips(board.running), ["Running", "Running"]);
  assert.deepEqual(chips(board.ended), ["Ended", "Ended"]);
  assert.equal(board.running[0]?.bot, BOT_ID);
  assert.equal(board.ended[0]?.channel, ONE_ID);
  assert.equal(board.ended[0]?.place, `${ONE_ID}/${board.ended[0]?.thread}`);
});

test("rows of every channel join one order, and a tie keeps the list's order", () => {
  const deck = new Deck();
  deck.ended("in-two", TWO, 0, 50);
  deck.ended("in-one", ONE, 1, 50);
  deck.ended("newer-in-two", TWO, 2, 60);
  assert.deepEqual(titles(built(deck).ended), ["newer-in-two", "in-one", "in-two"]);
  assert.deepEqual(titles(built(deck, { channels: [TWO_ID, ONE_ID] }).ended), [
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
  deck.send(5, ONE, BOT, { markdown: "ok", session: false }, 3, { re: word, thread: word });
  const board = built(deck);
  assert.deepEqual([...board.waiting, ...board.running, ...board.ended], []);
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
    now: LATER,
  });
  assert.deepEqual(titles(board.waiting), ["in-two", "in-one"]);
  assert.equal(board.waitingTotal, 2);
  assert.equal(waitingTotal(reading), 2);
});

// MARK: running, queued and the turn's start

test("a session whose newest prompt is sent is queued in running, after a turn", () => {
  const deck = new Deck();
  deck.prompt("later", ONE, 0);
  const busy = deck.prompt("busy", ONE, 1);
  deck.start(busy, ONE, 5);
  const board = built(deck, { now: NOW });
  assert.deepEqual(titles(board.running), ["busy", "later"]);
  assert.deepEqual(chips(board.running), ["Running", "Queued"]);
  assert.deepEqual(board.running[1]?.time, waitedAt(0));
  assert.equal(timeWords(waitedAt(0), NOW), "16 min ago");
  assert.deepEqual(board.ended, []);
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

const running = (startedAt: number | null) =>
  task("Run: make", {
    status: "in_progress",
    startedAt: startedAt === null ? null : at(startedAt),
  });

test("the running group is turns, rows with no turn, then queued rows, in any order of arrival", () => {
  const sessions: ((deck: Deck) => void)[] = [
    (deck) => deck.start(deck.prompt("timed", ONE, 400), ONE, 900),
    (deck) => deck.start(deck.prompt("longer", ONE, 300), ONE, 500),
    (deck) => deck.line(running(null), deck.ended("background old", ONE, 0, 10), ONE, 310),
    (deck) => deck.line(running(null), deck.ended("background new", ONE, 20, 30), ONE, 610),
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
  const row = built(deck, { now: NOW }).running[0];
  assert.equal(row?.chip, "Queued");
  assert.deepEqual(row?.time, waitedAt(900));
});

test("an older prompt still running keeps the row running whatever is queued", () => {
  const deck = new Deck();
  const root = deck.prompt("busy", ONE, 0);
  deck.start(root, ONE, 10);
  deck.prompt("more", ONE, 20, root);
  const row = built(deck, { now: NOW }).running[0];
  assert.equal(row?.chip, "Running");
  assert.deepEqual(row?.time, turn(10));
});

test("a root held without its answer but settled by the bot is no queued row", () => {
  const deck = new Deck();
  const root = deck.prompt("Reply with ok", ONE, 0);
  deck.send(1, ONE, BOT, { say: "title", markdown: "Reply with ok" }, 600, { thread: root });
  const board = built(deck);
  assert.deepEqual(board.running, []);
  assert.deepEqual(chips(board.ended), ["Ended"]);
  assert.equal(board.summary, "Nothing waiting, nothing running");
});

test("a word the bot answered in the thread is no queued row", () => {
  const deck = new Deck();
  const root = deck.ended("old", ONE, 0, 10);
  deck.prompt("/model opus", ONE, 900, root);
  deck.send(1, ONE, BOT, { say: "tell", markdown: "Model set to opus." }, 901, { thread: root });
  const board = built(deck);
  assert.deepEqual(board.running, []);
  assert.deepEqual(chips(board.ended), ["Ended"]);
});

test("the turn counts from the newest running prompt's start", () => {
  const deck = new Deck();
  const root = deck.ended("first", ONE, 0, 5);
  deck.start(deck.prompt("second", ONE, 100, root), ONE, 130);
  assert.deepEqual(built(deck).running[0]?.time, turn(130));
});

test("a session running on open lines alone counts from the oldest line's start", () => {
  const deck = new Deck();
  const root = deck.ended("background", ONE, 0, 10);
  deck.line(running(300), root, ONE, 310);
  deck.line(running(320), root, ONE, 330);
  const row = built(deck).running[0];
  assert.equal(row?.chip, "Running");
  assert.deepEqual(row?.time, turn(300));
  assert.equal(timeWords(turn(300), NOW), "11m 40s");
});

test("an open line with no time leaves the row with no time, after the timed ones", () => {
  const deck = new Deck();
  deck.line(running(null), deck.ended("background", ONE, 0, 10), ONE, 310);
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
  assert.equal(timeWords(waitedAt(1000 - 840), NOW), "14 min ago");
  const region = { locale: "en-GB", timeZone: "UTC" };
  const noon = Date.UTC(2026, 10, 22, 12);
  const ended = (ms: number) => timeWords({ is: "ended", at: ms }, noon, region);
  assert.equal(ended(Date.UTC(2026, 10, 22, 9, 5)), "09:05");
  assert.equal(ended(Date.UTC(2026, 10, 21, 9, 5)), "yesterday");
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
  const rows = byTitle(built(deck).ended);
  assert.equal(rows.get("cut")?.chip, "Interrupted");
  assert.equal(rows.get("later-not-read")?.chip, "Not run");
  assert.equal(rows.get("recovered")?.chip, "Ended");
});

// MARK: the request of a waiting row

test("the chip and the detail of each kind of request", () => {
  const deck = new Deck();
  deck.waiting("permission", bash("touch control.txt"), ONE, 0, 10);
  const edit = { type: "permission", toolName: "Edit", input: { file_path: "a.md" } };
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
    text: toolSubject('{"file_path":"a.md"}', undefined),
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
  assert.equal(chip("setup"), "Needs setup");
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
  const edit = { type: "permission", toolName: "Edit", input: { file_path: "/work/demo/a.md" } };
  deck.waiting("edit", edit, ONE, 0, 10);
  assert.equal(built(deck).waiting[0]?.detail?.text, "/work/demo/a.md");
  const bind = deck.send(2, ONE, ALICE, { text: "/bind /work/demo", control: true }, 20, {
    to: BOT,
  });
  deck.send(
    1,
    ONE,
    BOT,
    { markdown: "Bound.", bind: { folder: "/work/demo", state: "usable", applied: true } },
    21,
    { re: bind },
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
    const file = { type: "permission", toolName: "Edit", input: { file_path: "a\r\n/etc/passwd" } };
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
  ...more,
});

/** The notice of the one waiting row whose request is `request`, sent under the bot's `title`. */
function noticeOf(request: object, title = "Ask") {
  const deck = new Deck();
  const root = deck.prompt("asks", ONE, 0);
  deck.start(root, ONE, 1);
  deck.send(9, ONE, BOT, { request, title }, 10, { re: root, thread: root });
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
  deck.send(14, ONE, ALICE, undefined, 0);
  deck.waiting("old open root", bash("x"), ONE, 1, 2);
  const floorOne = deck.floor(ONE, 100);
  deck.ended("one-150", ONE, 140, 150);
  deck.ended("one-210", ONE, 205, 210);
  const floorTwo = deck.floor(TWO, 200);
  deck.ended("two-250", TWO, 240, 250);
  const floors: [string, number][] = [
    [ONE_ID, deck.position(floorOne)],
    [TWO_ID, deck.position(floorTwo)],
  ];
  return { deck, floors };
}

test("the horizon is the newest floor time, which an open root below it does not lower", () => {
  const { deck, floors } = floored();
  const board = built(deck, { done: [], floors });
  assert.equal(board.horizon, at(200));
  assert.equal(board.horizonChannel, TWO_ID);
  assert.deepEqual(titles(board.ended), ["two-250", "one-210"]);
  assert.deepEqual(titles(board.waiting), ["old open root"]);
});

test("a row hidden below the horizon shows once its channel is done", () => {
  const { deck, floors } = floored();
  const afterTwo = built(deck, { done: [TWO_ID], floors });
  assert.equal(afterTwo.horizon, at(100));
  assert.equal(afterTwo.horizonChannel, ONE_ID);
  assert.deepEqual(titles(afterTwo.ended), ["two-250", "one-210", "one-150"]);
  const every = built(deck, { done: [ONE_ID, TWO_ID], floors });
  assert.equal(every.horizon, undefined);
  assert.equal(every.horizonChannel, undefined);
  assert.equal(every.ended.length, 3);
});

test("a row at the horizon exactly is shown", () => {
  const deck = new Deck();
  const floor = deck.floor(ONE, 100);
  deck.ended("edge", ONE, 90, 100);
  deck.ended("below", ONE, 90, 99);
  const floors: [string, number][] = [[ONE_ID, deck.position(floor)]];
  assert.deepEqual(titles(built(deck, { channels: [ONE_ID], done: [], floors }).ended), ["edge"]);
});

test("a listed channel with no floor yet leaves no ended row", () => {
  const { deck, floors } = floored();
  const one = floors.slice(0, 1);
  const board = built(deck, { done: [], floors: one });
  assert.deepEqual(board.ended, []);
  assert.equal(board.horizonChannel, undefined);
  assert.equal(board.horizon, undefined);
  assert.equal(board.waiting.length, 1);
  const two = floors.slice(1);
  assert.deepEqual(built(deck, { done: [TWO_ID], floors: two, now: NOW }).recent, []);
  assert.equal(built(deck, { done: [ONE_ID, TWO_ID], now: NOW }).recent.length, 3);
});

test("a floor above every held message is no floor time", () => {
  const deck = new Deck();
  deck.ended("only", ONE, 0, 10);
  const options = {
    channels: [ONE_ID],
    done: [],
    floors: [[ONE_ID, 10_000]] as [string, number][],
  };
  assert.deepEqual(built(deck, options).ended, []);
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
  deck.ended("here", ONE, 0, 10);
  const none = hexOf(0x44, 32);
  const done = built(deck, { channels: [none, ONE_ID] });
  assert.deepEqual(titles(done.ended), ["here"]);
  const lacking = built(deck, { channels: [none, ONE_ID], done: [ONE_ID] });
  assert.deepEqual(lacking.ended, []);
  assert.equal(lacking.horizonChannel, undefined);
  assert.equal(lacking.horizon, undefined);
});

test("the waiting total is the sum of the channels' badges", () => {
  const deck = new Deck();
  deck.waiting("a", bash("x"), ONE, 0, 1);
  deck.waiting("b", question("q"), ONE, 2, 3);
  deck.waiting("c", bash("y"), TWO, 4, 5);
  deck.ended("done", TWO, 6, 7);
  const badges = [...deck.reading.channels.values()].map(waiting);
  assert.deepEqual(badges, [2, 1]);
  assert.equal(built(deck).waitingTotal, 3);
  assert.equal(built(new Deck()).waitingTotal, 0);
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
    "Needs setup",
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
  return built(deck).ended[0]?.detail;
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
  assert.equal(built(deck).ended[0]?.detail?.text, "Two.");
  deck.cut(deck.prompt("silent", TWO, 0), TWO, 5);
  assert.equal(byTitle(built(deck).ended).get("silent")?.detail, undefined);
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
  const first = built(deck).ended[0]?.detail;
  deck.ended("other", TWO, 20, 30);
  assert.equal(byTitle(built(deck).ended).get("ask")?.detail, first);
});

// MARK: Show N more

function endedSessions(count: number): Deck {
  const deck = new Deck();
  for (let n = 0; n < count; n++) deck.ended(`e${n}`, ONE, n * 10, n * 10 + 5);
  return deck;
}

test("the ended group shows its ten newest and counts the rest", () => {
  const board = built(endedSessions(13));
  assert.equal(board.ended.length, 13);
  assert.equal(board.endedHidden, 3);
  assert.deepEqual(titles(visible(board, false)), [
    "e12",
    "e11",
    "e10",
    "e9",
    "e8",
    "e7",
    "e6",
    "e5",
    "e4",
    "e3",
  ]);
  assert.equal(visible(board, true).length, 13);
});

test("ten ended rows or fewer have nothing to show", () => {
  const board = built(endedSessions(10));
  assert.equal(board.endedHidden, 0);
  assert.equal(showMoreWords(board, true), undefined);
  assert.equal(showMoreWords(board, false), undefined);
  assert.equal(endedCount(board, false), 10);
  assert.equal(built(endedSessions(11)).endedHidden, 1);
  assert.equal(built(new Deck()).endedHidden, 0);
  assert.equal(showMoreWords(built(new Deck()), false), undefined);
});

test("the Ended count and the link carry numbers only when the history has no more", () => {
  const board = built(endedSessions(13));
  assert.equal(endedCount(board, true), undefined);
  assert.equal(showMoreWords(board, true), "Show more");
  assert.equal(endedCount(board, false), 13);
  assert.equal(showMoreWords(board, false), "Show 3 more");
});

// MARK: the Recent group

/** Ended sessions in `ONE`, `s0`, `s1`..., each last answered `ago` seconds before `LATER`. */
function recentDeck(ago: number[]): Deck {
  const deck = new Deck();
  ago.forEach((seconds, n) => {
    const answered = 1000 + 86_400 - seconds;
    deck.ended(`s${n}`, ONE, answered - 30, answered);
  });
  return deck;
}

test("the sessions that ended in the last six hours are Recent, the older ones Ended", () => {
  const board = built(recentDeck([1800, 5 * HOUR + 59 * 60, 6 * HOUR + 60, 20 * HOUR]));
  assert.deepEqual(titles(board.recent), ["s0", "s1"]);
  assert.deepEqual(titles(board.ended), ["s2", "s3"]);
  assert.deepEqual(
    [...board.recent, ...board.ended].map((row) => row.group),
    ["recent", "recent", "ended", "ended"],
  );
  assert.deepEqual(chips(board.recent), ["Ended", "Ended"]);
  assert.deepEqual(board.recent[0]?.time, { is: "ended", at: LATER - 1_800_000 });
});

test("a session exactly six hours old is Recent, one second more is Ended", () => {
  const board = built(recentDeck([6 * HOUR, 6 * HOUR + 1]));
  assert.deepEqual(titles(board.recent), ["s0"]);
  assert.deepEqual(titles(board.ended), ["s1"]);
  assert.deepEqual(titles(built(recentDeck([-3 * HOUR])).recent), ["s0"], "a reply after now");
});

test("a row crosses from Recent to Ended as time passes with no message", () => {
  const deck = new Deck();
  deck.ended("crossing", ONE, 0, 100);
  const before = built(deck, { now: at(100 + 5 * HOUR + 59 * 60) });
  const after = built(deck, { now: at(100 + 6 * HOUR + 60) });
  assert.deepEqual(titles(before.recent), ["crossing"]);
  assert.deepEqual(before.ended, []);
  assert.deepEqual(after.recent, []);
  assert.deepEqual(titles(after.ended), ["crossing"]);
  assert.deepEqual(before.recent[0]?.time, after.ended[0]?.time);
});

test("a regrouped board moves the older rows and reads completeness again", () => {
  const deck = new Deck();
  const floor = deck.floor(ONE, 0);
  deck.ended("crossing", ONE, 10, 100);
  deck.ended("fresh", ONE, 6 * HOUR, 6 * HOUR + 30);
  const floors: [string, number][] = [[ONE_ID, deck.position(floor)]];
  const options = { channels: [ONE_ID], done: [], floors, now: at(5 * HOUR + 100) };
  const early = built(deck, options);
  assert.deepEqual(titles(early.recent), ["fresh", "crossing"]);
  assert.equal(early.recentComplete, false);
  assert.equal(early.recentCount, undefined);
  const crossed = regrouped(early, at(6 * HOUR + 160));
  assert.deepEqual(titles(crossed.recent), ["fresh"]);
  assert.deepEqual(titles(crossed.ended), ["crossing"]);
  assert.equal(crossed.ended[0]?.group, "ended");
  assert.equal(crossed.recent[0], early.recent[0], "a row that keeps its group keeps its object");
  assert.equal(crossed.recentComplete, true);
  assert.equal(crossed.recentCount, 1);
  assert.equal(crossed.summary, early.summary);
});

test("a regrouped board at its own time or an earlier one is itself", () => {
  const deck = new Deck();
  deck.ended("crossing", ONE, 0, 100);
  const board = built(deck, { now: at(100 + 7 * HOUR) });
  assert.deepEqual(titles(board.ended), ["crossing"]);
  assert.equal(regrouped(board, at(100)), board);
  assert.equal(regrouped(board, at(100 + 7 * HOUR)), board);
});

test("Recent rows are the most recent first across channels, a tie by the list", () => {
  const deck = new Deck();
  deck.ended("old-in-one", ONE, 0, 400);
  deck.ended("tie-in-two", TWO, 1, 500);
  deck.ended("tie-in-one", ONE, 2, 500);
  deck.ended("new-in-two", TWO, 3, 600);
  const board = built(deck, { now: NOW });
  assert.deepEqual(titles(board.recent), ["new-in-two", "tie-in-one", "tie-in-two", "old-in-one"]);
  assert.deepEqual(board.ended, []);
});

test("Recent is never folded, and Ended's fold counts only its own rows", () => {
  const recent = Array.from({ length: 12 }, (_, n) => 600 + n * 1200);
  const older = Array.from({ length: 11 }, (_, n) => 7 * HOUR + n * HOUR);
  const board = built(recentDeck([...recent, ...older]));
  assert.equal(board.recent.length, 12);
  assert.equal(board.ended.length, 11);
  assert.equal(board.endedHidden, 1);
  assert.equal(endedCount(board, false), 11);
  assert.equal(showMoreWords(board, false), "Show 1 more");
  assert.equal(visible(board, false).length, 22);
  assert.equal(visible(board, true).length, 23);
});

test("the rows on screen are waiting, running, recent, then ended", () => {
  const deck = recentDeck([HOUR, 9 * HOUR]);
  deck.waiting("w", bash("x"), ONE, 0, 1);
  deck.start(deck.prompt("r", ONE, 2), ONE, 3);
  assert.deepEqual(titles(visible(built(deck), true)), ["w", "r", "s0", "s1"]);
  assert.deepEqual(titles(visible(built(deck), false)), ["w", "r", "s0", "s1"]);
});

test("the Recent count is the total only when its set is complete", () => {
  const deck = new Deck();
  const floor = deck.floor(ONE, 100);
  deck.ended("fresh", ONE, 200, 300);
  const floors: [string, number][] = [[ONE_ID, deck.position(floor)]];
  const now = at(100 + HOUR);
  const partial = built(deck, { channels: [ONE_ID], done: [], floors, now });
  assert.equal(partial.recentComplete, false);
  assert.equal(partial.recentCount, undefined);
  assert.deepEqual(titles(partial.recent), ["fresh"]);
  const whole = built(deck, { channels: [ONE_ID], now });
  assert.equal(whole.recentComplete, true);
  assert.equal(whole.recentCount, 1);
});

// MARK: Recent's completeness

test("Recent is complete from the horizon, the floors and the threads with no root", () => {
  const six = NOW - 6 * HOUR * 1000;
  const far = NOW - 7 * HOUR * 1000;
  const complete = (horizon?: number, lacks = false, unrooted?: number) =>
    recentIsComplete(horizon, lacks, unrooted, NOW);
  assert.equal(complete(), true);
  assert.equal(complete(undefined, true), false);
  assert.equal(complete(far, true), false);
  assert.equal(complete(six - 1), true);
  assert.equal(complete(six), true, "a row at the horizon exactly is held");
  assert.equal(complete(six + 1), false);
  assert.equal(complete(NOW), false);
  assert.equal(complete(NOW + 3_600_000), false);
  assert.equal(complete(undefined, false, six - 1), true);
  assert.equal(complete(undefined, false, six), false, "a reply exactly six hours back is recent");
  assert.equal(complete(far, false, NOW), false);
  assert.equal(complete(far, false, NOW + 3_600_000), false);
  assert.equal(complete(NOW, false, far), false);
});

/** A root sent before the loaded pages: not held. */
const UNHELD: Ref = [ALICE, 0xee];

function continued(deck: Deck, channel: number, root: Ref, seconds: number): void {
  const again = deck.prompt("continue", channel, seconds, root);
  deck.start(again, channel, seconds + 1);
  deck.answer(again, root, channel, seconds + 60);
}

test("Recent is not complete while a thread with no root has a message within six hours", () => {
  const deck = new Deck();
  const floor = deck.floor(ONE, 3 * HOUR);
  continued(deck, ONE, UNHELD, 7 * HOUR);
  const floors: [string, number][] = [[ONE_ID, deck.position(floor)]];
  const options = { channels: [ONE_ID], done: [], floors };
  const board = built(deck, { ...options, now: at(10 * HOUR) });
  assert.equal(board.recentComplete, false);
  assert.equal(board.recentCount, undefined);
  assert.deepEqual(board.recent, []);
  const complete = (seconds: number) =>
    built(deck, { ...options, now: at(seconds) }).recentComplete;
  assert.equal(complete(13 * HOUR + 60), false, "exactly six hours back: still recent");
  assert.equal(complete(13 * HOUR + 61), true);
  assert.equal(regrouped(board, at(13 * HOUR + 60)).recentComplete, false);
  assert.equal(regrouped(board, at(13 * HOUR + 61)).recentComplete, true);
});

test("a field message of a thread with no root does not hold Recent back (thread fields design 7)", () => {
  const deck = new Deck();
  const floor = deck.floor(ONE, 3 * HOUR);
  for (const body of [{ title: "Fix it" }, undefined])
    deck.send(11, ONE, BOT, body, 7 * HOUR, {
      thread: UNHELD,
      re: [BOT, 0xf0],
      field: { slot: "title", senderKind: "bot" },
    });
  const floors: [string, number][] = [[ONE_ID, deck.position(floor)]];
  const board = built(deck, { channels: [ONE_ID], done: [], floors, now: at(10 * HOUR) });
  assert.equal(board.recentComplete, true);
});

test("Recent is complete when the root of the continued thread is held", () => {
  const deck = new Deck();
  const floor = deck.floor(ONE, 3 * HOUR);
  const root = deck.ended("opened", ONE, 6 * HOUR, 6 * HOUR + 60);
  continued(deck, ONE, root, 7 * HOUR);
  const floors: [string, number][] = [[ONE_ID, deck.position(floor)]];
  const board = built(deck, { channels: [ONE_ID], done: [], floors, now: at(10 * HOUR) });
  assert.equal(board.recentComplete, true);
  assert.deepEqual(titles(board.recent), ["opened"]);
  assert.equal(board.recentCount, 1);
});

test("a thread with no root in a channel that is done does not hold Recent back", () => {
  const deck = new Deck();
  continued(deck, ONE, UNHELD, 7 * HOUR);
  const board = built(deck, { channels: [ONE_ID], now: at(10 * HOUR) });
  assert.equal(board.recentComplete, true);
  assert.equal(board.recentCount, 0);
});

test("one channel not done with such a thread holds Recent back whatever the others reach", () => {
  const deck = new Deck();
  const floorOne = deck.floor(ONE, 0);
  const floorTwo = deck.floor(TWO, 0);
  continued(deck, TWO, UNHELD, 7 * HOUR);
  const floors: [string, number][] = [
    [ONE_ID, deck.position(floorOne)],
    [TWO_ID, deck.position(floorTwo)],
  ];
  const complete = (done: string[]) =>
    built(deck, { done, floors, now: at(10 * HOUR) }).recentComplete;
  assert.equal(complete([]), false);
  assert.equal(complete([TWO_ID]), true);
  assert.equal(complete([ONE_ID]), false);
});

test("the board reads completeness from the floors of the channels not done", () => {
  const deck = new Deck();
  const a = deck.floor(ONE, 0);
  const b = deck.floor(TWO, 10_000);
  const floors: [string, number][] = [
    [ONE_ID, deck.position(a)],
    [TWO_ID, deck.position(b)],
  ];
  const complete = (seconds: number, done: string[] = [], some = floors) =>
    built(deck, { done, floors: some, now: at(seconds) }).recentComplete;
  assert.equal(complete(10_000 + 5 * HOUR), false);
  assert.equal(complete(10_000 + 6 * HOUR), true);
  assert.equal(complete(10_000 + 5 * HOUR, [TWO_ID]), true);
  assert.equal(complete(10_000 + 5 * HOUR, [ONE_ID, TWO_ID]), true);
  assert.equal(complete(1_000_000, [], floors.slice(0, 1)), false);
});

// MARK: what the history's board go reads

test("the board go reads the listed channels, the ended sessions and the horizon", () => {
  const { deck, floors } = floored();
  deck.ended("fresh", ONE, 1000 + 86_400 - 90, 1000 + 86_400 - 60);
  const history = { done: new Set<string>(), floors: new Map(floors) };
  assert.deepEqual(boardInputs({ reading: deck.reading, history, now: LATER }), {
    channels: [ONE_ID, TWO_ID],
    shownEnded: 3,
    recent: 1,
    recentComplete: true,
    horizonChannel: TWO_ID,
  });
});

// MARK: the unread dot

test("only an ended row with a reply not read is unread, never the drawn thread's", async () => {
  const deck = new Deck();
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.start(deck.prompt("gamma", ONE, 4), ONE, 100);
  const epsilon = deck.ended("epsilon", ONE, 6, 30);
  const zeta = deck.ended("zeta", TWO, 8, 40);
  const marks = await loadedMarks(marksHost(), () => 1000);
  const unread = (rows: readonly Row[]) => rows.map((row) => row.unread);
  const board = built(deck, { marks });
  assert.deepEqual(unread(board.ended), [true, true]);
  assert.deepEqual(unread([...board.waiting, ...board.running]), [false, false]);
  assert.deepEqual(unread(built(deck).ended), [false, false], "a window with no marks");
  marks.markRead(TWO_ID, deck.thread(zeta, TWO));
  assert.deepEqual(unread(built(deck, { marks }).ended), [false, true]);
  const drawn = placeOf(epsilon, ONE_ID);
  assert.deepEqual(unread(built(deck, { marks, drawn }).ended), [false, false]);
  assert.equal(marks.isUnread(ONE_ID, deck.thread(epsilon, ONE)), true, "the board marks nothing");
});

test("a Recent row carries the unread dot as an Ended one does", async () => {
  const deck = recentDeck([HOUR]);
  const marks = await loadedMarks(marksHost(), () => 1000);
  assert.deepEqual(
    built(deck, { marks }).recent.map((row) => row.unread),
    [true],
  );
});

test("the title is bold while a session waits or runs, and for an ended one not read", async () => {
  const deck = new Deck();
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.start(deck.prompt("gamma", ONE, 4), ONE, 100);
  const read = deck.ended("epsilon", ONE, 6, 30);
  deck.ended("zeta", TWO, 8, 40);
  const marks = await loadedMarks(marksHost(), () => 1000);
  marks.markRead(ONE_ID, deck.thread(read, ONE));
  const board = built(deck, { marks });
  assert.deepEqual([...board.waiting, ...board.running].map(isBold), [true, true]);
  assert.deepEqual(titles(board.ended), ["zeta", "epsilon"]);
  assert.deepEqual(board.ended.map(isBold), [true, false]);
});

test("the channels the sidebar marks unread are those with a row the board marks", async () => {
  const deck = new Deck();
  const read = deck.ended("epsilon", ONE, 6, 30);
  const other = deck.ended("zeta", TWO, 8, 40);
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  const marks = await loadedMarks(marksHost(), () => 1000);
  assert.equal(unreadChannels(deck.reading, marks), [ONE_ID, TWO_ID].join(","));
  assert.equal(unreadThreads(deck.reading, ONE_ID, marks), deck.thread(read, ONE).key);
  marks.markRead(ONE_ID, deck.thread(read, ONE));
  assert.equal(unreadThreads(deck.reading, ONE_ID, marks), "");
  assert.equal(unreadChannels(deck.reading, marks), TWO_ID, "a waiting session is no unread one");
  const drawn = `${TWO_ID}/${deck.thread(other, TWO).key}`;
  assert.equal(unreadChannels(deck.reading, marks, drawn), "", "the thread on screen is read");
});

// MARK: the keyboard's selection

test("the selection moves across the groups and holds at the ends", () => {
  const deck = endedSessions(12);
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.start(deck.prompt("gamma", ONE, 4), ONE, 100);
  const board = built(deck);
  const rows = visible(board, false).map((row) => row.place);
  assert.equal(rows.length, 12);
  assert.equal(visible(board, true).length, 14);
  assert.equal(moved(rows[0], 1, rows), rows[1]);
  assert.equal(moved(rows[1], 1, rows), rows[2]);
  assert.equal(moved(rows[2], -1, rows), rows[1]);
  assert.equal(moved(rows[0], -1, rows), rows[0]);
  assert.equal(moved(rows[11], 1, rows), rows[11]);
  const hidden = board.ended[11]?.place;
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
    now: LATER,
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
