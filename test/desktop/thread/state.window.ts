/**
 * The thread's state in the head, in a real window (thread state design 4 and 7): the control beside the `ⓘ`, its menu of the three values,
 * what a pick sends through `channels:send` and what the control shows while it is on its way, when it is off, and a pick that did not
 * go. The link's side is played by the fake host's answers and its `link:channels`, the menu by the harness, which answers it when the
 * test does. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ChannelsState, OutboxItem } from "../../../desktop/host-interface.ts";
import { refOfKey } from "../../../desktop/pages/shared/reading/ids.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { count, rect } from "../rows/page.ts";
import { ALICE, BOB, BOT, keyOf } from "../rows/session.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { devices, frames } from "../window/shell.ts";
import { more, openParts, problems, show, tell } from "./page.ts";

let page: Page;
before(async () => {
  page = await openParts();
});
after(async () => {
  await page.close();
});

const STATE = ".pd-state";
const FAILED = ".pd-state-failed";
const INFO = '[aria-label="Note"]';
const NAME = hexOf(0x61, 16);

/** A state field message of `from`'s in the thread; `content` undefined is one this device cannot open. */
const field = (talk: Talk, content: object | undefined, from = ALICE) =>
  talk.put(11, from, content, {
    inThread: true,
    re: [from, 0xf1],
    field: { slot: "state", senderKind: "app" },
  });

/** A state of this device's outbox in the talk's thread. */
const queued = (talk: Talk, state: string, itemState: OutboxItem["state"] = "waiting") =>
  ({
    name: NAME,
    kind: 11,
    thread: refOfKey(keyOf(talk.prompt)),
    re: { device: hexOf(ALICE, 32), name: hexOf(0xf1, 16) },
    content: JSON.stringify({ state }).padEnd(32),
    state: itemState,
    files: [],
  }) as OutboxItem;

const channels = (outbox: OutboxItem[], undelivered: OutboxItem[] = []): ChannelsState => ({
  outboxes: outbox.length > 0 ? { [CHANNEL_ID]: outbox } : {},
  faulted: [],
  undelivered: undelivered.length > 0 ? { [CHANNEL_ID]: undelivered } : {},
});

/** The page on `talk`, its sends answered as queued. */
async function shown(talk: Talk): Promise<void> {
  await show(page, talk);
  await page.set({ send: { is: "queued", name: NAME }, acknowledgeUndelivered: undefined });
}

const label = () => page.text(STATE);
const shows = (word: string) =>
  page.until(`document.querySelector('${STATE}')?.textContent === '${word} ▾'`);

/** Presses the control and waits for the menu it popped, the `n`th of the page. */
async function press(n = 1): Promise<void> {
  await page.click(STATE);
  await page.until(`globalThis.__menus.length === ${n}`);
}
const answer = (choice: string | null, at = 0) =>
  page.eval(`globalThis.__menus[${at}].answer(${JSON.stringify(choice)})`);

async function settle(): Promise<void> {
  for (let tries = 0; tries < 5; tries++) await frames(page);
}

const calls = async (method: string) =>
  (await page.calls()).filter((call) => call.method === method).map((call) => call.argument);

/** Waits for `n` calls of `method`, then a few frames for one that must not come. */
async function called(method: string, n: number): Promise<unknown[]> {
  for (let tries = 0; tries < 200 && (await calls(method)).length < n; tries++) await frames(page);
  await settle();
  const all = await calls(method);
  assert.equal(all.length, n, method);
  return all;
}

const message = (talk: Talk, state: string) => ({
  message: { is: "state", channel: CHANNEL_ID, thread: refOfKey(keyOf(talk.prompt)), state },
});

test("a thread with no state reads Active beside the ⓘ; its menu checks it, and a pick is sent and shown from the outbox, then from the thread", async () => {
  const talk = new Talk();
  await shown(talk);
  assert.equal(await label(), "Active ▾");
  assert.equal(
    await page.eval(`document.querySelector('${STATE}').getAttribute('aria-label')`),
    "State: Active",
  );
  assert.ok((await rect(page, STATE)).right <= (await rect(page, INFO)).left);
  await press();
  assert.deepEqual(await page.eval("globalThis.__menus[0].items"), [
    { is: "item", id: "active", label: "Active", checked: true },
    { is: "item", id: "verify", label: "To verify", checked: false },
    { is: "item", id: "done", label: "Done", checked: false },
  ]);
  await answer("done");
  assert.deepEqual(await called("send", 1), [message(talk, "done")]);
  await page.emit("link:channels", channels([queued(talk, "done")]));
  await shows("Done");
  const from = talk.views.length;
  field(talk, { state: "done" });
  await more(page, talk, from, "true");
  await page.emit("link:channels", channels([]));
  await settle();
  assert.equal(await label(), "Done ▾", "read back");
  assert.equal(await count(page, FAILED), 0);
  const other = talk.views.length;
  field(talk, { state: "verify" }, BOB);
  await more(page, talk, other, "true");
  await shows("To verify");
  assert.deepEqual(await problems(page), []);
});

test("the value already shown and a menu closed with no choice send nothing", async () => {
  const talk = new Talk();
  field(talk, { state: "verify" });
  await shown(talk);
  await shows("To verify");
  await press();
  await answer("verify");
  await press(2);
  await answer(null, 1);
  await settle();
  assert.deepEqual(await calls("send"), []);
  assert.deepEqual(await problems(page), []);
});

test("a newest state that does not read turns the control off, showing Active, and nothing is popped", async () => {
  const talk = new Talk();
  field(talk, { state: "done" });
  field(talk, undefined);
  await shown(talk);
  assert.equal(await label(), "Active ▾");
  assert.equal(await page.eval(`document.querySelector('${STATE}').disabled`), true);
  assert.equal(await page.style(STATE, "cursor"), "default");
  await page.click(STATE);
  await settle();
  assert.equal(await page.eval("globalThis.__menus.length"), 0);
  assert.deepEqual(await problems(page), []);
});

test("a state that locks while the menu is up is not written over", async () => {
  const talk = new Talk();
  await shown(talk);
  await press();
  const from = talk.views.length;
  field(talk, undefined);
  await more(page, talk, from, `document.querySelector('${STATE}').disabled`);
  await answer("done");
  await settle();
  assert.deepEqual(await calls("send"), []);
  assert.deepEqual(await problems(page), []);
});

test("a pick the link does not take says Not saved. beside the value, until the next pick", async () => {
  const talk = new Talk();
  await shown(talk);
  await page.set({ send: { is: "refused", why: "not-member" } });
  await press();
  await answer("done");
  await page.until(`document.querySelector('${FAILED}') !== null`);
  assert.equal(await page.text(FAILED), "Not saved.");
  assert.equal(await label(), "Active ▾", "the value read stays");
  await page.set({ send: { is: "queued", name: NAME } });
  await press(2);
  await answer("done", 1);
  await page.until(`document.querySelector('${FAILED}') === null`);
  assert.deepEqual(await problems(page), []);
});

test("a pick the relay refuses says Not saved. and is acknowledged once; one refused before the head appeared is acknowledged and not said", async () => {
  const talk = new Talk();
  await shown(talk);
  await press();
  await answer("done");
  await called("send", 1);
  await page.emit("link:channels", channels([], [queued(talk, "done", "refused")]));
  await page.until(`document.querySelector('${FAILED}') !== null`);
  assert.equal(await label(), "Active ▾");
  assert.deepEqual(await called("acknowledgeUndelivered", 1), [
    { channel: CHANNEL_ID, names: [NAME] },
  ]);
  await page.emit("link:channels", channels([]));

  // The same refusal, told before the head is drawn.
  const again = new Talk();
  await page.load("thread-parts.html", { acknowledgeUndelivered: undefined });
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:devices", devices());
  await tell(page, delivered(again));
  await page.emit("link:channels", channels([], [queued(again, "done", "refused")]));
  await page.eval(
    `showParts(${literal({ channel: again.channel.id, thread: keyOf(again.prompt) })})`,
  );
  await called("acknowledgeUndelivered", 1);
  assert.equal(await count(page, FAILED), 0, "old news is not said");
  assert.deepEqual(await problems(page), []);
});

test("Not saved. goes when the thread's other control has a later pick on its way", async () => {
  const talk = new Talk();
  await shown(talk);
  await page.set({ send: { is: "refused", why: "not-member" } });
  await press();
  await answer("done");
  await page.until(`document.querySelector('${FAILED}') !== null`);
  // The pick of the summary's control reaches this one through the outbox alone.
  await page.emit("link:channels", channels([queued(talk, "done")]));
  await page.until(`document.querySelector('${FAILED}') === null`);
  assert.deepEqual(await problems(page), []);
});

test("Not saved. stays when an older pick is read back after the refusal, and when it is told again after a reconnection", async () => {
  const talk = new Talk();
  await shown(talk);
  const older = { ...queued(talk, "verify"), name: hexOf(0x60, 16) };
  const refused = queued(talk, "done", "refused");
  await page.emit("link:channels", channels([older, queued(talk, "done")]));
  await shows("Done");
  await page.emit("link:channels", channels([older, refused], [refused]));
  await page.until(`document.querySelector('${FAILED}') !== null`);
  // The connection ends, which empties the outbox, and the next one tells the older pick again.
  await page.emit("link:channels", channels([]));
  await settle();
  await page.emit("link:channels", channels([older]));
  await settle();
  assert.equal(await count(page, FAILED), 1, "told again is no later pick");
  const from = talk.views.length;
  field(talk, { state: "verify" });
  await more(page, talk, from, "true");
  await page.emit("link:channels", channels([]));
  await settle();
  assert.equal(await label(), "To verify ▾");
  assert.equal(await count(page, FAILED), 1, "the refused pick is still not saved");
  assert.deepEqual(await problems(page), []);
});

test("a thread that is no session, a typed word's, has no control", async () => {
  const talk = new Talk();
  talk.put(5, BOT, { markdown: "Bound.", session: false }, { re: talk.prompt, inThread: true });
  await shown(talk);
  assert.equal(await count(page, ".pd-thread-head"), 1);
  assert.equal(await count(page, STATE), 0);
  assert.deepEqual(await problems(page), []);
});
