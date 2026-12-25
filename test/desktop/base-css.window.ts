/**
 * #698: what `shared/base.css` gives an element of its own, as the engine computes it. Every shared rule has specificity
 * 0, so that any class rule beats it wherever the bundle puts the two sheets.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { computed, openGallery, showGallery, tab } from "./window/components.ts";
import type { Page } from "./window/page-driver.ts";

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

/** A clean gallery with `markup` in a box of its own, before everything else on the page. */
async function show(markup: [tag: string, attributes: Record<string, string>][]): Promise<void> {
  await showGallery(page);
  await page.eval(
    `(() => { const box = document.createElement("div"); box.id = "shared";
      for (const [tag, attributes] of ${JSON.stringify(markup)}) {
        const el = document.createElement(tag);
        for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
        box.append(el);
      }
      document.body.prepend(box); return true; })()`,
  );
}

const styles = (selector: string, properties: string[]) =>
  Promise.all(properties.map((property) => page.style(selector, property)));

/** The keyboard's focus on `#id`, from the control before it, so that it matches `:focus-visible`. */
async function focusByKey(id: string): Promise<void> {
  await page.eval(`document.getElementById("before").focus(); true`);
  await tab(page);
  await page.until(`document.activeElement?.id === ${JSON.stringify(id)}`);
}

const BEFORE: [string, Record<string, string>] = ["button", { id: "before" }];

test("a bare button has no padding, border or ground", async () => {
  await show([["button", { id: "bare" }]]);
  assert.deepEqual(
    await styles("#bare", ["padding", "border-top-width", "border-top-style", "background-color"]),
    ["0px", "0px", "none", "rgba(0, 0, 0, 0)"],
  );
});

test("a control with no ring of its own shows the app's under the keyboard, in the brand colour or its holder's", async () => {
  await show([BEFORE, ["button", { id: "plain" }]]);
  await focusByKey("plain");
  const ring = ["outline-style", "outline-width", "outline-offset", "outline-color"];
  assert.deepEqual(await styles("#plain", ring), [
    "solid",
    "2px",
    "0px",
    await computed(page, "outline-color", "var(--color-brand)"),
  ]);
  await page.eval(
    `document.getElementById("shared").style.setProperty("--focus-ring", "var(--color-side-brand)"); true`,
  );
  assert.equal(
    await page.style("#plain", "outline-color"),
    await computed(page, "outline-color", "var(--color-side-brand)"),
  );
});

test(".pd-input is the one field: its frame, its 18px lines on an input and a textarea, and no ring", async () => {
  await show([
    BEFORE,
    ["input", { id: "one", class: "pd-input", type: "text" }],
    ["textarea", { id: "many", class: "pd-input" }],
  ]);
  const frame = [
    "padding",
    "border-top-width",
    "border-top-style",
    "border-top-color",
    "border-radius",
    "background-color",
    "line-height",
    "min-width",
  ];
  const expected = [
    await computed(page, "padding", "7px calc(var(--space-gap) * 1.25)"),
    "1px",
    "solid",
    await computed(page, "color", "var(--color-line)"),
    await computed(page, "border-radius", "var(--radius-control)"),
    await computed(page, "background-color", "var(--color-surface)"),
    "18px",
    "0px",
  ];
  assert.deepEqual(await styles("#one", frame), expected);
  assert.deepEqual(await styles("#many", frame), expected);
  await focusByKey("one");
  assert.equal(await page.style("#one", "outline-style"), "none");
});

test(".pd-one-line cuts what is longer than its box", async () => {
  await show([["div", { id: "cut", class: "pd-one-line" }]]);
  assert.deepEqual(await styles("#cut", ["overflow", "text-overflow", "white-space"]), [
    "hidden",
    "ellipsis",
    "nowrap",
  ]);
});

test("a popover, a menu and .pd-surface draw one frame; what floats has the shadow too", async () => {
  await show([
    ["div", { id: "popover", popover: "manual" }],
    ["div", { id: "menu", class: "pd-menu" }],
    ["div", { id: "surface", class: "pd-surface" }],
  ]);
  const frame = [
    "border-top-width",
    "border-top-style",
    "border-top-color",
    "border-radius",
    "background-color",
  ];
  const expected = [
    "1px",
    "solid",
    await computed(page, "color", "var(--color-line)"),
    await computed(page, "border-radius", "var(--radius-container)"),
    await computed(page, "background-color", "var(--color-surface)"),
  ];
  for (const id of ["#popover", "#menu", "#surface"])
    assert.deepEqual(await styles(id, frame), expected, id);
  const shadow = await computed(page, "box-shadow", "0 6px 20px var(--color-composer-shadow)");
  assert.equal(await page.style("#popover", "box-shadow"), shadow);
  assert.equal(await page.style("#menu", "box-shadow"), shadow);
  assert.equal(await page.style("#surface", "box-shadow"), "none");
});

test("each shared rule loses to a rule of one class, written before base.css or after it", async () => {
  const own: [property: string, value: string, read: string, expected: string][] = [
    ["padding", "3px", "padding", "3px"],
    ["border", "4px dashed rgb(1, 2, 3)", "border-top-width", "4px"],
    ["background", "rgb(4, 5, 6)", "background-color", "rgb(4, 5, 6)"],
    ["overflow", "visible", "overflow", "visible"],
    ["text-overflow", "clip", "text-overflow", "clip"],
    ["white-space", "normal", "white-space", "normal"],
    ["border-radius", "1px", "border-radius", "1px"],
    ["box-shadow", "none", "box-shadow", "none"],
    ["outline", "3px dotted rgb(7, 8, 9)", "outline-width", "3px"],
    ["line-height", "31px", "line-height", "31px"],
    ["min-width", "5px", "min-width", "5px"],
  ];
  const rule = `.own { ${own.map(([property, value]) => `${property}: ${value}`).join("; ")} }`;
  for (const place of ["before", "after"]) {
    await show([
      BEFORE,
      ["button", { id: "button", class: "own" }],
      ["div", { id: "cut", class: "pd-one-line own" }],
      ["div", { id: "menu", class: "pd-menu own" }],
      ["input", { id: "field", class: "pd-input own", type: "text" }],
    ]);
    await page.eval(
      `(() => { const sheets = document.styleSheets;
        const sheet = ${place === "before" ? "sheets[0]" : "sheets[sheets.length - 1]"};
        sheet.insertRule(${JSON.stringify(rule)}, ${place === "before" ? "0" : "sheet.cssRules.length"}); return true; })()`,
    );
    await focusByKey("button");
    for (const id of ["#button", "#cut", "#menu", "#field"])
      for (const [, , read, expected] of own.filter(
        // Only the focused control has a ring to lose to, and the browser forces a text input's overflow.
        ([property]) =>
          (property !== "outline" || id === "#button") &&
          (property !== "overflow" || id !== "#field"),
      ))
        assert.equal(await page.style(id, read), expected, `${place}: ${id} ${read}`);
  }
});
