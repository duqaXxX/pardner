/**
 * A panel's foot in a real window, for what a unit test cannot see: which composer it draws, the chips of the ticked items and their
 * remove, the list's ticks, the rows the panel alone draws, and a hostile file name that stays text. The logic is `ticks.test.ts`'s. Synthetic content.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, OutboxItem, PlaceRef, TickedItem } from "../../../app/host-interface.ts";
import { head } from "../../../src/protocol/items.ts";
import { BOT_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { keyOf } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, devices, frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(1000, 800);
});
after(() => page.close());

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const ANSWERS: Fixtures = {
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  addressDraft: undefined,
  tickDraft: undefined,
  settled: undefined,
  dismiss: undefined,
};

const ITEMS: TickedItem[] = [
  { is: "path", path: "/w/src/<img src=x onerror=alert(1)>\u202Egnp.ts" },
  { is: "pull", number: 18, title: "T", url: "https://github.com/o/d/pull/18" },
  { is: "issue", number: 4, title: "T", url: "https://github.com/o/d/issues/4" },
  { is: "commit", sha: "0123456789abcdef", subject: "S" },
];
const SOURCE = { bot: BOT_ID, folder: "/w" };

const CHIP = ".pd-ref-chip";
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const labels = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.getAttribute("aria-label"))`,
  );

// biome-ignore lint/suspicious/noExplicitAny: each test reads the arguments by name, whatever the method
async function called(method: string, count = 1): Promise<any[]> {
  const stop = Date.now() + 30_000;
  for (;;) {
    const made = await calls(page, method);
    if (made.length >= count) return made;
    if (Date.now() > stop) assert.fail(`${method} was called ${made.length} times of ${count}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

async function show({ open = false, width = 760 } = {}) {
  const talk = new Talk();
  const asked = talk.prompted("Fix the parser");
  const prompt = { key: keyOf(asked) };
  await page.load("composer-card.html", ANSWERS);
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:reading", delivered(talk));
  await page.emit("link:devices", devices());
  const channel = talk.channel.id;
  // Wide enough for the four chips: the driver's click does not reach into a row it has just scrolled.
  await page.eval(
    `showCard(${literal({
      channel,
      width,
      panel: { bot: BOT_ID, folder: "/w", items: ITEMS, ...(open && { thread: prompt.key }) },
    })})`,
  );
  await page.until(`document.querySelector(".pd-composer-card") !== null`);
  await frames(page);
  return { channel: talk.channel, prompt };
}

/** What the main process tells the page of a panel place's draft. */
async function told(place: PlaceRef, state: Partial<DraftState>) {
  await page.emit("composer:changed", { place, state: { ...DRAFT, ...state } });
  await frames(page);
}

test("with no thread open the foot is a new thread's composer, addressed to the panel's bot", async () => {
  const talk = await show();
  const [address] = await called("addressDraft");
  assert.deepEqual(address, {
    place: { channel: talk.channel.id, panel: true, bot: BOT_ID },
    label: BOT_ID,
  });
  assert.equal(await page.eval(`document.querySelectorAll("select").length`), 0);
  assert.deepEqual(await page.eval("globalThis.__problems"), []);
});

test("with a thread of the panel's bot open the foot is that thread's composer, and a box ticks into its draft", async () => {
  const talk = await show({ open: true });
  const place = { channel: talk.channel.id, thread: talk.prompt.key };
  await page.click(".test-tick");
  const [tick] = await called("tickDraft");
  assert.deepEqual(tick, { place, source: SOURCE, item: ITEMS[0], on: true });
  assert.deepEqual(
    (await calls(page, "draft")).map((one) => (one as { place: PlaceRef }).place),
    [place],
  );
  assert.deepEqual(await calls(page, "addressDraft"), [], "a thread's draft takes no label");
});

test("the ticked items are chips by their names, each unticked by its button, and the list's boxes show them", async () => {
  const talk = await show();
  const place = { channel: talk.channel.id, panel: true, bot: BOT_ID };
  assert.equal((await texts(CHIP)).length, 0);
  await told(place, { label: BOT_ID, refs: { source: SOURCE, items: ITEMS } });
  const names = await texts(`${CHIP} .pd-ref-name`);
  assert.deepEqual(names.slice(1), ["PR #18", "Issue #4", "0123456"]);
  assert.deepEqual(
    await labels(`${CHIP} button`),
    names.map((name) => `Remove ${name}`),
  );
  assert.equal(await page.style(`${CHIP} button`, "cursor"), "pointer");
  // The file's name is drawn as text: no element comes of it, and a direction override is written as its number.
  assert.equal(await page.eval(`document.querySelectorAll(".pd-composer-refs img").length`), 0);
  assert.ok(names[0]?.startsWith("<img src=x onerror=alert(1)>"), names[0]);
  assert.ok(!names[0]?.includes("\u202E"), names[0]);
  assert.deepEqual(
    await page.eval(`[...document.querySelectorAll(".test-tick")].map((e) => e.checked)`),
    [true, true, true, true],
  );
  await page.click(`${CHIP}:nth-child(2) button`);
  const [untick] = await called("tickDraft");
  assert.deepEqual(untick, { place, source: SOURCE, item: ITEMS[1], on: false });
});

test("with no thread open a box of the list ticks its item into the new thread's draft", async () => {
  const talk = await show();
  await page.click(".test-tick");
  const [tick] = await called("tickDraft");
  assert.deepEqual(tick, {
    place: { channel: talk.channel.id, panel: true, bot: BOT_ID },
    source: SOURCE,
    item: ITEMS[0],
    on: true,
  });
});

test("the panel draws its own message's row, and the channel's composer does not draw it", async () => {
  const talk = await show();
  const channel = talk.channel.id;
  const name = "cd".repeat(16);
  await told(
    { channel, panel: true, bot: BOT_ID },
    { entries: [{ id: "e1", text: "Review", label: BOT_ID, phase: "queued", name }] },
  );
  const item: OutboxItem = {
    name,
    ...head("prompt"),
    to: BOT_ID,
    content: JSON.stringify({ text: "Review" }),
    state: "waiting",
    files: [],
  };
  await page.emit("link:channels", {
    outboxes: { [channel]: [item] },
    undelivered: {},
  } as never);
  await page.until(`document.querySelectorAll(".pd-panel-pending .pd-pending").length === 1`);
  await page.eval(`showCard(${literal({ channel })})`);
  await page.until(`document.querySelector(".pd-panel-composer") === null`);
  await frames(page);
  assert.deepEqual(await texts(".pd-pending"), []);
});

test("a panel's new thread draws each sending prompt's head, each a thread of its own; its open thread joins them", async () => {
  const at = Date.now();
  const entries = (["one", "two"] as const).map((text) => ({
    id: text,
    text,
    label: BOT_ID,
    phase: "calling" as const,
    at,
  }));
  const heads = () =>
    page.eval<boolean[]>(
      `[...document.querySelectorAll(".pd-panel-pending .pd-pending")].map((row) => row.querySelector(".pd-msg-head") !== null)`,
    );
  const fresh = await show();
  await told({ channel: fresh.channel.id, panel: true, bot: BOT_ID }, { entries });
  await page.until(`document.querySelectorAll(".pd-panel-pending .pd-pending").length === 2`);
  assert.deepEqual(await heads(), [true, true]);
  const open = await show({ open: true });
  await told({ channel: open.channel.id, thread: open.prompt.key }, { entries });
  await page.until(`document.querySelectorAll(".pd-panel-pending .pd-pending").length === 2`);
  assert.deepEqual(await heads(), [true, false]);
});

test("at 320 px `Send in a new thread` stands under the field, and no button leaves the card", async () => {
  const { channel, prompt } = await show({ open: true, width: 320 });
  const refs = { source: SOURCE, items: ITEMS.slice(1) };
  await told({ channel: channel.id, thread: prompt.key }, { refs });
  const outside = await page.eval<string[]>(
    `((card) => { const edge = card.getBoundingClientRect(); return [...card.querySelectorAll(".pd-composer-tools button")].filter((b) => !b.closest("[popover]") && (b.getBoundingClientRect().right > edge.right || b.getBoundingClientRect().left < edge.left)).map((b) => b.getAttribute("aria-label") ?? b.textContent); })(document.querySelector(".pd-composer-card"))`,
  );
  assert.deepEqual(outside, []);
  assert.equal(
    await page.eval(`document.querySelector(".pd-composer-tools").hasAttribute("data-grown")`),
    true,
  );
});

test("a thread's composer with ticked items offers Send in a new thread, which sends the draft there", async () => {
  const { channel, prompt } = await show({ open: true });
  const place = { channel: channel.id, thread: prompt.key };
  const button = ".pd-composer-end > .pd-button";
  assert.equal(await page.eval(`document.querySelector(${literal(button)})`), null, "no item yet");
  const refs = { source: SOURCE, items: ITEMS.slice(1) };
  await page.set({
    draft: { ...DRAFT, refs },
    sendDraft: { is: "sent", entry: "e1", generation: 2 },
    askSetup: { is: "opened" },
    askStart: { is: "opened" },
  });
  await told(place, { refs });
  assert.equal(await page.text(button), "Send in a new thread");
  assert.equal(await page.style(button, "cursor"), "pointer");
  await page.click(button);
  await waitFor("the send", async () => {
    const made = [
      ...(await calls(page, "sendDraft")),
      ...(await calls(page, "askStart")),
      ...(await calls(page, "askSetup")),
    ] as { place: PlaceRef; newThread?: boolean }[];
    return made.length === 1 && made[0]?.newThread === true && made[0].place.thread === prompt.key;
  });
});
