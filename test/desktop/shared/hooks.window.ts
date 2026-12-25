/**
 * The pages' hooks and entry in a real page (#699): a clock that leaves no timer, a read at each focus, a window's height sent once,
 * one value of the reading or of a store, the settings followed, the page's root, the close and the keys an Escape may take.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { frames, PREFS } from "../window/shell.ts";

const ONE = "01".repeat(32);
const TWO = "02".repeat(32);

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

/** A table's window, which may fit, close and read the settings; with no fixture, a request of it is refused. */
const load = async (fixtures: Parameters<Page["load"]>[1] = { prefs: PREFS }) => {
  await page.load("hooks.html", fixtures, { kind: "table" });
  await page.until("typeof drawHooks === 'function'");
};
beforeEach(() => load());

/** Draws the harness with `shown`, its `Shown`. */
const show = (shown: object) => page.eval(`drawHooks(${literal(shown)})`);
const says = (id: string, words: string) =>
  page.until(`document.querySelector(${literal(`#${id}`)})?.textContent === ${literal(words)}`);
const problems = () => page.eval<string[]>("__problems");
const draws = () => page.eval<Record<string, number>>("draws");

// MARK: the clock

const timers = () => page.eval<number[]>("timers()");
const now = () => page.eval<number>("Number(document.querySelector('#now').textContent)");

test("useNow draws again every interval, and leaves no timer after the view", async () => {
  await show({ now: { interval: 60_000 } });
  assert.deepEqual(await timers(), [60_000]);
  const first = await now();
  await page.eval("later(3_600_000), tick(60000)");
  assert.ok((await now()) >= first + 3_600_000);
  await show({ now: { interval: 1000 } });
  assert.deepEqual(await timers(), [1000], "another interval, one timer");
  await show({});
  assert.deepEqual(await timers(), []);
  assert.deepEqual(await problems(), []);
});

test("useNow draws again at a tick, also when the clock did not move", async () => {
  await show({ now: { interval: 1000 } });
  await page.eval("void (Date.now = () => 7)");
  const before = (await draws()).now as number;
  // More than one: React may draw once more at a state set to what it already holds, before it skips.
  for (let n = 0; n < 4; n++) await page.eval("tick(1000)");
  assert.equal((await draws()).now, before + 4);
});

test("useNow with no interval has no timer, and reads the time at each draw", async () => {
  await show({ now: {} });
  assert.deepEqual(await timers(), []);
  const first = await now();
  await page.eval("later(3_600_000)");
  assert.equal(await now(), first, "nothing draws it");
  await show({ now: {} });
  assert.ok((await now()) >= first + 3_600_000);
  await show({ now: { interval: 1000 } });
  await show({ now: {} });
  assert.deepEqual(await timers(), [], "a clock stopped leaves none");
});

// MARK: the read at each focus

const reads = () => page.eval<string[]>("reads");
const focus = () => page.eval("void window.dispatchEvent(new Event('focus'))");

test("useReadOnFocus reads at the start and at each focus, never at a render", async () => {
  await show({ read: { tag: "a" } });
  await says("read", "a 1");
  for (const tag of ["a", "b", "c"]) await show({ read: { tag } });
  await frames(page);
  assert.deepEqual(await reads(), ["a"], "three renders read nothing");
  await focus();
  await says("read", "c 2");
  assert.deepEqual(await reads(), ["a", "c"], "the read of the last render");
  await show({});
  await focus();
  assert.deepEqual(await reads(), ["a", "c"], "a view that left reads no more");
  assert.deepEqual(await problems(), []);
});

test("useReadOnFocus keeps the last answer after a refusal, and takes one that is set", async () => {
  await page.eval("refuseReads = true");
  await show({ read: { tag: "a" } });
  await frames(page);
  await says("read", "none");
  await page.eval("refuseReads = false");
  await focus();
  await says("read", "a 2");
  await page.eval("refuseReads = true");
  await focus();
  await frames(page);
  await says("read", "a 2");
  await page.eval("setAnswer('told')");
  await says("read", "told");
  assert.deepEqual(await problems(), [], "a refusal is dropped");
});

// MARK: the window's height

const fits = () => page.eval<number[]>("fits");
/** The heights asked once the page has been drawn again. */
const asked = async (): Promise<number[]> => {
  await frames(page);
  return fits();
};
const fitted = (heights: number[]) => page.until(`fits.join() === ${literal(heights.join())}`);

test("useWindowFit sends the sum of its parts once, and again when it changes", async () => {
  await show({ fit: { pad: 200, end: 50 } });
  await fitted([250]);
  await show({ fit: { pad: 300, end: 50 } });
  await fitted([250, 350]);
  await show({ fit: { pad: 300, end: 80 } });
  await fitted([250, 350, 380]);
  await show({ fit: { pad: 300.5, end: 90.25 } });
  await fitted([250, 350, 380, 391]);
  assert.deepEqual(await problems(), []);
});

test("useWindowFit sends no height again: not at a render, nor at a change of width", async () => {
  await show({ fit: { pad: 200, end: 50, most: 1000 } });
  await fitted([250]);
  for (let turn = 0; turn < 3; turn++) {
    await show({ fit: { pad: 200, end: 50, most: 1000 } });
    await frames(page);
  }
  assert.deepEqual(await asked(), [250], "three renders");
  await show({ fit: { pad: 200, end: 50, most: 1000, width: 320 } });
  assert.deepEqual(await asked(), [250], "a wider page of the same height");
  await show({ fit: { pad: 210, end: 40, most: 1000 } });
  assert.deepEqual(await asked(), [250], "the parts changed and their sum did not");
  await show({ fit: { pad: 260, end: 40, most: 1000 } });
  await fitted([250, 300]);
});

test("useWindowFit keeps within the heights the window takes and within `most` as it is now", async () => {
  await show({ fit: { pad: 10, end: 10 } });
  await fitted([100]);
  await show({ fit: { pad: 4500, end: 10 } });
  await fitted([100, 4000]);
  await show({ fit: { pad: 900, end: 10, most: 500 } });
  await fitted([100, 4000, 500]);
  await show({ fit: { pad: 900, end: 20, most: 600 } });
  await fitted([100, 4000, 500, 600]);
  await show({ fit: { pad: 900, end: 30, most: 9000 } });
  await fitted([100, 4000, 500, 600, 930]);
  await show({ fit: { pad: 900, end: 40, most: 50 } });
  await fitted([100, 4000, 500, 600, 930, 100]);
});

test("useWindowFit asks nothing with no `fitWindow`, and starts when it may", async () => {
  await show({ fit: { pad: 200, end: 50, bare: true } });
  assert.deepEqual(await asked(), []);
  await show({ fit: { pad: 200, end: 50 } });
  await fitted([250]);
  await show({ fit: { pad: 400, end: 50, bare: true } });
  assert.deepEqual(await asked(), [250], "with no `fitWindow` again, it observes no more");
  await show({ fit: { pad: 200, end: 50 } });
  assert.deepEqual(await asked(), [250], "the height the window already has");
  assert.deepEqual(await problems(), []);
});

test("useWindowFit drops a refusal, and asks nothing once its view left", async () => {
  await page.eval("refuseFits = true");
  await show({ fit: { pad: 200, end: 50 } });
  await fitted([250]);
  await show({});
  await page.eval("refuseFits = false");
  assert.deepEqual(await asked(), [250]);
  assert.deepEqual(await problems(), []);
});

// MARK: one value of the reading, and of a store

test("useReadingValue draws again only when its value is another", async () => {
  await show({ reading: { channel: ONE } });
  await says("value", "0");
  await page.eval(`deliverTo(${literal(TWO)})`);
  await frames(page);
  assert.equal((await draws()).value, 1, "another channel's message");
  await page.eval(`deliverTo(${literal(ONE)})`);
  await says("value", "1");
  assert.equal((await draws()).value, 2);
  await show({ reading: { channel: TWO } });
  await says("value", "1");
  assert.deepEqual(await problems(), []);
});

test("useHeld draws the value of its store, and nothing again for the same one", async () => {
  await show({ kept: true });
  await says("kept", "0");
  await page.eval("putKept(2)");
  await says("kept", "2");
  await page.eval("putSameKept()");
  assert.equal((await draws()).kept, 2);
});

// MARK: the entry

const theme = () => page.eval<string>("document.documentElement.dataset.theme");
const followed = () => page.eval<string[]>("followed");

test("followPrefs shows the appearance it is answered, then each one it hears", async () => {
  await load({ prefs: { ...PREFS, appearance: "Dark" } });
  await page.until("document.documentElement.dataset.theme === 'dark'");
  await page.emit("prefs:changed", { ...PREFS, appearance: "Light" });
  await page.until("document.documentElement.dataset.theme === 'light'");
  await page.emit("prefs:changed", { ...PREFS, appearance: "Dark" });
  await page.until("document.documentElement.dataset.theme === 'dark'");
  assert.deepEqual(await problems(), []);
});

test("hearPrefs listens before it asks, drops a refusal and never what the listener throws", async () => {
  await load({});
  await frames(page);
  assert.equal(await theme(), "light", "the page as its HTML left it");
  assert.deepEqual(await problems(), [], "no settings, and nothing unhandled");

  await page.eval("follow('answers')");
  await page.until("followed.length === 3");
  await page.eval("emitPrefs('Dark')");
  assert.deepEqual(await followed(), ["listens", "asks", "Light", "Dark"]);

  await page.eval("followed = [], follow('refused')");
  await frames(page);
  assert.deepEqual(await followed(), ["listens", "asks"]);
  assert.deepEqual(await problems(), []);

  await page.eval("followed = [], follow('throws')");
  await page.until("__problems.length > 0");
  assert.deepEqual(await problems(), ["rejection: Error: the listener failed"]);
});

test("pageRoot gives the page's root, and its error where there is none", async () => {
  assert.equal(await page.eval("rootAgain()"), "Error: the page has no #root element");
});

test("closeWindow asks the host, and drops a refusal", async () => {
  await page.eval("askClose()");
  await frames(page);
  assert.equal((await page.calls()).filter(({ method }) => method === "closeWindow").length, 1);
  assert.deepEqual(await problems(), [], "no fixture: the host refused");
});

test("takesKey leaves a key to what is open over the page, whatever the key", async () => {
  const takes = (init: object, popovers?: string, prevented?: boolean) =>
    page.eval<boolean[]>(
      `takes(${literal(init)}, ${literal(popovers)}, ${literal(prevented ?? false)})`,
    );
  const back = { key: "Escape" };
  const arrow = { key: "ArrowLeft" };
  assert.deepEqual(await takes(back), [true, true]);
  assert.deepEqual(await takes(arrow), [true, false]);
  assert.deepEqual(await takes(back, undefined, true), [false, false], "already taken");
  assert.deepEqual(await takes({ ...back, isComposing: true }), [false, false]);
  await page.eval("void document.querySelector('#manual').showPopover()");
  assert.deepEqual(await takes(arrow), [false, false]);
  assert.deepEqual(await takes(back, '[popover="auto"]'), [true, true], "a manual one is not one");
  await page.eval("void document.querySelector('#manual').hidePopover()");
  await page.eval("void document.querySelector('#auto').showPopover()");
  assert.deepEqual(await takes(back, '[popover="auto"]'), [false, false]);
  await page.eval("void document.querySelector('#auto').hidePopover()");
  await page.eval("void document.querySelector('#dialog').show()");
  assert.deepEqual(await takes(arrow), [false, false]);
  await page.press("Escape");
  assert.equal(await page.eval("escapes"), 0, "the dialog's");
  await page.eval("void document.querySelector('#dialog').close()");
  await page.press("Escape");
  assert.equal(await page.eval("escapes"), 1);
});
