/**
 * The usage boxes in a real window, on the sidebar's ground: one box for an account, its windows and their bars, the
 * countdown of a reset by the minute, a long account cut in the middle and text nobody trusted. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DevicesState } from "../../../desktop/host-interface.ts";
import { Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { all, count, handlers, rect, texts } from "../rows/page.ts";
import { computed } from "../window/components.ts";
import type { Page } from "../window/page-driver.ts";
import { GALLERY_HOSTILE } from "../window/pages/gallery-texts.ts";
import { devices } from "../window/shell.ts";
import { has, openParts, problems, profile, show, tell, usage } from "./page.ts";

/** Every hostile text of the gallery, as one. */
const HOSTILE = GALLERY_HOSTILE.join(" ");

let page: Page;
before(async () => {
  page = await openParts();
});
after(async () => {
  await page.close();
});

const BOX = ".pd-usage";
const HOUR = 3_600_000;
const ACCOUNT = { name: "a@example.com", plan: "Claude Max" };

/** The device list with a second bot, of byte 4. */
function twoBots(): DevicesState {
  const list = devices();
  const bot = list.rows[1] as DevicesState["rows"][number];
  return { ...list, rows: [...list.rows, { ...bot, id: hexOf(4, 32) }] };
}

/** A usage with a 5-hour window that resets in two hours and a half minute, and a week with no reset. */
const windows = (at = 1, percent = 40, week = 24) => ({
  at,
  session: { percent, resetsAt: Date.now() + 2 * HOUR + 30_000 },
  week: { percent: week, resetsAt: null },
});

const intervals = () => page.eval<number[]>("__intervals()");

test("one box for an account, with its plan and a bar for each window", async () => {
  await show(page, new Talk(), { list: twoBots() });
  assert.equal(await count(page, BOX), 0, "no profile read, no box");
  assert.deepEqual(await intervals(), [], "and no clock");
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, profile("studio", ACCOUNT, 4));
  await tell(page, usage(windows(1, 40, 130)));
  await page.until("document.querySelectorAll('.pd-usage-bar').length === 2");
  assert.equal(await count(page, BOX), 1, "two bots of one account are one box");
  assert.deepEqual(await texts(page, ".pd-usage-title"), ["a@example.com"]);
  assert.deepEqual(await texts(page, ".pd-usage-plan"), ["Claude Max"]);
  assert.deepEqual(await texts(page, ".pd-usage-label"), ["5 hours · 40%", "7 days · 130%"]);
  assert.deepEqual(await texts(page, ".pd-usage-resets"), ["Resets in 2h"]);
  assert.deepEqual(await all(page, ".pd-usage-bar", "el.getAttribute('aria-label')"), [
    "40 percent used",
    "130 percent used",
  ]);
  const bar = await rect(page, ".pd-usage-bar");
  assert.equal(bar.height, 6);
  const [first, second] = await all<number>(
    page,
    ".pd-usage-fill",
    "el.getBoundingClientRect().width",
  );
  assert.ok(Math.abs((first as number) - bar.width * 0.4) < 1, "filled to its share");
  assert.ok(Math.abs((second as number) - bar.width) < 1, "and no further than the bar");
  assert.equal(
    await page.eval(`document.querySelector('${BOX}').getAttribute('aria-label')`),
    "Usage",
  );
  assert.equal(await page.style(BOX, "border-radius"), "10px");
  assert.equal(await page.style(BOX, "padding"), "10px 12px");
  assert.equal(await page.style(".pd-usage-title", "font-weight"), "600");
  assert.equal(
    await page.style(".pd-usage-plan", "color"),
    await computed(page, "color", "var(--color-side-muted)"),
  );
  assert.deepEqual(await problems(page), []);
});

const OUT = { ...ACCOUNT, login: "signed-out" };
/** The names are isolated in the sentence (U+2068 and U+2069), each one apart. */
const TIP = (...bots: string[]) =>
  `Claude Code is not signed in on ${bots.map((bot) => `\u2068${bot}\u2069`).join(", ")}. Run claude and /login on the bot's machine.`;

test("a signed-out bot of an account is named in its box, whose windows stay while another bot is signed in", async () => {
  await show(page, new Talk(), { list: twoBots() });
  await tell(page, profile("mini", OUT));
  await tell(page, profile("studio", ACCOUNT, 4));
  await tell(page, usage(windows(1, 40, 24), 4));
  await page.until("document.querySelectorAll('.pd-usage-bar').length === 2");
  assert.equal(await count(page, BOX), 1);
  assert.deepEqual(await texts(page, ".pd-usage-warning"), ["Not signed in"]);
  assert.deepEqual(await all(page, ".pd-usage-warning", "el.title"), [TIP("mini")]);
  assert.equal(
    await page.style(".pd-usage-warning", "color"),
    await computed(page, "color", "var(--color-side-light-wait)"),
  );
  assert.deepEqual(await problems(page), []);
});

test("an account whose bots are all signed out keeps its box with one line that names them and no window", async () => {
  await show(page, new Talk(), { list: twoBots() });
  await tell(page, profile("mini", OUT));
  await tell(page, profile("studio", OUT, 4));
  await tell(page, usage(windows(1, 40, 24)));
  await page.until(has(".pd-usage-warning"));
  assert.equal(await count(page, BOX), 1, "the box stays");
  assert.deepEqual(await texts(page, ".pd-usage-warning"), ["Not signed in"]);
  assert.deepEqual(await all(page, ".pd-usage-warning", "el.title"), [TIP("mini", "studio")]);
  assert.equal(await count(page, ".pd-usage-bar"), 0, "the last windows read are left out");
  assert.deepEqual(await problems(page), []);
});

const DAY = 24 * HOUR;
const SIGN_IN = "Run claude and /login on the bot's machine.";

test("a login that ends soon is one short line, and its tooltip says what to do", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", { ...ACCOUNT, loginEndsAt: Date.now() + 2 * DAY }));
  await tell(page, usage(windows()));
  await page.until(has(".pd-usage-warning"));
  assert.deepEqual(await texts(page, ".pd-usage-warning"), ["Login ends in about 2 days"]);
  assert.deepEqual(await all(page, ".pd-usage-warning", "el.title"), [
    `Claude Code login ends in about 2 days on \u2068mini\u2069. ${SIGN_IN}`,
  ]);
  assert.equal(await count(page, ".pd-usage-bar"), 2, "the windows stay");
  assert.deepEqual(await problems(page), []);
});

test("a login whose date has passed is one short line that says it may have ended", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", { ...ACCOUNT, loginEndsAt: Date.now() - HOUR }));
  await tell(page, usage(windows()));
  await page.until(has(".pd-usage-warning"));
  assert.deepEqual(await texts(page, ".pd-usage-warning"), ["Login may have ended"]);
  assert.deepEqual(await all(page, ".pd-usage-warning", "el.title"), [
    `Claude Code login may have ended on \u2068mini\u2069. ${SIGN_IN}`,
  ]);
  assert.deepEqual(await problems(page), []);
});

test("a reset counts down by the minute, and the clock stops with the last box", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows()));
  await page.until(has(".pd-usage-resets"));
  assert.deepEqual(await intervals(), [60_000]);
  await page.eval(`__later(${HOUR}), __tick(60000)`);
  assert.deepEqual(await texts(page, ".pd-usage-resets"), ["Resets in 1h"]);
  await page.eval(`__later(${2 * HOUR}), __tick(60000)`);
  assert.equal(await count(page, ".pd-usage-resets"), 0, "a reset that has passed is not written");
  await tell(page, { is: "reset" });
  await page.until(`document.querySelector('${BOX}') === null`);
  assert.deepEqual(await intervals(), []);
});

test("an account with no plan is an API box named for its bot", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini"));
  await tell(page, usage({ at: 1, session: null, week: null, cost: 2 }));
  await page.until(has(BOX));
  assert.deepEqual(await texts(page, ".pd-usage-title"), ["mini"]);
  assert.deepEqual(await texts(page, ".pd-usage-plan"), ["API"]);
  assert.equal(await count(page, ".pd-usage-bar"), 0);
});

test("a long account is cut in its middle, on one line", async () => {
  const email = `${"a-very-long-name-".repeat(5)}@an-example-company.example.com`;
  await show(page, new Talk(), { sidebar: 220 });
  await tell(page, profile("mini", { name: email, plan: "Claude Max" }));
  await page.until(has(BOX));
  assert.deepEqual(await texts(page, ".pd-usage-title"), [email]);
  const [title, box, end] = [
    await rect(page, ".pd-usage-title"),
    await rect(page, BOX),
    await rect(page, ".pd-usage-title .pd-cut-end"),
  ];
  assert.equal(title.height, 16);
  assert.ok(end.right <= box.right - 12, "the end of the account is in view");
  assert.ok(
    await page.eval(
      "(() => { const el = document.querySelector('.pd-usage-title .pd-cut-start'); return el.scrollWidth > el.clientWidth; })()",
    ),
    "and its start is cut",
  );
});

test("an account whose end is wider than the box stays inside it", async () => {
  await show(page, new Talk(), { sidebar: 200 });
  await tell(page, profile("mini", { name: "\u2E3B".repeat(40), plan: "Claude Max" }));
  await page.until(has(BOX));
  const [box, end] = [await rect(page, BOX), await rect(page, ".pd-usage-title .pd-cut-end")];
  assert.ok(end.right <= box.right - 12, "the end of the account is in the box");
});

test("a right to left account keeps its own direction, and is not split", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", { name: "\u05D0\u05D1".repeat(30), plan: "Claude Max" }));
  await page.until(has(BOX));
  assert.equal(await count(page, ".pd-usage-title .pd-cut-end"), 0);
});

test("an account and a plan of markup are text", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", { name: HOSTILE, plan: HOSTILE }));
  await page.until(has(BOX));
  assert.equal(await count(page, "#usage :is(img, script, iframe, a)"), 0);
  assert.equal(await handlers(page), 0);
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await problems(page), []);
});
