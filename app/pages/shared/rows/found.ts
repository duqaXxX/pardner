/**
 * The words of a search marked in the step that holds them (#608), by the CSS Custom Highlight API: ranges over the text as drawn, so
 * that no element is made or moved under React. What keeps a marked word out of sight is opened, and a list reads where the first stands.
 */
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { highlights } from "../match.ts";

/** The step a search hit is, by its `callKey`, and the words searched: one object for each opening. */
export interface Found {
  readonly line: string;
  readonly words: string;
}

/** The name `::highlight()` draws the words by (`detail.css`). */
export const FOUND = "pd-found";

// The words of the app's own inside a step: no hit is one of them.
const OWN = ".pd-detail-label, .pd-detail-more, .pd-body-foot, .pd-body-number, .pd-diff-number";

/** One highlight for the page, which every row adds its ranges to. */
function marked(): Highlight {
  let highlight = CSS.highlights.get(FOUND);
  if (!highlight) {
    highlight = new Highlight();
    CSS.highlights.set(FOUND, highlight);
  }
  return highlight;
}

/** The ranges of `root`'s text that `words` match, as the search matches them, also across elements. */
function rangesIn(root: Element, words: string): Range[] {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: { node: Text; from: number }[] = [];
  let all = "";
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    if (node.parentElement?.closest(OWN)) continue;
    texts.push({ node, from: all.length });
    all += node.data;
  }
  let at = 0;
  // The text node that holds the unit at `offset`; the offsets asked only grow.
  const holding = (offset: number) => {
    while (at + 1 < texts.length && (texts[at + 1] as { from: number }).from <= offset) at++;
    return texts[at] as { node: Text; from: number };
  };
  return highlights(all, words).map(([from, to]) => {
    const range = document.createRange();
    const first = holding(from);
    range.setStart(first.node, from - first.from);
    const last = holding(to - 1);
    range.setEnd(last.node, to - last.from);
    return range;
  });
}

/** Marks `words` in the element `node` holds, again after each change of its text; none without words. */
export function useFound(node: RefObject<Element | null>, words: string | undefined): void {
  useLayoutEffect(() => {
    const root = node.current;
    if (!root || words === undefined) return;
    let ranges: Range[] = [];
    const clear = () => {
      for (const range of ranges) marked().delete(range);
    };
    const mark = () => {
      clear();
      ranges = rangesIn(root, words);
      for (const range of ranges) marked().add(range);
    };
    mark();
    const watch = new MutationObserver(mark);
    watch.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
      clear();
    };
  }, [node, words]);
}

/** Whether a match of `words` in `root`'s text is drawn where `hidden` says it is out of sight. */
export const foundWhere = (
  root: Element,
  words: string,
  hidden: (drawn: DOMRect) => boolean,
): boolean => rangesIn(root, words).some((range) => hidden(range.getBoundingClientRect()));

/** Runs `open` once for each opening of a search's hit, as soon as `ready`: what the owner closes afterwards stays closed. */
export function useOpening(found: Found | undefined, ready: boolean, open: (hit: Found) => void) {
  const done = useRef<Found>(undefined);
  useEffect(() => {
    if (!found || !ready || done.current === found) return;
    done.current = found;
    open(found);
  });
}

/** Where the first marked word of `rows`, given in the document's order, is drawn; none while they hold no mark. */
export function firstMark(rows: readonly Element[]): DOMRect | undefined {
  // A highlight's ranges stand in the order they were added, not the document's.
  const ranges = [...(CSS.highlights.get(FOUND) ?? [])] as Range[];
  for (const row of rows) {
    const drawn = ranges
      .filter((range) => row.contains(range.startContainer))
      .map((range) => range.getBoundingClientRect())
      .filter((rect) => rect.height > 0);
    if (drawn.length > 0) return drawn.reduce((a, b) => (b.top < a.top ? b : a));
  }
  return undefined;
}
