/**
 * The page's own menu (B4a): opened by a click and by the arrow keys, moved with the arrows, Home and
 * End, chosen with Enter, Space or a click, closed by Escape (with the focus back on its button), a
 * click outside and Tab, with a disabled and a destructive entry.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  attribute,
  computed,
  enter,
  focused,
  hover,
  logged,
  matches,
  openGallery,
  showGallery,
  tabTo,
} from "./components.ts";
import type { Page } from "./page-driver.ts";
import { literal } from "./page-driver.ts";

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

const MENU = "#menu-main + [role=menu]";
const ITEM = (n: number) => `${MENU} [role=menuitem]:nth-child(${n})`;
const isOpen = () => page.eval<boolean>(`document.querySelector("${MENU}") !== null`);
const open = async () => {
  await page.click("#menu-main");
  await page.until(`document.querySelector("${MENU}") !== null`);
};
const onItem = (n: number) =>
  page.until(`document.activeElement === document.querySelector(${literal(ITEM(n))})`);
const gone = () => page.until(`document.querySelector("${MENU}") === null`);

test("at rest only the button shows: it names the menu and says it opens one", async () => {
  await showGallery(page);
  assert.equal(await attribute(page, "#menu-main", "aria-label"), "More actions");
  assert.equal(await attribute(page, "#menu-main", "aria-haspopup"), "menu");
  assert.equal(await attribute(page, "#menu-main", "aria-expanded"), "false");
  assert.equal(await attribute(page, "#menu-main", "aria-controls"), null);
  assert.ok(!(await isOpen()));
});

test("a menu with no entry draws nothing", async () => {
  await showGallery(page);
  assert.equal(await page.eval("document.getElementById('menu-empty')"), null);
});

test("a click opens it: a menu of buttons with the role of an entry, the first one focused", async () => {
  await showGallery(page);
  await open();
  assert.equal(await attribute(page, "#menu-main", "aria-expanded"), "true");
  assert.equal(await attribute(page, MENU, "aria-label"), "More actions");
  assert.equal(
    await attribute(page, "#menu-main", "aria-controls"),
    await attribute(page, MENU, "id"),
  );
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll("${MENU} [role=menuitem]")].map((e) => [e.tagName, e.textContent])`,
    ),
    [
      ["BUTTON", "Rename"],
      ["BUTTON", "Archive"],
      ["BUTTON", "Delete"],
    ],
  );
  await onItem(1);
  assert.equal(
    await page.style(ITEM(1), "background-color"),
    await computed(page, "background-color", "var(--color-select)"),
  );
  assert.equal(await page.style(ITEM(2), "background-color"), "rgba(0, 0, 0, 0)");
  await page.click("#menu-main");
  await gone();
  assert.equal(await attribute(page, "#menu-main", "aria-expanded"), "false");
});

test("the arrow keys open it from the button, move with wrapping, and Home and End jump", async () => {
  await showGallery(page);
  await tabTo(page, "#menu-main");
  await page.press("Down");
  await onItem(1);
  assert.ok(await matches(page, ITEM(1), ":focus-visible"));
  await page.press("Down");
  await onItem(2);
  await page.press("Down");
  await onItem(3);
  await page.press("Down");
  await onItem(1);
  await page.press("Up");
  await onItem(3);
  await page.press("Home");
  await onItem(1);
  await page.press("End");
  await onItem(3);
});

test("ArrowUp on the button opens the menu on its last entry, and a click after it on the first", async () => {
  await showGallery(page);
  await tabTo(page, "#menu-main");
  await page.press("Up");
  await onItem(3);
  await page.press("Up");
  await onItem(2);
  await page.press("Escape");
  await gone();
  assert.equal(await focused(page), "menu-main");
  await open();
  await onItem(1);
});

test("Enter chooses the focused entry, closes the menu and gives the focus back to the button", async () => {
  await showGallery(page);
  await tabTo(page, "#menu-main");
  await page.press("Down");
  await onItem(1);
  await enter(page);
  await page.until("document.getElementById('log').textContent === 'rename'");
  await gone();
  assert.equal(await focused(page), "menu-main");
});

test("Space chooses as well, and a click on an entry chooses it", async () => {
  await showGallery(page);
  await open();
  await page.press("End");
  await onItem(3);
  await page.press(" ");
  await page.until("document.getElementById('log').textContent === 'delete'");
  await gone();
  await open();
  await page.click(ITEM(1));
  await page.until("document.getElementById('log').textContent === 'delete,rename'");
  await gone();
});

test("a disabled entry is reached by the keys, dimmed, and chooses nothing, the menu staying open", async () => {
  await showGallery(page);
  await open();
  await page.press("Down");
  await onItem(2);
  assert.equal(await attribute(page, ITEM(2), "aria-disabled"), "true");
  assert.equal(await page.style(ITEM(2), "opacity"), "0.4");
  await enter(page);
  await page.click(ITEM(2));
  assert.equal(await logged(page), "");
  assert.ok(await isOpen());
});

test("a destructive entry takes the deletion colour, in both themes", async () => {
  for (const theme of ["light", "dark"] as const) {
    await showGallery(page, theme);
    await open();
    assert.equal(
      await page.style(ITEM(3), "color"),
      await computed(page, "color", "var(--color-del-text)"),
    );
    assert.equal(
      await page.style(ITEM(1), "color"),
      await computed(page, "color", "var(--color-text)"),
    );
    assert.equal(
      await page.style(MENU, "background-color"),
      await computed(page, "background-color", "var(--color-surface)"),
    );
    assert.equal(
      await page.style(MENU, "border-top-color"),
      await computed(page, "color", "var(--color-line)"),
    );
  }
});

test("the entry under the pointer takes the focus and the highlight", async () => {
  await showGallery(page);
  await open();
  await onItem(1);
  await hover(page, ITEM(2)); // the disabled entry: the click that puts the pointer there chooses nothing
  await onItem(2);
  assert.equal(
    await page.style(ITEM(2), "background-color"),
    await computed(page, "background-color", "var(--color-select)"),
  );
  assert.equal(await page.style(ITEM(1), "background-color"), "rgba(0, 0, 0, 0)");
});

test("Escape closes it, returns the focus to the button, and reaches nothing around the menu", async () => {
  await showGallery(page);
  await page.eval(
    `(() => { document.addEventListener("keydown", (event) => { if (event.key === "Escape") globalThis.__escapes = (globalThis.__escapes ?? 0) + 1; }); })()`,
  );
  await open();
  await page.press("Escape");
  await gone();
  assert.equal(await focused(page), "menu-main");
  assert.equal(await page.eval("globalThis.__escapes ?? 0"), 0);
  await page.press("Escape");
  await page.until("globalThis.__escapes === 1");
});

test("a click outside closes it and leaves the focus where the click put it", async () => {
  await showGallery(page);
  await open();
  await page.click("#after-menu");
  await gone();
  await page.until("document.getElementById('log').textContent === 'after-menu'");
  assert.equal(await focused(page), "after-menu");
});

test("Tab closes it and goes on from the button", async () => {
  await showGallery(page);
  await open();
  await page.press("Tab");
  await gone();
  await page.until("document.activeElement.id === 'after-menu'");
});

test("an open menu follows the theme without a new render", async () => {
  await showGallery(page);
  await open();
  const light = await page.style(MENU, "background-color");
  await page.eval("document.documentElement.dataset.theme = 'dark'");
  assert.notEqual(await page.style(MENU, "background-color"), light);
  assert.ok(await isOpen());
});
