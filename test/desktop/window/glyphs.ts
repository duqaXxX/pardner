/** Where the characters of a drawn text stand, to tell the drawn order from the logical one. */
import assert from "node:assert/strict";
import { literal, type Page } from "./page-driver.ts";

/** Each UTF-16 unit of the text of the first element of `selector` stands after the one before it: to its right, or on a lower line. */
export async function drawnInOrder(page: Page, selector: string): Promise<void> {
  const [units, out] = await page.eval<[number, number[]]>(`(() => {
    const walk = document.createTreeWalker(document.querySelector(${literal(selector)}), NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const out = [];
    let units = 0;
    let last;
    for (let node = walk.nextNode(); node; node = walk.nextNode())
      for (let at = 0; at < node.data.length; at++, units++) {
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const box = range.getBoundingClientRect();
        const next = { left: box.left, middle: box.top + box.height / 2 };
        if (last && !(next.middle > last.middle + 4 || next.left >= last.left)) out.push(units);
        last = next;
      }
    return [units, out];
  })()`);
  assert.ok(units > 0, `no text in ${selector}`);
  assert.deepEqual(out, [], `units drawn before the one they follow in ${selector}`);
}
