/**
 * What the selection's and the menus' window tests have in common: the column's harness page with a talk in it, points on the words it
 * drew, real presses and drags, and what the page's selection holds.
 */
import type { Fixtures } from "../fake-host.ts";
import type { Ref } from "../rows/session.ts";
import { keyOf } from "../rows/session.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { devices, frames } from "../window/shell.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "./data.ts";
import type { Given } from "./given.ts";

export const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
/** The text of the message `ref`, its unit of selection. */
export const body = (ref: Ref) => `${block(ref)} .pd-msg-body`;

/** A talk that holds no message yet. */
export function emptied(from = 1): Talk {
  const talk = new Talk();
  talk.views.length = 0;
  talk.position = from;
  return talk;
}

export async function column(
  page: Page,
  talk: Talk,
  given: Partial<Given> = {},
  fixtures: Fixtures = {},
) {
  await page.load("conversation.html", {
    writeClipboard: undefined,
    floor: null,
    page: { is: "asked", page: 1 },
    drop: undefined,
    ...fixtures,
  });
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:devices", devices());
  await page.emit("link:reading", delivered(talk));
  await page.eval(`void showColumn(${literal({ channel: CHANNEL_ID, bots: [BOT_ID], ...given })})`);
  await page.until("document.querySelector('.pd-block') !== null");
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
}

export interface Point {
  x: number;
  y: number;
}

/** A point on the first character of `word` in what `selector` names, or on its last (`end`). */
export const at = (page: Page, selector: string, word: string, end = false) =>
  page.eval<Point>(
    `(() => { const walk = document.createTreeWalker(document.querySelector(${literal(selector)}), NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const from = node.data.indexOf(${literal(word)});
        if (from < 0) continue;
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, from + ${word.length});
        const r = range.getBoundingClientRect();
        return { x: Math.round(${end} ? r.right - 1 : r.left + 1), y: Math.round(r.top + r.height / 2) };
      }
      throw new Error("no " + ${literal(word)}); })()`,
  );

/** A point in the first element `selector` names, `x` from its left and halfway down. */
export const inside = (page: Page, selector: string, x = 5) =>
  page.eval<Point>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return { x: Math.round(r.left + ${x}), y: Math.round(r.top + r.height / 2) }; })()`,
  );

/** The page has drawn what the system's input did to it: the driver returns once the page has had the event. */
const heard = (page: Page) => frames(page);

export async function press(page: Page, point: Point, button: "left" | "right" = "left") {
  await page.mouse("move", point.x, point.y, { button: "none" });
  await page.mouse("down", point.x, point.y, { button });
  await page.mouse("up", point.x, point.y, { button });
  await heard(page);
}

export async function drag(page: Page, from: Point, to: Point) {
  await page.mouse("move", from.x, from.y, { button: "none" });
  await page.mouse("down", from.x, from.y);
  await page.mouse("move", Math.round((from.x + to.x) / 2), Math.round((from.y + to.y) / 2));
  await page.mouse("move", to.x, to.y);
  await page.mouse("up", to.x, to.y);
  await heard(page);
}

export async function shiftClick(page: Page, { x, y }: Point) {
  await page.mouse("down", x, y, { shift: true });
  await page.mouse("up", x, y, { shift: true });
  await heard(page);
}

export const selected = (page: Page) => page.eval<string>("getSelection().toString()");

/** The blocks that hold the two ends of the selection, by their message's key. */
export const ends = (page: Page) =>
  page.eval<(string | null)[]>(
    `(() => { const s = getSelection(); return [s.anchorNode, s.focusNode].map((node) =>
      (node?.nodeType === 3 ? node.parentElement : node)?.closest(".pd-block")?.dataset.message ?? null); })()`,
  );

/** What a copy would put on the clipboard, with a `DataTransfer` of the test's own: the system's is never touched. */
export const copy = (page: Page) =>
  page.eval<{ taken: boolean; types: string[]; text: string }>(
    `(() => { const data = new DataTransfer();
      const event = new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true });
      const from = getSelection().anchorNode;
      ((from?.nodeType === 3 ? from.parentElement : from) ?? document.body).dispatchEvent(event);
      return { taken: event.defaultPrevented, types: [...data.types], text: data.getData("text/plain") }; })()`,
  );
