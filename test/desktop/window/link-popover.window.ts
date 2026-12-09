/**
 * The composer's link popover in a real window under the app's content policy (U6; Swift's `LinkPopover`): the focus on its field as it
 * opens, the address it starts with, Add link off while what is typed is no web address (and Enter doing nothing then), Enter and the
 * button applying what was typed, Remove link where the card gives it, Escape closing, the pointing hand on a button that works and the
 * arrow on one that does not, and no message of the page's own to a refusal (Swift shows none). Nothing here waits for a time: each wait
 * is on a condition.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { enter } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { testPages } from "./pages.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.load("link-popover.html", {});
});
after(() => page.close());

const mount = (config: { initial?: string; remove?: boolean } = {}) =>
  page.eval(`mount(${literal(config)}); true`);
const calls = () => page.eval<string[]>("globalThis.calls");
const typed = () => page.eval<string>("document.querySelector('.pd-link-address').value");
const add = () => page.eval<boolean>("document.querySelector('[type=submit]').disabled");
/** Waits until the page has told its card `expected`, in order: a key reaches the page on a later turn. */
const told = (expected: string[]) =>
  page.until(`JSON.stringify(globalThis.calls) === ${literal(JSON.stringify(expected))}`);

test("it opens with the focus on the address field, which is empty and has its words", async () => {
  await mount();
  assert.equal(
    await page.eval("document.activeElement === document.querySelector('.pd-link-address')"),
    true,
  );
  assert.equal(await typed(), "");
  assert.equal(
    await page.eval("document.querySelector('.pd-link-address').getAttribute('aria-label')"),
    "Link address",
  );
  assert.equal(await page.text("[type=submit]"), "Add link");
  assert.deepEqual(await page.eval("globalThis.__problems"), []);
});

test("an address it was given is shown selected, so that typing replaces it", async () => {
  await mount({ initial: "example.com/a" });
  assert.equal(await typed(), "example.com/a");
  assert.equal(await add(), false);
  await page.type("b.org");
  assert.equal(await typed(), "b.org");
});

test("Add link is off, with the arrow, until what is typed is a web address; no refusal text is drawn", async () => {
  await mount();
  assert.equal(await add(), true);
  assert.equal(await page.style("[type=submit]", "cursor"), "default");
  for (const refused of ["not a link", "ftp://example.com", "javascript:alert(1)", "https://"]) {
    await page.eval("document.querySelector('.pd-link-address').select(); true");
    await page.type(refused);
    assert.equal(await typed(), refused);
    assert.equal(await add(), true, refused);
    assert.equal(
      await page.eval("document.querySelector('.pd-link-address').getAttribute('aria-invalid')"),
      "true",
    );
  }
  assert.equal(await page.eval("document.querySelectorAll('.pd-link-popover p').length"), 0);
  await page.eval("document.querySelector('.pd-link-address').select(); true");
  await page.type("example.com");
  assert.equal(await add(), false);
  assert.equal(await page.style("[type=submit]", "cursor"), "pointer");
  assert.equal(await page.style(".pd-link-address", "cursor"), "text");
});

test("Enter on a refused address does nothing, and on an empty one too", async () => {
  await mount();
  await enter(page);
  await page.type("nothing here");
  await enter(page);
  // The page answers on a later turn: a click on the field's own button is a round trip that comes after the Enters.
  await page.eval("new Promise((r) => requestAnimationFrame(() => r(true)))");
  assert.deepEqual(await calls(), []);
});

test("Enter applies the address as typed, then closes", async () => {
  await mount();
  await page.type(" example.com/a ");
  await enter(page);
  await told(["apply: example.com/a ", "close"]);
});

test("the Add link button applies it and closes", async () => {
  await mount();
  await page.type("http://example.com/x");
  await page.click("[type=submit]");
  await told(["apply:http://example.com/x", "close"]);
});

test("Remove link is there only when the card gives it, and removes then closes", async () => {
  await mount();
  assert.equal(await page.eval("document.querySelectorAll('button').length"), 1);
  await mount({ remove: true });
  assert.deepEqual(
    await page.eval("[...document.querySelectorAll('button')].map((b) => b.textContent)"),
    ["Remove link", "Add link"],
  );
  assert.equal(await page.style("button", "cursor"), "pointer");
  await page.click("button");
  await told(["remove", "close"]);
});

test("Escape closes without applying anything, with the field empty or full", async () => {
  await mount();
  await page.press("Escape");
  await told(["close"]);
  await mount();
  await page.type("example.com");
  await page.press("Escape");
  await told(["close"]);
});

test("Escape and Enter are the popover's own: neither goes on to a listener of the page around it", async () => {
  await page.eval(
    `globalThis.outside = []; for (const target of [document, document.body]) target.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === "Escape") globalThis.outside.push(e.key); }); true`,
  );
  await mount();
  await page.type("example.com");
  await enter(page);
  await told(["apply:example.com", "close"]);
  await mount();
  await page.press("Escape");
  await told(["close"]);
  assert.deepEqual(await page.eval<string[]>("globalThis.outside"), []);
});

test("an Escape of an input method's composition is the method's own and does not close", async () => {
  await mount();
  await page.eval(
    `document.querySelector('.pd-link-address').dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
    new Promise((r) => requestAnimationFrame(() => r(true)))`,
  );
  assert.deepEqual(await calls(), []);
});
