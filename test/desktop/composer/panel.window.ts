/**
 * A panel's foot in a real window, for what a unit test cannot see: the pick of `Send to`, the
 * chips of the ticked items and their remove, the list's ticks, the rows the panel alone draws, and a hostile file name that stays
 * text. The logic is `ticks.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type {
  DraftState,
  OutboxItem,
  PlaceRef,
  TickedItem,
} from "../../../desktop/host-interface.ts";
import { BOT_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, devices, frames } from "../window/shell.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(1000, 800);
});
after(() => page.close());

const DRAFT: DraftState = {
  text: "",
  markers: [],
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
  moveDraft: undefined,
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

const SELECT = 'select[aria-label="Send to"]';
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

async function show() {
  const talk = new Talk();
  talk.prompted("Fix the parser");
  await page.load("composer-card.html", ANSWERS);
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:reading", delivered(talk));
  await page.emit("link:devices", devices());
  const channel = talk.channel.id;
  // Wide enough for the four chips: the driver's click does not reach into a row it has just scrolled.
  await page.eval(
    `showCard(${literal({ channel, width: 760, panel: { bot: BOT_ID, folder: "/w", items: ITEMS } })})`,
  );
  await page.until(`document.querySelector(".pd-composer-card") !== null`);
  await frames(page);
  return talk;
}

/** What the main process tells the page of a panel place's draft. */
async function told(place: PlaceRef, state: Partial<DraftState>) {
  await page.emit("composer:changed", { place, state: { ...DRAFT, ...state } });
  await frames(page);
}

test("the foot offers a new thread and the bot's sessions, and addresses a new thread to the panel's bot", async () => {
  const talk = await show();
  assert.deepEqual(await texts(`${SELECT} option`), ["New thread", "Fix the parser", "go"]);
  assert.equal(await page.text(".pd-send-to-pick bdi"), "New thread");
  assert.equal(await page.style(SELECT, "cursor"), "pointer");
  // The select lies invisible over the chip, which draws its own arrow: the menus' look stays off it.
  assert.deepEqual(
    [
      await page.style(SELECT, "border-top-width"),
      await page.style(SELECT, "padding-right"),
      await page.style(SELECT, "background-image"),
    ],
    ["0px", "0px", "none"],
  );
  const [address] = await called("addressDraft");
  assert.deepEqual(address, {
    place: { channel: talk.channel.id, panel: true },
    source: SOURCE,
    label: BOT_ID,
  });
  assert.deepEqual(await page.eval("globalThis.__problems"), []);
});

test("picking a session moves the draft to it and shows its composer", async () => {
  const talk = await show();
  const channel = talk.channel.id;
  const thread = await page.eval<string>(
    `[...document.querySelector(${literal(SELECT)}).options].find((o) => o.textContent === "Fix the parser").value`,
  );
  await page.eval(
    `(() => { const s = document.querySelector(${literal(SELECT)}); s.value = ${literal(thread)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`,
  );
  const [move] = await called("moveDraft");
  assert.deepEqual(move, {
    from: { channel, panel: true },
    to: { channel, thread, panel: true },
  });
  await page.until(
    `document.querySelector(".pd-send-to-pick bdi").textContent === "Fix the parser"`,
  );
  const drafts = await called("draft", 2);
  assert.deepEqual(drafts.at(-1), { place: { channel, thread, panel: true } });
});

test("the ticked items are chips by their names, each unticked by its button, and the list's boxes show them", async () => {
  const talk = await show();
  const place = { channel: talk.channel.id, panel: true };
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

test("a box of the list ticks its item into the draft of the pick", async () => {
  const talk = await show();
  await page.click(".test-tick");
  const [tick] = await called("tickDraft");
  assert.deepEqual(tick, {
    place: { channel: talk.channel.id, panel: true },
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
    { channel, panel: true },
    { entries: [{ id: "e1", text: "Review", label: BOT_ID, phase: "queued", name }] },
  );
  const item: OutboxItem = {
    name,
    kind: 2,
    to: BOT_ID,
    content: JSON.stringify({ text: "Review" }),
    state: "waiting",
    files: [],
  };
  await page.emit("link:channels", {
    outboxes: { [channel]: [item] },
    undelivered: {},
    faulted: [],
  } as never);
  await page.until(`document.querySelectorAll(".pd-panel-pending .pd-pending").length === 1`);
  await page.eval(`showCard(${literal({ channel })})`);
  await page.until(`document.querySelector(".pd-panel-composer") === null`);
  await frames(page);
  assert.deepEqual(await texts(".pd-pending"), []);
});
