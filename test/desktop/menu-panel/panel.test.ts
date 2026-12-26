/**
 * The menu bar panel's rows and the icon's face (menu bar item design 2.1 and
 * 2.2): what is not drawing. The rows' words and order are the sessions board's (`requests/board.test.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Events, REQUESTS } from "../../../app/host-interface.ts";
import { panelBoard, panelIcon, panelStatus } from "../../../app/pages/menu-panel/model/panel.ts";
import { rowLooks } from "../../../app/pages/requests/board/board.ts";
import { waiting } from "../../../app/pages/shared/reading/derived.ts";
import {
  emptyReading,
  type ReadingState,
  setBotLabels,
  takeArrangement,
} from "../../../app/pages/shared/reading/reading.ts";
import { hexOf } from "../reading/fixtures.ts";
import { BOT, BOT_ID, bash, Deck, ONE, ONE_ID, PANELS, TWO, TWO_ID } from "../requests/deck.ts";

type Light = Events["link:light"];

const board = (reading: ReadingState) => panelBoard(reading);
const icon = (
  reading: ReadingState,
  light: Light | undefined = "connected",
  gate: Events["link:gate"] | undefined = "paired",
) => panelIcon(board(reading), gate, light);

/** A session that waits in the first channel and one that runs in the second. */
function busy(): Deck {
  const deck = new Deck();
  deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.start(deck.prompt("beta", TWO, 1), TWO, 2);
  return deck;
}

test("an idle reading is idle", () => {
  const deck = new Deck();
  deck.ended("done", ONE, 0, 30);
  assert.deepEqual(icon(deck.reading), { face: "idle", waiting: 0 });
  assert.deepEqual(icon(emptyReading()), { face: "idle", waiting: 0 });
});

test("a session that works is working, with no count", () => {
  const deck = new Deck();
  deck.start(deck.prompt("a", ONE, 0), ONE, 1);
  deck.start(deck.prompt("b", TWO, 2), TWO, 3);
  assert.deepEqual(icon(deck.reading), { face: "working", waiting: 0 });
});

test("one row that works beside a queued one is working", () => {
  const deck = new Deck();
  deck.prompt("queued", ONE, 0);
  deck.start(deck.prompt("b", TWO, 2), TWO, 3);
  assert.equal(board(deck.reading).running.length, 2);
  assert.equal(icon(deck.reading).face, "working");
});

test("a prompt sent and not taken runs, as the board's queued row does, and does not work yet", () => {
  const deck = new Deck();
  deck.prompt("queued", ONE, 0);
  assert.equal(icon(deck.reading).face, "running");
});

test("a session its bot names as working is in the running group and the icon is working", () => {
  const deck = new Deck();
  const root = deck.ended("watch the build", ONE, 0, 30);
  deck.ended("at rest", ONE, 40, 50);
  deck.working([root], ONE, 60);
  const { running } = board(deck.reading);
  assert.deepEqual(
    running.map((row) => [row.title, row.chip]),
    [["watch the build", "Running"]],
  );
  assert.deepEqual(icon(deck.reading), { face: "working", waiting: 0 });
  deck.working([], ONE, 120);
  assert.deepEqual(icon(deck.reading), { face: "idle", waiting: 0 });
});

test("waiting comes before running and counts the sessions that wait", () => {
  assert.deepEqual(icon(busy().reading), { face: "waiting", waiting: 1 });
});

test("a session with two open requests counts once", () => {
  const deck = new Deck();
  const root = deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10);
  deck.request(bash("touch b.txt"), root, ONE, 11);
  assert.deepEqual(icon(deck.reading), { face: "waiting", waiting: 1 });
});

test("the count is what the panel lists: a waiting thread that is no session is not counted", () => {
  const deck = new Deck();
  // The bot never read the prompt, which settles it as never run, and still asks in its thread.
  const root = deck.prompt("go", ONE, 0);
  deck.notRead(root, ONE, 1);
  deck.request(bash("ls"), root, ONE, 5);
  const channel = deck.reading.channels.get(ONE_ID);
  assert.ok(channel);
  assert.equal(waiting(channel), 1, "the sidebar counts it");
  assert.deepEqual(icon(deck.reading), { face: "idle", waiting: 0 });
});

test("the channel of Panels is neither listed nor counted", () => {
  const deck = new Deck();
  deck.waiting("hidden", bash("ls"), PANELS, 0, 10);
  const reading = takeArrangement(deck.reading, { panels: hexOf(PANELS, 32) });
  assert.deepEqual(icon(reading), { face: "idle", waiting: 0 });
});

test("each face with its count is what the main process takes", () => {
  for (const reading of [emptyReading(), busy().reading])
    for (const gate of ["paired", "not-ready"] as const)
      assert.ok(
        REQUESTS["panel:state"].arg?.is({ ...icon(reading, "connected", gate), canCreate: true }),
      );
});

test("a prompt the bot never read is no running session", () => {
  const deck = new Deck();
  deck.notRead(deck.prompt("unread", ONE, 0), ONE, 1);
  assert.equal(icon(deck.reading).face, "idle");
});

test("a link that is not connected is offline whatever the reading holds", () => {
  const { reading } = busy();
  for (const light of ["unreached", "other-key", "ended"] as const)
    assert.deepEqual(icon(reading, light), { face: "offline", waiting: 0 }, light);
});

test("reconnecting keeps the state of the reading the app holds, as does a light not yet heard", () => {
  assert.deepEqual(icon(busy().reading, "reconnecting"), { face: "waiting", waiting: 1 });
  assert.equal(icon(emptyReading(), "reconnecting").face, "idle");
  assert.equal(panelIcon(board(busy().reading), "paired", undefined).face, "waiting");
});

test("a Mac not on the paired screen is offline whatever the link and the reading say", () => {
  const rows = board(busy().reading);
  for (const gate of ["starting", "not-ready", undefined] as const)
    for (const light of ["connected", "reconnecting", "ended"] as const)
      assert.deepEqual(panelIcon(rows, gate, light), { face: "offline", waiting: 0 });
});

test("an empty panel has no row and says nothing waits", () => {
  const rows = board(emptyReading());
  assert.deepEqual([rows.waiting, rows.running], [[], []]);
  assert.equal(rows.summary, "Nothing waiting, nothing running");
});

test("the groups and the summary are the board's over every channel read whole", () => {
  const deck = busy();
  deck.waiting("older", bash("ls"), TWO, 3, 4);
  deck.ended("done", ONE, 20, 30);
  const rows = board(deck.reading);
  assert.deepEqual(
    rows.waiting.map((row) => row.title),
    ["older", "alpha"],
    "the oldest open request first",
  );
  assert.deepEqual(
    rows.running.map((row) => row.title),
    ["beta"],
  );
  assert.equal(rows.summary, "2 waiting for you · 1 running · across 2 channels");
});

test("outside the paired screen the panel holds a status line", () => {
  assert.equal(panelStatus("paired"), undefined);
  assert.equal(panelStatus("starting"), "Pardner is starting.");
  assert.equal(panelStatus(undefined), "Pardner is starting.");
  assert.equal(
    panelStatus("not-ready"),
    "Pardner is not ready on this Mac. Open Pardner to see why.",
  );
});

test("a row's line names the sections of its channel, the channel and the bot", () => {
  const deck = busy();
  const reading = takeArrangement(deck.reading, {
    sections: [
      { id: hexOf(1, 16), name: "Work", channels: [] },
      { id: hexOf(2, 16), name: "Apps", parent: hexOf(1, 16), channels: [ONE_ID] },
    ],
  });
  const rows = board(reading);
  const look = rowLooks(reading);
  const bot = hexOf(BOT, 32).slice(0, 8);
  assert.deepEqual([...rows.waiting, ...rows.running].map(look), [
    { channel: "#11111111", bot, path: ["Work", "Apps"] },
    { channel: `#${TWO_ID.slice(0, 8)}`, bot, path: [] },
  ]);
});

test("a row names a bot known only by its pairing label, in quotes", () => {
  const deck = new Deck();
  const look = rowLooks(setBotLabels(deck.reading, new Map([[BOT_ID, "studio"]])));
  assert.equal(look({ channel: ONE_ID, bot: BOT_ID }).bot, "\u201cstudio\u201d");
});

test("a running row whose bot goes offline says so, and the icon stops working but stays running", () => {
  const deck = new Deck();
  deck.start(deck.prompt("write the docs", ONE, 0), ONE, 1);
  const at = (present: string[]) =>
    panelBoard(deck.reading, { light: "connected", present, activeBots: new Set([BOT_ID]) });
  assert.deepEqual(
    at([]).running.map((row) => row.chip),
    ["Bot offline"],
  );
  assert.deepEqual(
    at([BOT_ID]).running.map((row) => row.chip),
    ["Running"],
  );
  assert.deepEqual(panelIcon(at([]), "paired", "connected"), { face: "running", waiting: 0 });
  assert.deepEqual(panelIcon(at([BOT_ID]), "paired", "connected"), { face: "working", waiting: 0 });
});
