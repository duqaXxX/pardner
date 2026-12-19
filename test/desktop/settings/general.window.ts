/**
 * The General and Notifications panes in a real window (P9 design 4.5) and
 * `Start at login`: what each row shows, what a
 * press asks, and that the answer, never the press, decides what is shown.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Prefs } from "../../../desktop/host-interface.ts";
import { problems } from "../window/components.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { asked, called, choices, open, PREFS, segment, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const APPROVAL =
  "macOS waits for your approval before it starts Pardner at login: System Settings, General, Login Items & Extensions.";
const UPDATES = "When a newer version of a bot is out, once for each new version.";
const ON: Prefs = { ...PREFS, githubPanel: true };
const ASK = "Ask before sending while another thread is at work in the same folder";
const details = () => texts(page, ".pd-settings-detail");
const labels = () => texts(page, ".pd-settings-label");
const becomes = (label: string, title: string) =>
  page.until(`document.querySelector(${JSON.stringify(segment(label, title))}).checked`);

test("General has Appearance, the GitHub panel, the menu bar item, Start at login and the question before sending", async () => {
  await open(page, "General", { prefs: ON });
  await becomes("Appearance", "Light");
  assert.deepEqual(await labels(), [
    "Appearance",
    "GitHub panel",
    "Menu bar item",
    "Start at login",
    ASK,
  ]);
  assert.deepEqual(await choices(page), [
    ["Appearance", "Light", false],
    ["GitHub panel", "Yes", false],
    ["Menu bar item", "Yes", false],
    ["Start at login", "No", false],
    [ASK, "Yes", false],
  ]);
  assert.deepEqual(await texts(page, "[role=radiogroup] label"), [
    "System",
    "Light",
    "Dark",
    "Yes",
    "No",
    "Yes",
    "No",
    "Yes",
    "No",
    "Yes",
    "No",
  ]);
  assert.deepEqual(await details(), []);
  assert.deepEqual(await problems(page), []);
});

test("the rows' controls are one width with equal segments, in one column", async () => {
  await open(page, "General");
  const boxes = (selector: string) =>
    page.eval<[number, number][]>(
      `[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => {
        const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; })`,
    );
  const controls = await boxes("[role=radiogroup]");
  assert.equal(controls.length, 5);
  assert.equal(new Set(controls.map(String)).size, 1, JSON.stringify(controls));
  // Equal within a control: Appearance has three segments and the others two.
  for (const row of [1, 2, 3, 4, 5]) {
    const segments = await boxes(`.pd-settings-row:nth-child(${row}) [role=radiogroup] label`);
    assert.equal(segments.length, row === 1 ? 3 : 2);
    assert.equal(new Set(segments.map(([, width]) => width)).size, 1, JSON.stringify(segments));
  }
  // Each word fits its segment.
  assert.equal(
    await page.eval(
      `[...document.querySelectorAll("[role=radiogroup] label span")].every((s) => s.scrollWidth <= s.parentElement.clientWidth)`,
    ),
    true,
  );
  assert.equal(new Set((await boxes(".pd-settings-label")).map(([left]) => left)).size, 1);
});

test("each row of General asks to store its own value alone", async () => {
  await open(page, "General", { prefs: ON });
  await becomes("Appearance", "Light");
  await page.click(segment("Appearance", "Dark"));
  await page.click(segment("GitHub panel", "No"));
  await page.click(segment("Menu bar item", "No"));
  await page.click(segment("Appearance", "System"));
  await page.click(segment(ASK, "No"));
  await called(page, "setPrefs", 5);
  assert.deepEqual(await asked(page, "setPrefs"), [
    { appearance: "Dark" },
    { githubPanel: false },
    { menuBarItem: false },
    { appearance: "System" },
    { askBeside: false },
  ]);
});

test("a row shows what the settings hold, not what was pressed", async () => {
  await open(page, "General", { prefs: ON });
  await becomes("Menu bar item", "Yes");
  // The write was refused, or is still on its way: nothing was told.
  await page.click(segment("Menu bar item", "No"));
  await called(page, "setPrefs");
  assert.deepEqual((await choices(page))[2], ["Menu bar item", "Yes", false]);
  await page.emit("prefs:changed", { ...ON, menuBarItem: false, appearance: "Dark" });
  await becomes("Menu bar item", "No");
  await becomes("Appearance", "Dark");
});

test("with the settings not read, no segment of theirs is chosen", async () => {
  // With no answer for them the host rejects the request.
  await open(page, "Notifications", { prefs: undefined as unknown as Prefs });
  assert.deepEqual(
    (await choices(page)).map(([, chosen]) => chosen),
    [null, null, null, null],
  );
});

test("Start at login is off until the owner turns it on", async () => {
  await open(page, "General", { setLoginItem: "enabled" });
  await becomes("Start at login", "No");
  assert.deepEqual(await asked(page, "setLoginItem"), []);
  await page.click(segment("Start at login", "Yes"));
  await becomes("Start at login", "Yes");
  assert.deepEqual(await asked(page, "setLoginItem"), [{ on: true }]);
  assert.deepEqual(await details(), []);
  await page.set({ setLoginItem: "not-registered" });
  await page.click(segment("Start at login", "No"));
  await becomes("Start at login", "No");
  assert.deepEqual(await asked(page, "setLoginItem"), [{ on: true }, { on: false }]);
});

test("a login item that waits for approval is on, with where to allow it, until it is allowed", async () => {
  await open(page, "General", { setLoginItem: "requires-approval" });
  await becomes("Start at login", "No");
  await page.click(segment("Start at login", "Yes"));
  await becomes("Start at login", "Yes");
  assert.deepEqual(await details(), [APPROVAL]);
  // The owner allows it in System Settings and comes back to the window.
  await page.set({ loginItem: "enabled" });
  await page.eval("(() => { window.dispatchEvent(new Event('focus')); })()");
  await page.until("!document.querySelector('.pd-settings-detail')");
  assert.deepEqual((await choices(page))[3], ["Start at login", "Yes", false]);
});

test("Notifications has four rows, all on by default, with their details and no refusal line", async () => {
  await open(page, "Notifications");
  await becomes("Notifications", "Yes");
  assert.deepEqual(await choices(page), [
    ["Notifications", "Yes", false],
    ["Waiting for you", "Yes", false],
    ["Work done", "Yes", false],
    ["Updates", "Yes", false],
  ]);
  assert.deepEqual(await details(), [
    "A request that needs you, with its command and Allow or Deny.",
    "When the work a prompt started has ended.",
    UPDATES,
  ]);
  assert.deepEqual(await problems(page), []);
});

test("a refusal of macOS is said under Notifications, read when the pane shows and when the window comes back", async () => {
  await open(page, "Notifications", { notificationAccess: "refused" });
  await page.until(
    "document.querySelector('.pd-settings-detail')?.textContent.startsWith('macOS')",
  );
  assert.deepEqual(await details(), [
    "macOS does not allow notifications from Pardner: System Settings, Notifications.",
    "A request that needs you, with its command and Allow or Deny.",
    "When the work a prompt started has ended.",
    UPDATES,
  ]);
  // The owner allows them in System Settings and comes back: the next delivery was met.
  await page.set({ notificationAccess: "allowed" });
  await page.eval("(() => { window.dispatchEvent(new Event('focus')); })()");
  await page.until(
    "!document.querySelector('.pd-settings-detail').textContent.startsWith('macOS')",
  );
  assert.equal((await details()).length, 3);
});

test("the three kinds are off while Notifications is No", async () => {
  await open(page, "Notifications");
  await becomes("Notifications", "Yes");
  await page.emit("prefs:changed", { ...PREFS, notifications: false });
  await becomes("Notifications", "No");
  assert.deepEqual(await choices(page), [
    ["Notifications", "No", false],
    ["Waiting for you", "Yes", true],
    ["Work done", "Yes", true],
    ["Updates", "Yes", true],
  ]);
  await page.click(segment("Waiting for you", "No"));
  await page.emit("prefs:changed", PREFS);
  await becomes("Notifications", "Yes");
  assert.deepEqual(await asked(page, "setPrefs"), [], "a row that is off takes no press");
});

test("each row of Notifications writes its own value", async () => {
  await open(page, "Notifications");
  await becomes("Notifications", "Yes");
  await page.click(segment("Waiting for you", "No"));
  await page.click(segment("Work done", "No"));
  await page.click(segment("Updates", "No"));
  await page.click(segment("Notifications", "No"));
  await called(page, "setPrefs", 4);
  assert.deepEqual(await asked(page, "setPrefs"), [
    { notifyWaiting: false },
    { notifyDone: false },
    { notifyUpdates: false },
    { notifications: false },
  ]);
});
