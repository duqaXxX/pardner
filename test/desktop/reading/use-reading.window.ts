/**
 * `useReading` in a real page (plan 2.5): a selector that returns a new object at each call renders its component once for each snapshot and
 * no more, one that closes over a prop is run again when the prop changes with no event, and what it gave is kept while neither changed.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";

const ONE = "01".repeat(32);
const TWO = "02".repeat(32);

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());
beforeEach(async () => {
  await page.load("reading-hook.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
  await shows("none 0");
});

const shows = (text: string) =>
  page.until(`document.querySelector("#shown")?.textContent === ${literal(text)}`);
const renders = () => page.eval<number>("shownRenders()");
const problems = () => page.eval<string[]>("__problems");

test("a composite selector renders its component once for each new snapshot", async () => {
  assert.equal(await renders(), 1, "a store that changed nothing");
  // No render to wait for: one made for these would be counted with the next one's.
  await page.eval("tellNothing()");
  await page.eval(`deliverTo(${literal(ONE)})`);
  await shows("none 1");
  assert.equal(await renders(), 2, "the delivery, and nothing for the events that changed nothing");
  await page.eval("tellElsewhere()");
  await page.eval(`deliverTo(${literal(ONE)})`);
  await shows("none 2");
  assert.equal(await renders(), 4, "one for each snapshot");
  assert.deepEqual(await problems(), []);
});

test("a prop changed with no event is selected again", async () => {
  await page.eval(`nameChannel(${literal(ONE)}, "one")`);
  await shows("one 0");
  await page.eval(`nameChannel(${literal(TWO)}, "two")`);
  await page.eval(`showChannel(${literal(TWO)})`);
  await shows("two 0");
  await page.eval(`showChannel(${literal(ONE)})`);
  await shows("one 0");
  assert.deepEqual(await problems(), []);
});

test("the same snapshot and the same selector give the same object", async () => {
  await page.eval("renderKept()");
  await page.until(`document.querySelector("#turn").textContent === "1"`);
  assert.deepEqual(await page.eval("keptGiven()"), { renders: 2, objects: 1 });
  await page.eval(`nameChannel(${literal(ONE)}, "one")`);
  await shows("one 0");
  assert.deepEqual(await page.eval("keptGiven()"), { renders: 3, objects: 2 }, "a new snapshot");
  assert.deepEqual(await problems(), []);
});
