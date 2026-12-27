/**
 * The General and Notifications panes in a real window (P9 design 4.5) and
 * `Start at login`: what each row shows, what a
 * press asks, and that the answer, never the press, decides what is shown. The question before a send is the person's, on every device:
 * its row shows the arrangement's `askBeside` and sends the act (#682).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Prefs } from "../../../app/host-interface.ts";
import { says } from "../form/form-page.ts";
import { problems } from "../window/components.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { arrangement } from "../window/shell.ts";
import { asked, called, choices, open, PREFS, segment, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const APPROVAL =
  "macOS waits for your approval before it starts Pardner at login: System Settings, General, Login Items & Extensions.";
const UPDATES = "When a newer version of a bot is out, once for each new version.";
const ON: Prefs = PREFS;
const ASK = "Ask before sending while another thread is at work in the same folder";
const ALL_DEVICES = "Applies to all your devices.";
const READING = "Reading your settings…";
const BEHIND = "Your settings from your other devices are still being read.";
const LOST = "A change was not applied: another device changed your sections or settings first.";
const details = () => texts(page, ".pd-settings-detail");
const notes = () => texts(page, ".pd-settings-note");
const problemLines = () => texts(page, ".pd-settings-problem");
/** The link tells the arrangement, read in full unless `flags` say otherwise. */
const tell = (flags: Parameters<typeof arrangement>[1] = {}) =>
  page.emit("link:reading", arrangement([], flags));
/** The question's row: the segment chosen and whether it is off. */
const asks = async () => (await choices(page)).find(([label]) => label === ASK)?.slice(1);
const asksBecomes = (title: string, off: boolean) =>
  page.until(
    `[...document.querySelectorAll(${JSON.stringify(`[role=radiogroup][aria-label="${ASK}"] input`)})].some(
      (input) => input.value === ${JSON.stringify(title)} && input.checked && input.disabled === ${off})`,
  );
const labels = () => texts(page, ".pd-settings-label");
const becomes = (label: string, title: string) =>
  page.until(`document.querySelector(${JSON.stringify(segment(label, title))}).checked`);

test("General has Appearance, the menu bar item, Start at login and the question before sending", async () => {
  await open(page, "General", { prefs: ON });
  await becomes("Appearance", "Light");
  await tell();
  await asksBecomes("Yes", false);
  assert.deepEqual(await labels(), ["Appearance", "Menu bar item", "Start at login", ASK]);
  assert.deepEqual(await choices(page), [
    ["Appearance", "Light", false],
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
  ]);
  assert.deepEqual(await details(), [ALL_DEVICES]);
  assert.deepEqual(await notes(), []);
  assert.deepEqual(await problemLines(), []);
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
  assert.equal(controls.length, 4);
  assert.equal(new Set(controls.map(String)).size, 1, JSON.stringify(controls));
  // Equal within a control: Appearance has three segments and the others two.
  for (const row of [1, 2, 3, 4]) {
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

test("the question before a send is off until the arrangement is read, and shows its value", async () => {
  await open(page, "General", { prefs: ON });
  await becomes("Appearance", "Light");
  assert.deepEqual(await asks(), ["Yes", true], "nothing is read: the device asks");
  assert.deepEqual(await notes(), [READING]);
  await tell({ current: false, behind: true });
  await says(page, ".pd-settings-note", BEHIND);
  assert.deepEqual(await asks(), ["Yes", true]);
  await tell({ askBeside: false });
  await asksBecomes("No", false);
  assert.deepEqual(await notes(), []);
  // A connection gone: the value told stands, and the choice is off.
  await tell({ askBeside: false, current: false });
  await asksBecomes("No", true);
  assert.deepEqual(await notes(), [READING]);
  await page.click(segment(ASK, "Yes"));
  await tell({ askBeside: true });
  await asksBecomes("Yes", false);
  assert.deepEqual(await asked(page, "arrange"), [], "a row that is off takes no press");
  assert.deepEqual(await problems(page), []);
});

test("a press on the question sends the act and stores no setting, and the row shows what the arrangement says", async () => {
  await open(page, "General", { prefs: ON, arrange: { is: "queued", name: "0".repeat(32) } });
  await tell();
  await asksBecomes("Yes", false);
  await page.click(segment(ASK, "No"));
  await called(page, "arrange");
  assert.deepEqual(await asks(), ["Yes", false], "the press alone changes nothing");
  await tell({ askBeside: false });
  await asksBecomes("No", false);
  await page.click(segment(ASK, "Yes"));
  await called(page, "arrange", 2);
  assert.deepEqual(await asked(page, "arrange"), [
    { act: { is: "ask-beside", ask: false } },
    { act: { is: "ask-beside", ask: true } },
  ]);
  assert.deepEqual(await asked(page, "setPrefs"), []);
});

test("a change that lost to another device's says so over the value that stands", async () => {
  await open(page, "General", { prefs: ON });
  await tell({ notApplied: true });
  await says(page, ".pd-settings-note", LOST);
  assert.deepEqual(await asks(), ["Yes", false]);
  await tell();
  await page.until("!document.querySelector('.pd-settings-note')");
});

test("an act that was not made says why, and the next one takes the line away", async () => {
  const cases = [
    [{ is: "not-saved" }, "Pardner could not save the change. Try again."],
    [{ is: "ended" }, "Pardner is not connected. Try again in a moment."],
    [
      { is: "refused", why: "too-many" },
      "There are too many sections, or too many channels in sections. Remove some and try again.",
    ],
  ] as const;
  await open(page, "General", { prefs: ON });
  await tell();
  await asksBecomes("Yes", false);
  for (const [answer, sentence] of cases) {
    await page.set({ arrange: answer });
    await page.click(segment(ASK, "No"));
    await page.until(
      `document.querySelector(".pd-settings-problem")?.textContent === ${JSON.stringify(sentence)}`,
    );
    assert.deepEqual(await asks(), ["Yes", false], "the value that stands");
  }
  await page.set({ arrange: { is: "queued", name: "0".repeat(32) } });
  await page.click(segment(ASK, "No"));
  await page.until("!document.querySelector('.pd-settings-problem')");
});

test("each row of General asks to store its own value alone", async () => {
  await open(page, "General", { prefs: ON });
  await becomes("Appearance", "Light");
  await page.click(segment("Appearance", "Dark"));
  await page.click(segment("Menu bar item", "No"));
  await page.click(segment("Appearance", "System"));
  await called(page, "setPrefs", 3);
  assert.deepEqual(await asked(page, "setPrefs"), [
    { appearance: "Dark" },
    { menuBarItem: false },
    { appearance: "System" },
  ]);
});

test("a row shows what the settings hold, not what was pressed", async () => {
  await open(page, "General", { prefs: ON });
  await becomes("Menu bar item", "Yes");
  // The write was refused, or is still on its way: nothing was told.
  await page.click(segment("Menu bar item", "No"));
  await called(page, "setPrefs");
  assert.deepEqual((await choices(page))[1], ["Menu bar item", "Yes", false]);
  await page.emit("prefs:changed", { ...ON, menuBarItem: false, appearance: "Dark" });
  await becomes("Menu bar item", "No");
  await becomes("Appearance", "Dark");
});

test("with the settings not read, no segment of theirs is chosen", async () => {
  // With no answer for them the host rejects the request.
  await open(page, "Notifications", { prefs: undefined as unknown as Prefs });
  assert.deepEqual(
    (await choices(page)).map(([, chosen]) => chosen),
    [null, null, null, null, null],
  );
});

test("Start at login is off until the owner turns it on", async () => {
  await open(page, "General", { setLoginItem: "enabled" });
  await becomes("Start at login", "No");
  assert.deepEqual(await asked(page, "setLoginItem"), []);
  await page.click(segment("Start at login", "Yes"));
  await becomes("Start at login", "Yes");
  assert.deepEqual(await asked(page, "setLoginItem"), [{ on: true }]);
  assert.deepEqual(await details(), [ALL_DEVICES]);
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
  assert.deepEqual(await details(), [APPROVAL, ALL_DEVICES]);
  // The owner allows it in System Settings and comes back to the window.
  await page.set({ loginItem: "enabled" });
  await page.eval("(() => { window.dispatchEvent(new Event('focus')); })()");
  await page.until("document.querySelectorAll('.pd-settings-detail').length === 1");
  assert.deepEqual((await choices(page))[2], ["Start at login", "Yes", false]);
});

/** The Notifications pane with the arrangement read, so that its shared rows take a press. */
async function notifications(answers: Parameters<typeof open>[2] = {}) {
  await open(page, "Notifications", answers);
  await tell();
  await page.until(
    `!document.querySelector(${JSON.stringify(segment("Work done", "No"))}).disabled`,
  );
}

test("Notifications has five rows, all on by default, with their details and no refusal line", async () => {
  await notifications();
  await becomes("Notifications", "Yes");
  assert.deepEqual(await choices(page), [
    ["Notifications", "Yes", false],
    ["Waiting for you", "Yes", false],
    ["Work done", "Yes", false],
    ["Checks done", "Yes", false],
    ["Updates", "Yes", false],
  ]);
  assert.deepEqual(await details(), [
    "A request that needs you, with its command.",
    "When the work a prompt started has ended.",
    "When the checks of a thread’s pull request have ended.",
    UPDATES,
  ]);
  assert.deepEqual(await notes(), []);
  assert.deepEqual(await problemLines(), []);
  assert.deepEqual(await problems(page), []);
});

test("a refusal of macOS is said under Notifications, read when the pane shows and when the window comes back", async () => {
  await open(page, "Notifications", { notificationAccess: "refused" });
  await page.until(
    "document.querySelector('.pd-settings-detail')?.textContent.startsWith('macOS')",
  );
  assert.deepEqual(await details(), [
    "macOS does not allow notifications from Pardner: System Settings, Notifications.",
    "A request that needs you, with its command.",
    "When the work a prompt started has ended.",
    "When the checks of a thread’s pull request have ended.",
    UPDATES,
  ]);
  // The owner allows them in System Settings and comes back: the next delivery was met.
  await page.set({ notificationAccess: "allowed" });
  await page.eval("(() => { window.dispatchEvent(new Event('focus')); })()");
  await page.until(
    "!document.querySelector('.pd-settings-detail').textContent.startsWith('macOS')",
  );
  assert.equal((await details()).length, 4);
});

test("the four kinds are off while Notifications is No", async () => {
  await notifications();
  await becomes("Notifications", "Yes");
  await page.emit("prefs:changed", { ...PREFS, notifications: false });
  await becomes("Notifications", "No");
  assert.deepEqual(await choices(page), [
    ["Notifications", "No", false],
    ["Waiting for you", "Yes", true],
    ["Work done", "Yes", true],
    ["Checks done", "Yes", true],
    ["Updates", "Yes", true],
  ]);
  await page.click(segment("Waiting for you", "No"));
  await page.emit("prefs:changed", PREFS);
  await becomes("Notifications", "Yes");
  assert.deepEqual(await asked(page, "setPrefs"), [], "a row that is off takes no press");
});

test("each row of Notifications writes its own value, and all but Updates send the act for every device", async () => {
  await notifications({ arrange: { is: "queued", name: "0".repeat(32) } });
  await becomes("Notifications", "Yes");
  await page.click(segment("Waiting for you", "No"));
  await page.click(segment("Work done", "No"));
  await page.click(segment("Checks done", "No"));
  await page.click(segment("Updates", "No"));
  await page.click(segment("Notifications", "No"));
  await called(page, "setPrefs", 5);
  assert.deepEqual(await asked(page, "setPrefs"), [
    { notifyWaiting: false },
    { notifyDone: false },
    { notifyChecks: false },
    { notifyUpdates: false },
    { notifications: false },
  ]);
  await called(page, "arrange", 4);
  assert.deepEqual(await asked(page, "arrange"), [
    { act: { is: "notify", waiting: false } },
    { act: { is: "notify", done: false } },
    { act: { is: "notify", checks: false } },
    { act: { is: "notify", on: false } },
  ]);
});

test("the shared rows show what the arrangement holds over this Mac's own settings, and take no press until it is read", async () => {
  await open(page, "Notifications", { prefs: { ...PREFS, notifyDone: false } });
  await becomes("Work done", "No");
  const off = async () => (await choices(page)).map(([, , disabled]) => disabled);
  assert.deepEqual(await off(), [true, true, true, true, false], "Updates is this Mac's own");
  assert.deepEqual(await notes(), [READING]);
  await tell({ notify: { done: true, waiting: false, checks: false } });
  await becomes("Work done", "Yes");
  await becomes("Waiting for you", "No");
  await becomes("Checks done", "No");
  assert.deepEqual(await off(), [false, false, false, false, false]);
  assert.deepEqual(await notes(), []);
  // A newer one waits for its key: this Mac goes by its own settings, and says why.
  await tell({ notify: { done: true, waiting: false }, current: false, behind: true });
  await says(page, ".pd-settings-note", BEHIND);
  await becomes("Work done", "No");
  await becomes("Waiting for you", "Yes");
  await becomes("Checks done", "Yes");
  assert.deepEqual(await off(), [true, true, true, true, false]);
  // The master switch turned off from another Mac gates Updates too.
  await tell({ notify: { on: false } });
  await becomes("Notifications", "No");
  assert.deepEqual(await off(), [false, true, true, true, true]);
  await tell({ notify: { on: false }, notApplied: true });
  await says(page, ".pd-settings-note", LOST);
  assert.deepEqual(await asked(page, "setPrefs"), []);
  assert.deepEqual(await problems(page), []);
});
