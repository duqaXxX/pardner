/**
 * Hostile names in the sidebar (plan 7, "Hostile"): the design's 34 texts, a direction override, a zero width, a long line and the
 * Markdown fixtures' hostile inputs, each drawn as a channel's name, a section's name (header, menu entry, fold label, removal title) and
 * the person's name. No element and no attribute the text asked for, nothing run, nothing asked for, and no menu the router refuses.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type MenuItem, REQUESTS } from "../../../desktop/host-interface.ts";
import { hostileFixtureTexts } from "../markdown/fixture-texts.ts";
import { problems } from "./components.ts";
import { literal, type Page } from "./page-driver.ts";
import { EVIL_FIELD, hostileTexts } from "./pages/hostile-texts.ts";
import {
  called,
  channel,
  give,
  headerOf,
  openSidebar,
  rightClick,
  rowOf,
  sectionId,
  show,
} from "./sidebar.ts";

let page: Page;
before(async () => {
  page = await openSidebar();
});
after(() => page.close());

const ONE = channel(0x01);
const W = sectionId(0xa1);
const RLO = String.fromCharCode(0x202e);

const TEXTS = [
  ...hostileTexts("http://127.0.0.1:9"),
  EVIL_FIELD,
  `${RLO}evil name`,
  "a​b‍c﻿",
  "x".repeat(200),
  "\u{1F600}".repeat(81),
  ...hostileFixtureTexts(),
];

const named = (text: string) => ({
  names: [[ONE, text]] as [string, string][],
  sections: [{ id: W, name: text, channels: [] }],
  personName: text,
});

/** The tags and attribute names the sidebar makes, whatever a name says. */
const made = () =>
  page.eval<{ tags: string[]; attributes: string[] }>(
    `(() => { const all = [...document.querySelectorAll("#frame *")];
      return { tags: [...new Set(all.map((e) => e.tagName.toLowerCase()))].sort(),
        attributes: [...new Set(all.flatMap((e) => e.getAttributeNames()))].sort() }; })()`,
  );

/** What the page holds of the text, in the places it is drawn. */
const drawn = () =>
  page.eval<{ row: string; header: string; fold: string; person: string; isolated: string[] }>(
    `(() => { const q = (s) => document.querySelector(s);
      const row = q(${literal(`${rowOf(ONE)} .pd-row-name`)}), header = q(${literal(`${headerOf(W)} .pd-side-name`)}), person = q(".pd-side-person");
      return { row: row.textContent, header: header.textContent, person: person.textContent,
        fold: q(${literal(`${headerOf(W)} .pd-side-fold`)}).getAttribute("aria-label"),
        isolated: [row, header, person].map((e) => getComputedStyle(e).unicodeBidi) }; })()`,
  );

test("a hostile name is text in every place it is drawn: the elements and attributes are those of a plain one", async () => {
  assert.ok(TEXTS.length >= 85, `${TEXTS.length} texts`);
  await show(page, { channels: [[ONE, 1]], ...named("plain") });
  const plain = await made();
  for (const [n, text] of TEXTS.entries()) {
    await give(page, named(text));
    const label = `text ${n}`;
    assert.deepEqual(await made(), plain, label);
    assert.deepEqual(
      await drawn(),
      {
        row: text,
        header: text.toUpperCase(),
        fold: `Fold ${text}`,
        person: text,
        isolated: ["isolate", "isolate", "isolate"],
      },
      label,
    );
  }
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await problems(page), []);
  assert.deepEqual(await page.calls(), []);
});

test("a hostile section name is cut for the menu the router takes, and whole in the removal's title", async () => {
  for (const text of TEXTS) {
    await show(page, { channels: [[ONE, 0]], ...named(text) });
    await rightClick(page, `${rowOf(ONE)} .pd-row-main`);
    const [asked] = (await called(page, "popMenu")) as [{ items: MenuItem[] }];
    assert.ok(REQUESTS["menu:pop"].arg.is(asked), "the router takes it");
    const submenu = asked.items.find((item) => item.is === "submenu");
    const first = submenu?.is === "submenu" ? submenu.items[0] : undefined;
    const points = [...text];
    assert.equal(
      first?.is === "item" && first.label,
      points.length <= 80 ? text : `${points.slice(0, 79).join("")}…`,
    );
    await page.set({ popMenu: "remove" });
    await rightClick(page, `${headerOf(W)} .pd-side-fold`);
    await page.until("document.querySelector('dialog[open]') !== null");
    assert.equal(await page.text("dialog[open] h2"), `Remove section “${text}”?`);
    assert.equal(await page.style("dialog[open] h2 bdi", "unicode-bidi"), "isolate");
    assert.ok(
      await page.eval(
        "(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth; })()",
      ),
      "a long name wraps inside the alert",
    );
    assert.deepEqual(await page.eval("globalThis.__hits"), []);
    assert.deepEqual(await problems(page), []);
  }
});
