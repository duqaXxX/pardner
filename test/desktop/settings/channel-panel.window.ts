/**
 * The `Channel Settings…` window in a real window: its words and cards, what `Change…` asks and when it is off, and
 * another device's text. What a card says is in `channel-model.test.ts`. The host is the product's router for a form window bound to the
 * channel, so a window it may not open fails here.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content, Json } from "../../../app/host-interface.ts";
import { deleted, names, PREFS } from "../form/form-page.ts";
import { filled, hexOf, messageView, type ViewOptions } from "../reading/fixtures.ts";
import {
  CHANNEL_ID,
  devices,
  GONE,
  KNOWN,
  MINI,
  MINI_ID,
  MODELS,
  under,
} from "../requests/setup-rig.ts";
import { computed, problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { asked, called, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(680, 700);
});
after(() => page.close());

const FOOTER = "Mention another bot in the channel to add it.";
const OPEN_THREADS = "Threads already open keep what they use.";
const EMPTY = "No bot is set up here. Mention one in the channel to set it up.";
const API = under("work/api");
const CHANGE = "button[aria-label='Change mini']";
const SET_UP = "button[aria-label='Set up mini']";
const OFFERED =
  "No bot is set up here yet. Set one up from the list, or mention it in the channel.";

/** The words a bot said in the channel: its folder, and what its new threads start with. */
const state = (folder: string, more: object = {}, from = MINI): ViewOptions => ({
  kind: 8,
  sender: from,
  name: from,
  position: from,
  text: { folder, state: "usable", defaults: KNOWN, working: [], ...more },
});

/** A bot of this release tells a `root` and the folders under it; an older one tells neither. */
const profile = (bot: number, name: string, root = false) => ({
  is: "profile" as const,
  value: {
    do: "profile",
    bot: filled(bot, 32),
    profile: { name, models: MODELS, ...(root && { root: "/srv/code", folders: [] }) },
  } as unknown as Json,
});

/** The panel's window, with mini's profile, the device list `list` and what was said in the channel. */
async function open(
  views: ViewOptions[],
  { name = "mini", root = false }: { name?: string; root?: boolean } = {},
): Promise<void> {
  const content: Content = { kind: "form", form: { is: "settings", channel: CHANNEL_ID } };
  await page.load(
    "form.html",
    {
      windowContent: content,
      closeWindow: undefined,
      fitWindow: undefined,
      sync: undefined,
      prefs: PREFS,
      openWindow: { is: "opened" },
    },
    { kind: "form", content },
  );
  await page.until("document.querySelector('h1')");
  await page.emit("link:devices", devices());
  await page.emit("link:reading", profile(MINI, name, root));
  await page.emit("link:reading", {
    is: "delivered",
    views: views.map((view) => messageView(view)) as unknown as Json[],
  });
}

const cards = (count: number) =>
  page.until(`document.querySelectorAll('.pd-channel-card').length === ${count}`);
const disabled = (selector: string, off: boolean) =>
  page.until(`document.querySelector(${literal(selector)})?.disabled === ${off}`);

test("the window's words, a card's values, and the name of the channel", async () => {
  await open([state(API)]);
  await names(page, { [CHANNEL_ID]: "general" });
  await cards(1);
  await page.until("document.querySelector('.pd-channel-name').textContent === '#general'");
  assert.equal(await page.eval("document.title"), "Channel Settings");
  assert.deepEqual(await texts(page, "h1, h2, .pd-channel-name"), [
    "Channel Settings",
    "#general",
    "Bots in this channel",
  ]);
  assert.deepEqual(await texts(page, ".pd-channel-who"), ["mini"]);
  assert.deepEqual(await texts(page, "dt, dd"), [
    "Folder",
    API,
    "New threads",
    "Opus 5.5 · effort high",
  ]);
  assert.deepEqual(await texts(page, ".pd-channel-value .pd-fact-value"), [
    "Opus 5.5",
    "effort high",
  ]);
  assert.equal(await page.style(".pd-channel-value .pd-fact-value", "font-weight"), "600");
  assert.deepEqual(await texts(page, "button"), ["Change…"]);
  assert.deepEqual(await texts(page, ".pd-channel-foot"), [FOOTER]);
  assert.deepEqual(await texts(page, ".pd-channel-open"), [OPEN_THREADS]);
  assert.equal(await page.style(".pd-channel-open", "font-size"), "14px");
  assert.equal(
    await page.style(".pd-channel-open", "color"),
    await computed(page, "color", "var(--color-brand-text)"),
  );
  assert.equal(await page.style(".pd-channel-value", "user-select"), "text");
  await called(page, "fitWindow");
  assert.deepEqual(await problems(page), []);
});

test("with no card the foot says to mention a bot", async () => {
  await open([]);
  await page.until(`document.querySelector('.pd-channel-foot')?.textContent === ${literal(EMPTY)}`);
  await cards(0);
  await open([state(API)]);
  await cards(1);
  await deleted(page, CHANNEL_ID);
  await cards(0);
  await page.until(`document.querySelector('.pd-channel-foot').textContent === ${literal(EMPTY)}`);
});

test("a state the bot cannot use is a red line of its own", async () => {
  await open([state(API, { state: "missing" })]);
  await cards(1);
  assert.deepEqual(await texts(page, ".pd-channel-state"), ["The folder is missing"]);
  assert.equal(
    await page.style(".pd-channel-state", "color"),
    await computed(page, "color", "var(--color-del-text)"),
  );
});

test("Change opens the set-up of that bot, to change it; Return alone opens nothing", async () => {
  await open([state(API)]);
  await cards(1);
  await disabled(CHANGE, false);
  await page.press("Enter");
  await page.click(CHANGE);
  await called(page, "openWindow");
  assert.deepEqual(await asked(page, "openWindow"), [
    {
      content: {
        kind: "form",
        form: { is: "setup", channel: CHANNEL_ID, bot: MINI_ID, mode: "change" },
      },
    },
  ]);
  await page.press("Escape");
  await called(page, "closeWindow");
});

// Before the device list there is no card to press: `channel-model.test.ts` holds that case.
test("Change is off for a removed bot and a faulted channel", async () => {
  await open([state(API), state(under("apps/web"), {}, GONE)]);
  await cards(2);
  await disabled(CHANGE, false);
  const gone = `button[aria-label='Change ${hexOf(GONE, 4)}']`;
  await disabled(gone, true);
  await page.click(gone);
  await page.emit("link:channels", {
    outboxes: {},
    faulted: [CHANNEL_ID],
    unreadable: [],
    undelivered: {},
  });
  await disabled(CHANGE, true);
  await page.click(CHANGE);
  await cards(2);
  assert.deepEqual(await asked(page, "openWindow"), []);
});

test("another device's name and folder are text, and a long folder does not widen the window", async () => {
  const folder = `/srv/<img src=x onerror=alert(1)>/${"very-long-folder-name".repeat(40)}`;
  await open([state(folder)], { name: "<b>mi\u202eni</b>" });
  await cards(1);
  assert.deepEqual(await texts(page, ".pd-channel-who"), ["<b>mi[U+202E]ni</b>"]);
  assert.equal(await page.eval("document.querySelectorAll('img, b').length"), 0);
  assert.equal((await texts(page, ".pd-channel-value"))[0], folder);
  assert.equal(
    await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"),
    true,
  );
  assert.deepEqual(await problems(page), []);
});

const offers = (count: number) =>
  page.until(`document.querySelectorAll('.pd-channel-offer').length === ${count}`);

test("a bot not set up here is offered, and Set up opens its first set-up with no message", async () => {
  await open([], { root: true });
  await offers(1);
  assert.deepEqual(await texts(page, "h2"), ["Not set up here"], "no heading over no card");
  assert.deepEqual(await texts(page, ".pd-channel-offer .pd-channel-who"), ["mini"]);
  assert.deepEqual(await texts(page, "button"), ["Set up…"]);
  assert.deepEqual(await texts(page, ".pd-channel-foot"), [OFFERED]);
  await disabled(SET_UP, false);
  await page.click(SET_UP);
  await called(page, "openWindow");
  assert.deepEqual(await asked(page, "openWindow"), [
    {
      content: {
        kind: "form",
        form: { is: "setup", channel: CHANNEL_ID, bot: MINI_ID, mode: "settings" },
      },
    },
  ]);
  assert.deepEqual(await problems(page), []);
});

test("once the bot has a folder its offer becomes a card, and a faulted channel turns Set up off", async () => {
  await open([], { root: true });
  await offers(1);
  await page.emit("link:channels", {
    outboxes: {},
    faulted: [CHANNEL_ID],
    unreadable: [],
    undelivered: {},
  });
  await disabled(SET_UP, true);
  await open([state(API)], { root: true });
  await cards(1);
  await offers(0);
  assert.deepEqual(await texts(page, "h2"), ["Bots in this channel"]);
});
