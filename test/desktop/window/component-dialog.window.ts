/**
 * The modal dialog (B4a): what it exposes, where the focus goes and stays, Escape, Enter and the
 * default action, the opener getting the focus back, the destructive tone, and a dialog that opens a
 * second time.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  attribute,
  computed,
  enter,
  focused,
  logged,
  matches,
  openGallery,
  showGallery,
  tab,
  tabTo,
} from "./components.ts";
import type { Page } from "./page-driver.ts";
import { literal } from "./page-driver.ts";

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

const dialogs = () =>
  page.eval<boolean[]>("[...document.querySelectorAll('dialog')].map((d) => d.open)");
const inside = () => page.eval<boolean>("document.activeElement.closest('dialog[open]') !== null");
const confirm = (alert = false) =>
  `${alert ? "dialog[role=alertdialog]" : "dialog[role=dialog]"} .pd-button-prominent`;
const log = (expected: string) =>
  page.until(`document.getElementById('log').textContent === ${literal(expected)}`);

async function openForm() {
  await page.click("#dlg-open");
  await page.until("document.querySelector('dialog[role=dialog]').open");
}
async function openAlert() {
  await page.click("#alert-open");
  await page.until("document.querySelector('dialog[role=alertdialog]').open");
}

test("closed, a dialog is not drawn and holds no content", async () => {
  await showGallery(page);
  assert.deepEqual(await dialogs(), [false, false, false, false]);
  assert.equal(await page.style("dialog[role=dialog]", "display"), "none");
  assert.equal(await page.eval("document.querySelectorAll('dialog *').length"), 0);
});

test("open, it is a modal dialog named by its title and described by its message, with Cancel and a default action", async () => {
  await showGallery(page);
  await openForm();
  assert.ok(await matches(page, "dialog[role=dialog]", ":modal"));
  assert.equal(await attribute(page, "dialog[role=dialog]", "aria-modal"), "true");
  const named = await page.eval(
    `(() => { const d = document.querySelector("dialog[role=dialog]"); return [document.getElementById(d.getAttribute("aria-labelledby")).textContent,
      document.getElementById(d.getAttribute("aria-describedby")).contains(document.getElementById("dlg-field"))]; })()`,
  );
  assert.deepEqual(named, ["Channel name", true]);
  assert.equal(await page.eval("document.querySelector('dialog[role=dialog] h2').tagName"), "H2");
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('dialog[role=dialog] .pd-dialog-actions button')].map((b) => b.textContent)",
    ),
    ["Cancel", "Save"],
  );
  assert.equal(await page.style("dialog[role=dialog]", "width"), "420px");
});

test("a long message scrolls in the dialog's body, by the shared sheet's `.scroll`", async () => {
  await showGallery(page);
  await openForm();
  assert.equal(await page.style("dialog[role=dialog] .pd-dialog-body", "overflow-y"), "auto");
});

test("a question that must be answered is an alert dialog, and its focus starts on Cancel", async () => {
  await showGallery(page);
  await openAlert();
  assert.equal(await attribute(page, "dialog[role=alertdialog]", "role"), "alertdialog");
  assert.equal(await attribute(page, "dialog[role=alertdialog]", "aria-modal"), "true");
  assert.equal(await page.eval("document.activeElement.textContent"), "Cancel");
});

test("the focus starts on a form's first control", async () => {
  await showGallery(page);
  await openForm();
  assert.equal(await focused(page), "dlg-field");
  await page.press("Escape");
});

test("the focus stays inside: Tab goes round the dialog's controls and never reaches the page behind", async () => {
  await showGallery(page);
  await openForm();
  const seen = new Set<string>();
  for (let n = 0; n < 8; n++) {
    await tab(page);
    assert.ok(await inside(), `press ${n + 1} left the dialog`);
    seen.add(await page.eval("document.activeElement.id || document.activeElement.textContent"));
  }
  assert.ok(seen.has("dlg-field") && seen.has("dlg-help") && seen.has("Cancel"), [...seen].join());
});

test("the page behind is inert: a click on it reaches nothing", async () => {
  await showGallery(page);
  await openForm();
  await page.click("#b-plain");
  await page.click("#alert-open");
  assert.equal(await logged(page), "");
  assert.deepEqual(await dialogs(), [true, false, false, false]);
  assert.ok(
    await page.eval(
      "document.querySelector('#b-plain').closest('[inert]') !== null || !document.querySelector('dialog[role=dialog]').contains(document.querySelector('#b-plain'))",
    ),
  );
});

test("Escape cancels: the owner is told, the dialog closes, and the opener has the focus again", async () => {
  await showGallery(page);
  await openForm();
  await page.press("Escape");
  await log("cancel:form");
  await page.until("!document.querySelector('dialog[role=dialog]').open");
  assert.equal(await focused(page), "dlg-open");
});

test("Enter in the field runs the default action once there is something to save, and not before", async () => {
  await showGallery(page);
  await openForm();
  await enter(page);
  assert.equal(await logged(page), "", "an empty name is not saved");
  assert.ok((await dialogs())[0]);
  assert.equal(
    await page.eval("document.querySelector('dialog[role=dialog] .pd-button-prominent').disabled"),
    true,
  );
  await page.type("ab");
  await page.until("!document.querySelector('dialog[role=dialog] .pd-button-prominent').disabled");
  await enter(page);
  await log("save:ab");
  await page.until("!document.querySelector('dialog[role=dialog]').open");
  assert.equal(await focused(page), "dlg-open");
});

test("Enter on a button is that button's: Cancel cancels, the default action confirms, once each", async () => {
  await showGallery(page);
  await openAlert();
  await enter(page); // the focus is on Cancel
  await log("cancel:alert");
  await openAlert();
  await tabTo(page, confirm(true));
  await enter(page);
  await log("cancel:alert,delete");
  assert.equal(await focused(page), "alert-open");
});

test("a held Enter or Space never clicks a button inside: the repeats of a key are ignored, a text field keeps them", async () => {
  await showGallery(page);
  await openAlert();
  const key = (keyCode: string, repeat: boolean) =>
    (["keyDown", "char", "keyUp"] as const).map((type) => ({
      type,
      keyCode,
      modifiers: repeat && type !== "keyUp" ? ["isAutoRepeat"] : [],
    }));
  // The focus is on Cancel: a repeat of Enter or Space is not its click.
  await page.keys(key("\r", true));
  await page.keys(key(" ", true));
  await tabTo(page, confirm(true));
  await page.keys(key("\r", true));
  await page.keys(key(" ", true));
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(await logged(page), "", "no repeat answered the question");
  assert.ok(
    await page.eval("document.querySelector('dialog[role=alertdialog]').open"),
    "the question is still open",
  );
  // The first press of the same key is the button's.
  await page.keys(key("\r", false));
  await log("delete");
  // A held key in a text field is typing: its repeats are not taken from it.
  await openForm();
  await page.eval("document.getElementById('dlg-field').value = ''");
  await page.keys(key("a", true));
  await page.keys(key(" ", true));
  assert.equal(await page.eval("document.getElementById('dlg-field').value"), "a ");
});

test("a close the platform makes, with no Escape the page saw, is told to the owner once, and the owner decides", async () => {
  await showGallery(page);
  await openForm();
  await page.eval("document.querySelector('dialog[role=dialog]').close()");
  await log("cancel:form");
  await page.until("!document.querySelector('dialog[role=dialog]').open");
  assert.equal(await focused(page), "dlg-open");
  // The owner's own close (Cancel, here) is not told back: it comes after the owner turned `open` off.
  await openForm();
  await page.eval(
    "document.querySelector('dialog[role=dialog]').addEventListener('close', () => { globalThis.__closed = true; })",
  );
  await page.click("dialog[role=dialog] .pd-dialog-actions button");
  await page.until("globalThis.__closed === true");
  assert.equal(await logged(page), "cancel:form,cancel:form");
});

const openGone = async () => {
  await page.click("#gone-open");
  await page.until("document.getElementById('gone-link').closest('dialog').open");
};
const GONE_CONFIRM = "dialog:has(#gone-link) .pd-button-prominent";

test("Enter confirms only from a text field or the dialog itself: a link, a select, a checkbox or a focusable element keep it", async () => {
  await showGallery(page);
  await openGone();
  await page.eval(
    "document.addEventListener('keydown', (e) => { if (e.key === 'Enter') globalThis.__enters = (globalThis.__enters ?? 0) + 1; })",
  );
  let seen = 0;
  for (const id of ["gone-link", "gone-select", "gone-check", "gone-tab"]) {
    await page.eval(`document.getElementById(${literal(id)}).focus()`);
    await page.press("Enter");
    // The document's listener runs after the dialog's handler: once it has counted, the handler has run.
    await page.until(`globalThis.__enters === ${++seen}`);
    assert.equal(await logged(page), "", `${id}: Enter confirmed`);
    assert.ok(await page.eval("document.getElementById('gone-link').closest('dialog').open"), id);
  }
  // The dialog itself takes it: the focus is on nothing inside.
  await page.eval("document.querySelector('dialog:has(#gone-link)').focus()");
  await page.press("Enter");
  await log("gone");
});

test("a question that deletes takes no Enter on the dialog itself: a click on its words and Return answer nothing", async () => {
  await showGallery(page);
  await openAlert();
  await page.eval(
    "document.addEventListener('keydown', (e) => { if (e.key === 'Enter') globalThis.__enters = (globalThis.__enters ?? 0) + 1; })",
  );
  await page.click("dialog[role=alertdialog] h2");
  await page.until("document.activeElement.tagName === 'DIALOG'");
  await enter(page);
  await page.until("globalThis.__enters === 1");
  assert.equal(await logged(page), "");
  assert.ok(await page.eval("document.querySelector('dialog[role=alertdialog]').open"));
});

test("a dialog unmounted while it is open is closed: the page is live again and the opener has the focus", async () => {
  await showGallery(page);
  await openGone();
  await page.click(GONE_CONFIRM);
  await log("gone");
  await page.until("document.getElementById('gone-link') === null");
  assert.equal(await page.eval("document.querySelector(':modal')"), null);
  assert.equal(await focused(page), "gone-open");
  await page.click("#b-plain");
  await page.until("document.getElementById('log').textContent === 'gone,b-plain'");
});

test("the buttons are real clicks: Cancel and the default action answer, and a repeat open starts afresh", async () => {
  await showGallery(page);
  for (const round of [1, 2]) {
    await openAlert();
    assert.equal(await page.eval("document.activeElement.textContent"), "Cancel", `round ${round}`);
    await page.click(confirm(true));
    await page.until("!document.querySelector('dialog[role=alertdialog]').open");
    assert.equal(await focused(page), "alert-open");
  }
  assert.equal(await logged(page), "delete,delete");
  await openForm();
  await page.click("dialog[role=dialog] .pd-dialog-actions button");
  await page.until("!document.querySelector('dialog[role=dialog]').open");
  assert.equal(await logged(page), "delete,delete,cancel:form");
});

test("a dialog's tooltip takes the first Escape, and the dialog the second", async () => {
  await showGallery(page);
  await openForm();
  await tabTo(page, "#dlg-help");
  await page.until("!document.querySelector('#dlg-help + [role=tooltip]').hidden");
  await page.press("Escape");
  await page.until("document.querySelector('#dlg-help + [role=tooltip]').hidden");
  assert.ok((await dialogs())[0], "the dialog is still open");
  assert.equal(await logged(page), "");
  await page.press("Escape");
  await log("cancel:form");
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the sheet is on the page's ground over the viewer scrim, and the destructive action is in the deletion colour`, async () => {
    await showGallery(page, theme);
    await openForm();
    assert.equal(
      await page.style("dialog[role=dialog]", "background-color"),
      await computed(page, "background-color", "var(--color-bg)"),
    );
    assert.equal(
      await page.eval(
        "getComputedStyle(document.querySelector('dialog[role=dialog]'), '::backdrop').backgroundColor",
      ),
      await computed(page, "background-color", "var(--color-viewer-scrim)"),
    );
    assert.equal(await page.style("dialog[role=dialog] h2", "font-weight"), "700");
    assert.equal(
      await page.style(confirm(), "background-color"),
      await computed(page, "background-color", "var(--color-brand)"),
    );
    await page.press("Escape");
    await page.until("!document.querySelector('dialog[role=dialog]').open");
    await openAlert();
    assert.equal(
      await page.style(confirm(true), "background-color"),
      await computed(page, "background-color", "var(--color-del-text)"),
    );
    assert.equal(
      await page.style(confirm(true), "color"),
      await computed(page, "color", "var(--color-bg)"),
    );
  });
}

test("the theme changes while a dialog is open: the sheet follows, nothing is rendered again", async () => {
  await showGallery(page);
  await openForm();
  const light = await page.style("dialog[role=dialog]", "background-color");
  await page.eval("document.documentElement.dataset.theme = 'dark'");
  assert.notEqual(await page.style("dialog[role=dialog]", "background-color"), light);
  assert.ok((await dialogs())[0]);
});
