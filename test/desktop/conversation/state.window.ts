/**
 * A session's status under its opening message in the channel's column, in a real window (thread state design 4 and 7): the tag beside the
 * summary, the `Status` entry of the block's right click, where no session stands neither, and a status that changes drawing its own block
 * alone. The pick's own moves are the head's tests (`thread/state.window.ts`). Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { refOfKey } from "../../../desktop/pages/shared/reading/ids.ts";
import { hexOf } from "../reading/fixtures.ts";
import { count, rect } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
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
    ["active", "verify", "done"],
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
          kind: 11,
          thread: refOfKey(keyOf(talk.prompt)),
          content: JSON.stringify({ state: "verify" }).padEnd(32),
          state: "waiting",
          files: [],
        },
      ],
    },
    faulted: [],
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
  talk.put(1, ALICE, { markdown: "Yes." }, { thread: said });
  const word = talk.prompted("/status");
  talk.put(5, BOT, { markdown: "Idle.", session: false }, { re: word, thread: word });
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
  talk.put(3, BOT, {}, { re: second, thread: second });
  await column(talk);
  await settle();
  await page.eval("globalThis.__renders.length = 0");
  const from = talk.views.length;
  talk.put(
    11,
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
