/**
 * The field's renderer (plan 12.6, port of probe C's `c-render`): the model's blocks as DOM, one element per block, built with
 * `createElement` and text nodes only (no HTML string, no `style` attribute: the look is the classes of `field.css`). A block whose
 * object is the one already drawn keeps its element, so an edit rewrites the line it changed and the rest is at most moved; list
 * items sit in one `ul` or `ol` for each run of items of a kind. A chip is an element the caller makes for an atom id.
 */

import { type Block, type BlockType, type Doc, lengthOf, type Run } from "./model.ts";

/** What the field's input unit gives the renderer to draw an atom: the element of the chip with the id `atom`. */
export type ChipFactory = (atom: string) => HTMLElement;

/** The attribute that names a chip's atom id; the selection map tells a chip by it. */
export const CHIP_ATTRIBUTE = "data-atom";

/** The class of an empty last item: Swift draws no marker for the empty last paragraph. */
export const UNMARKED = "unmarked";

const TAG: Record<BlockType, string> = {
  p: "div",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  bullet: "li",
  number: "li",
  quote: "blockquote",
  code: "pre",
};
const LIST: Partial<Record<BlockType, string>> = { bullet: "ul", number: "ol" };

/** Marks wrap a run from the inside out in this order, so that a link is the outermost element and a code span the innermost. */
const WRAPS = [
  ["code", "code"],
  ["em", "em"],
  ["strong", "strong"],
  ["strike", "del"],
] as const;

/** A link drawn is a web address: nothing else is given to `href`, whatever a model holds. */
const WEB = /^https?:\/\//i;

function runNode(r: Run, chip: ChipFactory): Node {
  let node: Node;
  if (r.atom !== undefined) {
    const el = chip(r.atom);
    el.setAttribute(CHIP_ATTRIBUTE, r.atom);
    el.setAttribute("contenteditable", "false");
    node = el;
  } else {
    node = document.createTextNode(r.text);
  }
  for (const [mark, tag] of WRAPS) {
    if (!r.marks[mark]) continue;
    const el = document.createElement(tag);
    el.append(node);
    node = el;
  }
  if (r.marks.link) {
    const a = document.createElement("a");
    if (WEB.test(r.marks.link)) a.setAttribute("href", r.marks.link);
    a.append(node);
    node = a;
  }
  return node;
}

/** The element of one block; an empty one holds a `br`, which gives the line its height and a place for the caret. */
export function lineElement(b: Block, chip: ChipFactory): HTMLElement {
  const el = document.createElement(TAG[b.type]);
  if (b.runs.length === 0) el.append(document.createElement("br"));
  else for (const r of b.runs) el.append(runNode(r, chip));
  return el;
}

/** Makes `parent`'s children exactly `wanted`, touching only what differs. */
function place(parent: Node, wanted: readonly Node[]): void {
  const keep = new Set<Node>(wanted);
  for (const child of [...parent.childNodes]) if (!keep.has(child)) parent.removeChild(child);
  wanted.forEach((node, i) => {
    const at = parent.childNodes[i];
    if (at !== node) parent.insertBefore(node, at ?? null);
  });
}

export class Renderer {
  /** The drawn blocks and their elements, in order; a null block is one to build again. */
  private blocks: (Block | null)[] = [];
  /** The element of each drawn block. */
  lines: HTMLElement[] = [];
  /** The block index of each element, for the selection map. */
  index = new Map<Node, number>();

  readonly root: HTMLElement;
  private readonly chip: ChipFactory;

  constructor(root: HTMLElement, chip: ChipFactory) {
    this.root = root;
    this.chip = chip;
  }

  /** Forgets the element of block `b`, so that the next render builds it again (after the engine wrote into it). */
  invalidate(b: number): void {
    if (this.blocks[b]) this.blocks[b] = null;
  }

  /** Draws `d`: a block that is the object already drawn keeps its element, any other is built. */
  render(d: Doc): void {
    const old = new Map<Block, HTMLElement>();
    this.blocks.forEach((b, i) => {
      if (b) old.set(b, this.lines[i] as HTMLElement);
    });
    const lines = d.blocks.map((b) => {
      const kept = old.get(b);
      if (kept) {
        // One object twice in a document (the same line typed by copy) has one element only the first time.
        old.delete(b);
        return kept;
      }
      return lineElement(b, this.chip);
    });
    // The top level: each block's element, or one list element per run of items of one kind.
    const top: HTMLElement[] = [];
    const used = new Set<Node>();
    for (let i = 0; i < d.blocks.length; ) {
      const type = (d.blocks[i] as Block).type;
      const list = LIST[type];
      if (!list) {
        top.push(lines[i] as HTMLElement);
        i++;
        continue;
      }
      let j = i;
      while (j < d.blocks.length && (d.blocks[j] as Block).type === type) j++;
      const items = lines.slice(i, j);
      const container =
        items
          .map((li) => li.parentNode)
          .find(
            (p): p is HTMLElement =>
              p instanceof HTMLElement &&
              p.localName === list &&
              p.parentNode === this.root &&
              !used.has(p),
          ) ?? document.createElement(list);
      used.add(container);
      place(container, items);
      top.push(container);
      i = j;
    }
    place(this.root, top);
    d.blocks.forEach((b, i) => {
      const unmarked = i === d.blocks.length - 1 && !!LIST[b.type] && lengthOf(b) === 0;
      const el = lines[i] as HTMLElement;
      if (el.classList.contains(UNMARKED) !== unmarked) el.classList.toggle(UNMARKED, unmarked);
    });
    this.blocks = [...d.blocks];
    this.lines = lines;
    this.index = new Map(lines.map((l, i) => [l, i]));
  }
}
