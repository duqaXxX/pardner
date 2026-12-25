/**
 * The set-up window of a bot in a real window (P6, unit U5): what a window opened late draws once the link says the
 * channel again, the filter field and the list of folders under real mouse and keys, Return as the button, hostile folder names, and a
 * window that closes halfway. The host is the product's router for a form window bound to the set-up, so a word it refuses fails here.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content, Events, Json, Prefs } from "../../../app/host-interface.ts";
import { ReplayLog } from "../../../app/link/replay-log.ts";
import { ADVISOR_HINT } from "../../../app/pages/requests/setup/model.ts";
import type { Fixtures } from "../fake-host.ts";
import { filled, hexOf, messageView, type ViewOptions } from "../reading/fixtures.ts";
import { rect } from "../rows/page.ts";
import { becomes, computed, problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { waitFor } from "../window/wait.ts";
import {
  ALICE,
  bound,
  CHANNEL_ID,
  devices,
  KNOWN,
  LIST,
  MINI,
  MINI_ID,
  MODELS,
  refusal,
  took,
  under,
} from "./setup-rig.ts";

const PREFS: Prefs = {
  appearance: "Light",
  githubPanel: false,
  menuBarItem: true,
  notifications: true,
  notifyWaiting: true,
  notifyDone: true,
  notifyUpdates: true,
  askBeside: true,
  columns: {},
};
const API = under("work/api");
const queued = (name: number) => ({ send: { is: "queued", name: hexOf(name, 16) } }) as Fixtures;

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(600, 700);
});
after(() => page.close());

interface Channel {
  models?: boolean;
  /** The bot's name in its profile. */
  name?: string;
  root?: string;
  folders?: string[];
  /** The folder of a `/bind` the bot answered before the window opened. */
  folder?: string;
  mode?: "first" | "change";
}

/** What `link:sync` says of the channel, by the link's own replay log. */
function replay(channel: Channel): Events["link:reading"][] {
  const log = new ReplayLog();
  const profile = {
    name: channel.name ?? "mini",
    ...((channel.models ?? true) && { models: MODELS }),
    root: channel.root ?? "/srv/code",
    folders: channel.folders ?? LIST,
  };
  const value = { do: "profile", bot: filled(MINI, 32), profile };
  log.take({ is: "profile", value: value as unknown as Json });
  const answered: ViewOptions[] = [
    {
      kind: 2,
      sender: ALICE,
      to: MINI,
      name: 1,
      position: 1,
      text: { text: "/model opus", control: true },
    },
    {
      kind: 1,
      sender: MINI,
      name: 2,
      position: 2,
      re: [ALICE, 1],
      text: { say: "notice", markdown: "x", defaults: KNOWN },
    },
    {
      kind: 2,
      sender: ALICE,
      to: MINI,
      name: 3,
      position: 3,
      text: { text: `/bind ${channel.folder}`, control: true },
    },
    { kind: 1, sender: MINI, name: 4, position: 4, re: [ALICE, 3], text: bound(channel.folder) },
  ];
  if (channel.folder !== undefined)
    log.take({ is: "delivered", views: answered.map(messageView) as unknown as Json[] });
  return log.replay();
}

let position = 100;
/** The word queued as `name` read back, then the bot's answer to it. */
async function answer(name: number, text: string, body: object): Promise<void> {
  position += 2;
  const views = [
    messageView({
      kind: 2,
      sender: ALICE,
      to: MINI,
      name,
      position,
      text: { text, control: true },
    }),
    messageView({
      kind: 1,
      sender: MINI,
      name: name + 0x40,
      position: position + 1,
      re: [ALICE, name],
      text: body,
    }),
  ];
  await page.emit("link:reading", { is: "delivered", views: views as unknown as Json[] });
}

/** The set-up window of mini, with what the link says of `channel` once it asked. */
async function open(channel: Channel = {}): Promise<void> {
  const mode = channel.mode ?? "first";
  const content: Content = {
    kind: "form",
    form: { is: "setup", channel: CHANNEL_ID, bot: MINI_ID, mode },
  };
  await page.load(
    "form.html",
    {
      windowContent: content,
      closeWindow: undefined,
      fitWindow: undefined,
      sync: undefined,
      setupStep: undefined,
      prefs: PREFS,
      ...queued(0x10),
    },
    { kind: "form", content },
  );
  await page.until("document.activeElement?.matches('.pd-setup-field')");
  await page.emit("link:devices", devices());
  await page.emit("link:channels", { outboxes: {}, undelivered: {}, faulted: [], unreadable: [] });
  for (const event of replay(channel)) await page.emit("link:reading", event);
  await page.until("document.querySelector('.pd-setup-place bdi')");
}

test("what the link told before the form was drawn reaches it", async () => {
  const content: Content = {
    kind: "form",
    form: { is: "setup", channel: CHANNEL_ID, bot: MINI_ID, mode: "first" },
  };
  await page.load(
    "form.html",
    {
      windowContent: content,
      closeWindow: undefined,
      fitWindow: undefined,
      sync: undefined,
      setupStep: undefined,
      prefs: PREFS,
    },
    { kind: "form", content, held: ["windowContent"] },
  );
  // As the main process does at the page's load: once, before the form is drawn.
  await page.emit("link:devices", devices());
  await page.release("windowContent");
  await page.until("document.querySelector('.pd-setup-field')");
  for (const event of replay({ folder: API })) await page.emit("link:reading", event);
  // The button is off while no device is known.
  await page.until("document.querySelector('button[type=submit]')?.disabled === false");
});

const asked = async (method: string) =>
  (await page.calls()).filter((call) => call.method === method).map((call) => call.argument);
const sent = async () =>
  (await asked("send")).map((a) => (a as { message: { text: string } }).message.text);
const sends = (times: number) =>
  waitFor(`${times} words`, async () => (await asked("send")).length >= times);
const field = () => page.eval<string>("document.querySelector('.pd-setup-field').value");
const labels = () =>
  page.eval<string[]>(
    "[...document.querySelectorAll('.pd-setup-row bdi')].map((e) => e.textContent)",
  );
const row = (n: number) => `.pd-setup-list button:nth-of-type(${n})`;
const text = (selector: string) => page.text(selector);
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const says = (selector: string, words: string | null) =>
  page.until(
    `(document.querySelector(${literal(selector)})?.textContent ?? null) === ${literal(words)}`,
  );
const button = "button[type=submit]";
const off = () => page.eval<boolean>(`document.querySelector('${button}').disabled`);
const value = (n: number) =>
  page.eval<string>(`document.querySelectorAll('select')[${n}].selectedOptions[0].textContent`);
const focused = () => page.eval<string>("document.activeElement?.className ?? ''");

test("a window opened late asks the link again, and draws the folder, the list and the values", async () => {
  await open({ folder: API });
  assert.deepEqual(await asked("sync"), [undefined]);
  assert.equal(await page.eval("document.title"), "Bot Setup");
  assert.equal(await text("h1 > span:last-child"), "Set up mini in #01010101");
  assert.equal(
    await text(".pd-setup-subtitle"),
    "First time mini is mentioned here. Choose the folder it works in and how its new threads start. You can change this later in Channel Settings.",
  );
  assert.equal(await text(".pd-setup-place"), "on mini's Mac, under /srv/code");
  assert.equal(await field(), API);
  assert.equal(
    await page.eval(
      "(() => { const f = document.activeElement; return f.value.slice(f.selectionStart, f.selectionEnd); })()",
    ),
    API,
    "selected, so that typing replaces it",
  );
  assert.deepEqual(
    await labels(),
    LIST,
    "a row shows its path under the root, as the filter reads it",
  );
  assert.equal(
    await page.eval("document.querySelector('[aria-pressed=true] bdi').textContent"),
    "work/api",
  );
  assert.equal(await text(".pd-setup-selected"), `Selected: ${API}`);
  assert.equal(await value(0), "Opus 5.5");
  assert.equal(await value(1), "high");
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('input[type=radio]:checked')].map((e) => e.value)",
    ),
    ["default", "off"],
    "a choice in each of the two controls",
  );
  assert.equal(
    await text(".pd-setup-help"),
    "The bot uses the permission mode your Claude Code settings give on its Mac. In auto mode, most actions run without asking.",
  );
  assert.equal(await text(".pd-form-note"), "Your message to mini is sent once it is set up.");
  assert.equal(
    await page.style(".pd-form-note", "font-size"),
    "12px",
    "the other notes stay fine print",
  );
  assert.equal(await text(button), "Set up and send");
  assert.equal(await off(), false);
  await waitFor("the window to follow the page", async () => (await asked("fitWindow")).length > 0);
  assert.deepEqual(await sent(), []);
  assert.deepEqual(await problems(page), []);
});

test("real keys filter the list, a click picks a folder, and Return sends it and then each value", async () => {
  await open();
  assert.equal(await off(), true, "no folder");
  await page.type("work/a");
  await page.until("document.querySelectorAll('.pd-setup-row').length === 2");
  await page.type("\r");
  assert.deepEqual(await sent(), [], "text that only filters is no folder");
  await page.click(row(1));
  assert.equal(await field(), API);
  assert.equal(
    await focused(),
    "pd-input pd-field-input pd-setup-field",
    "the focus stays in the field",
  );
  assert.equal((await labels()).length, 2, "the rows stay as they were");
  await page.type("\r");
  await sends(1);
  assert.deepEqual(await asked("send"), [
    {
      message: {
        is: "prompt",
        channel: CHANNEL_ID,
        bot: MINI_ID,
        text: `/bind ${API}`,
        files: [],
        control: true,
      },
    },
  ]);
  await says(".pd-form-note", "Waiting for mini\u2026");
  assert.equal(await off(), true);
  assert.equal(await page.eval("document.querySelector('.pd-setup-field').disabled"), true);
  assert.deepEqual(await asked("setupStep"), [{ step: "started" }]);

  await page.set(queued(0x11));
  await answer(0x10, `/bind ${API}`, bound());
  await sends(2);
  await page.set(queued(0x12));
  await answer(0x11, "/model default", took());
  await sends(3);
  await page.set(queued(0x13));
  await answer(0x12, "/effort default", took());
  await sends(4);
  await page.set(queued(0x14));
  await answer(0x13, "/bypass off", took());
  await sends(5);
  assert.deepEqual(await asked("closeWindow"), []);
  await answer(0x14, "/plan off", took());
  await waitFor("the window to close", async () => (await asked("closeWindow")).length === 1);
  assert.deepEqual(await sent(), [
    `/bind ${API}`,
    "/model default",
    "/effort default",
    "/bypass off",
    "/plan off",
  ]);
  assert.deepEqual(await asked("setupStep"), [{ step: "started" }, { step: "done" }]);
  const order = (await page.calls())
    .map((call) => call.method)
    .filter((method) => ["setupStep", "send", "closeWindow"].includes(method));
  assert.deepEqual(
    order,
    ["setupStep", "send", "send", "send", "send", "send", "setupStep", "closeWindow"],
    "the composer takes the message before the first word, and hears `done` before the window goes",
  );
  assert.deepEqual(await problems(page), []);
});

test("a refusal is shown with its lines, and Return presses the button wherever the focus went", async () => {
  await open({ folder: API });
  await page.type("\r");
  await sends(1);
  await page.set(queued(0x11));
  await answer(0x10, `/bind ${API}`, refusal("Not that \u202efolder.\nTry another."));
  await says(".pd-form-problem", "Not that [U+202E]folder.\nTry another.");
  assert.equal(await page.style(".pd-form-problem", "white-space"), "pre-wrap");
  assert.equal(await page.style(".pd-form-problem", "user-select"), "text");
  assert.deepEqual(await asked("setupStep"), [{ step: "started" }, { step: "failed" }]);
  await page.eval("document.activeElement.blur()");
  await page.type("\r");
  await sends(2);
  await page.set(queued(0x12));
  await answer(0x11, `/bind ${API}`, refusal("No."));
  await says(".pd-form-problem", "No.");
});

test("a click on a mode keeps Return on the button, and a held Return sends once", async () => {
  await open({ folder: API, mode: "change" });
  assert.equal(await text("h1 > span:last-child"), "mini in #01010101");
  assert.equal(await text(button), "Save");
  assert.equal(await text(".pd-form-note"), "Threads already open keep what they use.");
  // Two points larger than the fine print and in the brand's colour, as under the cards of Channel Settings.
  assert.equal(await page.style(".pd-form-note", "font-size"), "14px");
  assert.equal(
    await page.style(".pd-form-note", "color"),
    await computed(page, "color", "var(--color-brand-text)"),
  );
  assert.equal(await off(), true, "nothing changed");
  await page.click(".pd-setup-modes label:nth-of-type(2)");
  await says(
    ".pd-setup-help",
    "The bot proposes a plan first. Once you approve it, it works in your default mode.",
  );
  await page.keys([
    { type: "keyDown", keyCode: "Return" },
    { type: "char", keyCode: "\r" },
    { type: "keyDown", keyCode: "Return", modifiers: ["isAutoRepeat"] },
    { type: "char", keyCode: "\r", modifiers: ["isAutoRepeat"] },
    { type: "keyUp", keyCode: "Return" },
  ]);
  await sends(1);
  assert.deepEqual(await sent(), ["/plan on"]);
  assert.deepEqual(await asked("setupStep"), [], "a change holds no message");
});

test("Mode and Bypass are picked each on its own: Plan with On says so, with the note under Plan, and Save sends the plan word", async () => {
  await open({ folder: API, mode: "change" });
  const mode = 'input[name="plan"]';
  const bypass = 'input[name="bypass"]';
  const picked = () =>
    page.eval("[...document.querySelectorAll('input[type=radio]:checked')].map((e) => e.value)");
  assert.deepEqual(await texts(".pd-setup-pickers > span"), ["Mode", "Bypass permissions"]);
  assert.deepEqual(await texts(".pd-setup-modes span"), ["Default", "Plan", "Off", "On"]);
  assert.deepEqual(await texts(".pd-setup-note"), [], "no note under Default");
  assert.equal(await page.style(`${bypass}[value=on]`, "cursor"), "pointer", "the pointing hand");
  await page.click(`${mode}[value=plan]`);
  await page.click(`${bypass}[value=on]`);
  await says(
    ".pd-setup-help",
    "The bot proposes a plan first. Once you approve it, it works without asking.",
  );
  assert.deepEqual(await picked(), ["plan", "on"]);
  assert.equal(
    await text(".pd-setup-note"),
    "While it plans, shell commands can run without asking when auto mode is available, and an edit you approve is written.",
  );
  const [help, note, foot] = [
    await rect(page, ".pd-setup-help"),
    await rect(page, ".pd-setup-note"),
    await rect(page, ".pd-form-note"),
  ];
  assert.ok(help.bottom <= note.top, "the note is under the help line");
  assert.ok(
    note.bottom <= foot.top,
    `the note ends at ${note.bottom}, the foot starts at ${foot.top}`,
  );
  await page.click(`${mode}[value=default]`);
  await says(".pd-setup-help", "The bot acts without asking. Use only in folders you trust.");
  assert.deepEqual(await picked(), ["default", "on"], "Bypass stays as it was");
  await page.click(`${mode}[value=plan]`);
  await page.click(button);
  await sends(1);
  await page.set(queued(0x11));
  await answer(0x10, "/plan on", took());
  await sends(2);
  assert.deepEqual(await sent(), ["/plan on", "/bypass on"]);
  assert.deepEqual(await problems(page), []);
});

test("the menus change the values, and a model with no level says so", async () => {
  await open({ folder: API });
  const choose = (n: number, chosen: string) =>
    page.eval(
      `(() => { const menu = document.querySelectorAll("select")[${n}];
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(menu, ${literal(chosen)});
        menu.dispatchEvent(new Event("change", { bubbles: true })); })()`,
    );
  await choose(0, "haiku");
  await page.until("document.querySelectorAll('select')[1].disabled");
  assert.equal(await value(1), "Not for this model");
  await choose(0, "opus");
  await page.until("!document.querySelectorAll('select')[1].disabled");
  await choose(1, "low");
  await page.eval("document.querySelectorAll('select')[1].focus()");
  await page.type("\r");
  await sends(1);
  assert.deepEqual(await sent(), [`/bind ${API}`], "Return on a menu presses the button");
  await page.set(queued(0x11));
  await answer(0x10, `/bind ${API}`, bound());
  await sends(2);
  assert.equal((await sent())[1], "/effort low");
});

test("the advisor picker offers Off and the bot's models, says what a consultation costs, and sends its word after the bind", async () => {
  await open({ folder: API });
  const advisor = "document.querySelectorAll('select')[2]";
  assert.equal(await page.eval(`${advisor}.labels[0].textContent`), "Advisor");
  assert.deepEqual(
    await page.eval(`[...${advisor}.options].map((o) => [o.value, o.textContent])`),
    [
      ["off", "Off"],
      ["haiku", "Haiku"],
      ["opus", "Opus 5.5"],
    ],
    "the profile's default entry is no advisor",
  );
  assert.equal(await value(2), "Off", "none chosen is Off");
  assert.equal(await text(".pd-setup-hint"), ADVISOR_HINT);
  const menu = ".pd-setup-pickers select:nth-of-type(3)";
  const [picker, hint, mode] = [
    await rect(page, menu),
    await rect(page, ".pd-setup-hint"),
    await rect(page, ".pd-setup-modes"),
  ];
  assert.ok(picker.bottom <= hint.top, "the hint is under the picker");
  assert.ok(hint.bottom <= mode.top, "and above the mode");
  assert.ok(hint.right <= 600, "inside the window");
  assert.equal(await page.style(menu, "cursor"), "pointer", "the pointing hand");
  const choose = (chosen: string) =>
    page.eval(
      `(() => { const menu = ${advisor};
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(menu, ${literal(chosen)});
        menu.dispatchEvent(new Event("change", { bubbles: true })); })()`,
    );
  await choose("haiku");
  await page.until(`${advisor}.value === 'haiku'`);
  await page.eval(`${advisor}.focus()`);
  await page.type("\r");
  await sends(1);
  await page.set(queued(0x11));
  await answer(0x10, `/bind ${API}`, bound());
  await sends(2);
  assert.deepEqual(await sent(), [`/bind ${API}`, "/advisor haiku"]);
  assert.deepEqual(await problems(page), []);
});

test("the advisor's hint takes the form's width, and each mode segment is half as wide again as its text asks", async () => {
  await open({ folder: API });
  const [hint, field] = [await rect(page, ".pd-setup-hint"), await rect(page, ".pd-setup-field")];
  assert.ok(Math.abs(hint.right - field.right) <= 1, "the hint runs to the form's right edge");
  // A clone of each segment at the width its text and padding ask for: the segment is 1.5 times that.
  const widths = await page.eval<{ own: number; asked: number }[]>(
    `[...document.querySelectorAll(".pd-setup-modes span")].map((el) => {
      const clone = el.cloneNode(true);
      clone.style.width = "fit-content";
      el.parentElement.append(clone);
      const asked = clone.getBoundingClientRect().width;
      clone.remove();
      return { own: el.getBoundingClientRect().width, asked };
    })`,
  );
  // Each picker's label stands left of its menu, on the same row, and the menus start in one column.
  const rows = await page.eval<
    { label: string; label_x: number; label_top: number; menu_x: number; menu_top: number }[]
  >(
    `[...document.querySelectorAll(".pd-setup-pickers select")].map((menu) => {
      const label = menu.labels[0].getBoundingClientRect();
      const box = menu.getBoundingClientRect();
      return { label: menu.labels[0].textContent, label_x: label.left, label_top: label.top, menu_x: box.left, menu_top: box.top };
    })`,
  );
  assert.deepEqual(
    rows.map((row) => row.label),
    ["Model", "Effort", "Advisor"],
  );
  for (const row of rows) {
    assert.ok(
      Math.abs(row.label_top - row.menu_top) <= 8,
      `${row.label} is on its menu's row: ${JSON.stringify(rows)}`,
    );
    assert.ok(
      row.label_x + 40 <= row.menu_x,
      `${row.label} is left of its menu: ${JSON.stringify(rows)}`,
    );
  }
  assert.equal(
    new Set(rows.map((row) => row.menu_x)).size,
    1,
    `the menus share a column: ${JSON.stringify(rows)}`,
  );
  // The line under the two controls has room between it and the lower one.
  const [modes, help] = [
    await rect(page, ".pd-setup-modes:last-of-type"),
    await rect(page, ".pd-setup-help"),
  ];
  assert.ok(help.top - modes.bottom >= 16, `${help.top - modes.bottom} points under the segments`);
  // The Default line, the longest of the three, wraps inside the form: nothing of it is cut and it ends above the foot.
  const room = await page.eval<{ wide: number; tall: number }>(
    `(() => { const p = document.querySelector(".pd-setup-help");
      return { wide: p.scrollWidth - p.clientWidth, tall: p.scrollHeight - p.clientHeight }; })()`,
  );
  assert.deepEqual(room, { wide: 0, tall: 0 }, "the line is drawn whole");
  assert.ok(help.right <= field.right + 1, "the line stays inside the form's width");
  const foot = await rect(page, ".pd-form-note");
  assert.ok(
    help.bottom <= foot.top,
    `the line ends at ${help.bottom}, the foot starts at ${foot.top}`,
  );
  assert.equal(widths.length, 4);
  for (const { own, asked } of widths)
    assert.ok(Math.abs(own - asked * 1.5) <= 1, JSON.stringify(widths));
});

test("the list shows five rows, and every label of the values stays on one line", async () => {
  await open({ folder: API });
  const list = await rect(page, ".pd-setup-list");
  assert.equal(list.bottom - list.top, 160, "five rows of 30 points, the padding and the border");
  const labels = await page.eval<number[]>(
    `[...document.querySelectorAll('.pd-setup-pickers > label, .pd-setup-pickers > span')].map((e) => e.getBoundingClientRect().height)`,
  );
  assert.equal(labels.length, 5, "Model, Effort, Advisor, Mode and Bypass permissions");
  for (const height of labels) assert.ok(height <= 26, `a label is ${height} points tall`);
  const widest = await rect(page, ".pd-setup-pickers > span:last-of-type");
  assert.ok(widest.right <= 600, "inside the window");
});

test("a bot that told no model has its pickers off, with the reason", async () => {
  await open({ models: false });
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('select, input[type=radio]')].map((e) => e.disabled)",
    ),
    [true, true, true, true, true, true, true],
  );
  assert.equal(await text(".pd-setup-help"), "mini has not reported its models yet.");
  assert.equal(
    await page.style(".pd-setup-pickers select:nth-of-type(3)", "cursor"),
    "default",
    "the advisor's menu shows the arrow while it is off",
  );
});

test("hostile folder names show their marks, make no element, and are sent unchanged", async () => {
  const hostile = [
    "<img src=x onerror=alert(1)>",
    "rtl\u202egnp.exe",
    "zero\u200bwidth",
    "two  spaces ",
  ];
  await open({ folders: hostile });
  assert.deepEqual(await labels(), [
    "<img src=x onerror=alert(1)>",
    "rtl[U+202E]gnp.exe",
    "zero[U+200B]width",
    "two  spaces ",
  ]);
  assert.equal(await page.eval("document.querySelectorAll('img').length"), 0);
  assert.equal(await page.style(".pd-setup-path", "white-space"), "pre", "its spaces are drawn");
  const forms = hostile.map((name, n) => `/bind ${under(name)}${n === 3 ? "/" : ""}`);
  for (const [n, word] of forms.entries()) {
    await page.click(row(n + 1));
    await page.type("\r");
    await sends(n + 1);
    assert.equal((await sent())[n], word);
    await page.set(queued(0x11 + n));
    await answer(0x10 + n, word, refusal("No."));
    await says(".pd-form-problem", "No.");
  }
  assert.equal(await text(".pd-setup-selected"), `Selected: ${under("two  spaces ")}/`);
  assert.deepEqual(await problems(page), []);
});

test("a folder the router takes no word of says so, and the window stays", async () => {
  await open({ folders: ["two\nlines"] });
  await page.click(row(1));
  await page.type("\r");
  await says(
    ".pd-form-problem",
    "Pardner could not send the message: an unexpected error. Try again.",
  );
  assert.deepEqual(await asked("setupStep"), [{ step: "started" }, { step: "failed" }]);
});

test("a long path keeps its end in view and the window's width", async () => {
  const name = `${"deep/".repeat(40)}the-end`;
  await open({
    name: "W".repeat(64),
    root: `/srv/${"long-root/".repeat(20)}code`,
    folders: [name],
  });
  await page.click(row(1));
  for (const where of [".pd-setup-row", ".pd-setup-selected", ".pd-setup-place"]) {
    const cut = await page.eval<{ head: boolean; end: boolean }>(
      `(() => { const box = document.querySelector("${where} .pd-setup-path").getBoundingClientRect();
        const all = document.querySelector("${where} bdi").getBoundingClientRect();
        return { head: all.left < box.left - 1, end: Math.abs(all.right - box.right) < 2 }; })()`,
    );
    assert.deepEqual(cut, { head: true, end: true }, where);
  }
  assert.equal(
    await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"),
    true,
  );
});

/** WCAG's contrast ratio of the row's text on its own background, both as the engine computes them (`rgb(r, g, b)`). */
const contrast = (selector: string) =>
  page.eval<number>(
    `(() => { const style = getComputedStyle(document.querySelector(${literal(selector)}));
      const light = (css) => { const [r, g, b] = css.match(/[\\d.]+/g).slice(0, 3).map((v) => {
        const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const [a, b] = [light(style.color), light(style.backgroundColor)].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05); })()`,
  );

/** A real pointer move onto the element's centre, which picks nothing, and the wait for the engine to see it. */
async function pointAt(selector: string): Promise<void> {
  const box = await rect(page, selector);
  await page.mouse("move", box.left + box.width / 2, box.top + box.height / 2);
  await becomes(page, selector, ":hover");
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the selected folder row keeps the brand colour and a readable text under the pointer, and a row not selected takes the hover colour`, async () => {
    await open({ folder: API });
    await page.eval(`document.documentElement.dataset.theme = ${literal(theme)}`);
    const selected = '.pd-setup-row[aria-pressed="true"]';
    const brand = await computed(page, "background-color", "var(--color-brand)");
    const ink = await computed(page, "color", "var(--color-brand-ink)");
    assert.equal(await page.style(selected, "background-color"), brand, "at rest");
    await pointAt(selected);
    assert.equal(await page.style(selected, "background-color"), brand, "under the pointer");
    assert.equal(await page.style(selected, "color"), ink, "its text under the pointer");
    assert.ok((await contrast(selected)) >= 4.5, "the text reads on the brand colour");
    await pointAt(row(1));
    assert.equal(
      await page.style(row(1), "background-color"),
      await computed(page, "background-color", "var(--color-hover)"),
      "a row that is not selected shows the hover colour",
    );
  });
}

test("the menus are drawn by the page: the field's thin border, an arrow of the page's own, no system chrome", async () => {
  await open({ folder: API });
  const menu = ".pd-setup-pickers select";
  assert.equal(await page.style(menu, "appearance"), "none");
  assert.equal(await page.style(menu, "border-top-width"), "1px");
  assert.equal(
    await page.style(menu, "border-top-color"),
    await page.style(".pd-setup-list", "border-top-color"),
    "the same line as the list and the field",
  );
  assert.equal(await page.style(menu, "border-top-left-radius"), "7px");
  assert.notEqual(await page.style(menu, "background-image"), "none", "its arrow");
  assert.equal(await page.style(menu, "cursor"), "pointer");
  await page.eval(`document.querySelector("${menu}").disabled = true`);
  assert.equal(await page.style(menu, "opacity"), "0.4", "a menu that is off looks off");
  assert.equal(await page.style(menu, "cursor"), "default", "and shows the arrow");
});

test("Escape while a word waits closes the window, and nothing more is sent", async () => {
  await open({ folder: API });
  await page.click(".pd-setup-modes label:nth-of-type(2)");
  await page.type("\r");
  await sends(1);
  await page.press("Escape");
  await waitFor("the window to close", async () => (await asked("closeWindow")).length === 1);
  await page.set(queued(0x11));
  await answer(0x10, `/bind ${API}`, bound());
  await says(".pd-setup-selected", `Selected: ${API}`);
  assert.deepEqual(await sent(), [`/bind ${API}`]);
  assert.deepEqual(await asked("setupStep"), [{ step: "started" }]);
});

test("a window going by its own button sends nothing more either", async () => {
  await open({ folder: API });
  await page.click(".pd-setup-modes label:nth-of-type(2)");
  await page.type("\r");
  await sends(1);
  await page.eval("window.dispatchEvent(new PageTransitionEvent('pagehide'))");
  await page.set(queued(0x11));
  await answer(0x10, `/bind ${API}`, bound());
  await says(".pd-setup-selected", `Selected: ${API}`);
  assert.deepEqual(await sent(), [`/bind ${API}`]);
});

test("an offline bot is said at once while a word waits", async () => {
  await open({ folder: API });
  await page.emit("link:light", "connected");
  await page.emit("link:present", []);
  await page.type("\r");
  await says(
    ".pd-form-note",
    "mini is offline. Close this window to keep your message in the composer.",
  );
  await page.emit("link:present", [MINI_ID]);
  await says(".pd-form-note", "Waiting for mini\u2026");
});

test("a faulted channel keeps the button off", async () => {
  await open({ folder: API });
  await page.emit("link:channels", {
    outboxes: {},
    undelivered: {},
    faulted: [CHANNEL_ID],
    unreadable: [],
  });
  await page.until(`document.querySelector('${button}').disabled`);
  await page.type("\r");
  assert.deepEqual(await sent(), []);
});
