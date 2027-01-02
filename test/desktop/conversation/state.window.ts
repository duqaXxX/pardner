/**
 * A session's status under its opening message in the channel's column, in a real window (thread state design 4 and 7): the tag beside the
 * summary, the `Status` entry of the block's right click, where no session stands neither, and a status that changes drawing its own block
 * alone. The pick's own moves are the head's tests (`thread/state.window.ts`). Synthetic content.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import { head } from "../../../src/protocol/items.ts";
import { hexOf } from "../reading/fixtures.ts";
import { count, rect } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { assertChips, CHIP_STATES, type Chip, readChip, THEMES } from "../window/chip-colours.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { devices, frames } from "../window/shell.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "./data.ts";
import { press } from "./pointing.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(async () => {
  await page.close();
});

const NAME = hexOf(0x62, 16);
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const problems = () => page.eval<string[]>("globalThis.__problems");

async function column(talk: Talk): Promise<void> {
  await page.load("conversation.html", { send: { is: "queued", name: NAME } });
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:devices", devices());
  await page.emit("link:reading", delivered(talk));
  await page.eval(
    `void showColumn(${literal({ channel: CHANNEL_ID, bots: [BOT_ID], states: true })})`,
  );
  await page.until("document.querySelector('.pd-block') !== null");
  await page.eval("document.fonts.ready.then(() => true)");
}

const settle = async () => {
  for (let tries = 0; tries < 5; tries++) await frames(page);
};

/** The entries of the menu a right press on the block's summary pops. */
async function menu(row: string): Promise<{ label?: string; items?: { id: string }[] }[]> {
  await page.eval("void (__menus.length = 0)");
  const box = await rect(page, `${row} .pd-summary`);
  await press(page, { x: box.left + 4, y: (box.top + box.bottom) / 2 }, "right");
  await page.until("__menus.length === 1");
  return page.eval("__menus[0].items");
}

test("a right click on a session's block offers Status, and a pick is written and tagged beside the summary, opening no thread", async () => {
  const talk = new Talk();
  talk.answer();
  await column(talk);
  const row = block(talk.prompt);
  assert.equal(await count(page, `${row} .pd-state`), 0, "`Active` has no tag");
  const [status] = await menu(row);
  assert.equal(status?.label, "Status");
  assert.deepEqual(
    status?.items?.map((item) => item.id),
    ["active", "verify", "publish", "done"],
  );
  await page.eval(`globalThis.__menus[0].answer("verify")`);
  await settle();
  const sent = (await page.calls()).filter((call) => call.method === "send");
  assert.deepEqual(
    sent.map((call) => call.argument),
    [
      {
        message: {
          is: "state",
          channel: CHANNEL_ID,
          thread: refOfKey(keyOf(talk.prompt)),
          state: "verify",
        },
      },
    ],
  );
  await page.emit("link:channels", {
    outboxes: {
      [CHANNEL_ID]: [
        {
          name: NAME,
          ...head("state"),
          thread: refOfKey(keyOf(talk.prompt)),
          content: JSON.stringify({ state: "verify" }).padEnd(32),
          state: "waiting",
          files: [],
        },
      ],
    },
    unreadable: [],
    undelivered: {},
  });
  await page.until(`document.querySelector(${literal(`${row} .pd-state`)}) !== null`);
  assert.equal(await page.text(`${row} .pd-state`), "To verify");
  assert.ok(
    (await rect(page, `${row} .pd-summary`)).right <= (await rect(page, `${row} .pd-state`)).left,
  );
  assert.deepEqual(await page.eval("globalThis.__chosen"), []);
  assert.deepEqual(await problems(), []);
});

test("a text between people with replies and a typed word have a summary or none, and no Status", async () => {
  const talk = new Talk();
  talk.answer();
  const said = talk.said("Shall we ship?", ALICE);
  talk.put("text", ALICE, { markdown: "Yes." }, { thread: said });
  const word = talk.prompted("/status");
  talk.put(
    "closing",
    BOT,
    { texts: ["Idle."], session: false },
    { re: talk.turnOf(word), thread: word },
  );
  await column(talk);
  assert.equal(await count(page, `${block(said)} .pd-summary`), 1, "precondition: a summary");
  assert.equal(await count(page, `${block(said)} .pd-state`), 0);
  assert.equal(await count(page, `${block(word)} .pd-state`), 0);
  assert.equal(
    (await menu(block(said))).some((item) => item.label === "Status"),
    false,
  );
  assert.equal((await menu(block(talk.prompt)))[0]?.label, "Status");
  assert.deepEqual(await problems(), []);
});

test("a status that arrives draws its own block alone, and reads in its tag", async () => {
  const talk = new Talk();
  talk.answer();
  const second = talk.prompted("and the other one");
  talk.put("started", BOT, {}, { re: second, thread: second });
  await column(talk);
  await settle();
  await page.eval("globalThis.__renders.length = 0");
  const from = talk.views.length;
  talk.put(
    "state",
    ALICE,
    { state: "done" },
    {
      thread: second,
      re: [ALICE, 0xf1],
      field: { slot: "state", senderKind: "app" },
    },
  );
  await page.emit("link:reading", delivered(talk, from));
  await page.until(
    `document.querySelector(${literal(`${block(second)} .pd-state`)})?.textContent === 'Done'`,
  );
  await settle();
  assert.deepEqual(await page.eval("globalThis.__renders"), [keyOf(second)]);
  assert.equal(await count(page, `${block(talk.prompt)} .pd-state`), 0);
  assert.deepEqual(await problems(), []);
});

test("each status chip reads at 4.5:1 in both themes, on the block's ground, hover and select, and the three grounds differ", async () => {
  const talk = new Talk();
  talk.answer();
  const second = talk.prompted("the second one");
  talk.put("started", BOT, {}, { re: second, thread: second });
  const third = talk.prompted("the third one");
  talk.put("started", BOT, {}, { re: third, thread: third });
  const threads = { verify: talk.prompt, publish: second, done: third };
  for (const state of CHIP_STATES) {
    talk.put(
      "state",
      ALICE,
      { state },
      { thread: threads[state], re: [ALICE, 0xf1], field: { slot: "state", senderKind: "app" } },
    );
  }
  await column(talk);
  // A `Done` chip is dimmed with its block on screen (`.pd-block[data-done] > * { opacity: .55 }`, case C3 of the design of #598):
  // that dim is the block's own design and stays, so the chip is read undimmed, as every other chip is.
  const rest = new Map<string, string>();
  for (const theme of THEMES) {
    await page.eval(`void (document.documentElement.dataset.theme = ${literal(theme)})`);
    for (const band of ["rest", "hover", "select"] as const) {
      const chips = {} as Record<(typeof CHIP_STATES)[number], Chip>;
      for (const state of CHIP_STATES) {
        const row = block(threads[state]);
        // The block's band is its own background, an ancestor of the chip: hover by a real pointer, select by the attribute the column sets.
        // The pointer leaves for the page's corner, which is no block's.
        if (band !== "hover") await page.mouse("move", 1, 1);
        if (band === "hover") {
          const box = await rect(page, `${row} .pd-msg-body`);
          await page.mouse("move", box.left + 4, box.top + 4);
        }
        if (band === "select") {
          await page.eval(
            `document.querySelector(${literal(row)}).setAttribute("data-selected", "")`,
          );
        }
        await settle();
        // The pointer and the selection really paint the band: a colour other than the block's at rest.
        const painted = await page.style(row, "background-color");
        if (band === "rest") rest.set(`${theme} ${state}`, painted);
        else assert.notEqual(painted, rest.get(`${theme} ${state}`), `${theme} ${band} ${state}`);
        chips[state] = await readChip(page, `${row} .pd-state`);
        if (band === "select")
          await page.eval(
            `document.querySelector(${literal(row)}).removeAttribute("data-selected")`,
          );
      }
      assertChips(chips, `channel, ${theme}, ${band}`);
    }
  }
  assert.deepEqual(await problems(), []);
});
