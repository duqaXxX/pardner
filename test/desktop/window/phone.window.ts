/**
 * The phone's page on the fake host, at an iPhone's size (iPhone app design M6): what each screen
 * draws of the link and what it asks of the host, which has only the phone's methods here as on the
 * phone. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json, PersonRow, Reading } from "../../../app/host-interface.ts";
import { fromHex, type Hex, refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import { head } from "../../../src/protocol/items.ts";
import type { Fixtures } from "../fake-host.ts";
import { agentExchange, answerExchange, PANELS, type Sent } from "../panels/agent-exchange.ts";
import { filled, hexOf, messageView } from "../reading/fixtures.ts";
import { pageEvent } from "../reading/history-rig.ts";
import { ALICE, BOT, task } from "../rows/session.ts";
import { computed } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { testPages } from "./pages.ts";
import {
  AGENT_LINE,
  CALLS,
  CUT,
  extras,
  GENERAL,
  LAUNCHED,
  LONG_COMMAND,
  launched,
  NOTES,
  PATH_LINE,
  phoneDevices,
  RATES,
  RESTING,
  RUNNING,
  replying,
  scene,
  serving,
  UNREAD_PROMPT,
  WAITING,
} from "./phone-scene.ts";
import { arrangement, calls, FIXTURES, frames, PREFS, says } from "./shell.ts";
import { count } from "./sidebar.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(393, 852);
});
after(async () => {
  await page.close();
});

const PHONE: Fixtures = {
  ...FIXTURES,
  appInfo: { version: "1", userName: "" },
  prefs: PREFS,
  draft: { text: "", files: [], generation: 0, window: false, entries: [] },
  setDraft: { kept: true, generation: 1 },
  send: { is: "queued", name: "0".repeat(32) },
  sendDraft: { is: "sent", entry: "1", generation: 2 },
  askStart: { is: "opened" },
  windowContent: {
    kind: "form",
    form: { is: "start", channel: NOTES, bot: hexOf(4, 32) },
  },
  askSetup: { is: "opened" },
  closeWindow: undefined,
  deleteMessages: { is: "queued", name: "0".repeat(32) },
  acknowledgeUndelivered: undefined,
  enterText: {},
  floor: null,
  page: { is: "ended" },
  showingThread: undefined,
  deliveredNotifications: [],
  removeNotifications: undefined,
};

const until = (selector: string) =>
  page.until(`document.querySelector(${JSON.stringify(selector)}) !== null`);
const gone = (selector: string) =>
  page.until(`document.querySelector(${JSON.stringify(selector)}) === null`);
/** The top screen's text. */
const shown = () =>
  page.eval<string>(`document.querySelector("main:not([inert])")?.innerText ?? ""`);
const on = (screen: string) => until(`main[data-screen="${screen}"]:not([inert])`);
const tap = (selector: string) => page.click(`main:not([inert]) ${selector}`);

/** The sheet of a new thread's settings has no cross: its `Cancel`. */
const CANCEL = ".phone-start .pd-form-actions button:first-of-type";

/** A fresh paired page on the channel list. */
async function open(fixtures: Fixtures = {}): Promise<void> {
  await page.load("phone.html", { ...PHONE, ...fixtures }, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:light", "connected");
  await page.emit("link:devices", phoneDevices());
  for (const event of scene(Date.now())) await page.emit("link:reading", event);
  await listed();
  await until('[data-screen="list"] .phone-section');
}

/** The history answers: with the scene's threads arrived, the list is read and the start cover goes. */
async function listed(): Promise<void> {
  await page.emit("link:reading", { is: "loaded" });
  await until(".pd-cover[data-done]");
}

/** Nothing went wrong in the page: a call of a method the phone's bridge has not would be an uncaught error. */
const clean = async () => assert.deepEqual(await page.eval("globalThis.__problems"), []);

/** The arguments of the calls of `method`, once the page has made `count` of them. */
async function asked<T>(method: string, count = 1): Promise<T[]> {
  for (let left = 200; left > 0; left--) {
    const made = (await calls(page, method)) as T[];
    if (made.length >= count) return made;
    await frames(page);
  }
  throw new Error(`${method} was not asked ${count} times`);
}

test("an unpaired phone takes the other device's text in one field and sends it", async () => {
  await page.load("phone.html", PHONE, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "unpaired" });
  await until(".pd-pairing input");
  assert.deepEqual(
    await page.eval<string[]>(
      `[...document.querySelectorAll(".pd-pairing button")].map((b) => b.textContent)`,
    ),
    ["Continue"],
  );
  await page.eval(`document.querySelector(".pd-pairing input").focus()`);
  await page.type("a-synthetic-entry-text");
  await page.click('.pd-pairing button[type="submit"]');
  assert.deepEqual(await asked("enterText"), [{ text: "a-synthetic-entry-text", pasted: true }]);
  await clean();
});

test("Scan QR code, across the screen, sends the text the camera read", async () => {
  const fixtures: Fixtures = {
    ...PHONE,
    appInfo: { version: "1", userName: "", scans: true },
    scanCode: { is: "scanned", text: "a code" },
  };
  await page.load("phone.html", fixtures, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "unpaired" });
  await until(".pd-pairing-wide button");
  assert.equal(
    await page.eval<boolean>(`(() => {
      const row = document.querySelector(".pd-pairing-wide");
      return Math.abs(row.firstElementChild.getBoundingClientRect().width - row.getBoundingClientRect().width) < 1;
    })()`),
    true,
  );
  await page.click(".pd-pairing-wide button");
  assert.deepEqual(await asked("enterText"), [{ text: "a code", pasted: false }]);
  await clean();
});

test("the list has the tiles, the sections and channels, and each waiting or running session", async () => {
  await open();
  await until(".phone-section[aria-expanded]");
  assert.equal(await page.eval(`document.querySelectorAll(".phone-under").length`), 0, "folded");
  await tap(".phone-section[aria-expanded]");
  await until(`[data-channel="${RATES}"]`);
  const text = await shown();
  for (const word of [
    "Pardner",
    "Waiting for you",
    "Running",
    "To verify",
    "rates-engine",
    "general",
  ])
    assert.ok(text.includes(word), `${word} in ${text}`);
  await until(`.phone-under[data-thread="${WAITING}"]`);
  await until(`.phone-under[data-thread="${RUNNING}"]`);
  await gone(`.phone-under[data-thread="${RESTING}"]`);
  await clean();
});

test("with channels never read, the list says so in place of the tiles", async () => {
  await page.load("phone.html", PHONE, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:reading", { is: "unreached" });
  await until(".pd-cover[data-done]");
  assert.ok((await shown()).includes("Not connected. Your channels have not been read yet."));
  assert.equal(await page.eval(`document.querySelectorAll(".phone-tile").length`), 0);
  await page.emit("link:reading", { is: "reached" });
  await page.emit("link:reading", { is: "loaded" });
  await frames(page);
  assert.equal(
    await page.eval(`document.querySelectorAll(".phone-tile").length`),
    0,
    "a copy with no channel may predate the first",
  );
  await page.emit("link:reading", { is: "settled" });
  await until(".phone-tile");
  await clean();
});

test("a running session's mark is the board's arc, which stands still while its bot is offline", async () => {
  await open();
  await tap(".phone-section[aria-expanded]");
  const mark = `.phone-under[data-thread="${RUNNING}"] .phone-mark`;
  await until(`${mark} .pd-board-spin:not([data-still])`);
  assert.equal(await page.eval(`document.querySelector('.phone-mark .pd-spinner')`), null);
  await page.emit("link:present", []);
  await until(`${mark} .pd-board-spin[data-still]`);
  await tap(".phone-tile");
  await on("sessions");
  await until(
    `main[data-screen="sessions"] [data-thread="${RUNNING}"] .phone-mark .pd-board-spin[data-still]`,
  );
  await clean();
});

test("the list says under its header why the app and the relay cannot work together, with the dot in the waiting colour", async () => {
  await open();
  const RELAY = { address: "relay.example:8443", key: `04${"ab".repeat(64)}` };
  const told = (shown: { version?: string; minApp?: string }) =>
    page.emit("link:relay", { reachable: true, relay: { ...RELAY, ...shown } });
  const dot = () => page.style(".phone-light", "background-color");
  const token = (name: string) => computed(page, "color", `var(--color-side-light-${name})`);
  const warning = () =>
    page.eval<string | null>(
      `document.querySelector(".phone-brand").nextElementSibling.matches("[data-value=link-warning]")
        ? document.querySelector("[data-value=link-warning]").textContent : null`,
    );
  const codes = () =>
    page.eval<string[]>(
      `[...document.querySelectorAll("[data-value=link-warning] code")].map((c) => c.textContent)`,
    );
  assert.equal(await dot(), await token("on"));
  await told({ version: "0.15.0" });
  await until("[data-value=link-warning]");
  assert.equal(
    await warning(),
    "This app needs the relay at 0.16.0 or later, and the relay is 0.15.0, so they cannot work together. Update the relay, by whoever runs it, by hand: pardner update on its machine.",
  );
  assert.deepEqual(await codes(), ["pardner update"]);
  assert.match(
    await page.style("[data-value=link-warning] code", "font-family"),
    /mono/i,
    "drawn as code",
  );
  assert.equal(await dot(), await token("wait"));
  await told({ version: "0.26.0", minApp: "0.26.0" });
  await page.until(
    `document.querySelector("[data-value=link-warning]").textContent.startsWith("The relay")`,
  );
  assert.equal(
    await warning(),
    "The relay needs this app at 0.26.0 or later, and this app is 0.25.0, so they cannot work together. Update this app.",
  );
  assert.deepEqual(await codes(), []);
  // The longest version the protocol carries, with nowhere to break: the list does not scroll sideways.
  await told({ version: `0.0.1-${"a".repeat(58)}` });
  await page.until(
    `document.querySelector("[data-value=link-warning]").textContent.includes("aaaa")`,
  );
  assert.equal(
    await page.eval(
      `(() => { const l = document.querySelector(".phone-list"); return l.scrollWidth <= l.clientWidth; })()`,
    ),
    true,
    "no sideways scroll",
  );
  await told({ version: "0.26.0" });
  await gone("[data-value=link-warning]");
  assert.equal(await dot(), await token("on"));
  await clean();
});

test("a tile opens the sessions of every channel, whose row opens its thread", async () => {
  await open();
  await tap(".phone-tile");
  await on("sessions");
  await until(`main[data-screen="sessions"] [data-thread="${WAITING}"]`);
  assert.equal(
    await page.eval(`document.querySelector('[data-thread="${WAITING}"] .pd-pill').className`),
    "pd-pill pd-pill-wait",
  );
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  const text = await shown();
  assert.ok(text.includes("Fix rounding in the rates table"), text);
  assert.ok(text.includes("#rates-engine · atlas"), text);
  await tap('[aria-label="Back"]');
  await on("sessions");
  await tap('[aria-label="Back"]');
  await on("list");
  await clean();
});

test("a reply in a thread is sent from its composer, and Stop sends its control", async () => {
  await open();
  await tap(".phone-tile");
  await tap(`[data-thread="${RUNNING}"]`);
  await on("thread");
  await until("main:not([inert]) .pd-activity-stop");
  await tap(".pd-activity-stop");
  await page.until(
    `document.querySelector("main:not([inert]) .pd-composer-field [contenteditable]") !== null`,
  );
  const stopped = await asked<{ message: { is: string; do?: string } }>("send");
  assert.equal(stopped.length, 1);
  assert.deepEqual([stopped[0]?.message.is, stopped[0]?.message.do], ["control", "stop"]);
  await tap(".pd-composer-field [contenteditable]");
  await page.type("and the totals");
  await page.press("Enter");
  await page.type("too");
  await page.until(`document.querySelector("main:not([inert]) .pd-send:not(:disabled)") !== null`);
  assert.equal((await calls(page, "sendDraft")).length, 0, "Return makes a line");
  await tap(".pd-send");
  const [posted] = await asked<{ place: { channel: string; thread?: string } }>("sendDraft");
  assert.deepEqual(posted?.place, { channel: NOTES, thread: RUNNING });
  await clean();
});

test("a word typed in a thread shows its answer in a card above the composer, and sends nothing to the channel", async () => {
  await launchedThread({ served: ["files"] });
  await until("main:not([inert]) .pd-composer-field [contenteditable]");
  await tap(".pd-composer-field [contenteditable]");
  await page.type("/status");
  await tap(".pd-send");
  await until("main:not([inert]) .pd-composer-answer");
  await answerExchange(page, 0, {
    name: AGENT_NAME,
    position: 1000,
    text: "**bound** to the folder",
  });
  await until("main:not([inert]) .pd-composer-answer strong");
  assert.equal((await calls(page, "sendDraft")).length, 0, "no message of the channel");
  const [sent] = await requested(1);
  assert.deepEqual(
    [sent?.channel, sent?.text, sent?.panel, sent?.about?.channel],
    [PANELS, "/status", "word", GENERAL],
  );
  const inside = await page.eval<boolean>(
    `(() => {
      const box = (selector) => document.querySelector("main:not([inert]) " + selector).getBoundingClientRect();
      const card = box(".pd-composer-answer"), composer = box(".pd-composer-card");
      return card.top >= 0 && card.bottom <= composer.top + 1 && composer.bottom <= innerHeight + 1;
    })()`,
  );
  assert.equal(inside, true, "the card stands above the composer, both on the screen");
  await tap('.pd-composer-answer [aria-label="Close answer"]');
  await gone(".pd-composer-answer");
  await clean();
});

test("a thread folds its finished steps into a line, which a tap opens, and a step opens in place", async () => {
  await open();
  await tap(".phone-tile");
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  await tap(".pd-fold-row");
  await until('main:not([inert]) [data-line] [title^="Read"]');
  await tap(`${await call("Update")} .pd-call-toggle`);
  await until("main:not([inert]) .pd-thread-row[data-body] .pd-body");
  await gone(".phone-sheet");
  await clean();
});

/** The state the owner's app wrote on the session that `name` opens in `channel`. */
const marked = (channel: Hex, name: number, state: string, position: number) => ({
  ...messageView({
    row: "state",
    sender: 2,
    name: position,
    position,
    time: Date.now(),
    text: { state },
    thread: [2, name],
    re: [2, 0xf0],
    field: { slot: "state", senderKind: "app" },
  }),
  channel: fromHex(channel),
});

test("the sessions screen groups by state as the Mac's board, its rows with no state tag", async () => {
  await openAll();
  await page.emit("link:reading", {
    is: "delivered",
    views: [marked(RATES, 0x60, "publish", 700), marked(RATES, 0xa0, "verify", 701)] as unknown[],
  } as Reading);
  await tap(".phone-tile");
  await on("sessions");
  await until(`main:not([inert]) [data-thread="${RESTING}"]`);
  const headings = await page.eval<string[]>(
    `[...document.querySelectorAll("main:not([inert]) h2.phone-heading")].map((h) => h.textContent)`,
  );
  assert.deepEqual(headings, ["Waiting for you", "Running", "To verify", "To publish", "Active"]);
  for (const thread of [RESTING, CUT]) {
    const row = await page.text(`main:not([inert]) [data-thread="${thread}"]`);
    assert.ok(!/To (publish|verify)/.test(row), row);
  }
  await clean();
});

test("a channel opens on its conversation and composer", async () => {
  await open();
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await until("main:not([inert]) .pd-composer");
  assert.ok((await shown()).includes("Lunch at one?"));
  await tap(".pd-composer-field [contenteditable]");
  await page.type("yes");
  await page.until(`document.querySelector("main:not([inert]) .pd-send:not(:disabled)") !== null`);
  await tap(".pd-send");
  assert.equal((await asked("sendDraft")).length, 1);
  await clean();
});

test("the composer's row holds the iPhone's tools and no other: attach and formatting, then a channel's mention or a thread's settings", async () => {
  /** What the top screen's tool row draws to press, by name, what a stylesheet hides included. */
  const drawn = () =>
    page.eval<string[]>(
      `[...document.querySelectorAll("main:not([inert]) .pd-composer-tools > :is(button, [role=button]), main:not([inert]) .pd-composer-end > button")].map((b) => b.getAttribute("aria-label"))`,
    );
  await open();
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await until("main:not([inert]) .pd-composer");
  assert.deepEqual(await drawn(), ["Attach a file", "Formatting", "Mention a bot", "Send"]);
  await tap('[aria-label="Back"]');
  await on("list");
  await tap(".phone-tile");
  await tap(`[data-thread="${RUNNING}"]`);
  await on("thread");
  await until("main:not([inert]) .pd-composer");
  assert.deepEqual(await drawn(), ["Attach a file", "Formatting", "Session settings", "Send"]);
  await clean();
});

test("the iPhone's composer is the field, then its toolbar, each button with the title and state it had before the desktop's one line", async () => {
  /** What the top screen's composer draws to type in or press, in document order. */
  const drawn = () =>
    page.eval<string[]>(
      `[...document.querySelectorAll("main:not([inert]) .pd-composer-body :is(button, [role=button], [contenteditable])")].filter((e) => !e.closest("[popover]")).map((e) => e.matches("[contenteditable]") ? "field" : [e.getAttribute("aria-label"), e.title, e.disabled ? "disabled" : e.getAttribute("aria-disabled") === "true" ? "off" : "on", e.closest('[role="toolbar"]')?.getAttribute("aria-label")].join(" | "))`,
    );
  const tool = (label: string, title = label, state = "on") =>
    `${label} | ${title} | ${state} | Message tools`;
  await open();
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await until("main:not([inert]) .pd-composer [contenteditable]");
  const channel = (mention: string) => [
    "field",
    tool("Attach a file"),
    tool("Formatting", "Show formatting"),
    tool("Mention a bot", "Mention a bot", mention),
    tool("Send", "Send", "disabled"),
  ];
  assert.deepEqual(await drawn(), channel("on"));
  // With no bot to mention `@` is off with no words of its own: an iPhone has no pointer to read them with.
  const list = phoneDevices();
  await page.emit("link:devices", { ...list, rows: list.rows.filter((row) => row.kind !== "bot") });
  await until('main:not([inert]) .pd-tool[aria-label="Mention a bot"]:disabled');
  assert.deepEqual(await drawn(), channel("disabled"));
  await clean();
});

test("the iPhone's empty field takes two lines: its words wrap, the guess shows two with its key after it, and the bot's label is not cut", async () => {
  await open();
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await until("main:not([inert]) .pd-composer [contenteditable]");
  const drawn = () =>
    page.eval<Record<string, string | string[]>>(`(() => {
      const field = document.querySelector("main:not([inert]) .pd-composer .pd-field");
      const before = getComputedStyle(field, "::before");
      const label = getComputedStyle(field.parentElement.querySelector(".pd-label"));
      return {
        least: getComputedStyle(field).minHeight,
        words: [before.display, before.float, before.whiteSpace, before.textOverflow],
        room: [before.height, before.marginBottom],
        after: getComputedStyle(field, "::after").content,
        label: [label.maxWidth, label.textOverflow, label.overflow],
      };
    })()`);
  const label = ["none", "clip", "visible"];
  assert.deepEqual(await drawn(), {
    least: "40px",
    words: ["block", "left", "normal", "clip"],
    room: ["0px", "0px"],
    after: "none",
    label,
  });
  // The guess is the field's to set: the attribute is what draws it.
  await page.eval(
    `document.querySelector("main:not([inert]) .pd-composer .pd-field").setAttribute("data-suggestion", "run the tests")`,
  );
  assert.deepEqual(await drawn(), {
    least: "40px",
    words: ["block", "none", "normal", "clip"],
    room: ["40px", "-40px"],
    after: "none",
    label,
  });
  assert.equal(
    await page.eval(
      `getComputedStyle(document.querySelector("main:not([inert]) .pd-composer .pd-field"), "::before").content`,
    ),
    '"run the tests\u00a0\u00a0⇥ Tab"',
  );
  await clean();
});

test("a new thread's message opens the settings screen, and leaving it says so", async () => {
  await open();
  await tap(".phone-section[aria-expanded]");
  await tap(`[data-channel="${NOTES}"]`);
  await on("channel");
  await tap(".pd-composer-field [contenteditable]");
  await page.type("@bru");
  await until(".pd-bot-list .pd-bot");
  await page.press("Enter");
  await page.type("plan the beds");
  await page.until(`document.querySelector("main:not([inert]) .pd-send:not(:disabled)") !== null`);
  await tap(".pd-send");
  await on("form");
  assert.equal((await calls(page, "closeWindow")).length, 0);
  await tap(CANCEL);
  await on("channel");
  assert.equal((await asked("closeWindow")).length, 1);
  await clean();
});

test("a pairing that ends takes the screens away and ends an open form", async () => {
  await open();
  await tap(".phone-tile");
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  await page.emit("link:phase", { is: "starting" });
  await frames(page);
  await on("thread");
  await page.emit("link:phase", { is: "removed" });
  await until(".pd-gate");
  await gone("main");
  assert.equal(
    await page.eval(`document.querySelector(".pd-pairing h1").textContent`),
    "This iPhone was removed from your devices",
  );
  await clean();
});

test("a pairing that ends with a form open ends the form in the main half", async () => {
  await open();
  await tap(".phone-section[aria-expanded]");
  await tap(`[data-channel="${NOTES}"]`);
  await tap(".pd-composer-field [contenteditable]");
  await page.type("@bru");
  await until(".pd-bot-list .pd-bot");
  await page.press("Enter");
  await page.type("plan the beds");
  await page.until(`document.querySelector("main:not([inert]) .pd-send:not(:disabled)") !== null`);
  await tap(".pd-send");
  await on("form");
  await page.emit("link:phase", { is: "unpaired" });
  await until(".pd-gate");
  assert.equal((await asked("closeWindow")).length, 1);
  await clean();
});

/** A deletion as the link delivers it: of a whole channel, or of the messages it covers. */
const deletion = (channel: string, covered?: { device: string; name: string }[]): Reading => ({
  is: "delivered",
  views: [
    {
      do: "deletion",
      channel: fromHex(channel as Hex),
      scope: covered ? "messages" : "channel",
      covered: (covered ?? []).map((ref) => ({
        device: fromHex(ref.device as Hex),
        name: fromHex(ref.name as Hex),
      })),
    },
  ] as unknown as Json[],
});

test("a thread deleted under its screen goes back to the screen before", async () => {
  await open();
  await tap(".phone-tile");
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  const covered = Array.from({ length: 16 }, (_, at) => [
    { device: "02".repeat(32), name: (0x20 + at).toString(16).repeat(16) },
    { device: "03".repeat(32), name: (0x20 + at).toString(16).repeat(16) },
  ]).flat();
  await page.emit("link:reading", deletion(RATES, covered));
  await on("sessions");
  await clean();
});

test("a channel deleted takes its screens away", async () => {
  await open();
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await page.emit("link:reading", deletion(GENERAL));
  await on("list");
  await clean();
});

/** The channel of `GENERAL`, its composer drawn, over a draft that answers as `fixtures` say. */
async function composing(fixtures: Fixtures = {}): Promise<void> {
  await open(fixtures);
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await until("main:not([inert]) .pd-composer-field [contenteditable]");
}

/**
 * A tap on `+` and a choice from the system's menu: the file input's click, which would open a dialog of the Mac, keeps the input,
 * which is then given `name` as iOS gives a chosen file.
 */
async function choose(name: string, type: string): Promise<Record<string, unknown>> {
  await page.eval(
    `void (HTMLInputElement.prototype.click = function () { globalThis.__chooser = this; })`,
  );
  await tap('[aria-label="Attach a file"]');
  return page.eval(`(async () => {
    const input = globalThis.__chooser;
    const asked = { type: input.type, multiple: input.multiple, accept: input.accept, drawn: input.getClientRects().length > 0 };
    let bytes = new Uint8Array([1, 2, 3]);
    if (${JSON.stringify(type)} === "image/png") {
      const canvas = new OffscreenCanvas(8, 8);
      canvas.getContext("2d").fillRect(0, 0, 8, 8);
      bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    }
    const chosen = new DataTransfer();
    chosen.items.add(new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
    input.files = chosen.files;
    input.dispatchEvent(new Event("change"));
    return asked;
  })()`);
}

/** A picture of one pixel, which a tile draws as a thumbnail. */
const PIXEL = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const attached = (id: string, name: string, type: string, more: object = {}) => ({
  is: "attached" as const,
  file: { id, name, type, size: 3, ...more },
});

test("+ opens the system's menu through a file input, and the chosen files are a tile and a chip that can be removed and sent", async () => {
  await composing({ attach: attached("f1", "rates-report.pdf", "application/pdf") });
  const input = await choose("rates-report.pdf", "application/pdf");
  // No `accept`: any file can be chosen.
  assert.deepEqual(input, { type: "file", multiple: true, accept: "", drawn: false });
  await until("main:not([inert]) .pd-file-chip");
  const [chip] = await asked<{ name: string; type: string; bytes: Uint8Array }>("attach");
  assert.equal(chip?.name, "rates-report.pdf");
  assert.equal(chip?.type, "application/pdf");

  // The chip's touch area adds nothing to scroll up and down.
  assert.ok(
    await page.eval<boolean>(
      `(() => { const row = document.querySelector("main:not([inert]) .pd-composer-files"); return row.scrollHeight <= row.clientHeight; })()`,
    ),
  );
  await page.set({
    attach: attached("f2", "photo.png", "image/png", { thumbnail: PIXEL }),
  });
  await choose("photo.png", "image/png");
  await until("main:not([inert]) img.pd-composer-image-thumb");

  // Each remove button is 20 points, and takes a touch 44 points wide and high.
  for (const remove of [".pd-file-chip .pd-remove", ".pd-composer-image .pd-remove"]) {
    const { left: x, top: y, right, height } = await rect(`main:not([inert]) ${remove}`);
    assert.deepEqual({ width: right - x, height }, { width: 20, height: 20 }, remove);
    const taken = await page.eval<boolean[]>(
      `(() => { const button = document.querySelector("main:not([inert]) ${remove}"); return [[-21, 0], [21, 0], [0, -21], [0, 21]].map(([dx, dy]) => button.contains(document.elementFromPoint(${x + 10} + dx, ${y + 10} + dy))); })()`,
    );
    assert.deepEqual(taken, [true, true, true, true], remove);
  }

  await page.set({ removeFile: true });
  await tap(".pd-file-chip .pd-remove");
  await gone("main:not([inert]) .pd-file-chip");
  assert.deepEqual(
    (await asked<{ file: string }>("removeFile")).map((one) => one.file),
    ["f1"],
  );

  await until("main:not([inert]) .pd-send:not(:disabled)");
  await tap(".pd-send");
  const [sent] = await asked<{ files: string[] }>("sendDraft");
  assert.deepEqual(sent?.files, ["f2"]);
  await clean();
});

test("Formatting shows its ten tools in one row for a finger, and what it opens stays above the keyboard", async () => {
  await composing();
  await keyboard(470);
  await tap('[aria-label="Formatting"]');
  await until("main:not([inert]) .pd-formatting");
  const tools = await page.eval<{ top: number; width: number; height: number; right: number }[]>(
    `[...document.querySelectorAll("main:not([inert]) .pd-formatting > * > .pd-tool, main:not([inert]) .pd-formatting > .pd-tool")].map((b) => { const r = b.getBoundingClientRect(); return { top: r.top, width: r.width, height: r.height, right: r.right }; })`,
  );
  assert.equal(tools.length, 10);
  assert.equal(new Set(tools.map((tool) => tool.top)).size, 1, JSON.stringify(tools));
  for (const tool of tools) {
    assert.ok(tool.width >= 36 && tool.height >= 36, JSON.stringify(tool));
    assert.ok(tool.right <= 393 - 12, JSON.stringify(tool));
  }
  for (const [tool, opened] of [
    ["Paragraph style", ".pd-paragraph-menu"],
    ["Link", ".pd-link-pop"],
  ] as const) {
    await tap(`.pd-formatting [aria-label="${tool}"]`);
    await until(`main:not([inert]) ${opened}:popover-open`);
    const { top, bottom, left, right } = await rect(`main:not([inert]) ${opened}`);
    assert.ok(
      top >= 0 && bottom <= 470 && left >= 0 && right <= 393,
      `${tool}: ${top} to ${bottom}, ${left} to ${right}`,
    );
    await page.press("Escape");
    await gone(`main:not([inert]) ${opened}:popover-open`);
  }
  await clean();
});

/** The words over the top screen's field, if any. */
const notice = () =>
  page.eval<string>(
    `document.querySelector("main:not([inert]) .pd-composer-notice p")?.textContent ?? ""`,
  );

test("a place that lost files says so over its field until it is closed or a file is attached", async () => {
  const lost = {
    text: "look",
    files: [],
    generation: 3,
    window: false,
    entries: [],
    unsent: true as const,
  };
  await composing({ draft: lost, closeUpdate: undefined });
  await until("main:not([inert]) .pd-composer-notice");
  assert.equal(await notice(), "The attachments were not sent. Add them again.");
  await tap(".pd-composer-field [contenteditable]");
  await page.type(" again");
  await frames(page);
  assert.equal(await notice(), "The attachments were not sent. Add them again.", "typing keeps it");
  await tap('[aria-label="Close notice"]');
  assert.deepEqual(
    (await asked<{ place: { channel: string } }>("closeUpdate")).map((one) => one.place),
    [{ channel: GENERAL }],
  );
  const state = { ...lost, unsent: undefined };
  await page.emit("composer:changed", { place: { channel: GENERAL }, state });
  await gone("main:not([inert]) .pd-composer-notice");

  await page.emit("composer:changed", { place: { channel: GENERAL }, state: lost });
  await until("main:not([inert]) .pd-composer-notice");
  await page.set({ attach: attached("f1", "a.pdf", "application/pdf") });
  await choose("a.pdf", "application/pdf");
  await gone("main:not([inert]) .pd-composer-notice");
  await clean();
});

/** What the main half tells of the sends of `channel`'s composer. */
const drafted = (channel: Hex, entries: Record<string, unknown>[]) =>
  page.emit("composer:changed", {
    place: { channel },
    state: {
      text: "",
      files: [],
      generation: 2,
      window: false,
      entries: entries as never,
    },
  });

const SENT = hexOf(0x77, 16);
/** The person's own prompt read back under the name it was queued under. */
const readBack = (channel: Hex): Reading => ({
  is: "delivered",
  views: [
    {
      ...messageView({
        row: "prompt",
        sender: 2,
        name: 0x77,
        position: 900,
        time: Date.now(),
        to: 4,
        text: { text: "plan the beds" },
      }),
      channel: fromHex(channel),
    },
  ] as unknown as Json[],
});

/** The channel of `NOTES`, its composer drawn. */
async function writing(): Promise<void> {
  await open();
  await tap(".phone-section[aria-expanded]");
  await tap(`[data-channel="${NOTES}"]`);
  await on("channel");
  await until("main:not([inert]) .pd-composer");
  await frames(page);
}

const prompt = { id: "e1", text: "plan the beds", label: "04".repeat(32) };
test("a send that was not queued opens no thread", async () => {
  await writing();
  await drafted(NOTES, [{ ...prompt, phase: "calling" }]);
  await drafted(NOTES, [{ ...prompt, phase: "failed", line: "No relay" }]);
  await frames(page);
  await on("channel");
  await clean();
});

test("a send in a channel opens the thread it starts", async () => {
  await writing();
  await drafted(NOTES, [{ ...prompt, phase: "calling" }]);
  await drafted(NOTES, [{ ...prompt, phase: "queued", name: SENT }]);
  await frames(page);
  await on("channel");
  await page.emit("link:reading", readBack(NOTES));
  await on("thread");
  assert.ok((await shown()).includes("plan the beds"));
  await tap('[aria-label="Back"]');
  await on("channel");
  await clean();
});

test("a send from the settings screen opens its thread under it", async () => {
  await writing();
  await tap(".pd-composer-field [contenteditable]");
  await page.type("@bru");
  await until(".pd-bot-list .pd-bot");
  await page.press("Enter");
  await page.type("plan the beds");
  await page.until(`document.querySelector("main:not([inert]) .pd-send:not(:disabled)") !== null`);
  await tap(".pd-send");
  await on("form");
  await drafted(NOTES, [{ ...prompt, phase: "calling" }]);
  await drafted(NOTES, [{ ...prompt, phase: "queued", name: SENT }]);
  await page.emit("link:reading", readBack(NOTES));
  await until('main[data-screen="thread"]');
  await on("form");
  assert.equal((await calls(page, "closeWindow")).length, 0, "main ends its own form");
  await tap(CANCEL);
  await on("thread");
  await clean();
});

test("a channel left before the answer is not followed", async () => {
  await writing();
  await drafted(NOTES, [{ ...prompt, phase: "calling" }]);
  await tap('[aria-label="Back"]');
  await on("list");
  await drafted(NOTES, [{ ...prompt, phase: "queued", name: SENT }]);
  await page.emit("link:reading", readBack(NOTES));
  await frames(page);
  await on("list");
  await clean();
});

/** The channel of `GENERAL`, whose word's reply has a sheet, with a mention on its way there. */
async function sending(): Promise<void> {
  await openAll();
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await until("main:not([inert]) .pd-answered .pd-call-hook");
  await drafted(GENERAL, [{ ...prompt, phase: "calling" }]);
  await frames(page);
}

/** The mention of `sending` is queued and read back: its thread is now held. */
async function arrives(): Promise<void> {
  await drafted(GENERAL, [{ ...prompt, phase: "queued", name: SENT }]);
  await page.emit("link:reading", readBack(GENERAL));
  for (let i = 0; i < 10; i++) await frames(page);
}

test("a sent thread does not come up over a reply's sheet opened meanwhile", async () => {
  await sending();
  await tap(".pd-answered .pd-call-hook");
  await until(".phone-sheet[open]");
  await arrives();
  // A thread pushed now would hide the channel with its modal sheet still open, and nothing would answer a touch.
  await on("channel");
  await tap('.phone-sheet [aria-label="Close"]');
  await gone(".phone-sheet");
  await clean();
});

test("a sent thread does not slide under the channel's settings opened meanwhile", async () => {
  await sending();
  await tap('[aria-label="Channel Settings"]');
  await on("settings");
  await arrives();
  await tap('[aria-label="Back"]');
  await on("channel");
  await clean();
});

/** The two sides of what `selector` draws of a message of the person's own: its mark, its head and where its words stand. */
const own = (selector: string) =>
  page.eval<{ mark: number; head: string; words: number; list: number }>(
    `(() => {
      const msg = document.querySelector("main:not([inert]) " + ${JSON.stringify(selector)});
      const mark = msg.querySelector(".pd-msg-mark .pd-avatar");
      return {
        mark: mark ? mark.getBoundingClientRect().width : 0,
        head: msg.querySelector(".pd-msg-name")?.checkVisibility() ? msg.querySelector(".pd-msg-name").textContent : "",
        words: msg.querySelector(".pd-msg-column").getBoundingClientRect().left,
        list: msg.getBoundingClientRect().left,
      };
    })()`,
  );

test("in a channel a message of the person's own is drawn as on the desktop, on its way too", async () => {
  await open();
  await tap(".phone-section[aria-expanded]");
  await tap(`[data-channel="${RATES}"]`);
  await until("main:not([inert]) .pd-composer");
  await drafted(RATES, [{ id: "e1", text: "yes", phase: "calling" }]);
  await until("main:not([inert]) .pd-pending .pd-msg");
  const posted = `.pd-block[data-message="${RESTING}"] .pd-msg`;
  for (const selector of [posted, ".pd-pending .pd-msg"]) {
    const drawn = await own(selector);
    assert.equal(drawn.mark, 36, `${selector}: the mark`);
    assert.notEqual(drawn.head, "", `${selector}: the name`);
    assert.equal(drawn.words - drawn.list, 48, `${selector}: the words stand beside the mark`);
  }
  // The iPhone's row has no band: the composer's sheet pads it.
  assert.equal(await page.style("main:not([inert]) .pd-pending", "padding"), "8px 16px");
  // A thread's summary stands under the words, as on the desktop.
  const [summary, words] = await page.eval<[number, number]>(
    `[".pd-summary", ".pd-msg-column"].map((s) => document.querySelector('main:not([inert]) .pd-block[data-message="${RESTING}"] ' + s).getBoundingClientRect().left)`,
  );
  assert.equal(summary, words);
  await clean();
});

// The notifications (iPhone push design 9 and 10): the thread a tap opens, and the word of the one on screen.

/** What the page said last of the thread on its screen, once it has said so `count` times. */
const saidShowing = async (count: number) => (await asked("showingThread", count)).at(-1);
const tappedOn = (channel: Hex, thread: string) => page.emit("notify:open", { channel, thread });

test("the page says which thread is on its screen at each move", async () => {
  await open();
  assert.deepEqual(await saidShowing(1), {}, "paired, with the list");
  await tap(".phone-tile");
  assert.deepEqual(await saidShowing(2), {});
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  assert.deepEqual(await saidShowing(3), { thread: { channel: RATES, thread: WAITING } });
  await tap('[aria-label="Back"]');
  await on("sessions");
  assert.deepEqual(await saidShowing(4), {}, "the thread was left");
  await clean();
});

test("a tapped notification's thread comes up over what is on screen, and Back leaves it", async () => {
  await open();
  await tappedOn(RATES, WAITING);
  await on("thread");
  assert.deepEqual((await calls(page, "showingThread")).at(-1), {
    thread: { channel: RATES, thread: WAITING },
  });
  await tap('[aria-label="Back"]');
  await on("list");
  await clean();
});

test("a tapped notification's thread already under the screen is returned to, not drawn a second time", async () => {
  await open();
  await tappedOn(RATES, WAITING);
  await on("thread");
  await tappedOn(NOTES, RUNNING);
  await until('main[data-screen="thread"]:nth-of-type(3)');
  await tappedOn(RATES, WAITING);
  await frames(page);
  // A thread's composer has one field, which the screen drawn last takes: a screen under it would be left with a dead one.
  assert.equal(
    await page.eval(`document.querySelectorAll('main[data-screen="thread"]').length`),
    1,
  );
  assert.deepEqual((await calls(page, "showingThread")).at(-1), {
    thread: { channel: RATES, thread: WAITING },
  });
  await tap('[aria-label="Back"]');
  await on("list");
  await clean();
});

test("a tapped notification's thread closes a sheet on screen, which would hold every touch", async () => {
  await sending();
  await tap(".pd-answered .pd-call-hook");
  await until(".phone-sheet[open]");
  await tappedOn(RATES, WAITING);
  await on("thread");
  await gone(".phone-sheet");
  await tap('[aria-label="Back"]');
  await on("channel");
  await clean();
});

test("a tapped notification opens a thread the reading does not hold yet, which fills as it arrives", async () => {
  await open();
  await tappedOn(NOTES, hexOf(2, 32) + hexOf(0x77, 16));
  await on("thread");
  assert.ok(!(await shown()).includes("plan the beds"));
  await page.emit("link:reading", readBack(NOTES));
  await page.until(
    `document.querySelector("main:not([inert])").innerText.includes("plan the beds")`,
  );
  await on("thread");
  await clean();
});

test("a tapped notification changes nothing on a pairing screen, whose own sheet stays", async () => {
  await open(PERSONS);
  await page.emit("link:phase", { is: "removed" });
  await told([
    { person: "1", name: "Sam" },
    { person: "2", current: true, mark: "removed" },
  ]);
  await until(".pd-gate .phone-me");
  await page.click(".phone-me");
  await until("dialog[open] .phone-person");
  await tappedOn(RATES, WAITING);
  await frames(page);
  assert.deepEqual(
    await page.eval(`[
      document.querySelector('[data-screen="thread"]') === null,
      document.querySelectorAll("dialog[open]").length,
    ]`),
    [true, 1],
  );
  await clean();
});

test("a return to the app judges the notifications shown, and leaving it does not", async () => {
  await open();
  const reads = (await asked("deliveredNotifications")).length;
  const turn = (state: string) =>
    page.eval(`(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "${state}" });
      document.dispatchEvent(new Event("visibilitychange"));
    })()`);
  await turn("hidden");
  await frames(page);
  assert.equal((await calls(page, "deliveredNotifications")).length, reads);
  await turn("visible");
  await asked("deliveredNotifications", reads + 1);
  await clean();
});

test("the start cover stays until the list is read, and goes once", async () => {
  await page.load("phone.html", PHONE, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:devices", phoneDevices());
  const events = scene(Date.now());
  for (const event of events.slice(0, -1)) await page.emit("link:reading", event);
  await until('[data-screen="list"] .phone-section');
  const covering = () =>
    page.eval<[boolean, boolean]>(
      `[!document.querySelector(".pd-cover").hasAttribute("data-done"), document.querySelector("main").inert]`,
    );
  assert.deepEqual(await covering(), [true, true], "before the history answers");
  await page.emit("link:reading", { is: "loaded" });
  await frames(page);
  assert.deepEqual(await covering(), [true, true], "threads of the start are still on their way");
  await page.emit("link:reading", events.at(-1) as Reading);
  await until(".pd-cover[data-done]");
  assert.deepEqual(await covering(), [false, false]);
  // A new connection reads the sequence again: the cover does not come back.
  await page.emit("link:reading", { is: "reset" });
  await frames(page);
  assert.deepEqual(await covering(), [false, false], "after a new connection");
  await clean();
});

test("a launch shows the cover while the link starts, not the pairing's words", async () => {
  await page.load("phone.html", PHONE, { kind: "phone" });
  await until(".pd-cover:not([data-done])");
  assert.equal(await page.eval(`document.querySelector(".pd-pairing")`), null);
  await clean();
});

test("a link that starts again keeps the join form and what was typed in it", async () => {
  await page.load("phone.html", PHONE, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "unpaired" });
  await until(".pd-pairing button");
  await page.click(".pd-pairing button");
  await until(".pd-pairing input");
  await page.click(".pd-pairing input");
  await page.type("relay.example:7443");
  await page.emit("link:phase", { is: "starting" });
  await frames(page);
  await page.emit("link:phase", { is: "unpaired" });
  await frames(page);
  assert.equal(
    await page.eval(`document.querySelector(".pd-pairing input")?.value ?? "gone"`),
    "relay.example:7443",
  );
  await clean();
});

test("in a thread the person's own messages are drawn as in a channel, with their mark and name", async () => {
  await openThread(CALLS);
  // The thread's first message is its prompt, the person's own.
  const selector = ".pd-msg";
  await until(`main:not([inert]) ${selector}`);
  const drawn = await own(selector);
  assert.equal(drawn.mark, 32, "a thread's mark");
  assert.notEqual(drawn.head, "", "the name");
  assert.equal(drawn.words - drawn.list, 42, "the words stand beside the mark");
  await clean();
});

test("the start cover goes when no read will end", async () => {
  await page.load("phone.html", PHONE, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "paired" });
  await until(".pd-cover:not([data-done])");
  await page.emit("link:reading", { is: "unreached" });
  await until(".pd-cover[data-done]");
  await clean();
});

/** The keyboard as the page reads it: the screens take `height` and the root says so. */
const keyboard = (height: number) =>
  page.eval(
    `document.documentElement.style.setProperty("--phone-height", "${height}px"), document.documentElement.toggleAttribute("data-keyboard", true)`,
  );

const rect = (selector: string) =>
  page.eval<{ top: number; bottom: number; left: number; right: number; height: number }>(
    `document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`,
  );

test("the session settings and the task list open above the keyboard", async () => {
  await open();
  await tap(".phone-tile");
  await tap(`[data-thread="${RUNNING}"]`);
  await on("thread");
  await until("main:not([inert]) .pd-activity-open");
  await keyboard(470);
  for (const [button, sheet] of [
    ['[aria-label="Session settings"]', ".pd-settings"],
    [".pd-activity-open", ".pd-tasks"],
  ] as const) {
    await tap(button);
    await until(`main:not([inert]) ${sheet}:popover-open`);
    const { top, bottom } = await rect(`main:not([inert]) ${sheet}`);
    assert.ok(top >= 0 && bottom <= 470, `${sheet}: ${top} to ${bottom}`);
    await page.press("Escape");
    await gone(`main:not([inert]) ${sheet}:popover-open`);
  }
  await clean();
});

test("a bot's card opens above its mark while the keyboard is up", async () => {
  await open();
  await tap(".phone-tile");
  await tap(`[data-thread="${RUNNING}"]`);
  await on("thread");
  await page.emit("link:reading", {
    is: "profile",
    value: {
      do: "profile",
      bot: filled(4, 32),
      profile: { name: "bruno", card: { description: "Writes docs." } },
    } as unknown as Json,
  });
  await until("main:not([inert]) button.pd-msg-name");
  await keyboard(470);
  await tap("button.pd-msg-name");
  await until("main:not([inert]) .pd-who-card:popover-open");
  const mark = await rect("main:not([inert]) .pd-who-mark");
  const card = await rect("main:not([inert]) .pd-who-card");
  assert.ok(
    card.top >= 0 && card.bottom <= mark.top,
    `${card.top} to ${card.bottom}, mark ${mark.top}`,
  );
  await clean();
});

test("a tap near a described bot's picture in a thread's line opens its card, the rest of the line its thread", async () => {
  await open();
  await tap(".phone-section[aria-expanded]");
  await tap(`[data-channel="${NOTES}"]`);
  await on("channel");
  // A turn with its lines alone counts no reply, and its line is the picture: a reply gives the line its rest.
  await page.emit("link:reading", replying(Date.now()));
  await page.emit("link:reading", {
    is: "profile",
    value: {
      do: "profile",
      bot: filled(4, 32),
      profile: { name: "bruno", card: { description: "Writes docs." } },
    } as unknown as Json,
  });
  const line = `main:not([inert]) .pd-block[data-message="${RUNNING}"] .pd-summary-line`;
  await until(`${line} .pd-who-mark`);
  await frames(page);
  // 44 points square around the picture, the finger's size: every corner is the picture's button, not the line's.
  const missed = await page.eval<string[]>(
    `(() => { const line = document.querySelector("main:not([inert]) .pd-summary-line:has(.pd-who-mark)");
      line.scrollIntoView({ block: "center" });
      const picture = line.querySelector(".pd-summary .pd-avatar").getBoundingClientRect();
      const x = picture.left + picture.width / 2, y = picture.top + picture.height / 2;
      return [[-21, -21], [21, -21], [-21, 21], [21, 21], [0, 0]]
        .map(([dx, dy]) => document.elementFromPoint(x + dx, y + dy))
        .filter((el) => el !== line.querySelector(".pd-who-mark"))
        .map((el) => el?.outerHTML.slice(0, 80) ?? "nothing"); })()`,
  );
  assert.deepEqual(missed, []);
  await page.click(`${line} .pd-who-mark`);
  await until("main:not([inert]) .pd-who-card:popover-open");
  assert.equal(
    await page.eval(`document.querySelector("main:not([inert])").dataset.screen`),
    "channel",
  );
  await page.press("Escape");
  await gone("main:not([inert]) .pd-who-card:popover-open");
  await page.click(`${line} .pd-summary-replies`);
  await on("thread");
  await clean();
});

/** A paired page with the extra sessions, its history read from a link that answers no page. */
async function openAll(
  floor: number | null = null,
  read: Fixtures["page"] = { is: "ended" },
): Promise<void> {
  await page.load("phone.html", { ...PHONE, floor, page: read }, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:light", "connected");
  await page.emit("link:devices", phoneDevices());
  for (const event of scene(Date.now())) await page.emit("link:reading", event);
  await page.emit("link:reading", extras(Date.now()));
  await page.emit("link:reading", { is: "loaded" });
  await until('[data-screen="list"] .phone-section');
}

test("the history follows the screen: a thread is asked, and dropped on the way back", async () => {
  await openAll();
  await tap(".phone-tile");
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  await asked("floor", 1);
  await page.until("true");
  for (let i = 0; i < 20; i++) await frames(page);
  const roots = ((await calls(page, "floor")) as { root?: unknown }[]).filter((one) => one.root);
  assert.ok(roots.length > 0, "the thread on screen is read");
  const before = (await calls(page, "drop")).length;
  await tap('[aria-label="Back"]');
  await on("sessions");
  const dropped = await asked<{ channel: string; keep: unknown[] }>("drop", before + 1);
  assert.equal(dropped.at(-1)?.channel, RATES);
  await clean();
});

/** The sessions screen's row of `thread`, opened. */
async function openThread(thread: string): Promise<void> {
  await openAll();
  await tap(".phone-tile");
  // It ended and was read: its channel's heading holds it folded.
  await tap(`[data-group="active"] [data-of="${GENERAL}"] .phone-place-line`);
  await tap(`[data-thread="${thread}"]`);
  await on("thread");
}

test("a session the bot lost or never ran says so", async () => {
  await openAll();
  await tap(".phone-tile");
  await on("sessions");
  for (const [thread, word] of [
    [CUT, "Interrupted"],
    [UNREAD_PROMPT, "Not run"],
  ] as const) {
    await until(`main:not([inert]) [data-thread="${thread}"]`);
    const text = await page.text(`main:not([inert]) [data-thread="${thread}"]`);
    assert.ok(text.includes(word), `${word} in ${text}`);
  }
  await clean();
});

/** The open sheet's text. */
const sheet = () => page.eval<string>(`document.querySelector(".phone-sheet[open]").innerText`);
const closeSheet = async () => {
  await tap('.phone-sheet [aria-label="Close"]');
  await gone(".phone-sheet");
};
/** The row of the thread's call whose head holds `words`. */
const call = async (words: string) => {
  // The words go in alone: a value spliced into a function's code reads as injection (CodeQL).
  await page.eval(`globalThis.wanted = ${JSON.stringify(words)}`);
  await page.eval(
    `[...document.querySelectorAll("main:not([inert]) [data-line] .pd-call")].find((e) => e.textContent.includes(globalThis.wanted)).setAttribute("data-wanted", "")`,
  );
  return "[data-wanted]";
};

test("a tap opens a call's command in place, as the bot sent it, wrapped", async () => {
  await openThread(CALLS);
  await tap(`${await call("npm run export")} .pd-call-toggle`);
  const input = "main:not([inert]) .pd-detail-input";
  await until(input);
  assert.ok((await page.text(input)).includes(LONG_COMMAND), await page.text(input));
  assert.ok(
    await page.eval(
      `(() => { const e = document.querySelector("${input}"); return e.scrollWidth <= e.clientWidth; })()`,
    ),
    "the command wraps",
  );
  await gone(".phone-sheet");
  await clean();
});

test("a message and an agent's reply open in place, a hook's words whole in a sheet", async () => {
  await openThread(CALLS);
  for (const [words, end] of [
    ["SendMessage", "LAST-WORD"],
    ["Agent replied", "AGENT-END"],
  ] as const) {
    const row = await call(words);
    await tap(`${row} .pd-call-toggle`);
    await until(`main:not([inert]) ${row} .pd-detail-prose`);
    const text = await page.text(`main:not([inert]) ${row}`);
    assert.ok(text.includes(end), `${end}: ${text}`);
    await page.eval(`document.querySelector("[data-wanted]").removeAttribute("data-wanted")`);
  }
  await tap(".pd-call-hook");
  await until(".phone-sheet[open]");
  assert.ok((await sheet()).includes("HOOK-END"), await sheet());
  await closeSheet();
  await clean();
});

/** The top and the bottom of what a finger reaches of each element of `selector`: its box, and its `::after` past it. */
const targets = (selector: string) =>
  page.eval<[number, number][]>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => {
      const box = e.getBoundingClientRect();
      const after = getComputedStyle(e, "::after");
      const past = (side) => after.content === '""' && after.position === "absolute" ? -parseFloat(after[side]) : 0;
      return [box.top - past("top"), box.bottom + past("bottom")];
    })`,
  );

/** Fails where a row that opens has a target under WCAG's 24 points, or where an end of its target answers another element. */
const reached = async () => {
  const rows = "main:not([inert]) .phone-thread :is(.pd-call-toggle, .pd-fold-row)";
  const boxes = await targets(rows);
  assert.ok(boxes.length > 1, `${boxes.length} targets`);
  for (const [top, bottom] of boxes) assert.ok(bottom - top >= 23.5, JSON.stringify(boxes));
  const missed = await page.eval<string[]>(
    `[...document.querySelectorAll(${JSON.stringify(rows)})].flatMap((e) => {
      e.scrollIntoView({ block: "center" });
      const box = e.getBoundingClientRect();
      const after = getComputedStyle(e, "::after");
      const ends = [box.top + parseFloat(after.top) + 1.5, box.bottom - parseFloat(after.bottom) - 1.5];
      return ends.filter((y) => document.elementFromPoint(box.left + 20, y) !== e).map((y) => e.textContent + " at " + (y - box.top));
    })`,
  );
  assert.deepEqual(missed, []);
};

/** Fails where one target of the thread's rows covers the next. */
const apart = async () => {
  const boxes = await targets(
    "main:not([inert]) :is(.pd-call-toggle, .pd-call-hook, .pd-fold-row, .pd-detail-more)",
  );
  assert.ok(boxes.length > 1, `${boxes.length} targets`);
  for (let at = 1; at < boxes.length; at++)
    assert.ok((boxes[at]?.[0] ?? 0) >= (boxes[at - 1]?.[1] ?? 0) - 0.5, JSON.stringify(boxes));
};

test("no row's target covers another's, in an open summary and over a hook's row", async () => {
  await openThread(CALLS);
  await reached();
  assert.ok((await rect("main:not([inert]) .pd-call-hook")).height >= 44);
  await tap(`${await call("npm run export")} .pd-call-toggle`);
  await apart();
  await reached();
  await open();
  await tap(".phone-tile");
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  await tap(".pd-fold-row");
  await tap(`${await call("Update")} .pd-call-toggle`);
  await apart();
  await reached();
  // A step of a summary that draws its output under its own head.
  await tap(`${await call("Grep")} .pd-call-toggle`);
  await reached();
  await clean();
});

test("a wide table is scrolled to its last column", async () => {
  await openThread(CALLS);
  await until("main:not([inert]) .pd-md-table");
  const [card, cell, scrolls, overflow] = await page.eval<[number, number, boolean, string]>(
    `(() => { const card = document.querySelector("main:not([inert]) .pd-md-table");
      const wider = card.scrollWidth > card.clientWidth;
      card.scrollLeft = card.scrollWidth;
      return [card.getBoundingClientRect().right, card.querySelector("tbody td:last-child").getBoundingClientRect().right, wider, getComputedStyle(card).overflowX]; })()`,
  );
  assert.ok(scrolls, "the card is narrower than its table");
  // A script scrolls a hidden overflow too: the owner's finger does not.
  assert.match(overflow, /^(auto|scroll)$/);
  assert.ok(card <= 393, `the card is on the screen: ${card}`);
  assert.ok(cell <= card + 1, `the last cell: ${cell} of ${card}`);
  await clean();
});

test("the parts of a long preview follow one another under its row", async () => {
  await openThread(CALLS);
  await tap(`${await call("Write")} .pd-call-toggle`);
  await tap(".pd-body-fold");
  const parts = "main:not([inert]) .pd-body";
  await page.until(`document.querySelectorAll("${parts}").length > 1`);
  const bodies = await page.eval<[number, number][]>(
    `[...document.querySelectorAll("${parts}")].map((e) => [e.getBoundingClientRect().top, e.getBoundingClientRect().bottom])`,
  );
  for (let at = 1; at < bodies.length; at++)
    assert.ok((bodies[at]?.[0] ?? 0) >= (bodies[at - 1]?.[1] ?? 0) - 0.5, JSON.stringify(bodies));
  await gone(".phone-sheet");
  await clean();
});

test("a sheet's ground is not a code block's, in either theme", async () => {
  await openThread(CALLS);
  await tap(".pd-call-hook");
  await until(".phone-sheet[open]");
  for (const theme of ["light", "dark"]) {
    await page.eval(`document.documentElement.setAttribute("data-theme", "${theme}")`);
    assert.notEqual(
      await page.style(".phone-sheet-box", "background-color"),
      await computed(page, "background-color", "var(--color-code-bg)"),
      theme,
    );
  }
  await clean();
});

test("a folded section marks what it hides: a reply not read, and a count on its way", async () => {
  await open();
  await gone(".phone-section .pd-dot");
  await page.emit("link:reading", {
    is: "delivered",
    views: [
      {
        ...messageView({
          row: "text",
          sender: 3,
          name: 0x78,
          position: 901,
          time: Date.now() + 1000,
          re: [3, 0x61],
          thread: [2, 0x60],
          text: { markdown: "And the totals too." },
        }),
        channel: fromHex(RATES),
      },
    ] as unknown as Json[],
  });
  await until(".phone-section .pd-dot");
  // The list stands on the sidebar's ground: its dots take the sidebar's brand colour, in either theme.
  for (const theme of ["light", "dark"]) {
    await page.eval(`document.documentElement.setAttribute("data-theme", "${theme}")`);
    assert.equal(
      await page.style(".phone-section .pd-dot", "background-color"),
      await computed(page, "background-color", "var(--color-side-brand)"),
      theme,
    );
  }
  await page.emit("link:reading", {
    is: "coming",
    value: { do: "coming", all: false, channels: [fromHex(NOTES)] } as unknown as Json,
  });
  await until(".phone-section .pd-spinner");
  assert.equal(await page.eval(`document.querySelectorAll(".phone-section .pd-badge").length`), 0);
  await clean();
});

test("a channel whose bot has not said how its threads start says that", async () => {
  await openAll();
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  const sub = await page.text("main:not([inert]) .phone-nav-sub");
  assert.ok(sub.includes("New threads: not known yet"), sub);
  await clean();
});

const STATUS = '[data-chip="state"]';
const block = (thread: string) => `main:not([inert]) .pd-block[data-message="${thread}"]`;
/** The statuses the open menu has ticked. */
const ticked = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll('main:not([inert]) [role="menuitemcheckbox"][aria-checked="true"]')].map((e) => e.lastChild.textContent)`,
  );
/** The calls that asked the channel's own list of `RATES`, a thread's left out. */
const listAsks = async () =>
  ((await calls(page, "page")) as { channel: string; root?: unknown; open?: boolean }[]).filter(
    (one) => one.channel === RATES && one.root === undefined,
  );

test("a thread opened from the sessions screen reads its channel with Done", async () => {
  await openThread(WAITING);
  await asked("page", 1);
  for (let i = 0; i < 20; i++) await frames(page);
  const asks = await listAsks();
  assert.ok(asks.length > 0 && asks.every((one) => one.open !== true), JSON.stringify(asks));
  await clean();
});

test("a page shows the statuses the person's settings already have ticked", async () => {
  await open({
    prefs: { ...PREFS, stateFilters: { [RATES]: ["active", "verify", "publish", "done"] } },
  });
  await page.emit("link:reading", {
    is: "delivered",
    views: [marked(RATES, 0x60, "done", 702)] as unknown[],
  } as Reading);
  await tap(".phone-section[aria-expanded]");
  await tap(`[data-channel="${RATES}"]`);
  await on("channel");
  await until(block(RESTING));
  await clean();
});

test("a channel hides its Done threads until Done is ticked, and reads them only then", async () => {
  await openAll();
  await page.emit("link:reading", {
    is: "delivered",
    views: [marked(RATES, 0x60, "done", 702)] as unknown[],
  } as Reading);
  await tap(".phone-section[aria-expanded]");
  await tap(`[data-channel="${RATES}"]`);
  await on("channel");
  await until(block(WAITING));
  await gone(block(RESTING));
  await asked("page", 1);
  for (let i = 0; i < 10; i++) await frames(page);
  const before = await listAsks();
  assert.ok(before.length > 0 && before.every((one) => one.open === true), JSON.stringify(before));

  await tap(STATUS);
  assert.deepEqual(await ticked(), ["Active", "To verify", "To publish"]);
  // The menu is on the screen, its entries a finger high.
  const menu = await rect("main:not([inert]) .pd-results-chip-menu");
  assert.ok(menu.left >= 0 && menu.right <= 393, `${menu.left} to ${menu.right}`);
  const done = 'main:not([inert]) [role="menuitemcheckbox"]:last-child';
  assert.ok((await rect(done)).height >= 44);
  await page.click(done);
  await until(block(RESTING));
  await until(`main:not([inert]) ${STATUS}[data-marked]`);
  // Kept with the person's settings, which the main half holds past this page: a switch of person makes a new one.
  const written = (await calls(page, "setPrefs")) as { stateFilters?: unknown }[];
  assert.deepEqual(
    written.filter((change) => change.stateFilters),
    [{ stateFilters: { [RATES]: ["active", "verify", "publish", "done"] } }],
  );
  for (let i = 0; i < 10; i++) await frames(page);
  const after = await listAsks();
  assert.ok(
    after.slice(before.length).some((one) => one.open !== true),
    `the channel is read with Done: ${JSON.stringify(after)}`,
  );

  // Each channel keeps its own ticks.
  await tap('[aria-label="Back"]');
  await on("list");
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await until(`main:not([inert]) ${STATUS}`);
  await gone(`main:not([inert]) ${STATUS}[data-marked]`);
  await tap('[aria-label="Back"]');
  await on("list");
  await tap(`[data-channel="${RATES}"]`);
  await on("channel");
  await until(block(RESTING));
  await clean();
});

test("the sessions screen says it is loading, then that there is none", async () => {
  await page.load("phone.html", { ...PHONE, page: { is: "ended" } }, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:light", "connected");
  await page.emit("link:reading", { is: "loaded" });
  await frames(page);
  await until(".pd-cover:not([data-done])");
  // With no channel the cover waits for the relay's answer, as on the Mac.
  await page.emit("link:reading", { is: "settled" });
  await until(".pd-cover[data-done]");
  await until('[data-screen="list"] .phone-tile');
  await tap(".phone-tile");
  await on("sessions");
  await until('main:not([inert]) [aria-label="Loading sessions"]');
  await page.emit("link:reading", { is: "states" });
  await page.emit("link:reading", {
    is: "coming",
    value: { do: "coming", all: false, channels: [] } as unknown as Json,
  });
  await until("main:not([inert]) .pd-board-none");
  assert.ok((await shown()).includes("No sessions yet"));
  await clean();
});

test("the text's field is large enough that a tap zooms nothing, and the code fits the screen", async () => {
  await page.load("phone.html", PHONE, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "unpaired" });
  await until(".pd-pairing input");
  assert.ok(Number.parseFloat(await page.style(".pd-pairing input", "font-size")) >= 16);
  await page.emit("link:phase", {
    is: "entering",
    address: "relay.example:7443",
    name: "Alice's Mac",
    code: "7K2M-QX4T-9RWDE",
    asking: false,
    reading: false,
    closed: false,
    unanswered: false,
  });
  await until(".pd-pairing-code");
  assert.equal(
    await page.eval(
      `(() => { const code = document.querySelector(".pd-pairing-code").getBoundingClientRect();
        return code.right <= window.innerWidth && code.height < 40; })()`,
    ),
    true,
    "one line, inside the screen",
  );
  await clean();
});

/** A request's card on the thread of `WAITING`, the permission of `scene`. */
const CARD = "main:not([inert]) .pd-card";

test("a request's card in a thread is answered from the phone", async () => {
  await openThread(WAITING);
  await until(`${CARD} .pd-card-actions button`);
  const text = await shown();
  assert.ok(text.includes("Allow this command?"), text);
  assert.ok(text.includes("node scripts/invoice-totals.js"), text);
  for (const button of ["1", "2"]) {
    const { height } = await rect(`${CARD} .pd-card-actions button:nth-child(${button})`);
    assert.ok(height >= 44, `button ${button}: ${height}`);
  }
  await tap(".pd-card-actions button:nth-child(1)");
  const [reply] = await asked<{ message: Record<string, unknown> }>("send");
  assert.equal(reply?.message.is, "reply");
  assert.equal(reply?.message.channel, RATES);
  assert.deepEqual(reply?.message.answer, { type: "permission", allow: true });
  await until(`${CARD} .pd-card-actions button:disabled`);
  assert.ok((await shown()).includes("Sending\u2026"));
  // The answer on its way is kept above the screen: the thread left and opened again says it.
  await tap('[aria-label="Back"]');
  await on("sessions");
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  await until(`${CARD} .pd-card-actions button:disabled`);
  assert.equal((await calls(page, "send")).length, 1);
  await clean();
});

/** The start of atlas's turn in the thread of `WAITING` (`phone-scene.ts`), which its requests name. */
const TURN: [number, number] = [3, 0x21];

/** A question of atlas's, the second card of the thread of `WAITING`. */
const question = (): Reading => ({
  is: "delivered",
  views: [
    messageView({
      row: "request",
      sender: 3,
      name: 0x2f,
      position: 960,
      time: Date.now(),
      re: TURN,
      thread: [2, 0x20],
      text: {
        at: 0,
        title: "Which rounding?",
        request: {
          type: "question",
          questions: [
            {
              header: "Rounding",
              text: "Which rounding should the table use?",
              multiSelect: false,
              options: [{ label: "Half up" }, { label: "Half even" }],
            },
          ],
        },
      },
    }),
  ].map((view) => ({ ...view, channel: fromHex(RATES) })) as unknown as Json[],
});

test("a question is answered from the phone", async () => {
  await openThread(WAITING);
  await page.emit("link:reading", question());
  await until("main:not([inert]) .pd-card-option");
  for (const part of [".pd-card-option", ".pd-card-other"]) {
    const { height } = await rect(`main:not([inert]) ${part}`);
    assert.ok(height >= 44, `${part}: ${height}`);
  }
  assert.ok(
    ((await page.eval(
      `parseFloat(getComputedStyle(document.querySelector("main:not([inert]) .pd-card-other")).fontSize)`,
    )) as number) >= 16,
  );
  await tap(".pd-card-option");
  // The permission card stands above.
  await tap(".pd-card:has(.pd-card-option) .pd-card-actions button:first-child");
  const [reply] = await asked<{ message: Record<string, unknown> }>("send");
  assert.equal(reply?.message.is, "reply");
  assert.partialDeepStrictEqual(reply?.message.answer, { type: "question" });
  await clean();
});

// The quiet card of a held message (#682).

const HOLD = 'main:not([inert]) .pd-card[aria-label="Send anyway?"]';
const HELD_WORDS = "Another session is working in this folder";
const SESSION = "Monthly export fails on empty rows"; // the title of the session of `RUNNING`, in `NOTES`
/** The reference of the hold request: atlas's message of the thread of `WAITING`. */
const HELD: [number, number] = [3, 0x3e];

/** A message of the thread of `WAITING`, in its channel. */
const inWaiting = (options: Parameters<typeof messageView>[0]): Reading => ({
  is: "delivered",
  views: [{ ...messageView(options), channel: fromHex(RATES) }] as unknown as Json[],
});

/** Atlas holds a message of the thread of `WAITING` while the session `other` names is at work. */
const holds = (other = { channel: NOTES, thread: RUNNING }): Reading =>
  inWaiting({
    row: "request",
    sender: 3,
    name: HELD[1],
    position: 960,
    time: Date.now(),
    re: TURN,
    thread: [2, 0x20],
    text: {
      at: 0,
      title: "Send anyway?",
      request: { type: "hold", other, link: "the session at work" },
    },
  });

/** The owner's answer to the hold, as another device of theirs sent it. */
const answers = (send: boolean): Reading =>
  inWaiting({
    row: "decision",
    sender: 2,
    name: 0x3f,
    position: 961,
    time: Date.now(),
    to: 3,
    re: HELD,
    thread: [2, 0x20],
    text: { answer: { type: "hold", send } },
  });

/** The text of each element of `selector` in the hold card. */
const inHold = (selector = "*") =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(`${HOLD} ${selector}`)})].map((e) => e.textContent)`,
  );
const holdSays = (selector: string, text: string) =>
  page.until(
    `document.querySelector(${literal(`${HOLD} ${selector}`)})?.textContent === ${literal(text)}`,
  );
/** The frame and the fill of the first element of `selector`. */
const box = (selector: string) =>
  page.eval<{ border: string[]; fill: string }>(
    `(() => { const s = getComputedStyle(document.querySelector(${literal(selector)}));
      return {
        border: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth],
        fill: s.backgroundColor,
      }; })()`,
  );
const NO_BOX = { border: ["0px", "0px", "0px", "0px"], fill: "rgba(0, 0, 0, 0)" };
const colourOf = (token: string) => computed(page, "color", `var(--color-${token})`);

async function held(...events: Reading[]): Promise<void> {
  await openThread(WAITING);
  for (const event of events) await page.emit("link:reading", event);
  await until(HOLD);
}

test("a held message's card is one muted text and two text buttons, with no frame, fill or heading", async () => {
  await held(holds());
  assert.deepEqual(await inHold(".pd-card-muted"), [`${HELD_WORDS}: ${SESSION}. Send anyway?`]);
  assert.deepEqual(await inHold(":is(.pd-card-heading, .pd-card-text, .pd-button)"), []);
  assert.deepEqual(await inHold("button"), ["Send anyway", "Don’t send"]);
  assert.deepEqual(await box(HOLD), NO_BOX);
  assert.equal(await page.style(`${HOLD} .pd-card-muted`, "color"), await colourOf("muted"));
  for (const button of ["1", "2"]) {
    const selector = `${HOLD} .pd-card-actions button:nth-child(${button})`;
    assert.ok((await rect(selector)).height >= 44, `button ${button}`);
    assert.deepEqual(await box(selector), NO_BOX, `button ${button}`);
    assert.equal(await page.style(selector, "color"), await colourOf("brand-text"));
  }
  // Every other card of the thread keeps its frame, its heading and its buttons.
  const other = `${CARD}:not([aria-label="Send anyway?"])`;
  assert.equal(await page.text(`${other} .pd-card-heading`), "Allow this command?");
  assert.deepEqual((await box(other)).border, ["1px", "1px", "1px", "1px"]);
  assert.notEqual((await box(other)).fill, NO_BOX.fill);
  assert.ok(
    await page.eval(
      `document.querySelector(${literal(other)}).querySelectorAll(".pd-button").length === 2`,
    ),
  );

  await tap('.pd-card[aria-label="Send anyway?"] .pd-card-actions button:first-child');
  const [reply] = await asked<{ message: Record<string, unknown> }>("send");
  assert.deepEqual(reply?.message.answer, { type: "hold", send: true });
  await holdSays(".pd-card-line", "Sending\u2026");
  assert.equal(await page.style(`${HOLD} .pd-card-line`, "color"), await colourOf("muted"));
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(${literal(`${HOLD} button`)})].map((b) => b.matches(":disabled"))`,
    ),
    [true, true],
  );
  assert.equal(await page.style(`${HOLD} button`, "color"), await colourOf("muted"));
  await clean();
});

test("a held message's card with no title of the other session says where it is at work, with one full stop", async () => {
  await held(holds({ channel: NOTES, thread: hexOf(2, 32) + hexOf(0x99, 16) }));
  assert.deepEqual(await inHold(".pd-card-muted"), [`${HELD_WORDS}. Send anyway?`]);
  assert.deepEqual(await box(HOLD), NO_BOX);
  await clean();
});

test("a long title of the other session wraps inside the held message's card", async () => {
  const long = `Fix_${"rounding".repeat(30)}`;
  await held(holds(), {
    is: "delivered",
    views: [
      {
        ...messageView({
          row: "title",
          sender: 4,
          name: 0x5e,
          position: 962,
          time: Date.now(),
          thread: [2, 0x40],
          field: { slot: "title", senderKind: "bot" },
          text: { title: long },
        }),
        channel: fromHex(NOTES),
      },
    ] as unknown as Json[],
  });
  await holdSays(".pd-card-muted", `${HELD_WORDS}: ${long}. Send anyway?`);
  const fits = `(() => { const card = document.querySelector(${literal(HOLD)});
    const text = card.querySelector(".pd-card-muted");
    return text.scrollWidth <= text.clientWidth && card.getBoundingClientRect().right <= innerWidth; })()`;
  assert.equal(await page.eval(fits), true);
  await clean();
});

test("a held message's card with no buttons says Waiting for you, muted and not in the waiting red", async () => {
  await openThread(WAITING);
  const devices = phoneDevices();
  await page.emit("link:devices", {
    ...devices,
    rows: devices.rows.map((row) => (row.kind === "bot" ? { ...row, active: false } : row)),
  });
  await page.emit("link:reading", holds());
  await until(HOLD);
  await holdSays(".pd-card-line", "Waiting for you");
  assert.deepEqual(await inHold(".pd-card-muted"), [`${HELD_WORDS}: ${SESSION}. Send anyway?`]);
  assert.deepEqual(await inHold("button"), []);
  assert.equal(await page.style(`${HOLD} .pd-card-line`, "color"), await colourOf("muted"));
  assert.deepEqual(await box(HOLD), NO_BOX);
  await clean();
});

test("a held message's card whose answer was not sent says why in red, with its buttons", async () => {
  await held(holds());
  await page.set({ send: { is: "not-saved" } });
  await tap('.pd-card[aria-label="Send anyway?"] .pd-card-actions button:first-child');
  await holdSays(".pd-card-note", "Not sent.");
  assert.equal(await page.style(`${HOLD} .pd-card-note`, "color"), await colourOf("del-text"));
  assert.deepEqual(await inHold("button"), ["Send anyway", "Don’t send"]);
  await clean();
});

test("an ended held message is one muted text with where it ended, and none once the bot took Send anyway", async () => {
  const ended = async (word: string, title = `: ${SESSION}.`) => {
    await holdSays(".pd-card-muted", `${HELD_WORDS}${title} · ${word}`);
    assert.deepEqual(await inHold(), [`${HELD_WORDS}${title} · ${word}`], word);
    assert.deepEqual(await box(HOLD), NO_BOX, word);
    assert.equal(await page.style(`${HOLD} .pd-card-muted`, "color"), await colourOf("muted"));
  };
  await held(holds(), answers(false));
  await ended("Not sent");
  await held(holds(), answers(true));
  await ended("Sent anyway");
  // The bot takes it: the request's outcome says it was answered.
  const bot = (name: number, content: Record<string, unknown>) =>
    inWaiting({
      row: "outcome",
      sender: 3,
      name,
      position: 900 + name,
      time: Date.now(),
      re: HELD,
      thread: [2, 0x20],
      text: content,
    });
  await page.emit("link:reading", bot(0x42, { answered: true }));
  await gone(HOLD);
  // The bot removed the request with no answer of the owner's.
  await held(holds());
  await page.emit("link:reading", bot(0x41, { withdrawn: true }));
  await ended("Withdrawn");
  await clean();
});

/** `ATLAS` or `BRUNO` as it tells the app what a set-up and a new thread's settings offer. */
const profile = (bot: number, name: string): Reading => ({
  is: "profile",
  value: {
    do: "profile",
    bot: filled(bot, 32),
    profile: {
      name,
      start: true,
      models: [
        { value: "opus", name: "Opus 5.5", effort: ["low", "high"] },
        { value: "haiku", name: "Haiku" },
      ],
      root: "/srv/code",
      folders: ["rates-engine", "booking-site"],
    },
  } as unknown as Json,
});

const ATLAS_ID = hexOf(3, 32);
const START = { kind: "form", form: { is: "start", channel: RATES, bot: ATLAS_ID } } as const;
const setUp = (channel: Hex, bot: string, mode: "first" | "change" | "settings") => ({
  kind: "form" as const,
  form: { is: "setup" as const, channel, bot, mode },
});

/** The paired page with the scene and atlas's whole profile, on the channel list. */
async function openBots(fixtures: Fixtures = {}): Promise<void> {
  await page.load("phone.html", { ...PHONE, ...fixtures }, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:light", "connected");
  await page.emit("link:devices", phoneDevices());
  for (const event of scene(Date.now())) await page.emit("link:reading", event);
  await page.emit("link:reading", profile(3, "atlas"));
  await listed();
  await until('[data-screen="list"] .phone-section');
  await tap(".phone-section[aria-expanded]");
  await until(`[data-channel="${RATES}"]`);
}

/** The settings of `channel`, opened from its header. */
async function openSettings(channel: Hex): Promise<void> {
  await tap(`[data-channel="${channel}"]`);
  await on("channel");
  await tap('[aria-label="Channel Settings"]');
  await on("settings");
}

/** A new thread's message with a mention of atlas, sent: the sheet of its settings is up. */
async function toStart(fixtures: Fixtures = {}): Promise<void> {
  await openBots({ windowContent: START, sendStart: { is: "sent" }, ...fixtures });
  await tap(`[data-channel="${RATES}"]`);
  await on("channel");
  await tap(".pd-composer-field [contenteditable]");
  await page.type("@atl");
  await until(".pd-bot-list .pd-bot");
  await page.press("Enter");
  await page.type("add a column");
  await page.until(`document.querySelector("main:not([inert]) .pd-send:not(:disabled)") !== null`);
  await tap(".pd-send");
  await on("form");
}

test("a new thread's settings are a sheet over its message, and Send leaves it", async () => {
  await toStart();
  const text = await shown();
  for (const word of ["Send to atlas", "Send with", "Model", "Effort", "Mode"])
    assert.ok(text.includes(word), `${word} in ${text}`);
  assert.ok(text.includes("The channel's defaults stay."), text);
  // The message stays in sight under the sheet, which stands on the lower edge.
  assert.equal(
    await page.style('main[data-screen="channel"]', "visibility"),
    "visible",
    "the screen under the sheet",
  );
  const sheet = await rect("main:not([inert]) .phone-start");
  assert.ok(sheet.top > 0 && sheet.bottom <= 852, `${sheet.top} to ${sheet.bottom}`);
  for (const selector of ["select", ".pd-setup-modes label", ".pd-form-actions button"]) {
    const { height } = await rect(`main:not([inert]) .phone-start ${selector}`);
    assert.ok(height >= 40, `${selector}: ${height}`);
  }
  assert.equal(await page.style(".phone-start select", "font-size"), "16px");
  // Plan is picked, and Send sends the four values.
  await tap('.pd-setup-modes input[value="plan"]');
  await tap('.pd-form-actions button[type="button"]:last-child');
  const [start] = await asked<{ choice: Record<string, unknown> }>("sendStart");
  assert.equal(start?.choice.mode, "plan");
  await on("channel");
  await asked("closeWindow");
  assert.equal((await calls(page, "closeWindow")).length, 1);
  await clean();
});

test("Cancel, the ground around it and Escape leave the sheet and say so", async () => {
  const ways = {
    Cancel: () => tap(CANCEL),
    // The ground above the sheet.
    ground: async () => {
      await page.mouse("down", 196, 20);
      await page.mouse("up", 196, 20);
    },
    Escape: () => page.press("Escape"),
  };
  for (const [way, leave] of Object.entries(ways)) {
    await toStart();
    await leave();
    await on("channel");
    await asked("closeWindow");
    assert.equal((await calls(page, "closeWindow")).length, 1, way);
    assert.equal((await calls(page, "sendStart")).length, 0, way);
  }
  await clean();
});

test("a send not taken keeps the sheet and says why", async () => {
  await toStart({ sendStart: { is: "no-mention" } });
  await tap('.pd-form-actions button[type="button"]:last-child');
  await until("main:not([inert]) .pd-form-problem");
  assert.ok((await shown()).includes("The message no longer mentions atlas."));
  await on("form");
  await clean();
});

test("a channel's settings list its bots, with their folder and what new threads start with", async () => {
  await openBots();
  await openSettings(RATES);
  await until("main:not([inert]) .pd-channel-card");
  const text = await shown();
  for (const word of ["Channel Settings", "#rates-engine", "atlas", "/srv/code/rates-engine"])
    assert.ok(text.includes(word), `${word} in ${text}`);
  const { height } = await rect('main:not([inert]) [aria-label="Change atlas"]');
  assert.ok(height >= 44, `${height}`);
  await tap('[aria-label="Back"]');
  await on("channel");
  // Not a form the main half follows: nothing to close.
  assert.equal((await calls(page, "closeWindow")).length, 0);
  await clean();
});

/**
 * The word `said` queued in `channel` under the name the fake host answers every send with, read back,
 * and the bot's notice to it.
 */
const answered = (
  channel: Hex,
  control: Record<string, unknown>,
  answer: Record<string, unknown>,
): Reading => ({
  is: "delivered",
  views: [
    messageView({
      row: "control",
      sender: 2,
      name: 0x55,
      position: 950,
      time: Date.now(),
      to: 3,
      text: control,
    }),
    messageView({
      row: "started",
      sender: 3,
      name: 0x98,
      position: 951,
      time: Date.now(),
      re: [2, 0x55],
      text: {},
    }),
    messageView({
      row: "control-answer",
      sender: 3,
      name: 0x99,
      position: 952,
      time: Date.now(),
      re: [3, 0x98],
      text: answer,
    }),
  ].map((view) => ({ ...view, channel: fromHex(channel) })) as unknown as Json[],
});
const QUEUED = { is: "queued" as const, name: hexOf(0x55, 16) };
const DEFAULTS = { model: "opus", effort: "low", mode: "normal" };

test("Change opens the set-up over the settings, whose Save sends one set and comes back", async () => {
  await openBots({
    send: QUEUED,
    openWindow: { is: "opened" },
    windowContent: setUp(RATES, ATLAS_ID, "change"),
  });
  await openSettings(RATES);
  await tap('[aria-label="Change atlas"]');
  await on("form");
  await until("main:not([inert]) .pd-setup-row");
  const text = await shown();
  for (const word of ["atlas in #rates-engine", "Folder", "New threads start with", "Save"])
    assert.ok(text.includes(word), `${word} in ${text}`);
  assert.notEqual(
    await page.eval(`document.activeElement.tagName`),
    "INPUT",
    "no keyboard on open",
  );
  for (const selector of [
    ".pd-setup-row",
    ".pd-setup-field",
    "select",
    ".pd-form-actions button",
  ]) {
    const { height } = await rect(`main:not([inert]) ${selector}`);
    assert.ok(height >= 44, `${selector}: ${height}`);
  }
  for (const selector of [".pd-setup-field", "select"])
    assert.equal(await page.style(`main:not([inert]) ${selector}`, "font-size"), "16px");
  // The effort is changed, and Save sends it alone.
  await page.eval(
    `(() => { const e = document.querySelectorAll("main:not([inert]) select")[1];
      e.value = "low"; e.dispatchEvent(new Event("change", { bubbles: true })); })()`,
  );
  await page.until(
    `document.querySelector('main:not([inert]) .pd-form-actions button:not(:disabled)') !== null`,
  );
  await tap('.pd-form-actions button[type="submit"]');
  const [sent] = await asked<{ message: Record<string, unknown> }>("send");
  const { is, do: what, effort, model, folder } = sent?.message ?? {};
  assert.deepEqual(
    [is, what, effort, model, folder],
    ["control", "set", "low", undefined, undefined],
  );
  await page.emit(
    "link:reading",
    answered(RATES, { do: "set", effort: "low" }, { markdown: "Effort set.", defaults: DEFAULTS }),
  );
  await on("settings");
  await asked("closeWindow");
  assert.equal((await calls(page, "closeWindow")).length, 1);
  await clean();
});

test("a set-up screen left while it waits sends nothing more", async () => {
  await openBots({
    send: QUEUED,
    openWindow: { is: "opened" },
    windowContent: setUp(NOTES, ATLAS_ID, "settings"),
  });
  await openSettings(NOTES);
  await tap('[aria-label="Set up atlas"]');
  await on("form");
  await until("main:not([inert]) .pd-setup-row");
  await tap(".pd-setup-row");
  await tap('.pd-form-actions button[type="submit"]');
  await asked("send", 1);
  await tap('[aria-label="Back"]');
  await on("settings");
  await asked("closeWindow");
  // The answer to the bind arrives: the run that was waiting for it is stopped.
  await page.emit(
    "link:reading",
    answered(
      NOTES,
      { do: "set", folder: "/srv/code/rates-engine" },
      {
        markdown: "Bound.",
        bind: { folder: "/srv/code/rates-engine", state: "usable", applied: true },
      },
    ),
  );
  for (let i = 0; i < 10; i++) await frames(page);
  assert.equal((await calls(page, "send")).length, 1);
  assert.equal((await calls(page, "closeWindow")).length, 1);
  await clean();
});

test("a first mention of a bot not set up opens its screen, and Back closes the form", async () => {
  await openBots({ askSetup: { is: "opened" }, windowContent: setUp(NOTES, ATLAS_ID, "first") });
  await tap(`[data-channel="${NOTES}"]`);
  await on("channel");
  await tap(".pd-composer-field [contenteditable]");
  await page.type("@atl");
  await until(".pd-bot-list .pd-bot");
  await page.press("Enter");
  await page.type("plan the beds");
  await page.until(`document.querySelector("main:not([inert]) .pd-send:not(:disabled)") !== null`);
  await tap(".pd-send");
  await on("form");
  await until("main:not([inert]) .pd-setup-row");
  const text = await shown();
  assert.ok(text.includes("Set up atlas in #garden-notes"), text);
  assert.ok(text.includes("Set up and send"), text);
  await tap('[aria-label="Back"]');
  await on("channel");
  await asked("closeWindow");
  assert.equal((await calls(page, "closeWindow")).length, 1);
  await clean();
});

test("Escape on a set-up over the channel's settings leaves the set-up alone", async () => {
  await openBots({
    openWindow: { is: "opened" },
    windowContent: setUp(RATES, ATLAS_ID, "change"),
  });
  await openSettings(RATES);
  await tap('[aria-label="Change atlas"]');
  await on("form");
  await until("main:not([inert]) .pd-setup-row");
  await page.press("Escape");
  await on("settings");
  for (let i = 0; i < 5; i++) await frames(page);
  await on("settings");
  await clean();
});

test("a bare /bind opens the channel's settings", async () => {
  await openBots();
  await tap(`[data-channel="${RATES}"]`);
  await on("channel");
  await until("main:not([inert]) .pd-composer");
  await tap(".pd-composer-field [contenteditable]");
  await page.type("@atl");
  await until(".pd-bot-list .pd-bot");
  await page.press("Enter");
  await page.type("/bind");
  await page.until(`document.querySelector("main:not([inert]) .pd-send:not(:disabled)") !== null`);
  await tap(".pd-send");
  await on("settings");
  assert.equal((await calls(page, "sendDraft")).length, 0);
  await clean();
});

test("a send the channel refuses the phone says iPhone: a card, Stop and a set-up", async () => {
  const refused = { is: "refused" as const, why: "not-member" };
  const words = "This iPhone is not a member of this channel.";
  const says = () =>
    page.until(
      `document.querySelector("main:not([inert])").innerText.includes(${JSON.stringify(words)})`,
    );

  await openBots({ send: refused });
  await tap(".phone-tile");
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  await until(`${CARD} .pd-card-actions button`);
  await tap(".pd-card-actions button:nth-child(1)");
  await says();

  await openBots({ send: refused });
  await tap(".phone-tile");
  await tap(`[data-thread="${RUNNING}"]`);
  await on("thread");
  await until("main:not([inert]) .pd-activity-stop");
  await tap(".pd-activity-stop");
  await says();

  await openBots({
    send: refused,
    openWindow: { is: "opened" },
    windowContent: setUp(NOTES, ATLAS_ID, "settings"),
  });
  await openSettings(NOTES);
  await tap('[aria-label="Set up atlas"]');
  await on("form");
  await until("main:not([inert]) .pd-setup-row");
  await tap(".pd-setup-row");
  await tap('.pd-form-actions button[type="submit"]');
  await says();
  await clean();
});

const BAR = "main:not([inert]) .phone-nav";

test("a thread's session data is behind the info button, each part whole", async () => {
  await openThread(WAITING);
  // Both buttons' glyphs are in the text's colour: a glyph with no fill of its own is black.
  await page.emit("prefs:changed", { ...PREFS, appearance: "Dark" });
  for (const label of ["Session info", "Thread actions"]) {
    const drawn = `${BAR} [aria-label="${label}"]`;
    await page.until(
      `getComputedStyle(document.querySelector(${JSON.stringify(`${drawn} svg`)})).fill === getComputedStyle(document.querySelector(${JSON.stringify(drawn)})).color`,
    );
  }
  assert.equal(await page.eval(`document.querySelector("main:not([inert]) .pd-session")`), null);
  await tap('.phone-nav [aria-label="Session info"]');
  await until(".phone-sheet[open] .pd-session");
  const parts = await page.eval<{ cut: boolean; top: number }[]>(
    `[...document.querySelectorAll(".phone-sheet .pd-session > *")].map((e) => ({ cut: e.scrollWidth > e.clientWidth, top: Math.round(e.getBoundingClientRect().top) }))`,
  );
  assert.ok(parts.length > 1, JSON.stringify(parts));
  assert.ok(!parts.some((part) => part.cut), "no part is truncated");
  assert.equal(new Set(parts.map((part) => part.top)).size, parts.length, "a part on each line");
  await closeSheet();
  await clean();
});

test("a thread's actions set its status, which its bar says", async () => {
  await openThread(RUNNING);
  await tap('.phone-nav [aria-label="Thread actions"]');
  await until(".phone-sheet[open] .phone-action");
  assert.match(await sheet(), /Status[\s\S]*Active[\s\S]*To verify[\s\S]*To publish[\s\S]*Done/i);
  assert.equal(await page.text('.phone-sheet [aria-pressed="true"]'), "Active");
  await page.eval(
    `[...document.querySelectorAll(".phone-sheet .phone-action")].find((e) => e.textContent === "To verify").setAttribute("data-wanted", "")`,
  );
  await tap("[data-wanted]");
  await gone(".phone-sheet");
  const [sent] = await asked<{ message: { is: string; state: string } }>("send");
  assert.deepEqual([sent?.message.is, sent?.message.state], ["state", "verify"]);
  await clean();
});

test("a thread's actions delete it after the desktop's question", async () => {
  await openAll(null, { is: "asked", page: 1 });
  await tap(".phone-tile");
  await on("sessions");
  for (let i = 0; i < 5; i++) await frames(page);
  for (const channel of [RATES, NOTES, GENERAL])
    await page.emit("link:reading", pageEvent({ channel }, true));
  await until(`main:not([inert]) [data-thread="${WAITING}"]`);
  await tap(`[data-thread="${WAITING}"]`);
  await on("thread");
  await tap('.phone-nav [aria-label="Thread actions"]');
  await until(".phone-sheet[open] [data-destructive]");
  assert.equal(await page.text(".phone-sheet [data-destructive]"), "Delete Thread…");
  await tap(".phone-sheet [data-destructive]");
  await until(".pd-dialog[open]");
  assert.equal((await calls(page, "deleteMessages")).length, 0, "nothing before the answer");
  await page.click(".pd-dialog .pd-button-prominent");
  // A thread not held whole is read first: its page is answered.
  for (let i = 0; i < 5; i++) await frames(page);
  await page.emit("link:reading", pageEvent({ channel: RATES, thread: WAITING }, true));
  const [removed] = await asked<{ targets: unknown[] }>("deleteMessages");
  assert.equal(removed?.targets.length, 1, "the root alone takes its thread");
  await clean();
});

test("the list's sections stand close", async () => {
  await open();
  const boxes = await page.eval<{ margin: string; height: number }>(
    `(() => { const fold = document.querySelector('[data-screen="list"] .phone-fold'); return { margin: getComputedStyle(fold).marginTop, height: fold.getBoundingClientRect().height }; })()`,
  );
  assert.deepEqual(boxes, { margin: "0px", height: 36 });
  await clean();
});

test("the channel follows a status picked here before it is read back", async () => {
  await openAll();
  await tap(".phone-section[aria-expanded]");
  await tap(`[data-channel="${RATES}"]`);
  await on("channel");
  await until(block(RESTING));
  await page.emit("link:channels", {
    outboxes: {
      [RATES]: [
        {
          name: hexOf(0x66, 16),
          ...head("state"),
          thread: refOfKey(RESTING),
          re: { device: "02".repeat(32), name: "f0".repeat(16) },
          content: JSON.stringify({ state: "done" }).padEnd(32),
          state: "waiting",
          files: [],
        },
      ],
    },
    unreadable: [],
    undelivered: {},
  });
  await gone(block(RESTING));
  await clean();
});

// An agent's view (#617) on the phone.

const AGENT_NAME = 0x40;
const AGENT_VIEW = "main:not([inert]) .pd-agent-body";
const AGENT_BAR = "main:not([inert]) .phone-nav";
const AGENT_BACK = '.phone-nav [aria-label="Back"]';
const COMPOSER = "main:not([inert]) .phone-composer";

/** The paired page with a Mac's Panels channel and atlas sending transcripts, on `LAUNCHED`'s thread. */
async function launchedThread({ panels = true, served = ["agent"] } = {}): Promise<void> {
  queuedAs = AGENT_NAME;
  await open({
    aloneIn: true,
    fetchFile: { is: "gone" },
    writeClipboard: undefined,
    send: { is: "queued", name: hexOf(AGENT_NAME, 16) },
  });
  if (panels) await page.emit("link:reading", arrangement([], { panels: PANELS as Hex }));
  await page.emit("link:reading", serving(served));
  await page.emit("link:reading", launched(Date.now()));
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await tap(`.pd-block[data-message="${LAUNCHED}"] .pd-summary`);
  await on("thread");
  await until(`main:not([inert]) [data-line="${AGENT_LINE}"]`);
}

async function openAgent(): Promise<void> {
  await tap(`[data-line="${AGENT_LINE}"] button`);
  await until(AGENT_VIEW);
}

const requested = async (count: number) =>
  (await asked<{ message: Sent }>("send", count)).map(({ message }) => message);

/** The name the next request is queued under, and the place its echo takes. */
let queuedAs = AGENT_NAME;
let answeredAt = 1000;
/** The bot's answer of `value` to request `n`, the last one sent; the next is queued under a name of its own. */
async function answerAgent(n: number, value: object): Promise<void> {
  answeredAt += 2;
  await answerExchange(page, n, { name: queuedAs++, position: answeredAt, value });
}

const FACTS = { ended: false, calls: 2, tokens: 48_000, start: Date.now() - 134_000 };
const AGENT_RUNNING = {
  base: 0,
  have: "h1",
  facts: FACTS,
  entries: [
    { is: "prompt", text: "Add one row to the limits page." },
    { is: "text", text: "I read the probe's claims first." },
    {
      is: "call",
      id: "c1",
      line: task("Explore", {
        task: true,
        status: "in_progress",
        kind: "agent",
        agent: "Find the checks",
        agentType: "Explore",
        run: "session/nested",
      }),
    },
  ],
};
const AGENT_ENDED = {
  base: 3,
  have: "h2",
  facts: { ...FACTS, ended: true, status: "completed", end: Date.now() },
  entries: [{ is: "text", text: "Done." }],
};

/** A control's target is a finger's height. */
async function finger(selector: string): Promise<void> {
  const { height } = await rect(selector);
  assert.ok(height >= 44, `${selector} is ${height} high`);
}

const agentButtons = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll("${AGENT_VIEW} .pd-agent-bar button")].map((b) => b.textContent)`,
  );
const titled = (words: string) =>
  page.until(
    `document.querySelector("${AGENT_BAR} h1")?.textContent === ${JSON.stringify(words)}`,
    10_000,
  );

test("a tap on an agent's step shows the agent in the thread's place, follows it and offers Copy report alone", async () => {
  await launchedThread();
  // What opening the thread asks comes on later frames, and is past the point counted from: the channel's column asks its first
  // page and one more as its top row shows, and the thread asks its own. Each is answered as ended, so nothing follows them.
  await waitFor("the thread's opening to have asked its pages", async () => {
    const pages = (await calls(page, "page")) as { channel: string }[];
    return pages.filter(({ channel }) => channel === GENERAL).length >= 3;
  });
  const before = (await page.calls()).length;
  await openAgent();
  await titled("implementer \u00b7 Check the docs");
  assert.equal(await count(page, `${COMPOSER}, main:not([inert]) .pd-activity`), 0);
  assert.equal(
    await page.eval(
      `getComputedStyle(document.querySelector("main:not([inert]) .pd-thread-rows").closest(".pd-list")).visibility`,
    ),
    "hidden",
  );
  assert.deepEqual(await requested(1), [
    {
      is: "control",
      channel: PANELS,
      bot: ATLAS_ID,
      files: [],
      panel: "agent",
      about: { channel: GENERAL, thread: LAUNCHED },
      run: "session/agent",
    },
  ]);
  assert.deepEqual(await asked("aloneIn"), [{ channel: PANELS }]);
  await answerAgent(0, AGENT_RUNNING);
  await says(page, "Comes when the agent finishes.");
  assert.equal((await requested(2))[1]?.have, "h1");
  assert.equal(await count(page, `${AGENT_VIEW} .pd-agent-bar`), 0, "no report, no bar");
  await answerAgent(1, AGENT_ENDED);
  await until(`${AGENT_VIEW} .pd-agent-report`);
  assert.deepEqual(await agentButtons(), ["Copy report"]);
  const { height, left, right } = await rect(`${AGENT_VIEW} .pd-agent-bar button`);
  assert.ok(height >= 44 && right - left > 300, `${right - left} by ${height}`);
  await finger("main:not([inert]) .pd-agent-more");
  await tap(".pd-agent-bar button");
  assert.deepEqual(await asked("writeClipboard"), [{ text: "Done." }]);

  // The thread stays the one the reading holds open, so an old `Done` thread is not let go under the view.
  assert.deepEqual(
    (await page.calls())
      .slice(before)
      .filter(({ method }) => ["page", "floor", "drop"].includes(method))
      .filter(({ argument }) => (argument as { channel: string }).channel === GENERAL),
    [],
  );
  await tap(AGENT_BACK);
  await gone(AGENT_VIEW);
  await on("thread");
  await until(COMPOSER);
  // What the view exchanged is deleted as it is left.
  await asked("deleteMessages");
  await tap('[aria-label="Back"]');
  await on("channel");
  await clean();
});

test("an agent of an agent opens over it, Back returns one level at a time, and Go to thread returns", async () => {
  await launchedThread();
  await openAgent();
  await answerAgent(0, AGENT_RUNNING);
  await says(page, "Comes when the agent finishes.");
  await requested(2);
  const nested = async () => {
    await tap(".pd-agent-row button.pd-call-toggle");
    await titled("Explore \u00b7 Find the checks");
  };
  await nested();
  assert.equal((await requested(3))[2]?.run, "session/nested");
  await tap(AGENT_BACK);
  await titled("implementer \u00b7 Check the docs");
  assert.equal((await requested(4))[3]?.run, "session/agent");
  await answerAgent(3, AGENT_RUNNING);
  await says(page, "Comes when the agent finishes.");
  await requested(5);
  await nested();
  await page.emit(
    "link:reading",
    launched(Date.now(), [["request", { at: 0, title: "Allow?", request: {} }]]),
  );
  await until(`${AGENT_VIEW} .pd-agent-wait`);
  await finger(`${AGENT_VIEW} .pd-agent-wait button`);
  await tap(".pd-agent-wait button");
  await gone(AGENT_VIEW);
  await until(COMPOSER);
  await on("thread");
  await clean();
});

/** Waits for what the page said last of the thread on its screen to be `thread`, undefined for none. */
const saysShowing = (thread?: { channel: Hex; thread: string }) =>
  waitFor(
    `the page to say ${thread ? thread.thread : "no thread"} is on its screen`,
    async () =>
      JSON.stringify((await calls(page, "showingThread")).at(-1)) ===
      JSON.stringify(thread ? { thread } : {}),
    10_000,
  );

test("with an agent over a thread the page says no thread is on its screen, and that thread's tapped notification returns to it", async () => {
  const launchedOne = { channel: GENERAL as Hex, thread: LAUNCHED };
  await launchedThread();
  await saysShowing(launchedOne);
  await openAgent();
  await saysShowing();
  await tap(AGENT_BACK);
  await saysShowing(launchedOne);
  await openAgent();
  await saysShowing();
  await tappedOn(GENERAL as Hex, LAUNCHED);
  await gone(AGENT_VIEW);
  await on("thread");
  await until(COMPOSER);
  await saysShowing(launchedOne);

  // The same under another thread's screen: the agent's view is still there, and then is not.
  await openAgent();
  await tappedOn(NOTES, RUNNING);
  await saysShowing({ channel: NOTES, thread: RUNNING });
  await tap('[aria-label="Back"]');
  await until(AGENT_VIEW);
  await saysShowing();
  await tappedOn(NOTES, RUNNING);
  await saysShowing({ channel: NOTES, thread: RUNNING });
  await tappedOn(GENERAL as Hex, LAUNCHED);
  await saysShowing(launchedOne);
  await until(COMPOSER);
  assert.equal(await count(page, AGENT_VIEW), 0);
  await clean();
});

test("a reply that arrives while an agent shows stays unread: a dot on Back, and read once back", async () => {
  await launchedThread();
  await asked("setPrefs");
  for (let i = 0; i < 5; i++) await frames(page);
  const read = (await calls(page, "setPrefs")).length;
  await openAgent();
  const DOT = `${AGENT_BAR} [aria-label="Back"] .pd-dot`;
  assert.equal(await count(page, DOT), 0);
  await page.emit("link:reading", launched(Date.now(), [["text", { markdown: "And the rest." }]]));
  await until(DOT);
  for (let i = 0; i < 5; i++) await frames(page);
  assert.equal((await calls(page, "setPrefs")).length, read, "not read while not on screen");
  await tap(AGENT_BACK);
  await asked("setPrefs", read + 1);
  await clean();
});

test("with no Panels channel the view says to open an agent on a Mac, and a bot that sends none says so", async () => {
  await launchedThread({ panels: false });
  await openAgent();
  await says(page, "Open an agent on your Mac once.");
  assert.equal(await count(page, `${AGENT_VIEW} .pd-agent-bar`), 0);
  assert.equal((await calls(page, "send")).length, 0);
  await clean();
  await launchedThread({ served: [] });
  await openAgent();
  await says(page, "This bot does not send transcripts.");
  assert.equal((await calls(page, "send")).length, 0);
  await clean();
});

test("a hidden page keeps the agent's view following: the phone's model is not stopped as its page hides", async () => {
  await launchedThread();
  await openAgent();
  await requested(1);
  await page.eval(`void dispatchEvent(new Event("pagehide"))`);
  await answerAgent(0, AGENT_RUNNING);
  await says(page, "Comes when the agent finishes.");
  await requested(2);
  await clean();
});

test("a thread deleted while its agent shows takes the screen and the view with it", async () => {
  await launchedThread();
  await openAgent();
  const covered = [0xf0, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6].map((name) => ({
    device: hexOf(name === 0xf0 ? ALICE : BOT, 32),
    name: hexOf(name, 16),
  }));
  await page.emit("link:reading", deletion(GENERAL, covered));
  await on("channel");
  await gone(".pd-agent-body");
  await clean();
});

test("on the phone no file or path opens, and no text file is fetched for a preview", async () => {
  await launchedThread();
  await until("main:not([inert]) .pd-file-card");
  await until(`main:not([inert]) [data-line="${PATH_LINE}"]`);
  for (let i = 0; i < 10; i++) await frames(page);
  assert.equal(
    await page.eval(`document.querySelector("main:not([inert]) .pd-file-card").tagName`),
    "DIV",
  );
  assert.equal(await count(page, `main:not([inert]) [data-line="${PATH_LINE}"] button`), 0);
  assert.deepEqual(await calls(page, "fetchFile"), []);
  await clean();
});

test("each load of the page deletes what an earlier load left of its agent views, and nothing newer", async () => {
  await open({ aloneIn: true, page: { is: "asked", page: 1 } });
  const request: Sent = {
    is: "control",
    channel: PANELS,
    bot: ATLAS_ID,
    files: [],
    panel: "agent",
    run: "session/agent",
  };
  /** A request made at `time`, queued as `name`, with its answer. */
  const left = (name: number, position: number, time: number) =>
    agentExchange(request, { name, position, markdown: "Gone.", file: false, time });
  await page.emit("link:reading", arrangement([], { panels: PANELS as Hex }));
  // The sweep waits for the relay's answer, then reads the channel's history first.
  await page.emit("link:reading", { is: "settled" });
  await waitFor("the Panels channel's history to be asked", async () =>
    ((await calls(page, "page")) as { channel: string }[]).some((one) => one.channel === PANELS),
  );
  await page.emit("link:reading", {
    is: "delivered",
    views: [...left(0x21, 2000, Date.now() - 60_000), ...left(0x23, 2003, Date.now() + 60_000)],
  });
  await page.emit("link:reading", pageEvent({ channel: PANELS }, true));
  const [deleted] = await asked<{ channel: string; targets: unknown[] }>("deleteMessages");
  assert.deepEqual(deleted, {
    channel: PANELS,
    targets: [
      { device: hexOf(ALICE, 32), name: hexOf(0x21, 16) },
      { device: hexOf(BOT, 32), name: hexOf(0x21 ^ 0x40, 16) },
      { device: hexOf(BOT, 32), name: hexOf(0x21 ^ 0xff, 16) },
    ],
  });
  await clean();
});

// The persons (persons design, P7 and P8): the picture at the header's right and the list it opens.

const SAM: PersonRow = { person: "1", name: "Sam", current: true };
const TEST: PersonRow = { person: "2", name: "Test" };
const THIRD: PersonRow = { person: "3", mark: "not-set-up" };
const PERSONS: Fixtures = {
  switchPerson: undefined,
  addPerson: true,
  removePerson: undefined,
  tellPerson: undefined,
};

const told = (rows: PersonRow[]) => page.emit("persons:changed", rows);
/** The list's header, told these persons, with their list open. */
async function persons(rows: PersonRow[] = [SAM, TEST, THIRD], fixtures: Fixtures = {}) {
  await open({ ...PERSONS, ...fixtures });
  await told(rows);
  await until(".phone-me");
  await page.click(".phone-me");
  await until("dialog[open] .phone-person");
}
/** The texts of the sheet's persons, a line for each of a row's lines. */
const personLines = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll("dialog[open] .phone-person .pd-persons-text")].map((p) => [...p.children].map((c) => c.textContent).join(" | "))`,
  );
/** The text of the sheet's title and of what stands in it. */
const personsSheet = () =>
  page.eval<{ title: string; buttons: string[]; text: string[] } | null>(`(() => {
    const d = document.querySelector("dialog.phone-sheet[open]");
    return d && {
      title: d.querySelector("h2").textContent,
      buttons: [...d.querySelectorAll(".phone-sheet-body button")].map((b) => b.textContent),
      text: [...d.querySelectorAll(".phone-sheet-body p")].map((p) => p.textContent),
    };
  })()`);
/** The open alert's title and message. */
const alert = () =>
  page.eval<string | null>(`(() => {
    const d = document.querySelector("dialog.pd-dialog[open]");
    return d && d.querySelector("h2").textContent + ": " + d.querySelector(".pd-dialog-body").textContent;
  })()`);
const MORE = '[data-person="2"] .phone-person-more';

test("the picture at the header's right opens the persons, the one in use checked, with no count", async () => {
  await open(PERSONS);
  assert.equal(await page.eval(`document.querySelector(".phone-me")`), null, "none told yet");
  await told([SAM, { ...TEST, waiting: 2 }, THIRD]);
  await until(".phone-brand .phone-me");
  assert.deepEqual(
    await page.eval(`(() => {
      const me = document.querySelector(".phone-me");
      const box = me.getBoundingClientRect();
      const header = document.querySelector(".phone-brand").getBoundingClientRect();
      return [me.getAttribute("aria-label"), me.textContent, box.width >= 44 && box.height >= 44, header.right - box.right < 8];
    })()`),
    ["Persons", "S", true, true],
  );
  await page.click(".phone-me");
  await until("dialog[open] .phone-person");
  assert.equal((await personsSheet())?.title, "Persons");
  assert.deepEqual(await personLines(), ["Sam", "Test", "Person 3 | Not set up"]);
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll("dialog[open] .phone-person")].map((b) => b.getAttribute("aria-current"))`,
    ),
    ["true", null, null],
  );
  assert.equal(await page.eval(`document.querySelectorAll("dialog[open] .pd-badge").length`), 0);
  // No line between the rows, as in every menu of the app.
  assert.equal(await page.style('dialog[open] [data-person="2"]', "border-top-width"), "0px");
  assert.equal(await page.style('dialog[open] [data-person="1"]', "border-bottom-width"), "0px");
  assert.deepEqual((await personsSheet())?.buttons.at(-1), "Add person\u2026");
  await clean();
});

test("with one person the list offers no removal, and Add person… asks for one", async () => {
  await persons([SAM]);
  assert.equal(await page.eval(`document.querySelector(".phone-person-more")`), null);
  await page.click(".phone-person-add");
  assert.equal((await asked("addPerson")).length, 1);
  await gone("dialog.phone-sheet[open]");
  assert.equal(await alert(), null);
  await clean();
});

test("a press on another person switches to them; on the one in use it only closes the list", async () => {
  await persons();
  await page.click('[data-person="1"] .phone-person');
  await gone("dialog.phone-sheet[open]");
  await page.click(".phone-me");
  await page.click('[data-person="2"] .phone-person');
  assert.deepEqual(await asked("switchPerson"), [{ person: "2" }]);
  await gone("dialog.phone-sheet[open]");
  await clean();
});

test("Remove from this iPhone… asks first, and only Remove removes", async () => {
  await persons();
  await page.click(MORE);
  await page.until(`document.querySelector("dialog[open] h2")?.textContent === "Test"`);
  assert.deepEqual((await personsSheet())?.buttons, ["Remove from this iPhone\u2026"]);
  await page.click("dialog[open] .phone-action");
  const question =
    'document.querySelector("dialog[open] h2")?.textContent === "Remove Test from this iPhone?"';
  await page.until(question);
  assert.deepEqual(await personsSheet(), {
    title: "Remove Test from this iPhone?",
    buttons: ["Remove", "Cancel"],
    text: [
      "Test's keys and messages on this iPhone are deleted, with what was not sent yet.",
      "If this iPhone was paired, it stays in Test's list of devices until you remove it from another one, and if Test has no other device, only the recovery key brings them back. Notifications that read \u201cSomething is waiting\u201d may keep arriving until then.",
    ],
  });
  await page.click("dialog[open] .phone-removal button:last-of-type");
  await gone("dialog.phone-sheet[open]");
  assert.deepEqual(await calls(page, "removePerson"), []);
  await page.click(".phone-me");
  await page.click(MORE);
  await page.click("dialog[open] .phone-action");
  await page.until(question);
  assert.equal(
    await page.style("dialog[open] .phone-removal button:first-of-type", "background-color"),
    await computed(page, "color", "var(--color-del-text)"),
  );
  await page.click("dialog[open] .phone-removal button:first-of-type");
  assert.deepEqual(await asked("removePerson"), [{ person: "2" }]);
  await gone("dialog.phone-sheet[open]");
  await clean();
});

test("a person whose removal did not end cannot be switched to, and is removed again from their row", async () => {
  await persons([SAM, { ...TEST, mark: "not-removed" }]);
  assert.deepEqual(await personLines(), ["Sam", "Test | Not removed"]);
  await page.click('[data-person="2"] .phone-person');
  await frames(page);
  assert.deepEqual(await calls(page, "switchPerson"), []);
  assert.equal((await personsSheet())?.title, "Persons");
  await page.click(MORE);
  await page.until(`document.querySelector("dialog[open] h2")?.textContent === "Test"`);
  await clean();
});

test("a person not added or not removed is said, the latter also where the page asked no more", async () => {
  await persons([SAM, TEST], { addPerson: false });
  await page.click(".phone-person-add");
  await until("dialog.pd-dialog[open]");
  assert.equal(await alert(), "Person not added: Pardner cannot add a person now.");
  await page.click("dialog.pd-dialog[open] .pd-button-prominent");
  await gone("dialog.pd-dialog[open]");
  // Told by the main half, for the person in use: the page that asked is gone.
  await page.emit("persons:not-removed", "Test");
  await until("dialog.pd-dialog[open]");
  assert.equal(await alert(), "Person not removed: Pardner could not remove Test.");
  await page.click("dialog.pd-dialog[open] .pd-button-prominent");
  await gone("dialog.pd-dialog[open]");
  await clean();
});

test("a removal the page asked and that rejects is said", async () => {
  // With no fixture the fake host rejects the removal.
  const { removePerson: _, ...noRemoval } = PERSONS;
  await open(noRemoval);
  await told([SAM, TEST]);
  await page.click(".phone-me");
  await page.click(MORE);
  await page.click("dialog[open] .phone-action");
  await page.click("dialog[open] .phone-removal button:first-of-type");
  await until("dialog.pd-dialog[open]");
  assert.equal(await alert(), "Person not removed: Pardner could not remove Test.");
});

test("a removal that rejects after a screen was pushed is said over that screen", async () => {
  // With no fixture the fake host rejects the removal, once it is let go.
  const { removePerson: _, ...noRemoval } = PERSONS;
  await open(noRemoval);
  await told([SAM, TEST]);
  await page.hold("removePerson");
  await page.click(".phone-me");
  await page.click(MORE);
  await page.click("dialog[open] .phone-action");
  await page.click("dialog[open] .phone-removal button:first-of-type");
  await gone("dialog.phone-sheet[open]");
  await tap(`[data-channel="${GENERAL}"]`);
  await on("channel");
  await page.release("removePerson");
  await until("dialog.pd-dialog[open]");
  assert.equal(await alert(), "Person not removed: Pardner could not remove Test.");
  // Outside the screens: the list under the channel is hidden and inert.
  assert.equal(
    await page.eval(
      `document.querySelector("dialog.pd-dialog[open]").closest("main, [inert]") === null`,
    ),
    true,
  );
  await page.click("dialog.pd-dialog[open] .pd-button-prominent");
  await gone("dialog.pd-dialog[open]");
});

test("a pairing screen shows the way back while there is another person, and none with one", async () => {
  await page.load("phone.html", { ...PHONE, ...PERSONS }, { kind: "phone" });
  await until("#root > *");
  await page.emit("link:phase", { is: "unpaired" });
  await until(".pd-pairing button");
  const alone: PersonRow = { person: "1", current: true, mark: "not-set-up" };
  await told([alone]);
  await frames(page);
  assert.equal(await page.eval(`document.querySelector(".phone-me")`), null);
  await told([
    { person: "1", name: "Sam" },
    { person: "2", current: true, mark: "not-set-up" },
  ]);
  await until(".pd-gate .phone-me");
  // First in the page too, as it is drawn: VoiceOver reads it before the screen.
  assert.equal(
    await page.eval(`document.querySelector(".pd-gate > :first-child").className`),
    "phone-me",
  );
  assert.deepEqual(
    await page.eval(`(() => {
      const box = document.querySelector(".phone-me").getBoundingClientRect();
      const screen = document.querySelector(".pd-gate-body").getBoundingClientRect();
      return [box.width >= 44 && box.height >= 44, innerWidth - box.right < 24, box.bottom <= screen.top + 1, document.querySelector(".phone-me").textContent];
    })()`),
    [true, true, true, "2"],
  );
  await page.click(".phone-me");
  await until("dialog[open] .phone-person");
  // The persons only: to go back.
  assert.deepEqual(await personLines(), ["Sam", "Person 2 | Not set up"]);
  assert.equal(await page.eval(`document.querySelector(".phone-person-add")`), null);
  assert.equal(await page.eval(`document.querySelector(".phone-person-more")`), null);
  await page.click('[data-person="1"] .phone-person');
  assert.deepEqual(await asked("switchPerson"), [{ person: "1" }]);
  await clean();
});

test("the marks of a person say iPhone", async () => {
  await persons([SAM, { ...TEST, mark: "removed" }]);
  assert.deepEqual(await personLines(), ["Sam", "Test | This iPhone was removed"]);
  await clean();
});

test("the page tells the person's name and picture while paired, once for each change", async () => {
  await open(PERSONS);
  const icon = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const named = (name: string) =>
    page.emit("link:reading", {
      is: "names",
      value: {
        do: "names",
        names: [{ row: "person", target: new Uint8Array(32), name, icon }],
      } as unknown as Json,
    });
  const tells = async () => (await calls(page, "tellPerson")) as { name?: string }[];
  await named("Sam");
  await waitFor("the name to be told", async () => (await tells()).at(-1)?.name === "Sam");
  const count = (await tells()).length;
  await named("Sam");
  await named("Sam B");
  await waitFor("the new name to be told", async () => (await tells()).at(-1)?.name === "Sam B");
  assert.equal((await tells()).length, count + 1);
  assert.deepEqual((await tells()).at(-1), { name: "Sam B", picture: icon });
  await clean();
});
