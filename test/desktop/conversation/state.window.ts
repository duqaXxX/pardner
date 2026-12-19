/**
 * The control of a session's state under its opening message in the channel's column, in a real window (thread state design 4 and 7): beside
 * the summary and not inside it, its press its own, where no session stands none, and a state that changes drawing its own block alone.
 * The control's own moves are the head's tests (`thread/state.window.ts`). Synthetic content.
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

test("the control stands after the summary, outside its button: a press pops the menu and opens no thread, and a pick is written", async () => {
  const talk = new Talk();
  talk.answer();
  await column(talk);
  const row = block(talk.prompt);
  const control = `${row} .pd-state`;
  assert.equal(await page.text(control), "Active ▾");
  assert.equal(await count(page, `${row} .pd-summary .pd-state`), 0, "no button inside a button");
  assert.ok((await rect(page, `${row} .pd-summary`)).right <= (await rect(page, control)).left);
  await page.click(control);
  await page.until("globalThis.__menus.length === 1");
  await settle();
  assert.deepEqual(await page.eval("globalThis.__chosen"), [], "the press is the control's own");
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
  await page.click(`${row} .pd-summary`);
  await page.until("globalThis.__chosen.length === 1");
  assert.deepEqual(await problems(), []);
});

test("a text between people with replies and a typed word have a summary or none, and no control", async () => {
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
  assert.equal(await count(page, `${block(talk.prompt)} .pd-state`), 1);
  assert.deepEqual(await problems(), []);
});

test("a state that arrives draws its own block alone, and reads in its control", async () => {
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
    `document.querySelector(${literal(`${block(second)} .pd-state`)})?.textContent === 'Done ▾'`,
  );
  await settle();
  assert.deepEqual(await page.eval("globalThis.__renders"), [keyOf(second)]);
  assert.equal(await page.text(`${block(talk.prompt)} .pd-state`), "Active ▾");
  assert.deepEqual(await problems(), []);
});
