/**
 * The desktop's sessions board and the iPhone's list of sessions over one world: the same summary, groups, order, times, `Done` closed and
 * open, and `Show 20 more`. Each screen draws its own markup over what `requests/board/sessions.ts` reads. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { devices, FIXTURES, open, openedOn, paired } from "../window/shell.ts";
import { ago, Deck, ONE, ONE_ID, TWO, TWO_ID } from "./deck.ts";
import { bash, deliver, has, READ } from "./page.ts";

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

/** Both apps paired over `deck`, each on its list of sessions. */
async function both(deck: Deck, whole = [ONE_ID, TWO_ID]): Promise<void> {
  await open(desktop, { ...openedOn(ONE_ID), prefs: READ });
  await paired(desktop);
  await desktop.emit("link:light", "connected");
  await deliver(desktop, deck, { done: whole });
  await desktop.click('[data-nav="board:"]');
  await desktop.until(has(".pd-board-row"));

  await phone.load(
    "phone.html",
    {
      ...FIXTURES,
      appInfo: { version: "1", computerName: "iPhone", userName: "" },
      prefs: READ,
    },
    { kind: "phone" },
  );
  await phone.until(has("#root > *"));
  await phone.emit("link:phase", { is: "paired" });
  await phone.emit("link:light", "connected");
  await phone.emit("link:devices", devices());
  await deliver(phone, deck, { done: whole });
  await phone.click("main:not([inert]) .phone-tile");
  await phone.until(has(`${SESSIONS} .phone-session`));
}

/** What a list draws: its summary and each group's title, rows as `[title, time]`, and its `Show 20 more` with whether it is asking. */
interface Drawn {
  summary: string;
  groups: { title: string; rows: [string, string][]; more: string | null; asking: boolean }[];
}

const onDesktop = () =>
  desktop.eval<Drawn>(`({
    summary: document.querySelector(".pd-board-summary").textContent,
    groups: [...document.querySelectorAll(".pd-board-group")].map((g) => ({
      title: g.querySelector(".pd-board-fold")?.textContent ?? g.querySelector("h2").firstChild.textContent,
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
  assert.deepEqual(
    closed.groups.slice(0, 2).flatMap((group) => group.rows.map(([, time]) => time)),
    ["5 min ago", "1 min ago", "1h 00m"],
  );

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
