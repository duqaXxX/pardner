/**
 * What the card's stylesheet must say for the places where the composer is narrow (U7b, review round 1): the formatting row wraps, the link
 * popover opens towards the other side where it would pass the window's edge, and the bot list holds a long name and a long list. What a
 * browser makes of it at a panel's least width is `card.window.ts`'s; this is the text, which runs where no window can.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const sheet = (...path: string[]): string =>
  readFileSync(
    join(import.meta.dirname, "..", "..", "..", "app", "pages", ...path),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, " ");
const CSS = sheet("composer", "view", "composer.css");
/** The base of every page, which places every popover. */
const BASE = sheet("shared", "base.css");

/** The declarations of every rule whose selector list holds `selector`, in one object (the last wins, as the cascade of equal rules). */
function rule(selector: string, css = CSS): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors?.split(",").some((one) => one.trim() === selector)) continue;
    for (const [, property, value] of (body ?? "").matchAll(/([\w-]+)\s*:\s*([^;]+);/g))
      found[property as string] = (value as string).trim();
  }
  return found;
}

test("the formatting row wraps where its tools do not fit, as the buttons under it do, and keeps its rule underneath", () => {
  const row = rule(".pd-formatting");
  assert.equal(row["flex-wrap"], "wrap");
  assert.match(row["border-bottom"] ?? "", /^1px solid/);
  assert.equal(rule(".pd-composer-end")["flex-wrap"], "wrap", "the buttons it follows");
});

test("the formatting row scopes its anchor names, so that with two cards on the page a menu opens under its own button", () => {
  const scope = rule(".pd-formatting")["anchor-scope"] ?? "";
  for (const name of ["--pd-paragraph", "--pd-link"]) {
    assert.match(scope, new RegExp(`${name}(,|$)`), `${name} is scoped to the row`);
  }
});

test("the link popover flips to the other side where it would pass the window's edge, as the settings popover does", () => {
  const pop = rule(".pd-link-pop");
  assert.equal(pop["position-area"], "block-end span-inline-end");
  assert.match(pop["position-try-fallbacks"] ?? "", /\bflip-inline\b/);
  assert.equal(rule(".pd-settings")["position-try-fallbacks"], undefined, "the base's sides");
  assert.match(rule(":where([popover])", BASE)["position-try-fallbacks"] ?? "", /\bflip-inline\b/);
});

test("only the iPhone's composer dims a button that cannot be used; the desktop's keeps its contrast", () => {
  assert.equal(rule(".pd-composer[data-phone] .pd-tool:disabled").opacity, "0.45");
  assert.equal(rule('.pd-composer[data-phone] .pd-tool[aria-disabled="true"]').opacity, "0.45");
  assert.equal(rule(".pd-tool:disabled").opacity, undefined);
  assert.equal(rule(".pd-commands").opacity, undefined);
});

test("a long bot name breaks inside the list, and a long list scrolls", () => {
  for (const name of [".pd-bot-name", ".pd-bot-handle"]) {
    const words = rule(name);
    assert.equal(words["min-width"], "0", name);
    assert.equal(words["overflow-wrap"], "anywhere", name);
  }
  assert.match(rule(".pd-bot-list")["max-height"] ?? "", /^\d+px$/);
  const list = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "app", "pages", "composer", "view", "bot-list.tsx"),
    "utf8",
  );
  assert.match(
    list,
    /className="pd-bot-list pd-surface scroll"/,
    "the shared scroll class gives the overflow",
  );
  assert.match(list, /className="pd-bot-name"/);
});
