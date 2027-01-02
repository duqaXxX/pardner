/**
 * The sessions board's channel headings, its folds and its quieter row (issue 620), in the app's own window with real mouse and keys: the
 * headings of each group, which fold and how they start, what stays in sight under a fold, what a fold keeps after the window loads
 * again, the row under a heading and the keys over rows and headings. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ArgOf, DeviceRow, Prefs } from "../../../app/host-interface.ts";
import { createPrefsStore } from "../../../app/main/prefs-store.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { hexOf } from "../reading/fixtures.ts";
import { computed } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { arrangement, calls, devices, frames, PREFS, tell } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { BOARD, boardApp, drawn, enter, heading, type Setup } from "./board-page.ts";
import { ALICE, ago, at, Deck, keyOf, ONE, ONE_ID, type Ref, T0, TWO, TWO_ID } from "./deck.ts";
import { bash, has, READ } from "./page.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1300, 800);
});
after(() => page.close());

const PANEL = "#pd-panel";
const app = (deck: Deck, setup?: Setup) => boardApp(page, deck, setup);

/** Settings under which every reply a `Deck` sends before now is read: the floor is set at the first use. */
const SEEN = { fixtures: { prefs: PREFS } };
/** Settings under which the replies after `seconds` of the deck are unread. */
const unreadAfter = (seconds: number) => ({
  fixtures: { prefs: { ...PREFS, read: { floor: at(seconds), marks: {} } } },
});

/** Each group drawn as `[title, [channel, open, rows][]]`, `Done` left out. */
const shape = async () =>
  (await drawn(page))
    .filter((group) => group.title !== "Done")
    .map((group) => [group.title, group.channels.map((c) => [c.channel, c.open, c.rows])]);
const channelsOf = async (title: string) =>
  (await drawn(page)).find((group) => group.title === title)?.channels ?? [];
const press = async (title: Parameters<typeof heading>[0], channel: string) => {
  await page.click(heading(title, channel));
  await frames(page);
};
const openFlags = async (title: string) => (await channelsOf(title)).map((c) => c.open);
const rowsOf = async (title: string) => (await channelsOf(title)).flatMap((c) => c.rows);

// MARK: the headings

test("every group has one heading per channel with its bot and count, the channel of the newest session first", async () => {
  const deck = new Deck();
  deck.waiting("waits long", bash("ls"), TWO, 0, 5);
  deck.waiting("waits less", bash("ls"), ONE, 10, 15);
  deck.ended("a1", ONE, 20, 30);
  deck.ended("a2", ONE, 40, 50);
  deck.ended("b1", TWO, 60, 90);
  await app(deck);
  await enter(page);
  assert.deepEqual(await shape(), [
    [
      "Waiting for you",
      [
        ["#beta", null, ["waits long"]],
        ["#alpha", null, ["waits less"]],
      ],
    ],
    [
      "Active",
      [
        ["#beta", false, ["b1"]],
        ["#alpha", false, ["a2", "a1"]],
      ],
    ],
  ]);
  const active = await channelsOf("Active");
  assert.deepEqual(
    active.map((c) => c.count),
    ["1 session", "2 sessions"],
  );
  for (const c of active) {
    assert.match(c.bot ?? "", /\S/);
    assert.equal(c.path, null, "no section");
  }
});

test("channels start folded in Active and open in To verify and To publish, and a waiting or running heading never folds", async () => {
  const deck = new Deck();
  deck.waiting("asks", bash("ls"), ONE, 0, 5);
  const run = deck.prompt("runs", ONE, ago(120));
  deck.start(run, ONE, ago(110));
  deck.state(deck.ended("checked", ONE, 10, 20), ONE, "verify", 21);
  deck.state(deck.ended("ready", ONE, 30, 40), ONE, "publish", 41);
  deck.ended("open one", ONE, 50, 60);
  deck.ended("open two", ONE, 70, 80);
  await app(deck, SEEN);
  await enter(page);
  assert.deepEqual(await shape(), [
    ["Waiting for you", [["#alpha", null, ["asks"]]]],
    ["Running", [["#alpha", null, ["runs"]]]],
    ["To verify", [["#alpha", true, ["checked"]]]],
    ["To publish", [["#alpha", true, ["ready"]]]],
    ["Active", [["#alpha", false, []]]],
  ]);
  const [shut] = await channelsOf("Active");
  assert.equal(shut?.count, "2 sessions");
  assert.match(shut?.last ?? "", /^last .*\d{1,2}:\d{2}/, "the time of its newest session");
  assert.equal((await channelsOf("To verify"))[0]?.last, null, "an open heading has none");
  await press("Waiting for you", ONE_ID);
  await press("Running", ONE_ID);
  assert.deepEqual(await rowsOf("Waiting for you"), ["asks"]);
  assert.deepEqual(await rowsOf("Running"), ["runs"]);
  assert.equal(
    (await calls(page, "setPrefs")).some((c) => "folds" in (c as object)),
    false,
  );
});

test("a session with an unread reply stays in sight under a folded channel, and goes under it once read and closed", async () => {
  const deck = new Deck();
  deck.ended("read one", ONE, 10, 50);
  deck.ended("unread one", ONE, 110, 200);
  await app(deck, unreadAfter(100));
  await enter(page);
  assert.deepEqual(await shape(), [["Active", [["#alpha", false, ["unread one"]]]]]);
  assert.equal((await channelsOf("Active"))[0]?.count, "2 sessions");
  await page.click(`${BOARD} .pd-board-title`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await page.until(`document.querySelector(".pd-board .pd-dot") === null`);
  assert.deepEqual(await rowsOf("Active"), ["unread one"], "open in the column");
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(`${PANEL} .pd-thread-head`)}) === null`);
  await frames(page);
  assert.deepEqual(await rowsOf("Active"), []);
});

test("the open thread's row stays under a channel folded while it is in the column", async () => {
  const deck = new Deck();
  deck.state(deck.ended("first", ONE, 10, 20), ONE, "verify", 21);
  deck.state(deck.ended("second", ONE, 30, 40), ONE, "verify", 41);
  await app(deck, SEEN);
  await enter(page);
  await page.click(`${BOARD} .pd-board-item:last-child .pd-board-title`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await press("To verify", ONE_ID);
  assert.deepEqual(await rowsOf("To verify"), ["first"]);
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(`${PANEL} .pd-thread-head`)}) === null`);
  await frames(page);
  assert.deepEqual(await rowsOf("To verify"), []);
});

test("Interrupted and Not run stay in sight under a folded channel", async () => {
  const deck = new Deck();
  deck.ended("ended", ONE, 10, 20);
  const cut = deck.prompt("cut off", ONE, 30);
  deck.start(cut, ONE, 31);
  deck.cut(cut, ONE, 32);
  const sent = deck.ended("never run", ONE, 40, 41);
  deck.notRead(deck.prompt("again", ONE, 42, sent), ONE, 43);
  await app(deck, SEEN);
  await enter(page);
  assert.deepEqual(await openFlags("Active"), [false]);
  assert.deepEqual((await rowsOf("Active")).sort(), ["cut off", "never run"]);
});

// MARK: the folds kept

/** The settings the main half would hold after the page's writes, by its own store. */
async function kept(): Promise<Prefs> {
  let file = JSON.stringify(PREFS);
  const store = createPrefsStore({
    read: async () => file,
    write: async (text) => {
      file = text;
    },
  });
  for (const change of (await calls(page, "setPrefs")) as ArgOf<"prefs:set">[])
    await store.set(change);
  return store.get();
}

const written = async () =>
  ((await calls(page, "setPrefs")) as ArgOf<"prefs:set">[]).flatMap((c) =>
    c.folds ? [c.folds] : [],
  );

/** A session in To verify, To publish and Active of `alpha`, and one in To verify of `beta`, all read. */
function folding(): Deck {
  const deck = new Deck();
  deck.state(deck.ended("checked", ONE, 10, 20), ONE, "verify", 21);
  deck.state(deck.ended("ready", ONE, 30, 40), ONE, "publish", 41);
  deck.ended("open one", ONE, 50, 60);
  deck.state(deck.ended("other", TWO, 5, 8), TWO, "verify", 9);
  return deck;
}

test("a fold made in To verify holds in Active and To publish, also after the window loads again; Active opens for itself alone", async () => {
  const deck = folding();
  await app(deck, SEEN);
  await enter(page);
  const flags = async () => ({
    verify: await openFlags("To verify"),
    publish: await openFlags("To publish"),
    active: await openFlags("Active"),
  });
  assert.deepEqual(await flags(), { verify: [true, true], publish: [true], active: [false] });
  await press("Active", ONE_ID);
  assert.deepEqual(await flags(), { verify: [true, true], publish: [true], active: [true] });
  await press("To verify", ONE_ID);
  assert.deepEqual(await flags(), { verify: [false, true], publish: [false], active: [false] });
  await waitFor("the writes", async () => (await written()).length === 2);
  assert.deepEqual(await written(), [
    { [ONE_ID]: { openInActive: true } },
    { [ONE_ID]: { folded: true } },
  ]);

  await app(deck, { fixtures: { prefs: await kept() } });
  await enter(page);
  assert.deepEqual(
    await flags(),
    { verify: [false, true], publish: [false], active: [false] },
    "loaded again",
  );
  await press("Active", ONE_ID);
  assert.deepEqual(await flags(), { verify: [false, true], publish: [false], active: [true] });
  await press("To publish", ONE_ID);
  assert.deepEqual(await flags(), { verify: [true, true], publish: [true], active: [true] });
  await press("Active", ONE_ID);
  await waitFor("the last writes", async () => (await written()).length === 3);
  assert.deepEqual((await written()).at(-1), { [ONE_ID]: {} }, "nothing left to hold");
});

test("a fold holds while the link reconnects and when it is back", async () => {
  const folds = { [ONE_ID]: { folded: true as const } };
  await app(folding(), { fixtures: { prefs: { ...PREFS, folds } } });
  await enter(page);
  for (const light of ["reconnecting", "connected"] as const) {
    await page.emit("link:light", light);
    await frames(page);
    assert.deepEqual(await openFlags("To verify"), [false, true], light);
  }
  assert.deepEqual(await written(), []);
});

test("a board of folded channels never says No sessions yet, and a fold goes with its channel and with the pairing", async () => {
  const deck = folding();
  const folds = { [ONE_ID]: { folded: true as const }, [TWO_ID]: { folded: true as const } };
  await app(deck, { fixtures: { prefs: { ...PREFS, folds } } });
  await enter(page);
  assert.deepEqual(await openFlags("To verify"), [false, false]);
  assert.equal(await page.eval<boolean>(has(".pd-board-none")), false);
  assert.deepEqual(await written(), []);
  await tell(page, {
    is: "delivered",
    views: [{ do: "deletion", channel: fromHex(TWO_ID), scope: "channel" }] as never,
  });
  await waitFor("the deleted channel's", async () => (await written()).length === 1);
  assert.deepEqual(await written(), [{ [TWO_ID]: {} }]);
  await page.emit("link:phase", { is: "unpaired" });
  await waitFor("the pairing's", async () => (await written()).length === 2);
  assert.deepEqual((await written()).at(-1), { [ONE_ID]: {} });
});

// MARK: the row

test("a row under a heading has two lines and names neither the channel nor the bot", async () => {
  const deck = new Deck();
  deck.ended("open one", ONE, 10, 20);
  const run = deck.prompt("silent", ONE, ago(60));
  deck.start(run, ONE, ago(50));
  await app(deck);
  await enter(page);
  assert.equal(await page.eval<boolean>(has(`${BOARD} .pd-board-where`)), false);
  assert.equal(await page.eval<boolean>(has(`${BOARD} .pd-board-channel`)), false);
  assert.equal(await page.eval<boolean>(has(`${BOARD} .pd-board-by`)), false, "one bot");
  const heights = await page.eval<number[]>(
    `[...document.querySelectorAll(".pd-board-row")].map((r) => r.getBoundingClientRect().height)`,
  );
  // A title of 20, a detail of 17 and 4 above and below, also for the session whose step says nothing.
  assert.deepEqual(heights, [45, 45]);
});

const SECOND = 4;

/** `deck` with a session of a second bot in `alpha`, so that the channel has two. */
function secondBot(deck: Deck, text: string): void {
  const root = deck.send("prompt", ONE, ALICE, { text }, 30, { to: SECOND });
  const start = deck.send("started", ONE, SECOND, {}, 31, { re: root });
  deck.send("closing", ONE, SECOND, { texts: ["Done."] }, 40, { re: start, thread: root });
}

/** The window's device list with the second bot, the bots named as `notes` say. */
function twoBots(notes: ReturnType<typeof devices>["notes"] = {}) {
  const list = devices();
  const second = {
    ...(list.rows[1] as DeviceRow),
    id: hexOf(SECOND, 32),
    shortForm: "d4",
    position: 4,
  };
  return { ...list, notes, rows: [...list.rows, second] };
}

test("a channel with two bots names none in its heading, and each of its rows says its bot beside the time", async () => {
  const deck = new Deck();
  deck.ended("of the first", ONE, 10, 20);
  secondBot(deck, "of the second");
  deck.ended("alone", TWO, 50, 60);
  await app(deck);
  await page.emit("link:devices", twoBots());
  await enter(page);
  const active = await channelsOf("Active");
  assert.deepEqual(
    active.map((c) => [c.channel, c.bot === null]),
    [
      ["#beta", false],
      ["#alpha", true],
    ],
  );
  const bots = await page.eval<[string, string | null][]>(
    `[...document.querySelectorAll(".pd-board-row")].map((r) => [r.querySelector(".pd-board-title bdi").textContent, r.querySelector(".pd-board-by")?.textContent ?? null])`,
  );
  assert.equal(bots[0]?.[1], null, "beta has one bot");
  assert.match(bots[1]?.[1] ?? "", /\S/);
  assert.match(bots[2]?.[1] ?? "", /\S/);
  assert.notEqual(bots[1]?.[1], bots[2]?.[1]);
});

test("the sections stand in each heading once the board holds sessions of two", async () => {
  const deck = new Deck();
  deck.ended("a", ONE, 10, 20);
  deck.ended("b", TWO, 30, 40);
  await app(deck);
  const section = (n: number, name: string, channels: string[]) => ({
    id: hexOf(n, 32),
    name,
    channels,
    parent: null,
  });
  await tell(page, arrangement([section(0x51, "Work", [ONE_ID, TWO_ID])]));
  await enter(page);
  assert.deepEqual(
    (await channelsOf("Active")).map((c) => c.path),
    [null, null],
  );
  await tell(page, arrangement([section(0x51, "Work", [ONE_ID]), section(0x52, "Play", [TWO_ID])]));
  await frames(page);
  assert.deepEqual(
    (await channelsOf("Active")).map((c) => c.path),
    ["Play › ", "Work › "],
  );
});

test("a row's time has the hour beside the day, and a waiting row says when it asked", async () => {
  /** Seconds of the deck at noon, `days` before today. */
  const noon = (days: number) => {
    const moment = new Date();
    moment.setHours(12, 0, 0, 0);
    moment.setDate(moment.getDate() - days);
    return (moment.getTime() - T0) / 1000;
  };
  const deck = new Deck();
  deck.ended("yesterday", ONE, noon(1) - 5, noon(1));
  deck.ended("older", ONE, noon(3) - 5, noon(3));
  deck.waiting("asks", bash("ls"), TWO, ago(400), ago(300));
  await app(deck);
  await enter(page);
  const clock = (seconds: number) =>
    page.eval<string>(
      `new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(${at(seconds)})`,
    );
  const times = await page.eval<Record<string, string>>(
    `Object.fromEntries([...document.querySelectorAll(".pd-board-row")].map((r) => [r.querySelector(".pd-board-title bdi").textContent, r.querySelector(".pd-board-time").textContent]))`,
  );
  assert.equal(times.yesterday, `yesterday ${await clock(noon(1))}`);
  assert.ok(times.older?.endsWith(` ${await clock(noon(3))}`), times.older);
  assert.doesNotMatch(times.older ?? "", /yesterday/);
  assert.match(times.asks ?? "", /\d{1,2}:\d{2}/);
  assert.doesNotMatch(times.asks ?? "", /ago/);
});

test("an ended session that was read has no icon, an unread one the dot in its place; Interrupted and Not run keep theirs", async () => {
  const deck = new Deck();
  deck.ended("read", ONE, 10, 50);
  deck.ended("unread", ONE, 110, 200);
  const cut = deck.ended("cut", ONE, 120, 210);
  const again = deck.prompt("again", ONE, 220, cut);
  deck.start(again, ONE, 221);
  deck.cut(again, ONE, 222);
  await app(deck, unreadAfter(100));
  await enter(page);
  await press("Active", ONE_ID);
  const marks = await page.eval<Record<string, [string, boolean, boolean]>>(`Object.fromEntries(
    [...document.querySelectorAll(".pd-board-row")].map((r) => {
      const icon = r.querySelector(".pd-board-line > .pd-board-icon");
      return [r.querySelector(".pd-board-title bdi").textContent, [
        icon.tagName === "svg" ? icon.dataset.tone : "none",
        icon.querySelector(".pd-dot") !== null,
        r.querySelector(".pd-board-title .pd-dot") !== null,
      ]];
    }))`);
  assert.deepEqual(marks, {
    read: ["none", false, false],
    unread: ["none", true, false],
    cut: ["bad", false, true],
  });
  // A screen reader hears the dot with the row's title, wherever it is drawn, and once.
  const named = await page.eval<Record<string, string>>(`Object.fromEntries(
    [...document.querySelectorAll(".pd-board-title")].map((title) => [
      title.querySelector("bdi").textContent,
      title.getAttribute("aria-label") ??
        [...title.querySelectorAll("[aria-label]"), title.querySelector("bdi")]
          .map((e) => e.getAttribute("aria-label") ?? e.textContent).join(" "),
    ]))`);
  assert.deepEqual(named, { read: "read", unread: "Unread reply unread", cut: "Unread reply cut" });
  assert.equal(await page.eval(has(".pd-board-line > .pd-board-icon [aria-label]")), false);
});

test("a session with no title and no text reads Untitled session", async () => {
  const deck = new Deck();
  deck.ended("", ONE, 10, 20);
  await app(deck);
  await enter(page);
  assert.deepEqual(await rowsOf("Active"), ["Untitled session"]);
});

test("the title is heavier than the heading's text, the channel is not the brand colour, and an unread title is whiter in dark", async () => {
  const deck = new Deck();
  deck.ended("read", ONE, 10, 50);
  deck.ended("unread", ONE, 110, 200);
  await app(deck, unreadAfter(100));
  await enter(page);
  await press("Active", ONE_ID);
  const title = (name: string) =>
    `[...document.querySelectorAll(".pd-board-title")].find((t) => t.querySelector("bdi").textContent === ${literal(name)})`;
  const style = (element: string, property: string) =>
    page.eval<string>(`getComputedStyle(${element})[${literal(property)}]`);
  const part = (name: string) => `document.querySelector(".pd-place-${name}")`;
  const weight = Number(await style(title("read"), "fontWeight"));
  assert.equal(weight, 600, "a read title is as heavy as an unread one");
  assert.equal(await style(title("unread"), "fontWeight"), "600");
  for (const name of ["channel", "bot", "count"]) {
    assert.ok(Number(await style(part(name), "fontWeight")) < weight, name);
    assert.ok(
      Number.parseFloat(await style(part(name), "fontSize")) <
        Number.parseFloat(await style(title("read"), "fontSize")),
      `${name} is small`,
    );
  }
  for (const theme of ["light", "dark"]) {
    await page.eval(`void (document.documentElement.dataset.theme = ${literal(theme)})`);
    const brand = await computed(page, "color", "var(--color-brand-text)");
    const muted = await computed(page, "color", "var(--color-muted)");
    assert.equal(await style(part("channel"), "color"), muted, theme);
    assert.notEqual(await style(part("channel"), "color"), brand, theme);
    const text = await computed(page, "color", "var(--color-text)");
    assert.equal(await style(title("read"), "color"), text, theme);
    assert.equal(
      await style(title("unread"), "color"),
      theme === "dark" ? "rgb(255, 255, 255)" : text,
      theme,
    );
  }
  await page.eval(`void delete document.documentElement.dataset.theme`);
});

// MARK: the keys

test("the arrows stop on rows and on the headings that fold, and Return opens or folds", async () => {
  const deck = new Deck();
  deck.waiting("asks", bash("ls"), ONE, 0, 5);
  deck.state(deck.ended("checked", ONE, 10, 20), ONE, "verify", 21);
  deck.ended("open one", TWO, 30, 40);
  await app(deck, SEEN);
  await enter(page);
  const band = () =>
    page.eval<string>(
      `[...document.querySelectorAll(".pd-board [data-selected]")].map((e) => e.querySelector(".pd-board-title bdi")?.textContent ?? "heading " + e.querySelector(".pd-place-channel").textContent).join()`,
    );
  const step = async (key: string) => {
    await page.press(key);
    await frames(page);
    return band();
  };
  assert.equal(await step("Down"), "asks");
  assert.equal(await step("Down"), "heading #alpha", "To verify's, past the waiting one");
  await step("Return");
  assert.deepEqual(await openFlags("To verify"), [false]);
  assert.equal(await band(), "heading #alpha", "the band stays");
  assert.equal(await step("Down"), "heading #beta", "nothing under the folded one");
  await step("Return");
  assert.deepEqual(await openFlags("Active"), [true]);
  assert.equal(await step("Down"), "open one");
  assert.equal(await step("Down"), "open one", "held at the end");
  await page.press("Return");
  await page.until(has(`${PANEL} .pd-thread-head`));
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(`${PANEL} .pd-thread-head`)}) === null`);
  assert.equal(await page.eval<boolean>(has(BOARD)), true);
});

test("a press on a heading leaves the keys with the list", async () => {
  await app(folding(), SEEN);
  await enter(page);
  await press("To verify", ONE_ID);
  assert.equal(await page.eval(`document.activeElement.classList.contains("pd-board-list")`), true);
});

// MARK: Go to the channel

test("Go to the channel in the panel scrolls the channel to the session's message", async () => {
  const deck = new Deck();
  const root: Ref = deck.ended("far above", ONE, 0, 5);
  for (let n = 0; n < 60; n++) deck.floor(ONE, 10 + n);
  await app(deck, { fixtures: { prefs: READ } });
  await enter(page);
  await page.click(`${BOARD} .pd-board-title`);
  await page.click(`${PANEL} .pd-thread-go`);
  await page.until(`document.querySelector(${literal(BOARD)}) === null`);
  const block = `.pd-block[data-message="${keyOf(root)}"]`;
  await page.until(
    `((b) => b !== null && b.getBoundingClientRect().top >= 0 && b.getBoundingClientRect().top < innerHeight)(document.querySelector(${literal(block)}))`,
  );
});

test("where the panel narrows the board a heading cuts its sections first, and a long bot name is cut beside the time", async () => {
  const deck = new Deck();
  deck.ended("x".repeat(300), ONE, 10, 20);
  secondBot(deck, "of the second");
  deck.ended("alone", TWO, 50, 60);
  await app(deck);
  await page.emit(
    "link:devices",
    twoBots({
      [hexOf(3, 32)]: { name: "mac mini in the study" },
      [hexOf(SECOND, 32)]: { name: "an assistant with a very long name" },
    }),
  );
  const section = (n: number, name: string, channel: string) => ({
    id: hexOf(n, 32),
    name,
    channels: [channel],
    parent: null,
  });
  await tell(
    page,
    arrangement([
      section(0x51, "A section with a long name, the first of two", ONE_ID),
      section(0x52, "A section with a long name, the second of two", TWO_ID),
    ]),
  );
  await enter(page);
  // Both open: a shut heading's `last` takes the room the sections would be left.
  await press("Active", ONE_ID);
  await press("Active", TWO_ID);
  await page.click(`${BOARD} .pd-board-title`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await page.resize(942, 800);
  await frames(page);
  interface Part {
    text: string;
    /** How far its right edge stands past the room of the line or the row that holds it. */
    over: number;
    width: number;
    cut: boolean;
  }
  const measured = await page.eval<{
    headings: Record<string, Part | null>[];
    rows: { time: Part; bot: Part | null }[];
  }>(`(() => {
    const part = (e, within) => {
      if (!e) return null;
      const room = within.getBoundingClientRect().right - parseFloat(getComputedStyle(within).paddingRight);
      return {
        text: e.textContent,
        over: e.getBoundingClientRect().right - room,
        width: e.clientWidth,
        cut: e.scrollWidth > e.clientWidth,
      };
    };
    return {
      headings: [...document.querySelectorAll(".pd-board-place-line")].map((line) =>
        Object.fromEntries(["path", "channel", "bot", "count", "last"].map((name) => [name, part(line.querySelector(".pd-place-" + name), line)]))),
      rows: [...document.querySelectorAll(".pd-board-row")].map((row) => ({
        time: part(row.querySelector(".pd-board-time"), row),
        bot: part(row.querySelector(".pd-board-by"), row),
      })),
    };
  })()`);
  await page.resize(1300, 800);
  const { headings, rows } = measured;
  for (const heading of headings)
    for (const part of Object.values(heading))
      if (part) assert.ok(part.over <= 0.5, `inside its heading: ${JSON.stringify(part)}`);
  const named = headings.filter((heading) => heading.bot);
  assert.ok(named.length > 0, "a heading names its bot");
  for (const { path, channel, bot, count } of named) {
    assert.ok(path?.cut && path.width > 0, `the sections are cut: ${JSON.stringify(path)}`);
    assert.deepEqual(
      [channel?.cut, bot?.cut, count?.cut],
      [false, false, false],
      `and they alone: ${JSON.stringify([channel, bot, count])}`,
    );
  }
  const beside = rows.flatMap((row) => (row.bot ? [row.bot] : []));
  assert.equal(beside.length, 2, "both rows of the channel of two bots");
  for (const bot of beside) assert.ok(bot.cut, `a long name is cut: ${JSON.stringify(bot)}`);
  for (const { time } of rows)
    assert.ok(time.over <= 0.5, `inside its row: ${JSON.stringify(time)}`);
});
