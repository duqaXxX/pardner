/**
 * The usage boxes in a real window, on the sidebar's ground: one box for an account, closed on a donut for each window
 * and open on their bars, the refresh button of a box, the countdown of a reset by the minute, a long account cut in the
 * middle and text nobody trusted. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DevicesState } from "../../../app/host-interface.ts";
import { Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { all, count, handlers, rect, texts } from "../rows/page.ts";
import { computed, tabTo } from "../window/components.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { GALLERY_HOSTILE } from "../window/pages/gallery-texts.ts";
import { devices } from "../window/shell.ts";
import { has, openParts, problems, profile, show, tell, usage } from "./page.ts";

/** Every hostile text of the gallery, as one. */
const HOSTILE = GALLERY_HOSTILE.join(" ");

let page: Page;
// The Mac that runs the tests may say Reduce Motion, as a CI runner does: each case states which it wants.
before(async () => {
  page = await openParts(["--force-prefers-no-reduced-motion"]);
});
after(async () => {
  await page.close();
});

const BOX = ".pd-usage";
const TOGGLE = ".pd-usage-toggle";
const DONUTS = (n: number) => `document.querySelectorAll('.pd-usage-donut').length === ${n}`;
const expanded = (open: boolean) => has(`${TOGGLE}[aria-expanded='${open}']`);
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
  assert.deepEqual(
    await intervals(),
    [1000],
    "the status row of the running turn counts, and no box",
  );
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, profile("studio", ACCOUNT, 4));
  await tell(page, usage(windows(1, 40, 130)));
  await page.until(DONUTS(2));
  assert.equal(await count(page, BOX), 1, "two bots of one account are one box");
  await page.click(TOGGLE);
  await page.until("document.querySelectorAll('.pd-usage-bar').length === 2");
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
  await page.until(DONUTS(2));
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
  assert.equal(await count(page, ".pd-usage-donut"), 0, "the last windows read are left out");
  await page.click(TOGGLE);
  await page.until(expanded(true));
  assert.equal(await count(page, ".pd-usage-bar"), 0, "open too");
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
  assert.equal(await count(page, ".pd-usage-donut"), 2, "the windows stay");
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

test("two warnings of one account are one block, its lines with no gap between them", async () => {
  await show(page, new Talk(), { list: twoBots() });
  await tell(page, profile("mini", OUT));
  await tell(page, profile("studio", { ...ACCOUNT, loginEndsAt: Date.now() - HOUR }, 4));
  await tell(page, usage(windows(1, 40, 24), 4));
  await page.until("document.querySelectorAll('.pd-usage-warning').length === 2");
  assert.deepEqual(await texts(page, ".pd-usage-warning"), [
    "Not signed in",
    "Login may have ended",
  ]);
  assert.equal(await count(page, ".pd-usage-warnings"), 1);
  const [first, second] = await all<{ top: number; bottom: number }>(
    page,
    ".pd-usage-warning",
    "({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom })",
  );
  assert.ok(first && second && Math.abs(second.top - first.bottom) < 0.5, "no gap");
  assert.deepEqual(await problems(page), []);
});

// MARK: closed and open

test("the chevron points right while the box is closed and down while it is open", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows(1, 40, 130)));
  await page.until(has(TOGGLE));
  const drawn = () => all(page, `${TOGGLE} path`, "el.getAttribute('d')");
  assert.deepEqual(await drawn(), ["M3.5 1.5L7 5L3.5 8.5"]);
  await page.click(TOGGLE);
  await page.until(expanded(true));
  assert.deepEqual(await drawn(), ["M1.5 3.5L5 7L8.5 3.5"]);
});

test("a box is closed until it is opened: a donut for each window in place of the plan, the bars and the resets", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows(1, 40, 130)));
  await page.until(DONUTS(2));
  assert.equal(await count(page, `${TOGGLE}[aria-expanded='false']`), 1);
  assert.equal(
    await count(page, ".pd-usage :is(.pd-usage-plan, .pd-usage-bar, .pd-usage-resets)"),
    0,
  );
  assert.deepEqual(await texts(page, ".pd-usage-title"), ["a@example.com"]);
  assert.deepEqual(await texts(page, ".pd-usage-donut"), ["5h 40%", "7d 130%"]);
  assert.deepEqual(
    await all(page, ".pd-usage-arc", "el.getAttribute('stroke-dasharray')"),
    ["40 100", "100 100"],
    "filled to its share, and no further than the ring",
  );
  assert.equal(
    await page.style(".pd-usage-arc", "stroke"),
    await computed(page, "color", "var(--color-side-brand)"),
    "the bar's colour",
  );
  assert.equal(
    await page.style(".pd-usage-track", "stroke"),
    await computed(page, "color", "var(--color-side-raised)"),
    "over the bar's ground",
  );
  const [first, second] = [
    await rect(page, ".pd-usage-donut:first-child"),
    await rect(page, ".pd-usage-donut:last-child"),
  ];
  assert.equal(first.top, second.top, "side by side");
  assert.deepEqual(await problems(page), []);
});

test("a donut and its words tell the window's reset in their tooltip, in the open row's words, and none where the row has none", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows()));
  await page.until(DONUTS(2));
  const tips = () => all(page, ".pd-usage-donut", "el.getAttribute('title')");
  assert.deepEqual(await tips(), ["Resets in 2h", null]);
  assert.equal(
    await page.eval(
      "['svg', '.pd-usage-short'].every((part) => document.querySelector('.pd-usage-donut ' + part).closest('[title]').title === 'Resets in 2h')",
    ),
    true,
  );
  await page.eval(`__later(${HOUR}), __tick(60000)`);
  assert.deepEqual(await tips(), ["Resets in 1h", null]);
  await page.eval(`__later(${2 * HOUR}), __tick(60000)`);
  assert.deepEqual(await tips(), [null, null], "a reset that has passed is not said");
});

test("in a narrow sidebar the donuts and their words stay inside the box", async () => {
  await show(page, new Talk(), { sidebar: 200 });
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows(1, 100, 1300)));
  await page.until(DONUTS(2));
  const box = await rect(page, BOX);
  for (const right of await all<number>(
    page,
    ".pd-usage-short",
    "el.getBoundingClientRect().right",
  ))
    assert.ok(right <= box.right - 12, `words end at ${right}, the box at ${box.right}`);
});

test("a box with one window draws one donut", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage({ at: 1, session: null, week: { percent: 48, resetsAt: null } }));
  await page.until(DONUTS(1));
  assert.deepEqual(await texts(page, ".pd-usage-donut"), ["7d 48%"]);
});

test("the title row is the button: a click on the account opens the box, another closes it", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows()));
  await page.until(DONUTS(2));
  assert.equal(
    await page.eval(
      `(() => { const r = document.querySelector('.pd-usage-title').getBoundingClientRect(); return document.elementFromPoint(r.left + 4, r.top + r.height / 2)?.matches('button${TOGGLE}'); })()`,
    ),
    true,
    "what is under the pointer over the account",
  );
  assert.equal(await page.style(TOGGLE, "cursor"), "pointer");
  await page.click(".pd-usage-title");
  await page.until(expanded(true));
  assert.equal(await count(page, ".pd-usage-bar"), 2);
  assert.equal(await count(page, ".pd-usage-plan"), 1);
  assert.equal(await count(page, ".pd-usage-donut"), 0);
  await page.click(".pd-usage-title");
  await page.until(expanded(false));
  assert.equal(await count(page, ".pd-usage-bar"), 0);
  assert.deepEqual(await problems(page), []);
});

test("the button opens and closes the box from the keyboard, and names the account", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows()));
  await page.until(DONUTS(2));
  assert.deepEqual(await all(page, TOGGLE, "el.getAttribute('aria-label')"), [
    "Usage details for \u2068a@example.com\u2069",
  ]);
  await page.eval(`document.querySelector('${TOGGLE}').focus()`);
  await page.type("\r");
  await page.until(expanded(true));
  await page.type(" ");
  await page.until(expanded(false));
});

test("each account's box opens on its own", async () => {
  await show(page, new Talk(), { list: twoBots() });
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, profile("studio", { name: "b@example.com", plan: "Claude Pro" }, 4));
  await tell(page, usage(windows()));
  await tell(page, usage(windows(1, 10, 20), 4));
  await page.until(DONUTS(4));
  await page.click(`${BOX}:last-of-type ${TOGGLE}`);
  await page.until(expanded(true));
  assert.deepEqual(await all(page, TOGGLE, "el.getAttribute('aria-expanded')"), ["false", "true"]);
  assert.deepEqual(await texts(page, ".pd-usage-plan"), ["Claude Pro"]);
  assert.equal(await count(page, ".pd-usage-donut"), 2, "the other keeps its donuts");
});

test("a box that arrives before the focused one leaves the focus on its own account's button", async () => {
  await show(page, new Talk(), { list: twoBots() });
  await tell(page, profile("studio", { name: "b@example.com", plan: "Claude Pro" }, 4));
  await tell(page, usage(windows(1, 10, 20), 4));
  await page.until(DONUTS(2));
  const focused = () =>
    page.eval<string | null>("document.activeElement?.getAttribute('aria-label') ?? null");
  await page.eval(`document.querySelector('${TOGGLE}').focus()`);
  assert.equal(await focused(), "Usage details for ⁨b@example.com⁩");
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows()));
  await page.until(DONUTS(4));
  assert.deepEqual(await texts(page, ".pd-usage-title"), ["a@example.com", "b@example.com"]);
  assert.equal(await focused(), "Usage details for ⁨b@example.com⁩");
});

test("a warning is the last thing in the box, closed under the donuts and open under the bars", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", { ...ACCOUNT, loginEndsAt: Date.now() - HOUR }));
  await tell(page, usage(windows()));
  await page.until(has(".pd-usage-warning"));
  await page.until(DONUTS(2));
  let [warning, donut] = [
    await rect(page, ".pd-usage-warning"),
    await rect(page, ".pd-usage-donut"),
  ];
  assert.ok(warning.top >= donut.bottom);
  await page.click(TOGGLE);
  await page.until(expanded(true));
  assert.deepEqual(await texts(page, ".pd-usage-warning"), ["Login may have ended"]);
  warning = await rect(page, ".pd-usage-warning");
  assert.equal(
    await page.eval<boolean>(
      "document.querySelector('.pd-usage').lastElementChild.matches('.pd-usage-warnings')",
    ),
    true,
  );
  assert.ok(
    warning.top >= (await rect(page, ".pd-usage-window:nth-last-child(2) .pd-usage-bar")).bottom,
  );
});

test("a signed-out box is closed on its account and the line, and opens on its plan", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", OUT));
  await page.until(has(".pd-usage-warning"));
  assert.equal(await count(page, ".pd-usage-plan"), 0);
  assert.deepEqual(await texts(page, ".pd-usage-warning"), ["Not signed in"]);
  await page.click(TOGGLE);
  await page.until(expanded(true));
  assert.deepEqual(await texts(page, ".pd-usage-plan"), ["Claude Max"]);
  assert.deepEqual(await texts(page, ".pd-usage-warning"), ["Not signed in"]);
});

// MARK: the refresh button

const REFRESH = ".pd-usage-refresh";
const READY = { spinning: false, able: true, title: "Refresh usage" };
const refreshAs = (icon: object, answered: [string, object][] = []) =>
  page.eval(`__refresh(${literal(icon)}, ${literal(answered)})`);
const asked = () => page.eval<string[][]>("__parts.asked");
const attribute = (name: string) =>
  page.eval<string | null>(`document.querySelector('${REFRESH}').getAttribute('${name}')`);

/** One account's closed box, with a refresh button as `icon` says. */
async function box(icon: object = READY, sidebar?: number) {
  await show(page, new Talk(), sidebar === undefined ? {} : { sidebar });
  await refreshAs(icon);
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows()));
  await page.until(DONUTS(2));
}

test("the refresh button stands left of the chevron, closed and open, and names the account", async () => {
  await box();
  const beside = async () => {
    const [title, button, chevron] = [
      await rect(page, ".pd-usage-title"),
      await rect(page, REFRESH),
      await rect(page, TOGGLE),
    ];
    assert.ok(title.right <= button.left && button.right <= chevron.left);
    assert.equal(button.top, chevron.top);
    assert.equal(button.height, chevron.height);
  };
  await beside();
  assert.equal(await attribute("aria-label"), "Refresh usage for \u2068a@example.com\u2069");
  assert.equal(await attribute("title"), "Refresh usage");
  assert.equal(await attribute("aria-disabled"), null);
  assert.equal(await page.style(REFRESH, "cursor"), "pointer");
  await page.click(TOGGLE);
  await page.until(expanded(true));
  await beside();
  assert.deepEqual(await problems(page), []);
});

test("a click on the refresh button asks for the box's bots and neither opens nor closes the box", async () => {
  await box();
  await page.click(REFRESH);
  await page.until("__parts.asked.length === 1");
  assert.deepEqual(await asked(), [[hexOf(3, 32)]]);
  assert.equal(await count(page, `${TOGGLE}[aria-expanded='false']`), 1);
  await page.click(TOGGLE);
  await page.until(expanded(true));
  await page.click(REFRESH);
  await page.until("__parts.asked.length === 2");
  assert.equal(await count(page, `${TOGGLE}[aria-expanded='true']`), 1);
});

test("the whole height of the title row over the refresh button is the refresh button's", async () => {
  await box();
  assert.deepEqual(
    await page.eval(
      `(() => { const r = document.querySelector('${REFRESH}').getBoundingClientRect(); return [r.top - 3, r.top + 1, r.bottom - 1, r.bottom + 3].map((y) => document.elementFromPoint(r.left + r.width / 2, y)?.closest('button')?.className); })()`,
    ),
    Array(4).fill("pd-usage-refresh"),
  );
});

test("the keyboard's ring on a box's buttons is the sidebar's brand colour, inside the button", async () => {
  await box();
  for (const button of [REFRESH, TOGGLE]) {
    await tabTo(page, button);
    assert.equal(await page.style(button, "outline-style"), "solid", button);
    assert.equal(await page.style(button, "outline-offset"), "-2px", button);
    assert.equal(
      await page.style(button, "outline-color"),
      await computed(page, "color", "var(--color-side-brand)"),
      button,
    );
  }
});

test("the refresh button is pressed from the keyboard, and the box stays as it is", async () => {
  await box();
  await page.eval(`document.querySelector('${REFRESH}').focus()`);
  await page.type("\r");
  await page.until("__parts.asked.length === 1");
  assert.equal(await count(page, `${TOGGLE}[aria-expanded='false']`), 1);
});

test("a refresh button that can ask nothing says why, shows the arrow and takes no click, its own or the box's", async () => {
  await box({ spinning: false, able: false, title: "The bot is offline" });
  assert.equal(await attribute("title"), "The bot is offline");
  assert.equal(await attribute("aria-disabled"), "true");
  assert.equal(await page.style(REFRESH, "cursor"), "default");
  await page.click(REFRESH);
  // A click after it that does land: what the first one would have done is done by then.
  await page.click(TOGGLE);
  await page.until(expanded(true));
  assert.deepEqual(await asked(), []);
});

test("the refresh button turns while its requests wait, and stands still after", async () => {
  await box();
  const turning = () => page.style(`${REFRESH} svg`, "animation-name");
  assert.equal(await turning(), "none");
  assert.equal(await attribute("aria-busy"), null);
  await refreshAs({ spinning: true, able: false, title: "Refresh usage" });
  assert.equal(await turning(), "pd-usage-spin");
  assert.equal(await attribute("aria-busy"), "true");
  assert.equal(await attribute("aria-disabled"), "true");
  assert.equal(await page.style(REFRESH, "cursor"), "default");
  await refreshAs({ spinning: false, able: true, title: "The bot did not answer. Try again." });
  assert.equal(await turning(), "none");
  assert.equal(await attribute("title"), "The bot did not answer. Try again.");
});

test("the refresh button stands still under Reduce Motion while its requests wait", async (t) => {
  const still = await openParts(["--force-prefers-reduced-motion"]);
  t.after(() => still.close());
  await show(still, new Talk());
  await still.eval(
    `__refresh(${literal({ spinning: true, able: false, title: "Refresh usage" })}, [])`,
  );
  await tell(still, profile("mini", ACCOUNT));
  await still.until(has(`${REFRESH}[aria-busy]`));
  assert.equal(await still.style(`${REFRESH} svg`, "animation-name"), "none");
});

test("a bot that sorts first and joins the focused box's account leaves the focus on its refresh button", async () => {
  await show(page, new Talk(), { list: twoBots() });
  await refreshAs(READY);
  await tell(page, profile("studio", ACCOUNT, 4));
  await tell(page, usage(windows(1, 10, 20), 4));
  await page.until(DONUTS(2));
  await page.eval(`document.querySelector('${REFRESH}').focus()`);
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows(2)));
  // Its usage is the newer: the box draws it once the bot is in.
  await page.until("document.querySelector('.pd-usage-donut')?.textContent === '5h 40%'");
  assert.equal(await count(page, BOX), 1);
  assert.equal(
    await page.eval("document.activeElement?.getAttribute('aria-label') ?? null"),
    "Refresh usage for \u2068a@example.com\u2069",
  );
});

test("a box draws the usage a bot answered, as it comes", async () => {
  await box();
  assert.deepEqual(await texts(page, ".pd-usage-donut"), ["5h 40%", "7d 24%"]);
  await refreshAs(READY, [
    [hexOf(3, 32), { at: 9, session: { percent: 77 }, week: { percent: 25 } }],
  ]);
  assert.deepEqual(await texts(page, ".pd-usage-donut"), ["5h 77%", "7d 25%"]);
});

test("an API box has no refresh button, and no box has one until it is given", async () => {
  await show(page, new Talk(), { list: twoBots() });
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows()));
  await page.until(DONUTS(2));
  assert.equal(await count(page, REFRESH), 0);
  await refreshAs(READY);
  assert.equal(await count(page, REFRESH), 1);
  await tell(page, profile("studio", undefined, 4));
  await tell(page, usage({ at: 1, session: null, week: null, cost: 2 }, 4));
  await page.until(`document.querySelectorAll('${BOX}').length === 2`);
  assert.equal(await count(page, REFRESH), 1);
  assert.equal(await count(page, `${BOX}:last-of-type ${REFRESH}`), 0);
});

test("a long account leaves the refresh button and the chevron inside the box", async () => {
  const email = `${"a-very-long-name-".repeat(5)}@an-example-company.example.com`;
  await show(page, new Talk(), { sidebar: 200 });
  await refreshAs(READY);
  await tell(page, profile("mini", { name: email, plan: "Claude Max" }));
  await page.until(has(REFRESH));
  const [outer, button, chevron] = [
    await rect(page, BOX),
    await rect(page, REFRESH),
    await rect(page, TOGGLE),
  ];
  assert.equal(button.width, 16);
  assert.equal(chevron.width, 16);
  assert.ok(chevron.right <= outer.right - 12);
});

test("a reset counts down by the minute, and the clock stops with the last box", async () => {
  await show(page, new Talk());
  await tell(page, profile("mini", ACCOUNT));
  await tell(page, usage(windows()));
  await page.until(DONUTS(2));
  await page.click(TOGGLE);
  await page.until(has(".pd-usage-resets"));
  // The first is the status row's, which counts the running turn's time.
  assert.deepEqual(await intervals(), [1000, 60_000]);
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
  assert.equal(await count(page, `${TOGGLE}, .pd-usage-donut`), 0, "nothing to open onto");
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
