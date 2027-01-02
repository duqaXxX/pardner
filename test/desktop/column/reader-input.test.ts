/** What of the reader's input gives up a list's hold of a row, or the opening that waits for one (`shared/column/reader-input.ts`). */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

let page = new EventTarget();
Object.assign(globalThis, {
  addEventListener: (...args: Parameters<EventTarget["addEventListener"]>) =>
    page.addEventListener(...args),
  removeEventListener: (...args: Parameters<EventTarget["removeEventListener"]>) =>
    page.removeEventListener(...args),
});
type Listen = (give: () => void) => () => void;
// By its address: the module is the page's, whose events these types do not know.
const { onReaderInput, onRevealInput } = (await import(
  new URL("../../../app/pages/shared/column/reader-input.ts", import.meta.url).href
)) as Record<"onReaderInput" | "onRevealInput", Listen>;

beforeEach(() => {
  page = new EventTarget();
});

const fire = (type: string, detail = 0) =>
  page.dispatchEvent(Object.defineProperty(new Event(type), "detail", { value: detail }));

/** How many times `listen` tells of what `act` does. */
function given(listen: Listen, act: () => void): number {
  let times = 0;
  const off = listen(() => times++);
  act();
  off();
  act();
  return times;
}

test("the wheel, a key and a first press give up a search result's message", () => {
  for (const [type, detail] of [["wheel"], ["keydown"], ["mousedown", 1]] as const)
    assert.equal(
      given(onReaderInput, () => fire(type, detail)),
      1,
      type,
    );
});

test("a press whose `pointerdown` a request card's button cancels gives it up: no `mousedown` comes, the `click` does", () => {
  const press = () => {
    fire("pointerdown");
    fire("pointerup");
    fire("click", 1);
  };
  assert.equal(given(onReaderInput, press), 1);
  assert.equal(given(onRevealInput, press), 1);
});

test("a secondary press the card cancels gives it up by its menu", () => {
  const press = () => {
    fire("pointerdown");
    fire("contextmenu");
  };
  assert.equal(given(onReaderInput, press), 1);
});

test("the second press of the double click that opened the result does not", () => {
  const second = () => {
    fire("pointerdown");
    fire("mousedown", 2);
    fire("pointerup");
    fire("click", 2);
  };
  assert.equal(given(onReaderInput, second), 0);
});
