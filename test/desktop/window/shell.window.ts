/**
 * The main window's shell (P3, unit S5), on the app's own page: the phase gate, the start cover, the sidebar in its column with the chosen
 * channel, the other-key bar and its alert, the folds, widths and appearance of this Mac, all by the contract's events and real input.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { channelId } from "../reading/sidebar-changes.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { section as sectionId } from "../sidebar/given.ts";
import { computed, tabTo } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import {
  arrangement,
  arrived,
  calls,
  choose,
  chosen,
  columnAnswered,
  devices,
  frames,
  names,
  open,
  openedOn,
  PREFS,
  paired,
  rows,
  tell,
} from "./shell.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const [ONE, TWO, THREE] = [channelId(1), channelId(2), channelId(3)];
const WORK = sectionId(0xa1);

const COVER = ".pd-cover";
const BAR = ".pd-otherkey";

const count = (selector: string) =>
  page.eval<number>(`document.querySelectorAll(${literal(selector)}).length`);
const covered = () =>
  page.eval<boolean>(`!document.querySelector(${literal(COVER)}).hasAttribute("data-done")`);
const uncovered = () =>
  page.until(`document.querySelector(${literal(COVER)}).hasAttribute("data-done")`);
const label = () => page.eval<string>(`document.querySelector(".pd-bar-dot").ariaLabel`);

/**
 * The page, paired and uncovered, holding three channels, as the launch drew it: the sessions board, unless the fixtures open the window
 * on a channel. `under` runs first, with the channels drawn and the cover still over them.
 */
async function three(fixtures: Parameters<typeof open>[1] = {}, under?: () => Promise<void>) {
  await open(page, fixtures);
  await paired(page);
  const event = linkEvents();
  await tell(
    page,
    event({ is: "add", channel: THREE }),
    event({ is: "add", channel: ONE }),
    event({ is: "add", channel: TWO }),
    names([
      [ONE, "one"],
      [TWO, "two"],
      [THREE, "three"],
    ]),
  );
  await page.until(`document.querySelectorAll(".pd-side-list [data-channel]").length === 3`);
  await under?.();
  await tell(page, event({ is: "startEnded" }));
  await uncovered();
  return event;
}

test("at mount the page asks for the link's state, what it was opened with and the settings, once each", async () => {
  await open(page);
  assert.equal((await calls(page, "sync")).length, 1);
  assert.equal((await calls(page, "windowContent")).length, 1);
  // The shell's own read, the read marks' (the main window's alone, P6) and the folded headings'.
  assert.equal((await calls(page, "prefs")).length, 3);
});

test("before this Mac is paired the window draws none of the sidebar, whatever the phase", async () => {
  await open(page);
  assert.equal(await count(".pd-gate"), 1, "before the first phase");
  for (const phase of [
    { is: "starting" },
    { is: "unpaired" },
    { is: "removed" },
    { is: "keys-missing" },
    { is: "put-back", advice: "x" },
    { is: "fault", kind: "failed", advice: "x" },
  ] as const) {
    await page.emit("link:phase", phase);
    await page.until(`document.querySelector(".pd-gate")?.dataset.phase === "${phase.is}"`);
    assert.equal(await count(".pd-side, .pd-frame, .pd-cover, .pd-otherkey"), 0, phase.is);
  }
  // Nothing of a channel is asked while there is no window to show it in.
  assert.deepEqual(await calls(page, "page"), []);
});

test("paired: the sidebar fills its column, the empty window the conversation, and no panel is open", async () => {
  await open(page);
  await paired(page);
  await tell(page, { is: "settled" });
  assert.equal(await count("#pd-sidebar > .pd-side"), 1);
  assert.equal(
    await page.eval(`document.getElementById("pd-sidebar").classList.contains("scroll")`),
    false,
    "the sidebar scrolls its own list",
  );
  assert.equal(await page.text("#pd-conversation .pd-empty h2"), "No channels yet");
  assert.equal(await count("#pd-panel"), 0);
  assert.equal(await count("hr"), 1, "one divider: the sidebar's");
  assert.equal(await count("#pd-header[data-empty]"), 1, "no channel, no header over it");
});

test("with channels never read, the empty window says so, and `No channels yet` only once they are read", async () => {
  await open(page);
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:devices", devices());
  await tell(page, { is: "unreached" });
  await uncovered();
  assert.equal(
    await page.text(".pd-empty p"),
    "Not connected. Your channels have not been read yet.",
  );
  assert.equal(await count(".pd-empty h2"), 0);
  await tell(page, { is: "reached" });
  await page.until(
    `document.querySelector(".pd-empty p")?.textContent === "Reading your channels…"`,
  );
  await tell(page, { is: "loaded" }, { is: "settled" });
  await page.until(`document.querySelector(".pd-empty h2")?.textContent === "No channels yet"`);
});

test("with channels never read, the sessions board does not say there are no sessions", async () => {
  await open(page);
  await paired(page);
  await tell(page, { is: "unreached" });
  await uncovered();
  await page.click(".pd-side-entry");
  await page.until(`document.querySelector(".pd-board-blank") !== null`);
  assert.equal(
    await page.text(".pd-board-blank"),
    "Not connected. Your channels have not been read yet.",
  );
});

test("the empty window's hint follows the device list and the channel being made", async () => {
  await open(page);
  await page.emit("link:phase", { is: "paired" });
  await tell(page, { is: "settled" });
  await page.until("document.querySelector('.pd-empty h2') !== null");
  assert.equal(await count(".pd-empty p"), 0, "the device list is not read");
  await page.emit("link:devices", devices({ bot: false }));
  await page.until(`document.querySelector(".pd-empty p")?.textContent.startsWith("Add your bot")`);
  await page.emit("link:devices", devices());
  await page.until(
    `document.querySelector(".pd-empty p")?.textContent.startsWith("Make one with +")`,
  );
  await page.emit("link:channels", {
    creating: ONE,
    outboxes: {},
    unreadable: [],
    undelivered: {},
  });
  await page.until(`document.querySelector(".pd-side-creating")?.textContent === "Creating…"`);
  assert.equal(await count(".pd-empty p"), 0, "a channel is being made");
  await page.emit("link:channels", {
    refusal: { channel: ONE, code: 4 },
    outboxes: {},
    unreadable: [],
    undelivered: {},
  });
  await page.until(`document.querySelector(".pd-side-refusal") !== null`);
  assert.equal(await page.text(".pd-side-refusal"), "The relay refused the new channel (code 4).");
});

test("the dot starts amber and follows link:light", async () => {
  await open(page);
  await paired(page);
  assert.equal(await label(), "Reconnecting…");
  await page.emit("link:light", "connected");
  await page.until(`document.querySelector(".pd-bar-dot").ariaLabel === "Connected"`);
});

test("the cover is over the whole window, which nothing can reach under it, until no read will end", async () => {
  await open(page);
  await paired(page);
  assert.equal(await covered(), true);
  assert.equal(await page.eval(`document.querySelector(${literal(COVER)}).ariaLabel`), "Loading");
  assert.equal(await count(`${COVER} svg`), 1, "the logo");
  assert.equal(await page.eval(`document.querySelector(".pd-window").inert`), true);
  assert.deepEqual(
    await page.eval(`(() => { const r = document.querySelector(${literal(COVER)}).getBoundingClientRect();
      return [r.left, r.top, r.width === innerWidth, r.height === innerHeight]; })()`),
    [0, 0, true, true],
  );
  assert.equal(await page.style(COVER, "transition-duration"), "0.2s, 0.2s");
  assert.equal(await page.style(COVER, "transition-timing-function"), "ease-out, ease-out");
  await tell(page, { is: "unreached" });
  await uncovered();
  assert.equal(await page.eval(`document.querySelector(".pd-window").inert`), false);
  await page.until(`getComputedStyle(document.querySelector(".pd-cover")).visibility === "hidden"`);
  assert.equal(await page.style(COVER, "pointer-events"), "none");
  // A spinner nobody sees stops asking for frames.
  assert.equal(await page.style(`${COVER} .pd-spinner`, "animation-play-state"), "paused");
});

test("the cover goes once the relay has answered and there is no channel to show", async () => {
  await open(page);
  await paired(page);
  await tell(page, { is: "loaded" }, arrived);
  await frames(page);
  assert.equal(await covered(), true, "a copy with no channel says nothing of the relay's");
  await tell(page, { is: "settled" });
  await uncovered();
  assert.equal(await count(".pd-empty"), 1, "a launch with no channel is the empty window");
  assert.equal(await count(".pd-board-header"), 0);
});

test("with a channel, the cover waits for the first page of the channel shown", async () => {
  await open(page);
  await paired(page);
  const event = linkEvents();
  await tell(page, event({ is: "add", channel: TWO }), event({ is: "add", channel: ONE }));
  await tell(page, { is: "loaded" });
  await waitFor(
    "the page of the channel shown",
    async () => (await calls(page, "page")).length > 0,
  );
  assert.deepEqual(await calls(page, "page"), [{ channel: ONE, open: true }], "the lowest id's");
  await frames(page);
  assert.equal(await covered(), true, "a page asked is not an answer");
  await tell(page, columnAnswered(ONE));
  await frames(page);
  assert.equal(await covered(), true, "a thread is still on its way");
  await tell(page, arrived);
  await uncovered();
});

const BOARD_HEADER = "#pd-header .pd-board-header";

test("a launch opens on the sessions board, and no channel is drawn once the cover lifts", async () => {
  await open(page);
  await paired(page);
  // What the header holds at the change that lifts the cover: a channel drawn first and left a moment later would be seen.
  await page.eval(`void new MutationObserver((_, watching) => {
    const cover = document.querySelector(".pd-cover");
    if (!cover?.hasAttribute("data-done")) return;
    window.lifted = document.querySelector("#pd-header")?.textContent;
    watching.disconnect();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-done"] })`);
  const event = linkEvents();
  await tell(
    page,
    event({ is: "add", channel: ONE }),
    names([[ONE, "one"]]),
    event({ is: "startEnded" }),
  );
  await uncovered();
  assert.match(await page.eval<string>("window.lifted"), /^Sessions/);
  assert.equal(await count(BOARD_HEADER), 1);
  assert.equal(await count(".pd-side-entry[aria-current]"), 1);
  assert.equal(await chosen(page), null, "no channel row is the chosen one");
});

test("a launch from a copy with no channel opens on the sessions board once the relay brings one", async () => {
  await open(page);
  await paired(page);
  await tell(page, { is: "loaded" }, arrived);
  await frames(page);
  const event = linkEvents();
  await tell(page, event({ is: "add", channel: ONE }), names([[ONE, "one"]]), { is: "settled" });
  await waitFor(
    "the page of the channel shown",
    async () => (await calls(page, "page")).length > 0,
  );
  await tell(page, columnAnswered(ONE));
  await uncovered();
  assert.equal(await count(BOARD_HEADER), 1);
  assert.equal(await chosen(page), null, "no channel row is the chosen one");
});

test("the keyboard's ring on the Sessions entry is the sidebar's brand colour, inside the entry", async () => {
  await three();
  await tabTo(page, ".pd-side-entry");
  assert.equal(await page.style(".pd-side-entry", "outline-style"), "solid");
  assert.equal(await page.style(".pd-side-entry", "outline-offset"), "-2px");
  assert.equal(
    await page.style(".pd-side-entry", "outline-color"),
    await computed(page, "color", "var(--color-side-brand)"),
  );
});

test("a launch on a target opens the target and not the sessions board", async () => {
  await three({ windowContent: { kind: "main", channel: THREE } });
  assert.equal(await chosen(page), THREE);
  assert.equal(await count(BOARD_HEADER), 0);
});

test("the sessions board is the launch's alone: a channel chosen after it stays, through a reset", async () => {
  await three();
  await choose(page, ONE);
  await tell(page, { is: "reset" });
  await page.until(`document.querySelector(".pd-empty") !== null`);
  const again = linkEvents();
  await tell(
    page,
    again({ is: "add", channel: ONE }),
    names([[ONE, "one"]]),
    again({ is: "startEnded" }),
  );
  await page.until(`document.querySelector("[data-channel='${ONE}']") !== null`);
  await frames(page);
  assert.equal(await count(BOARD_HEADER), 0);
});

test("the cover never comes back: not at a reset, not when the window is paired again", async () => {
  await three(openedOn(ONE));
  await tell(page, { is: "reset" });
  await page.until(`document.querySelector(".pd-empty") !== null`);
  assert.equal(await covered(), false);
  await page.emit("link:phase", { is: "unpaired" });
  await page.until("document.querySelector('.pd-gate') !== null");
  await page.emit("link:phase", { is: "paired" });
  await page.until("document.querySelector('.pd-side') !== null");
  assert.equal(await covered(), false);
});

test("the chosen channel is the lowest id until one is chosen, and its header strip is drawn", async () => {
  await three({}, async () => assert.equal(await chosen(page), ONE, "before anything is chosen"));
  assert.deepEqual(await rows(page), ["one", "two", "three"]);
  await choose(page, ONE);
  assert.equal(await count(".pd-empty"), 0);
  assert.equal(await count("#pd-header[data-empty]"), 0);
  await page.click(`[data-channel="${TWO}"] .pd-row-main`);
  await page.until(`document.querySelector("[data-channel='${TWO}'] [aria-current]") !== null`);
});

test("the window opens on the channel it was opened with, and follows each time it is opened again", async () => {
  await three({ windowContent: { kind: "main", channel: THREE } });
  assert.equal(await chosen(page), THREE);
  await page.set({ windowContent: { kind: "main", channel: TWO } });
  await page.emit("window:content-changed", undefined);
  await page.until(`document.querySelector("[data-channel='${TWO}'] [aria-current]") !== null`);
  assert.equal((await calls(page, "windowContent")).length, 2);
  // Opened again with nothing: the choice stays.
  await page.set({ windowContent: null });
  await page.emit("window:content-changed", undefined);
  await waitFor("pulled again", async () => (await calls(page, "windowContent")).length === 3);
  await frames(page);
  assert.equal(await chosen(page), TWO);
});

test("the channel chosen is written to this Mac's settings, and the next launch holds it behind the sessions board", async () => {
  await three();
  assert.deepEqual(
    await calls(page, "setPrefs"),
    [],
    "the lowest id shown by default is no choice",
  );
  await choose(page, TWO);
  await waitFor("the write", async () => (await calls(page, "setPrefs")).length === 1);
  assert.deepEqual(await calls(page, "setPrefs"), [{ lastChannel: TWO }]);
  // The window closed and opened again: the same page, with the settings the write left.
  await three({ prefs: { ...PREFS, lastChannel: TWO } }, () =>
    page.until(`document.querySelector("[data-channel='${TWO}'] [aria-current]") !== null`),
  );
  assert.equal(await count(BOARD_HEADER), 1);
  assert.deepEqual(await calls(page, "setPrefs"), [], "what the file held is not written again");
});

test("a stored channel the pairing does not hold, and a window opened with a target, leave the lowest id and the target", async () => {
  await three({ prefs: { ...PREFS, lastChannel: channelId(9) } }, async () =>
    assert.equal(await chosen(page), ONE),
  );
  await three({
    prefs: { ...PREFS, lastChannel: TWO },
    windowContent: { kind: "main", channel: THREE },
  });
  assert.equal(await chosen(page), THREE);
  await waitFor(
    "the target is the last channel",
    async () => (await calls(page, "setPrefs")).length === 1,
  );
  assert.deepEqual(await calls(page, "setPrefs"), [{ lastChannel: THREE }]);
});

test("a deletion of the channel shown moves the choice to the one above it", async () => {
  const event = await three();
  await choose(page, THREE);
  await tell(page, event({ is: "erase", channel: THREE }));
  await page.until(`document.querySelectorAll(".pd-side-list [data-channel]").length === 2`);
  assert.equal(await chosen(page), TWO);
});

test("the channel the arrangement names as the Panels channel leaves the list and the screen", async () => {
  await three();
  await choose(page, TWO);
  await tell(page, arrangement([], { panels: TWO }));
  await page.until(`document.querySelectorAll(".pd-side-list [data-channel]").length === 2`);
  assert.equal(await chosen(page), ONE);
});

test("the shown channel asks its page when it changes", async () => {
  await three(openedOn(ONE));
  await tell(page, { is: "loaded" }, arrived);
  await waitFor("the first page", async () => (await calls(page, "page")).length === 1);
  await page.click(`[data-channel="${TWO}"] .pd-row-main`);
  await waitFor("the next page", async () => (await calls(page, "page")).length === 2);
  assert.deepEqual(await calls(page, "page"), [
    { channel: ONE, open: true },
    { channel: TWO, open: true },
  ]);
});

test("the bar asks for pairing again only while another key answers and the relay is not reached", async () => {
  await three();
  assert.equal(await count(BAR), 0);
  await page.emit("link:light", "other-key");
  await page.until(`document.querySelector(${literal(BAR)}) !== null`);
  await page.emit("link:relay", { reachable: true });
  await page.until(`document.querySelector(${literal(BAR)}) === null`);
  await page.emit("link:relay", { reachable: false });
  await page.until(`document.querySelector(${literal(BAR)}) !== null`);
  for (const light of ["connected", "reconnecting", "unreached", "ended"] as const) {
    await page.emit("link:light", light);
    await page.until(`document.querySelector(${literal(BAR)}) === null`);
    await page.emit("link:light", "other-key");
    await page.until(`document.querySelector(${literal(BAR)}) !== null`);
  }
});

const ask = async () => {
  await page.click(`${BAR} button`);
  await page.until(`document.querySelector("dialog[open]") !== null`);
};
const closed = () => page.until(`document.querySelector("dialog[open]") === null`);

test("the bar stands over every column, and Pair again asks with Cancel as the default", async () => {
  await three();
  await page.resize(942, 560);
  await page.emit("link:light", "other-key");
  await page.until(`document.querySelector(${literal(BAR)}) !== null`);
  assert.equal(await page.text(`${BAR} p`), "Your relay answered with another key");
  assert.equal(await page.text(`${BAR} button`), "Pair again…");
  assert.equal(
    await page.eval(`document.querySelector(${literal(`${BAR} button`)}).ariaLabel`),
    "Pair this Mac again",
  );
  const [bar, frame, scrolls] = await page.eval<[number[], number[], boolean]>(
    `(() => { const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.height, r.width]; };
      const page = document.documentElement;
      return [box(".pd-otherkey"), box(".pd-frame"), page.scrollHeight > innerHeight || page.scrollWidth > innerWidth]; })()`,
  );
  assert.equal(bar[0], 0);
  assert.ok((bar[1] as number) >= 36);
  assert.equal(bar[2], 942, "over every column");
  assert.equal(frame[0], bar[1], "the columns start under it");
  assert.equal((frame[1] as number) + (bar[1] as number), 560);
  assert.equal(scrolls, false, "at the window's least size");
  assert.equal(await page.style(BAR, "padding-left"), "80px", "the traffic lights' room");

  await ask();
  assert.equal(await page.text("dialog h2"), "Pair this Mac again?");
  assert.deepEqual(
    await page.eval(`[...document.querySelectorAll("dialog p")].map((e) => e.textContent)`),
    [
      "Do this only if you made your relay again. If you did not, this network may be answering in its place: change network or check the relay's address in Settings, Relay, and keep this pairing.",
      "Pairing again erases this Mac's keys, its pairing and the messages it has not sent.",
    ],
  );
  assert.equal(await page.text("dialog button:focus"), "Cancel");
  // A Return as the system makes it: the character is what activates a button.
  await page.keys((["keyDown", "char", "keyUp"] as const).map((type) => ({ type, keyCode: "\r" })));
  await closed();
  assert.deepEqual(await calls(page, "pairAgain"), [], "Return cancels");
  await ask();
  await page.press("Escape");
  await closed();
  assert.deepEqual(await calls(page, "pairAgain"), [], "Escape cancels");
  await ask();
  await page.click("dialog .pd-button-prominent");
  await closed();
  await waitFor("pairing again", async () => (await calls(page, "pairAgain")).length === 1);
  await page.resize(1280, 800);
});

test("the alert goes with the bar, and does not come back with it", async () => {
  await three();
  await page.emit("link:light", "other-key");
  await ask();
  await page.emit("link:relay", { reachable: true });
  await closed();
  await page.emit("link:relay", { reachable: false });
  await page.until(`document.querySelector(${literal(BAR)}) !== null`);
  await frames(page);
  assert.equal(await count("dialog[open]"), 0);
  assert.deepEqual(await calls(page, "pairAgain"), []);
});

test("the bar and the cover take the tokens' colours in both appearances", async () => {
  const seen: string[] = [];
  for (const appearance of ["Light", "Dark"] as const) {
    await three({ prefs: { ...PREFS, appearance } });
    await page.emit("link:light", "other-key");
    await page.until(`document.querySelector(${literal(BAR)}) !== null`);
    assert.equal(
      await page.style(BAR, "background-color"),
      await computed(page, "background-color", "var(--color-agent-soft)"),
    );
    assert.equal(
      await page.style(COVER, "background-color"),
      await computed(page, "background-color", "var(--color-bg)"),
    );
    seen.push(await page.style(BAR, "background-color"));
  }
  assert.notEqual(seen[0], seen[1]);
});

const theme = () => page.eval<string>("document.documentElement.dataset.theme");

test("the window takes this Mac's appearance, and a change of it", async () => {
  await open(page, { prefs: { ...PREFS, appearance: "Dark" } });
  await page.until(`document.documentElement.dataset.theme === "dark"`);
  await page.emit("prefs:changed", PREFS);
  await page.until(`document.documentElement.dataset.theme === "light"`);
  assert.equal(await theme(), "light");
});

/** The Mac's appearance as the page hears it, which `themeSource` drives in the app (`system` follows the Mac). */
const macIs = (value: "light" | "dark") =>
  page.cdp("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value }],
  });

test("with System the page is as the Mac, also when the Mac changes while it runs; a choice holds", async () => {
  await macIs("dark");
  await open(page, { prefs: { ...PREFS, appearance: "System" } });
  await page.until(`document.documentElement.dataset.theme === "dark"`);
  await macIs("light");
  await page.until(`document.documentElement.dataset.theme === "light"`);
  await page.emit("prefs:changed", { ...PREFS, appearance: "Dark" });
  await page.until(`document.documentElement.dataset.theme === "dark"`);
  await macIs("dark");
  await macIs("light");
  await frames(page);
  assert.equal(await theme(), "dark", "Dark holds whatever the Mac does");
  await page.emit("prefs:changed", { ...PREFS, appearance: "System" });
  await page.until(`document.documentElement.dataset.theme === "light"`);
  await macIs("dark");
  await page.until(`document.documentElement.dataset.theme === "dark"`);
});

test("before any script, a page with no theme of its own takes the colours of the Mac's appearance", async () => {
  await open(page, { prefs: PREFS });
  const ground = () =>
    page.eval<string>(
      `(delete document.documentElement.dataset.theme, getComputedStyle(document.documentElement).getPropertyValue("--color-bg") + " " + getComputedStyle(document.documentElement).colorScheme)`,
    );
  await macIs("dark");
  const dark = await ground();
  await macIs("light");
  const light = await ground();
  assert.match(dark, /^#\w+ dark$/);
  assert.match(light, /^#\w+ light$/);
  assert.notEqual(dark.split(" ")[0], light.split(" ")[0]);
});

const width = () =>
  page.eval<number>(`document.getElementById("pd-sidebar").getBoundingClientRect().width`);
const widthIs = (px: number) =>
  page.until(`document.getElementById("pd-sidebar").getBoundingClientRect().width === ${px}`);
const divider = () =>
  page.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector("hr").getBoundingClientRect(); return { x: Math.round(r.left), y: 400 }; })()`,
  );

test("the sidebar's width is this Mac's, written once when a drag ends, and an echo during it moves nothing", async () => {
  await three({ prefs: { ...PREFS, columns: { sidebar: 300 } } });
  await widthIs(300);
  const at = await divider();
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  await page.mouse("move", at.x + 20, at.y);
  await widthIs(320);
  await page.mouse("move", at.x + 30, at.y);
  await widthIs(330);
  await page.emit("prefs:changed", { ...PREFS, appearance: "Dark", columns: { sidebar: 200 } });
  await page.until(`document.documentElement.dataset.theme === "dark"`);
  await frames(page);
  assert.equal(await width(), 330, "the other keys apply, the width does not jump");
  assert.deepEqual(await calls(page, "setPrefs"), [], "nothing written during the move");
  await page.mouse("up", at.x + 30, at.y);
  await waitFor("the write", async () => (await calls(page, "setPrefs")).length === 1);
  await frames(page);
  assert.deepEqual(await calls(page, "setPrefs"), [{ columns: { sidebar: 330 } }]);
});

test("a key step writes the width, and a double click writes the default as a number", async () => {
  await three();
  const at = await divider();
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
  await page.press("Right");
  await widthIs(258);
  await waitFor("the step", async () => (await calls(page, "setPrefs")).length === 1);
  const now = await divider();
  await page.mouse("move", now.x, now.y);
  await page.mouse("down", now.x, now.y);
  await page.mouse("up", now.x, now.y);
  await page.mouse("down", now.x, now.y, { clicks: 2 });
  await page.mouse("up", now.x, now.y, { clicks: 2 });
  await widthIs(248);
  await waitFor("the reset", async () => (await calls(page, "setPrefs")).length === 2);
  assert.deepEqual(await calls(page, "setPrefs"), [
    { columns: { sidebar: 258 } },
    { columns: { sidebar: 248 } },
  ]);
  await page.emit("prefs:changed", { ...PREFS, columns: { sidebar: 248 } });
  await frames(page);
  assert.equal(await width(), 248, "the default stays after the echo");
});

test("the last channel on screen opens no section under the start cover", async () => {
  const sections = arrangement([{ id: WORK, name: "Work", channels: [TWO], parent: null }]);
  await three({ prefs: { ...PREFS, lastChannel: TWO } }, async () => {
    await tell(page, sections);
    await page.until(`document.querySelector('[data-section="${WORK}"] .pd-side-fold') !== null`);
    await frames(page);
  });
  await frames(page);
  assert.equal(
    await page.eval(`document.querySelector('[data-section="${WORK}"] .pd-side-fold').ariaLabel`),
    "Unfold Work",
  );
});

test("every section is closed when the window opens, nested ones too, and what is opened is kept for this window alone", async () => {
  const home = sectionId(0xb2);
  const sections = arrangement([
    { id: WORK, name: "Work", channels: [TWO], parent: null },
    { id: home, name: "Home", channels: [THREE], parent: WORK },
  ]);
  const fold = (id: string) => `[data-section="${id}"] .pd-side-fold`;
  const reads = (id: string, label: string) =>
    page.until(`document.querySelector('${fold(id)}')?.ariaLabel === "${label}"`);
  async function launch() {
    await three();
    // Every header drawn open from here on, also for less than a frame: the sections come after the channels, as at a launch.
    await page.eval(
      `void (globalThis.__opened = [], new MutationObserver(() => {
        for (const header of document.querySelectorAll('.pd-side-fold[aria-label^="Fold "]'))
          globalThis.__opened.push(header.ariaLabel);
      }).observe(document.body, { subtree: true, childList: true, attributes: true }))`,
    );
    await tell(page, sections);
    await reads(WORK, "Unfold Work");
    await frames(page);
    assert.deepEqual(await page.eval("globalThis.__opened"), [], "no section was seen open");
    assert.deepEqual(await rows(page), ["one"]);
  }
  await launch();
  await page.click(fold(WORK));
  await reads(WORK, "Fold Work");
  assert.deepEqual(await rows(page), ["two", "one"], "Home is still closed under Work");
  await reads(home, "Unfold Home");
  await page.click(fold(home));
  await reads(home, "Fold Home");
  assert.deepEqual(await rows(page), ["two", "three", "one"]);
  await page.click(fold(WORK));
  await reads(WORK, "Unfold Work");
  await page.click(fold(WORK));
  await reads(home, "Fold Home");
  await frames(page);
  assert.deepEqual(await calls(page, "setPrefs"), [], "nothing is written");
  await launch();
});

test("with no title bar, the window is moved by the gate, the cover, the bar and the header", async () => {
  await open(page);
  const region = (selector: string) => page.style(selector, "app-region");
  assert.equal(await region(".pd-gate"), "drag");
  await paired(page);
  assert.equal(await region(COVER), "drag");
  assert.equal(await region("#pd-header"), "drag");
  // With no channel the strip is the conversation's ground, with no line under it.
  assert.equal(await page.style("#pd-header", "border-bottom-width"), "0px");
  await tell(page, { is: "unreached" });
  await uncovered();
  // A cover that is gone keeps no region over the controls under it.
  assert.equal(await region(COVER), "none");
  await page.emit("link:light", "other-key");
  await page.until(`document.querySelector(".pd-otherkey") !== null`);
  assert.equal(await region(".pd-otherkey"), "drag");
  assert.equal(await region(".pd-otherkey button"), "no-drag");
});

test("a link that starts again leaves the window, amber, until it says another phase", async () => {
  await open(page);
  await paired(page);
  await tell(page, { is: "unreached" });
  await uncovered();
  await page.emit("link:light", "connected");
  // What the main process says when the link's process ends (`link-client.ts`).
  await page.emit("link:phase", { is: "starting" });
  await page.emit("link:light", "reconnecting");
  await page.until(`document.querySelector(".pd-bar-dot")?.ariaLabel === "Reconnecting…"`);
  assert.equal(await count(".pd-gate"), 0);
  assert.equal(await covered(), false);
  // It gave up: that phase is the gate's, and a start after it is a start.
  await page.emit("link:phase", { is: "fault", kind: "failed", advice: "Retry." });
  await page.until(`document.querySelector(".pd-gate") !== null`);
  await page.emit("link:phase", { is: "starting" });
  await page.until(`document.querySelector('.pd-gate[data-phase="starting"]') !== null`);
  assert.equal(await count(".pd-side"), 0);
});

test("a press on a divider that moves only up or down writes no width", async () => {
  await three();
  const at = await divider();
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  await page.mouse("move", at.x, at.y + 6);
  await page.mouse("up", at.x, at.y + 6);
  await frames(page);
  assert.deepEqual(await calls(page, "setPrefs"), []);
});

test("a divider that goes away during a drag leaves the width written", async () => {
  await three();
  const at = await divider();
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  await page.mouse("move", at.x + 20, at.y);
  await widthIs(268);
  await page.emit("link:phase", { is: "fault", kind: "failed", advice: "Retry." });
  await page.until(`document.querySelector("hr") === null`);
  await waitFor("the write", async () => (await calls(page, "setPrefs")).length === 1);
  await page.mouse("up", at.x + 20, at.y);
  assert.deepEqual(await calls(page, "setPrefs"), [{ columns: { sidebar: 268 } }]);
});
