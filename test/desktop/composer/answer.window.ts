/**
 * The card of a word the owner reads alone, in the app's own window: where it stands, that the answer is drawn as a text and scrolls,
 * and that it goes with its button and with the thread's panel. A window: the layout and the real unmount of a composer are not seen
 * without the page. What is asked and what becomes of the request are `answer.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, Prefs, Reading } from "../../../app/host-interface.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import { answerExchange, PANELS, type Sent } from "../panels/agent-exchange.ts";
import { hexOf } from "../reading/fixtures.ts";
import { rect } from "../rows/page.ts";
import { enter } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { arrangement, calls, open, openedOn, PREFS, paired, tell } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1400, 900);
});
after(() => page.close());

const NAME = 0x40;
const COLUMN = "#pd-conversation";
const PANEL = "#pd-panel";
const CARD = ".pd-composer-answer";
const BODY = `${CARD} .pd-composer-answer-body`;
const field = (column: string) => `${column} .pd-composer-field [contenteditable]`;
const close = (column: string) => `${column} ${CARD} [aria-label="Close answer"]`;

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const textOf = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);

const DRAFT: DraftState = {
  text: "",
  label: BOT_ID,
  files: [],
  generation: 1,
  entries: [],
  window: false,
};

const profile: Reading = {
  is: "profile",
  value: {
    do: "profile",
    bot: fromHex(BOT_ID),
    profile: { name: "alpha", panels: ["files"] },
  } as never,
};

/** The window, paired and uncovered, with the talk's channel on screen, its bot mentioned and the Panels channel named. */
async function app() {
  const talk = new Talk();
  talk.answer();
  await open(page, {
    ...openedOn(CHANNEL_ID),
    prefs: { ...PREFS, read: { floor: 0, marks: {} } } satisfies Prefs,
    draft: DRAFT,
    setDraft: { kept: true, generation: 1 },
    settled: undefined,
    aloneIn: true,
    deleteMessages: { is: "queued", name: hexOf(0xee, 16) },
    fetchFile: { is: "gone" },
    send: { is: "queued", name: hexOf(NAME, 16) },
  });
  await paired(page);
  await tell(
    page,
    { is: "loaded" },
    arrangement([], { panels: PANELS }),
    profile,
    delivered(talk),
    {
      is: "unreached",
    },
  );
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.until(has(field(COLUMN)));
  await page.eval("document.fonts.ready.then(() => true)");
}

/** The owner types `line` in the composer of `column` and presses Return. */
async function write(column: string, line: string) {
  await page.click(field(column));
  await page.type(line);
  await page.press("Enter");
  await page.until(has(`${column} ${CARD}`));
}

test("a word typed to the bot shows its answer in a card above the composer, sends nothing to the channel and leaves nothing when closed", async () => {
  await app();
  await write(COLUMN, "/status");
  assert.equal(await textOf(`${COLUMN} ${CARD} code`), "/status");
  assert.match(await textOf(`${COLUMN} ${BODY}`), /^Waiting for /);
  assert.equal(await textOf(field(COLUMN)), "", "the field is empty, as after a send");
  const long = `**bound** to the folder\n\n${"- one line of the answer\n".repeat(60)}`;
  await answerExchange(page, 0, { name: NAME, position: 1000, text: long });
  await page.until(has(`${COLUMN} ${BODY} strong`));
  assert.equal(await textOf(`${COLUMN} ${BODY} strong`), "bound");
  assert.equal((await calls(page, "sendDraft")).length, 0, "no message of the channel");
  const message = ((await calls(page, "send")) as { message: Sent }[])[0]?.message;
  assert.equal(message?.channel, PANELS);

  const card = await rect(page, `${COLUMN} ${CARD}`);
  const composer = await rect(page, `${COLUMN} .pd-composer-card`);
  const list = await rect(page, ".pd-list");
  assert.ok(card.bottom <= composer.top + 1, "above the composer's card");
  assert.ok(list.bottom <= card.top + 1, "under the conversation, which it shortens");
  assert.ok(Math.abs(card.left - composer.left) <= 1 && Math.abs(card.right - composer.right) <= 1);
  assert.ok(card.height <= 361, `the card stays short: ${card.height}`);
  assert.equal(
    await page.eval(
      `(() => { const e = document.querySelector(${literal(BODY)}); return e.scrollHeight > e.clientHeight && getComputedStyle(e).overflowY === "auto"; })()`,
    ),
    true,
    "a long answer scrolls",
  );

  await page.click(close(COLUMN));
  await page.until(gone(CARD));
});

// A window: the line is the drawn card's.
test("a bot whose profile serves no answer is named as one to update, with no endless wait", async () => {
  await app();
  await tell(page, {
    is: "profile",
    value: { do: "profile", bot: fromHex(BOT_ID), profile: { name: "alpha", panels: [] } } as never,
  });
  await write(COLUMN, "/status");
  assert.equal(await textOf(`${COLUMN} ${BODY}`), "Update the bot to see this answer here.");
  assert.equal((await calls(page, "send")).length, 0, "nothing is asked of it");
  await page.click(close(COLUMN));
  await page.until(gone(CARD));
});

test("the close button pressed by the keyboard gives the focus back to the field", async () => {
  await app();
  await write(COLUMN, "/help");
  await page.eval(`document.querySelector(${literal(close(COLUMN))}).focus()`);
  await enter(page);
  await page.until(gone(CARD));
  await waitFor(
    "the focus in the field",
    () =>
      page.eval<boolean>(
        `document.activeElement === document.querySelector(${literal(field(COLUMN))})`,
      ),
    5000,
  );
});

test("a thread's composer has its own card, which its closed panel forgets", async () => {
  await app();
  await page.click(".pd-summary");
  await page.until(has(field(PANEL)));
  await write(PANEL, "/memory");
  assert.equal(await page.eval(gone(`${COLUMN} ${CARD}`)), true, "not under the conversation");
  await waitFor("the request", async () => (await calls(page, "send")).length === 1, 5000);
  const message = ((await calls(page, "send")) as { message: Sent }[])[0]?.message;
  assert.ok(message?.about?.thread, "about the thread");
  await page.click(`${PANEL} .pd-thread-head [aria-label^="Close"]`);
  await page.until(gone(PANEL));
  await page.click(".pd-summary");
  await page.until(has(field(PANEL)));
  assert.equal(await page.eval(gone(CARD)), true);
});
