/**
 * The desktop's sessions board and the iPhone's list of sessions over one world: the same summary, groups, order, times, `Done` closed and
 * open, and `Show 20 more`. Each screen draws its own markup over what `requests/board/sessions.ts` reads. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ArgOf, Prefs } from "../../../app/host-interface.ts";
import { createPrefsStore } from "../../../app/main/prefs-store.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { devices, FIXTURES, open, openedOn, paired } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { ago, at, Deck, ONE, ONE_ID, TWO, TWO_ID } from "./deck.ts";
import { bash, deliver, has, READ, type Told } from "./page.ts";

let desktop: Page;
let phone: Page;
before(async () => {
  desktop = await openPage();
  await desktop.resize(1300, 800);
  phone = await openPage({ pages: testPages() });
  await phone.resize(393, 852);
});
after(async () => {
  await desktop.close();
  await phone.close();
});

const SESSIONS = 'main[data-screen="sessions"]:not([inert])';

/**
 * A session in every group, two that wait, and 23 `Done`. Each time in words is some fifty seconds from its next change, so that both
 * pages, read one after the other, say the same.
 */
function world(): Deck {
  const deck = new Deck();
  deck.waiting("fix the build", bash("make all"), ONE, ago(400), ago(310));
  deck.waiting("list the files", bash("ls"), TWO, ago(390), ago(70));
  const run = deck.prompt("run the suite", ONE, ago(3610));
  deck.start(run, ONE, ago(3605));
  deck.ended("open one", ONE, ago(900), ago(880));
  deck.state(deck.ended("checked one", ONE, ago(870), ago(860)), ONE, "verify", ago(859));
  deck.state(deck.ended("ready one", ONE, ago(850), ago(840)), ONE, "publish", ago(839));
  for (let n = 0; n < 23; n++) {
    const at = ago(2000 - n * 10);
    deck.state(deck.ended(`task ${n}`, ONE, at, at + 5), ONE, "done", at + 6);
  }
  return deck;
}

/** Both apps paired over `deck`, each on its list of sessions, with `prefs` as its settings. */
async function both(
  deck: Deck,
  whole = [ONE_ID, TWO_ID],
  prefs: Prefs = READ,
  told: Told = {},
): Promise<void> {
  await open(desktop, { ...openedOn(ONE_ID), prefs });
  await paired(desktop);
  await desktop.emit("link:light", "connected");
  await deliver(desktop, deck, { done: whole, ...told });
  await desktop.click('[data-nav="board:"]');
  await desktop.until(has(".pd-board-row"));

  await phone.load(
    "phone.html",
    {
      ...FIXTURES,
      appInfo: { version: "1", computerName: "iPhone", userName: "" },
      prefs,
    },
    { kind: "phone" },
  );
  await phone.until(has("#root > *"));
  await phone.emit("link:phase", { is: "paired" });
  await phone.emit("link:light", "connected");
  await phone.emit("link:devices", devices());
  await deliver(phone, deck, { done: whole, ...told });
  await phone.click("main:not([inert]) .phone-tile");
  await phone.until(has(`${SESSIONS} .phone-session`));
}

/**
 * What a list draws: its summary and each group's title, channel headings, rows as `[title, time]`, and its `Show 20 more` with whether
 * it is asking. A heading is its words in order, with `open` or `shut` first where it folds.
 */
interface Drawn {
  summary: string;
  groups: {
    title: string;
    headings: string[];
    rows: [string, string][];
    more: string | null;
    asking: boolean;
  }[];
}

/** A channel heading's words as both screens draw them, its fold first. */
const WORDS = `(line) => [line.getAttribute("aria-expanded"), ...["path", "channel", "bot", "count", "last"].map((name) => line.querySelector(".pd-place-" + name)?.textContent)].filter((word) => word !== undefined && word !== null).join(" | ")`;

const onDesktop = () =>
  desktop.eval<Drawn>(`({
    summary: document.querySelector(".pd-board-summary").textContent,
    groups: [...document.querySelectorAll(".pd-board-group")].map((g) => ({
      title: g.querySelector(".pd-board-fold")?.textContent ?? g.querySelector("h2").firstChild.textContent,
      headings: [...g.querySelectorAll(".pd-board-place-line")].map(${WORDS}),
      rows: [...g.querySelectorAll(".pd-board-row")].map((r) => [r.querySelector(".pd-board-title bdi").textContent, r.querySelector(".pd-board-time").textContent]),
      more: g.querySelector(".pd-board-more button")?.textContent ?? null,
      asking: g.querySelector(".pd-board-more .pd-spinner") !== null,
    })),
  })`);

const onPhone = () =>
  phone.eval<Drawn>(`({
    summary: document.querySelector('${SESSIONS} .phone-nav-sub').textContent,
    groups: [...document.querySelectorAll('${SESSIONS} .phone-body > section')].map((g) => ({
      title: g.querySelector(".phone-heading").textContent,
      headings: [...g.querySelectorAll(".phone-place-line")].map(${WORDS}),
      rows: [...g.querySelectorAll(".phone-session")].map((r) => [r.querySelector(".phone-session-title").textContent, r.querySelector(".phone-session-time")?.textContent ?? ""]),
      more: g.querySelector(".phone-more button")?.textContent ?? null,
      asking: g.querySelector(".phone-more .pd-spinner") !== null,
    })),
  })`);

/** Presses `Done` or `Show 20 more` on both and waits until each draws `rows` rows of `Done`. */
async function press(what: "fold" | "more", rows: number): Promise<void> {
  await desktop.click(what === "fold" ? ".pd-board-fold" : ".pd-board-more button");
  await phone.click(`${SESSIONS} ${what === "fold" ? ".phone-fold" : ".phone-more button"}`);
  await desktop.until(
    `(document.querySelector(".pd-board-fold").closest("section").querySelectorAll(".pd-board-row").length) === ${rows}`,
  );
  await phone.until(
    `(document.querySelector('${SESSIONS} .phone-fold').closest("section").querySelectorAll(".phone-session").length) === ${rows}`,
  );
}

/** Both lists draw the same; answers what they draw. */
async function same(): Promise<Drawn> {
  const [mac, iphone] = [await onDesktop(), await onPhone()];
  assert.deepEqual(iphone, mac);
  return mac;
}

const done = (drawn: Drawn) => drawn.groups.find((group) => group.title === "Done");

test("both list the same sessions, in the same groups and order, at the same times, and fold `Done` alike", async () => {
  await both(world());
  const closed = await same();
  assert.equal(closed.summary, "2 waiting for you · 1 running · across 2 channels");
  assert.deepEqual(
    closed.groups.map((group) => [group.title, group.rows.map(([title]) => title)]),
    [
      ["Waiting for you", ["fix the build", "list the files"]],
      ["Running", ["run the suite"]],
      ["To verify", ["checked one"]],
      ["To publish", ["ready one"]],
      ["Active", ["open one"]],
      ["Done", []],
    ],
  );
  const times = closed.groups.slice(0, 2).flatMap((group) => group.rows.map(([, time]) => time));
  for (const time of times.slice(0, 2)) assert.match(time, /^\d{1,2}:\d{2}|^yesterday /);
  assert.equal(times[2], "1h 00m");

  await press("fold", 20);
  const opened = done(await same());
  assert.equal(opened?.more, "Show 20 more");
  assert.equal(opened?.rows[0]?.[0], "task 22", "the newest first");
  await press("more", 23);
  assert.equal(done(await same())?.more, null, "nothing older is left");
  await press("fold", 0);
  assert.deepEqual(await same(), closed);
});

test("while a channel's older sessions are not read, both offer `Show 20 more` under an open `Done`", async () => {
  await both(world(), [ONE_ID]);
  assert.equal(done(await same())?.more, null, "folded");
  await press("fold", 0);
  await desktop.until(has(".pd-board-more .pd-spinner"));
  await phone.until(has(`${SESSIONS} .phone-more .pd-spinner`));
  assert.equal(done(await same())?.more, "Show 20 more");
});

/** The fold of `channel` in the group `title`, pressed on both, which then both draw `open`. */
async function fold(title: "verify" | "active", channel: string, open: boolean): Promise<void> {
  await desktop.click(
    `.pd-board-group[data-group="${title}"] [data-of="${channel}"] .pd-board-place-line`,
  );
  await phone.click(`${SESSIONS} [data-group="${title}"] [data-of="${channel}"] .phone-place-line`);
  await desktop.until(
    `document.querySelector('.pd-board-group[data-group="${title}"] [data-of="${channel}"] .pd-board-place-line').getAttribute("aria-expanded") === "${open}"`,
  );
  await phone.until(
    `document.querySelector('${SESSIONS} [data-group="${title}"] [data-of="${channel}"] .phone-place-line').getAttribute("aria-expanded") === "${open}"`,
  );
}

const titlesOf = (drawn: Drawn, title: string) =>
  drawn.groups.find((group) => group.title === title)?.rows.map(([name]) => name);
const headingsOf = (drawn: Drawn, title: string) =>
  drawn.groups.find((group) => group.title === title)?.headings;

/** Sessions of two channels, read up to `ago(500)`: `To verify` and `Active` hold one of each, `Active` of `alpha` one unread more. */
function folding(): Deck {
  const deck = new Deck();
  deck.state(deck.ended("checked one", ONE, ago(900), ago(880)), ONE, "verify", ago(879));
  deck.state(deck.ended("checked two", TWO, ago(890), ago(870)), TWO, "verify", ago(869));
  deck.ended("read one", ONE, ago(860), ago(850));
  deck.ended("new one", ONE, ago(400), ago(390));
  deck.ended("read two", TWO, ago(840), ago(830));
  return deck;
}
const SEEN_TILL = () => ({ ...READ, read: { floor: at(ago(500)), marks: {} } });

/** What the main half would hold after `page`'s writes over `prefs`, by its own store. */
async function kept(page: Page, prefs: Prefs): Promise<Prefs> {
  let file = JSON.stringify(prefs);
  const store = createPrefsStore({
    read: async () => file,
    write: async (text) => {
      file = text;
    },
  });
  for (const { method, argument } of await page.calls())
    if (method === "setPrefs") await store.set(argument as ArgOf<"prefs:set">);
  return store.get();
}

test("both head each group by channel, fold alike with an unread row in sight, and keep a fold after a reload", async () => {
  const deck = folding();
  const prefs = SEEN_TILL();
  await both(deck, [ONE_ID, TWO_ID], prefs);
  const first = await same();
  assert.deepEqual(
    headingsOf(first, "Active")?.map((words) => words.split(" | ", 3).slice(0, 2)),
    [
      ["false", "#alpha"],
      ["false", "#beta"],
    ],
  );
  assert.match(headingsOf(first, "Active")?.[0] ?? "", /\| 2 sessions \| last /);
  assert.deepEqual(titlesOf(first, "Active"), ["new one"], "the unread one stays in sight");
  assert.deepEqual(titlesOf(first, "To verify"), ["checked two", "checked one"]);
  await fold("verify", ONE_ID, false);
  await fold("active", TWO_ID, true);
  const pressed = await same();
  assert.deepEqual(titlesOf(pressed, "To verify"), ["checked two"]);
  assert.deepEqual(titlesOf(pressed, "Active"), ["new one", "read two"]);

  // Each app keeps its own, and draws them again once loaded anew.
  const [mac, iphone] = [await kept(desktop, prefs), await kept(phone, prefs)];
  assert.deepEqual(mac.folds, iphone.folds);
  await both(deck, [ONE_ID, TWO_ID], mac);
  assert.deepEqual(await same(), pressed);
});

test("the iPhone drops the fold of a deleted channel, and every one as the pairing ends", async () => {
  const folds = { [ONE_ID]: { folded: true as const }, [TWO_ID]: { folded: true as const } };
  await both(folding(), [ONE_ID, TWO_ID], { ...READ, folds });
  const written = async () =>
    ((await phone.calls()) as { method: string; argument: ArgOf<"prefs:set"> }[]).flatMap(
      ({ method, argument }) => (method === "setPrefs" && argument.folds ? [argument.folds] : []),
    );
  assert.deepEqual(await written(), []);
  await phone.emit("link:reading", {
    is: "delivered",
    views: [{ do: "deletion", channel: fromHex(TWO_ID), scope: "channel" }] as never,
  });
  await waitFor("the deleted channel's", async () => (await written()).length === 1);
  await phone.emit("link:phase", { is: "unpaired" });
  await waitFor("the pairing's", async () => (await written()).length === 2);
  assert.deepEqual(await written(), [{ [TWO_ID]: {} }, { [ONE_ID]: {} }]);
});

test("the iPhone's heading counts wait while threads are on their way", async () => {
  // A link with a thread on its way has not stopped, and its states are not all told.
  await both(world(), [ONE_ID, TWO_ID], READ, { stated: false, coming: true });
  await phone.emit("link:reading", {
    is: "coming",
    value: { do: "coming", all: true, channels: [] } as never,
  });
  await phone.until(has(`${SESSIONS} .pd-place-count .pd-spinner`));
  await desktop.emit("link:reading", {
    is: "coming",
    value: { do: "coming", all: true, channels: [] } as never,
  });
  await desktop.until(has(".pd-place-count .pd-spinner"));
});
