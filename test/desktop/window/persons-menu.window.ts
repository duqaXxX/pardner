/**
 * The persons' menu drawn in the main window (persons design, P7): the person's row at the foot of the sidebar and on the pairing
 * screens, the list it opens, the removal's confirmation and the keys. The rows are told as the main process tells them
 * (`persons:changed`); what each press asks is read from the fake host. A window test for what no model sees: the popover, the focus,
 * real keys and the drag regions.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PersonRow, Phase } from "../../../app/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { calls, open, paired, tell } from "./shell.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const ANSWERS: Fixtures = {
  popMenu: null,
  switchPerson: undefined,
  addPerson: true,
  removePerson: undefined,
  appInfo: { version: "1", computerName: "Mac A", userName: "Sam" },
  recoveryKey: null,
  sheetAnswer: undefined,
};

const SAM: PersonRow = { person: "1", name: "Sam", current: true };
const TEST: PersonRow = { person: "2", name: "Test", waiting: 2 };
const THIRD: PersonRow = { person: "3", mark: "not-set-up" };

const TRIGGER = ".pd-persons-trigger";
const MENU = ".pd-persons";

/** A paired window told these persons. */
async function sidebar(rows: PersonRow[] = [SAM, TEST, THIRD], fixtures: Fixtures = {}) {
  await ready(page, { ...ANSWERS, ...fixtures }, rows);
}

async function ready(page: Page, fixtures: Fixtures, rows: PersonRow[]) {
  await open(page, fixtures);
  await paired(page);
  await told(rows);
  await tell(page, linkEvents()({ is: "startEnded" }));
  await page.until(`!document.querySelector(".pd-window").inert`);
}

async function told(rows: PersonRow[]) {
  await page.emit("persons:changed", rows);
}

const isOpen = () =>
  page.eval<boolean>(`document.querySelector("${MENU}").matches(":popover-open")`);

async function openMenu() {
  await page.click(TRIGGER);
  await page.until(`document.querySelector("${MENU}").matches(":popover-open")`);
}

/** The text of each entry of the open menu, in order: a person's row as its name, mark and count. */
const entries = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll("${MENU} [data-entry]")].map((entry) => [...entry.querySelectorAll(".pd-persons-text bdi, .pd-persons-mark, :scope > .pd-badge")]
      .map((part) => part.textContent).join(" | ") || entry.textContent)`,
  );

const checked = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll('${MENU} [aria-checked="true"] .pd-persons-text bdi')].map((e) => e.textContent)`,
  );

/** The entry of the person with `number`, and its `…`. */
const person = (number: string) => `${MENU} [data-person="${number}"] [data-entry]`;
const more = (number: string) => `${MENU} [data-person="${number}"] .pd-persons-more`;

const triggerName = () =>
  page.eval<string>(`document.querySelector("${TRIGGER}").getAttribute("aria-label")`);
const triggerBadge = () => page.text(`${TRIGGER} .pd-badge`);

const focused = () =>
  page.eval<string>(
    `(() => { const el = document.activeElement; return el.getAttribute("aria-label") ?? el.querySelector(".pd-persons-text bdi")?.textContent ?? el.textContent; })()`,
  );

const dialogTitle = () => page.text("dialog[open] .pd-dialog-title");

async function answer(said: string) {
  await page.eval(
    `void [...document.querySelectorAll("dialog[open] .pd-dialog-actions button")]
      .find((b) => b.textContent === ${literal(said)}).setAttribute("data-test", "answer")`,
  );
  await page.click('[data-test="answer"]');
  await page.until(`document.querySelector("dialog[open]") === null`);
}

test("the row carries the sum of what waits for the others and opens the persons, then Add person and Profile", async () => {
  await sidebar([SAM, TEST, { person: "3", mark: "removed", waiting: 3 }]);
  assert.equal(await triggerBadge(), "5");
  assert.equal(await triggerName(), "Persons and profile, 5 waiting for other persons");
  assert.equal(await isOpen(), false);
  assert.equal(await page.style(".pd-bar", "app-region"), "drag");
  await openMenu();
  assert.equal(
    await page.style(".pd-bar", "app-region"),
    "no-drag",
    "a press there closes the menu",
  );
  assert.deepEqual(await entries(), [
    "Sam",
    "Test | 2",
    "Person 3 | This Mac was removed | 3",
    "Add person…",
    "Profile…",
  ]);
  assert.deepEqual(await checked(), ["Sam"]);
  assert.equal(
    await page.eval(`document.querySelectorAll('${MENU} hr, ${MENU} [role="separator"]').length`),
    0,
  );
  await page.until(`document.activeElement.getAttribute("aria-checked") === "true"`);
  assert.equal(await focused(), "Sam", "the menu opens on the person in use");
});

test("no badge and no number in the row's name while nothing waits for another person", async () => {
  await sidebar([SAM, { person: "2", name: "Test" }]);
  assert.equal(await page.text(`${TRIGGER} .pd-badge`), null);
  assert.equal(await triggerName(), "Persons and profile");
});

test("every mark has its words", async () => {
  await sidebar([
    SAM,
    { person: "2", mark: "not-set-up" },
    { person: "3", mark: "removed" },
    { person: "4", mark: "keys-missing" },
    { person: "5", mark: "fault" },
    { person: "6", mark: "not-removed" },
  ]);
  await openMenu();
  assert.deepEqual((await entries()).slice(1, 6), [
    "Person 2 | Not set up",
    "Person 3 | This Mac was removed",
    "Person 4 | Keys missing",
    "Person 5 | Something went wrong",
    "Person 6 | Not removed",
  ]);
});

test("a very long name is cut, with the number and the … still inside the menu and the screen", async () => {
  const name = "W".repeat(64);
  await sidebar([SAM, { person: "2", name, waiting: 2 }]);
  await openMenu();
  const inside = (part: string, box: string) =>
    page.eval<boolean>(
      `document.querySelector(${literal(part)}).getBoundingClientRect().right
        <= document.querySelector(${literal(box)}).getBoundingClientRect().right`,
    );
  assert.equal(await inside(`${person("2")} > .pd-badge`, MENU), true);
  assert.equal(await inside(more("2"), MENU), true);
  await pairing([{ person: "1", name, current: true }, TEST], { is: "removed" });
  await page.until(`document.querySelector("${TRIGGER}") !== null`);
  assert.equal(await inside(`${TRIGGER} > .pd-badge`, ".pd-gate"), true);
});

test("a press on another person switches to them; one on the person in use only closes the menu", async () => {
  await sidebar();
  await openMenu();
  await page.click(person("1"));
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
  assert.deepEqual(await calls(page, "switchPerson"), []);
  await openMenu();
  await page.click(person("2"));
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
  assert.deepEqual(await calls(page, "switchPerson"), [{ person: "2" }]);
});

test("a person whose removal did not end cannot be switched to, and keeps their Remove", async () => {
  await sidebar([SAM, { person: "2", name: "Test", mark: "not-removed" }], { popMenu: "remove" });
  await openMenu();
  await page.click(person("2"));
  assert.deepEqual(await calls(page, "switchPerson"), []);
  assert.equal(await isOpen(), true);
  await page.click(more("2"));
  await page.until(`document.querySelector("dialog[open]") !== null`);
  await answer("Remove");
  assert.deepEqual(await calls(page, "removePerson"), [{ person: "2" }]);
});

test("Remove from this Mac asks first, saying what goes, and asks for the removal only on Remove", async () => {
  await sidebar(undefined, { popMenu: "remove" });
  await openMenu();
  await page.click(more("2"));
  await page.until(`document.querySelector("dialog[open]") !== null`);
  assert.deepEqual(await calls(page, "popMenu"), [
    { items: [{ is: "item", id: "remove", label: "Remove from this Mac…" }] },
  ]);
  assert.equal(await isOpen(), false);
  assert.equal(await dialogTitle(), "Remove Test from this Mac?");
  assert.deepEqual(
    await page.eval(`[...document.querySelectorAll("dialog[open] p")].map((p) => p.textContent)`),
    [
      "Test's keys and messages on this Mac are deleted, with what was not sent yet.",
      "If this Mac was paired, it stays in Test's list of devices until you remove it from another one, and if Test has no other device, only the recovery key brings them back.",
    ],
  );
  await answer("Cancel");
  assert.deepEqual(await calls(page, "removePerson"), []);
  await openMenu();
  await page.click(more("2"));
  await page.until(`document.querySelector("dialog[open]") !== null`);
  await answer("Remove");
  assert.deepEqual(await calls(page, "removePerson"), [{ person: "2" }]);
  assert.equal(await page.eval(`document.querySelector("dialog[open]")`), null, "no alert");
});

test("the removal of a person whose Mac was removed speaks of no list of devices", async () => {
  await sidebar([SAM, { ...TEST, mark: "removed" }], { popMenu: "remove" });
  await openMenu();
  await page.click(more("2"));
  await page.until(`document.querySelector("dialog[open]") !== null`);
  assert.equal(await page.eval(`document.querySelectorAll("dialog[open] p").length`), 1);
  await answer("Cancel");
});

test("a removal that fails is said", async () => {
  // With no fixture the request rejects, as the main process's does when a step fails.
  const { removePerson: _, ...rest } = ANSWERS;
  await ready(page, { ...rest, popMenu: "remove" }, [SAM, TEST]);
  await openMenu();
  await page.click(more("2"));
  await page.until(`document.querySelector("dialog[open]") !== null`);
  await page.click("dialog[open] .pd-button-prominent");
  await page.until(
    `document.querySelector("dialog[open] .pd-dialog-title")?.textContent === "Person not removed"`,
  );
  assert.equal(await page.text("dialog[open] .pd-dialog-body"), "Pardner could not remove Test.");
  await answer("OK");
});

test("a menu closed with nothing chosen leaves the persons' menu open and asks nothing", async () => {
  await sidebar();
  await openMenu();
  await page.click(more("2"));
  await page.until(`document.querySelector("dialog[open]") === null`);
  assert.equal((await calls(page, "popMenu")).length, 1);
  assert.equal(await isOpen(), true);
});

test("Add person asks for one; an answer of none is said", async () => {
  await sidebar();
  await openMenu();
  await page.click(`${MENU} [data-entry="add"]`);
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
  assert.equal((await calls(page, "addPerson")).length, 1);
  assert.equal(await page.eval(`document.querySelector("dialog[open]")`), null);
  await page.set({ addPerson: false });
  await openMenu();
  await page.click(`${MENU} [data-entry="add"]`);
  await page.until(`document.querySelector("dialog[open]") !== null`);
  assert.equal(await dialogTitle(), "Person not added");
  assert.equal(await page.text("dialog[open] .pd-dialog-body"), "Pardner cannot add a person now.");
  await answer("OK");
});

test("a person who was made and not switched to is not said as not added", async () => {
  const { addPerson: _none, ...rejecting } = ANSWERS;
  await ready(page, rejecting, [SAM, TEST]);
  await openMenu();
  await page.click(`${MENU} [data-entry="add"]`);
  assert.equal((await calls(page, "addPerson")).length, 1);
  assert.equal(await page.eval(`document.querySelector("dialog[open]")`), null);
});

test("an arrow with Command held is the app's, not the menu's", async () => {
  await sidebar();
  await openMenu();
  await page.until(`document.activeElement.getAttribute("aria-checked") === "true"`);
  await page.press("Down", ["meta"]);
  assert.equal(await focused(), "Sam");
});

test("Profile opens the settings on the person's pane", async () => {
  await sidebar();
  await openMenu();
  await page.click(`${MENU} [data-entry="profile"]`);
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
  assert.deepEqual(await calls(page, "openWindow"), [
    { content: { kind: "settings", pane: "Profile" } },
  ]);
});

test("an app with one person offers no Remove", async () => {
  await sidebar([SAM]);
  await openMenu();
  assert.deepEqual(await entries(), ["Sam", "Add person…", "Profile…"]);
  assert.equal(await page.eval(`document.querySelectorAll("${MENU} .pd-persons-more").length`), 0);
  await told([SAM, TEST]);
  await page.until(`document.querySelectorAll("${MENU} .pd-persons-more").length === 2`);
});

test("the menu works with the keys: arrows, Home and End, the row's own menu, Escape and Tab", async () => {
  await sidebar();
  await page.eval(`void document.querySelector("${TRIGGER}").focus()`);
  await enter();
  await page.until(`document.querySelector("${MENU}").matches(":popover-open")`);
  await page.until(`document.activeElement.getAttribute("aria-checked") === "true"`);
  await page.press("Down");
  assert.equal(await focused(), "Test");
  await page.press("End");
  assert.equal(await focused(), "Profile…");
  await page.press("Down");
  assert.equal(await focused(), "Sam");
  await page.press("Up");
  assert.equal(await focused(), "Profile…");
  await page.press("Home");
  assert.equal(await focused(), "Sam");
  await page.press("Down");
  await page.press("Right");
  const [asked] = (await calls(page, "popMenu")) as { at?: { x: number; y: number } }[];
  assert.ok(asked?.at && asked.at.y > 0, "the row's menu opens by its row");
  await page.press("Escape");
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
  await page.until(`document.activeElement.matches("${TRIGGER}")`);
  await enter();
  await page.until(`document.querySelector("${MENU}").matches(":popover-open")`);
  await page.until(`document.activeElement.getAttribute("aria-checked") === "true"`);
  await page.press("Tab");
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
});

// A Return as the system makes it: the character is what activates a button.
const enter = () =>
  page.keys((["keyDown", "char", "keyUp"] as const).map((type) => ({ type, keyCode: "\r" })));

const PHASES: Phase[] = [
  { is: "unpaired" },
  { is: "setting-up" },
  { is: "enrolling", asksSecret: false },
  { is: "removed" },
  { is: "keys-missing" },
  { is: "fault", kind: "failed", advice: "Quit Pardner and open it again." },
  { is: "link-faulted", advice: "Quit Pardner and open it again." },
  { is: "recovering", step: { is: "reading" } },
];

async function pairing(rows: PersonRow[], phase: Phase) {
  await open(page, ANSWERS);
  await page.emit("link:phase", phase);
  await page.until(`document.querySelector(".pd-gate")?.dataset.phase === "${phase.is}"`);
  await told(rows);
}

/** Whether a press at the row's middle reaches it. */
const reachable = () =>
  page.eval<boolean>(
    `(() => { const el = document.querySelector("${TRIGGER}"); const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })()`,
  );

for (const phase of PHASES) {
  test(`a screen of the ${phase.is} phase has the way to another person, with the persons only`, async () => {
    await pairing(
      [
        { person: "1", name: "Sam", waiting: 4 },
        { person: "2", current: true },
      ],
      phase,
    );
    await page.until(`document.querySelector("${TRIGGER}") !== null`);
    assert.equal(await page.text(`${TRIGGER} > bdi`), "Person 2");
    assert.equal(await triggerName(), "Persons, 4 waiting for other persons");
    assert.equal(await reachable(), true);
    assert.equal(await page.style(".pd-gate", "app-region"), "drag");
    await openMenu();
    assert.equal(await page.style(".pd-gate", "app-region"), "no-drag");
    assert.deepEqual(await entries(), ["Sam | 4", "Person 2"]);
    assert.equal(
      await page.eval(`document.querySelectorAll("${MENU} .pd-persons-more").length`),
      0,
    );
    await page.click(person("1"));
    assert.deepEqual(await calls(page, "switchPerson"), [{ person: "1" }]);
  });
}

test("Escape on the menu closes it alone: a recovery key being typed stays", async () => {
  await open(page, { ...ANSWERS, keyAnswer: undefined });
  await page.emit("link:phase", { is: "recovering", step: { is: "type-key" } });
  await told([SAM, TEST]);
  await page.until(`document.querySelector("${TRIGGER}") !== null`);
  await openMenu();
  await page.until(`document.activeElement.getAttribute("aria-checked") === "true"`);
  await page.press("Escape");
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
  assert.deepEqual(await calls(page, "keyAnswer"), []);
  // With the menu closed, Escape is the screen's again.
  await page.press("Escape");
  assert.deepEqual(await calls(page, "keyAnswer"), [{}]);
});

test("a press outside the menu leaves the focus where a recovery key is typed", async () => {
  await open(page, { ...ANSWERS, keyAnswer: undefined });
  await page.emit("link:phase", { is: "recovering", step: { is: "type-key" } });
  await told([SAM, TEST]);
  await page.until(`document.querySelector("${TRIGGER}") !== null`);
  const inField = `document.activeElement.closest(".pd-typed-key") !== null`;
  await page.until(inField);
  await openMenu();
  await page.until(`document.activeElement.getAttribute("aria-checked") === "true"`);
  await page.click(".pd-gate h1");
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
  await page.until(inField);
});

test("Return still presses a screen's one button after the menu is closed by a press outside", async () => {
  await open(page, { ...ANSWERS, recoveryDone: undefined });
  await page.emit("link:phase", { is: "recovering", step: { is: "done", destroyable: [] } });
  await told([SAM, TEST]);
  await page.until(`document.querySelector("${TRIGGER}") !== null`);
  await openMenu();
  await page.until(`document.activeElement.getAttribute("aria-checked") === "true"`);
  await page.click(".pd-gate h1");
  await page.until(`!document.querySelector("${MENU}").matches(":popover-open")`);
  await page.until(`document.activeElement === document.body`);
  await enter();
  assert.equal((await calls(page, "recoveryDone")).length, 1);
});

test("a pairing screen with no other person to go to has no row", async () => {
  await pairing([{ person: "1", current: true }], { is: "unpaired" });
  assert.equal(await page.eval(`document.querySelector("${TRIGGER}")`), null);
  await told([
    { person: "1", current: true },
    { person: "2", mark: "not-removed" },
  ]);
  assert.equal(await page.eval(`document.querySelector("${TRIGGER}")`), null);
  await told([{ person: "1", current: true }, TEST]);
  await page.until(`document.querySelector("${TRIGGER}") !== null`);
});

test("while the recovery key is on screen to be written down, the row is out of reach", async () => {
  await open(page, { ...ANSWERS, recoveryKey: new Uint8Array(32).fill(7) });
  await page.emit("link:phase", {
    is: "sheet",
    context: "Person: 1\nRelay: relay.example:7443",
  });
  await told([SAM, TEST]);
  await page.until(`document.querySelector("dialog[open]") !== null`);
  await page.until(`document.querySelector("${TRIGGER}") !== null`);
  assert.equal(await reachable(), false);
});
