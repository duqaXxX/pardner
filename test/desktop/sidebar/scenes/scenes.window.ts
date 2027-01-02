/**
 * The scenes (P3, unit S6): sequences of the host's events through the app's own page, so that R's real fold stands between the link's
 * words and what the sidebar draws. The scenes are written by hand from the contract's and the protocol's types: the link's test rig needs a
 * relay process, so none is recorded.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json, Reading } from "../../../../app/host-interface.ts";
import type { SectionShown } from "../../../../src/protocol/index.ts";
import { channelId, LARGE } from "../../reading/sidebar-changes.ts";
import { linkEvents } from "../../reading/sidebar-link.ts";
import { literal, openPage, type Page } from "../../window/page-driver.ts";
import { PAINT_LIMIT_MS } from "../../window/paint-limit.ts";
import {
  arrangement,
  arrived,
  calls,
  choose,
  chosen,
  columnAnswered,
  frames,
  names,
  open,
  openedOn,
  openSections,
  paired,
  rightClick,
  rows,
  tell,
} from "../../window/shell.ts";
import { waitFor } from "../../window/wait.ts";
import { section as sectionId } from "../given.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const [ONE, TWO, THREE, FOUR] = [channelId(1), channelId(2), channelId(3), channelId(4)];
const [WORK, ARCHIVE, HOME] = [sectionId(0xa1), sectionId(0xb2), sectionId(0xc3)];

const section = (
  id: string,
  name: string,
  channels: string[],
  parent: string | null = null,
): SectionShown => ({ id, name, channels, parent });

/** The sections before and after FOUR was moved into Home. */
const SECTIONS = [
  section(WORK, "Work", [TWO]),
  section(ARCHIVE, "Archive", [THREE], WORK),
  section(HOME, "Home", []),
];
const MOVED = [...SECTIONS.slice(0, 2), section(HOME, "Home", [FOUR])];

const NAMED = names(
  [
    [ONE, "general"],
    [TWO, "app"],
    [THREE, "old"],
    [FOUR, "garden"],
  ],
  "Alice",
);

/** The list as one line each, in the order drawn. */
const outline = () =>
  page.eval<string[]>(`[...document.querySelectorAll(
    ".pd-side-list :is(.pd-side-line, .pd-side-fold, .pd-side-title-channels, .pd-side-empty, .pd-row-name, .pd-badge):not([data-nav='board:'] *)")]
    .map((e) => e.textContent)`);

/** A first device: the channels with a thread waiting in one, their names, the sections, and the page of the channel shown. */
async function first(event = linkEvents()) {
  await open(page, openedOn(ONE));
  await paired(page);
  await page.emit("link:light", "connected");
  await tell(
    page,
    { is: "reset" },
    event({ is: "add", channel: ONE }),
    event({ is: "add", channel: TWO }),
    event({ is: "add", channel: THREE }),
    event({ is: "add", channel: FOUR }),
    event({ is: "waiting", channel: TWO, count: 1 }),
    NAMED,
    arrangement(SECTIONS),
    { is: "loaded" },
    arrived,
  );
  await waitFor("the page asked", async () => (await calls(page, "page")).length === 1);
  await tell(page, columnAnswered(ONE));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await openSections(page);
  return event;
}

const DRAWN = [
  "WORK",
  "app",
  "1",
  "ARCHIVE",
  "old",
  "HOME",
  "No channels",
  "CHANNELS",
  "general",
  "garden",
];

test("a first device: names, three sections and a move, drawn as the link told them", async () => {
  await first();
  assert.deepEqual(await outline(), DRAWN);
  assert.equal(await page.text(".pd-side-person"), "Alice");
  assert.equal(await chosen(page), ONE);
  await tell(page, arrangement(MOVED));
  await page.until(`!document.querySelector(".pd-side-empty")`);
  assert.deepEqual(await outline(), [
    "WORK",
    "app",
    "1",
    "ARCHIVE",
    "old",
    "HOME",
    "garden",
    "CHANNELS",
    "general",
  ]);
});

test("a reconnection: the reset empties the list, the replay refills it, and the choice and the cover stay as they were", async () => {
  await first();
  await choose(page, FOUR);
  await page.emit("link:light", "reconnecting");
  // The link starts the connection over: what it replays comes after a reset.
  await tell(page, { is: "reset" });
  await page.until(`document.querySelectorAll(".pd-side-list [data-channel]").length === 0`);
  assert.equal(await page.text(".pd-empty p"), "Reading your channels…");
  assert.equal(
    await page.eval(`document.querySelector(".pd-cover").hasAttribute("data-done")`),
    true,
  );
  assert.equal(await page.eval(`document.querySelector(".pd-bar-dot").ariaLabel`), "Reconnecting…");
  const again = linkEvents();
  await tell(
    page,
    again({ is: "add", channel: ONE }),
    again({ is: "add", channel: TWO }),
    again({ is: "add", channel: THREE }),
    again({ is: "add", channel: FOUR }),
    again({ is: "waiting", channel: TWO, count: 1 }),
    NAMED,
    arrangement(SECTIONS),
    { is: "loaded" },
    arrived,
  );
  await page.emit("link:light", "connected");
  await page.until(`document.querySelectorAll(".pd-side-list [data-channel]").length === 4`);
  assert.deepEqual(await outline(), DRAWN);
  assert.equal(await chosen(page), FOUR, "a reset is no deletion");
  assert.equal(await page.eval(`document.querySelector(".pd-bar-dot").ariaLabel`), "Connected");
  // The history asks the shown channel's page again, now that the link started over.
  await waitFor("its page", async () =>
    (await calls(page, "page")).slice(1).some((c) => (c as { channel: string }).channel === FOUR),
  );
});

test("a reset in the middle of the work: a rename in progress closes, and a new section's name waits unsent", async () => {
  await first();
  // The menu is the system's: its answer is the item chosen.
  await page.set({ popMenu: "rename" });
  await rightClick(page, `[data-section="${HOME}"] .pd-side-fold`);
  await page.until(`document.querySelector(".pd-side-field input")?.value === "Home"`);
  await tell(page, { is: "reset" });
  await page.until(`!document.querySelector(".pd-side-field")`);
  const again = linkEvents();
  await tell(page, again({ is: "add", channel: ONE }), arrangement([]));
  await page.set({ popMenu: "new-section" });
  await rightClick(page, `[data-channel="${ONE}"] .pd-row-main`);
  await page.until(`document.querySelector(".pd-side-field input") !== null`);
  await page.type("Later");
  await page.until(`document.querySelector(".pd-side-field input").value === "Later"`);
  // The link starts over again while the name is typed.
  await tell(page, { is: "reset" }, arrangement([], { current: false }));
  await page.until(`document.querySelector(".pd-side-line") !== null`);
  assert.equal(await page.text(".pd-side-line"), "Reading your sections…");
  // The field stays, off until the sections are read again, and nothing is sent.
  await page.until(`document.querySelector(".pd-side-field input").readOnly`);
  await page.press("Enter");
  await frames(page);
  assert.deepEqual(await calls(page, "arrange"), []);
  await tell(page, arrangement([]));
  await page.until(`document.querySelector(".pd-side-field input")?.readOnly === false`);
  assert.equal(await page.eval(`document.querySelector(".pd-side-field input").value`), "Later");
});

test("1,000 channels and 64 sections: drawn within the limit, a delivery that changes nothing draws no row, and the keys reach the last", async () => {
  await open(page);
  await paired(page);
  const event = linkEvents();
  const views: Json[] = [];
  const take = (told: Reading | undefined) => {
    if (told?.is === "delivered") views.push(...told.views);
  };
  const entries: [string, string][] = [];
  for (let n = 0; n < LARGE.channels; n++) {
    take(event({ is: "add", channel: channelId(n) }));
    if (n % 10 === 0) take(event({ is: "waiting", channel: channelId(n), count: 1 }));
    entries.push([channelId(n), `channel ${n}`]);
  }
  const each = Math.floor(LARGE.channels / LARGE.sections / 2);
  const sections = Array.from({ length: LARGE.sections }, (_, s) =>
    section(
      sectionId(s + 1),
      `Section ${s}`,
      Array.from({ length: each }, (_, i) => channelId(s * each + i)),
    ),
  );
  // No read will end: the cover is gone, so that the keys reach the list below. The sections come first and are opened, so that what
  // is timed draws every row.
  await tell(page, { is: "unreached" }, arrangement(sections));
  await openSections(page);
  const started = performance.now();
  await tell(page, names(entries), { is: "delivered", views });
  await page.until(
    `document.querySelectorAll(".pd-side-list [data-channel]").length === ${LARGE.channels} && document.body.offsetHeight > 0`,
    10_000,
  );
  const took = performance.now() - started;
  console.log(`# 1,000 channels and 64 sections drawn in ${Math.round(took)} ms`);
  assert.ok(took < PAINT_LIMIT_MS, `${took} ms`);

  // React keeps the props of a drawn element on it: a component that runs again hands its elements a new object. The control below, the one
  // row whose count changes, fails if that ever stops being so.
  await page.eval(`(() => { globalThis.drawn = [...document.querySelectorAll(".pd-row-main, .pd-side-fold")]
    .map((el) => [el, el[Object.keys(el).find((k) => k.startsWith("__reactProps$"))]]); })()`);
  const again = () =>
    page.eval<string[]>(`globalThis.drawn.filter(([el, was]) =>
      el[Object.keys(el).find((k) => k.startsWith("__reactProps$"))] !== was)
      .map(([el]) => el.closest("[data-channel], [data-section]").dataset.channel ?? "header")`);
  for (let i = 0; i < 200; i++) await tell(page, event({ is: "nothing" }));
  await frames(page);
  assert.deepEqual(await again(), []);
  const last = channelId(LARGE.channels - 1);
  await tell(page, event({ is: "waiting", channel: last, count: 2 }));
  await page.until(
    `document.querySelector(${literal(`[data-channel="${last}"] .pd-badge`)})?.textContent === "2"`,
  );
  assert.deepEqual(await again(), [last]);

  const stops = () =>
    page.eval<number>(`document.querySelectorAll(".pd-side-list [data-nav][tabindex='0']").length`);
  assert.equal(await stops(), 1);
  await page.eval(`document.querySelector(".pd-side-list [data-nav][tabindex='0']").focus()`);
  await page.press("End");
  await page.until(
    `document.activeElement.closest("[data-channel]")?.dataset.channel === ${literal(last)}`,
  );
  // The sessions board's entry and the `Repositories` one are the first items of the keys, above the sections.
  await page.press("Home");
  await page.until(`document.activeElement.matches('[data-nav="board:"]')`);
  await page.press("Down");
  await page.until(`document.activeElement.matches('[data-nav="repositories:"]')`);
  await page.press("Down");
  await page.until(
    `document.activeElement.closest("[data-section]")?.dataset.section === ${literal(sectionId(1))}`,
  );
  assert.equal(await stops(), 1);
  assert.equal((await rows(page)).length, LARGE.channels);
});
