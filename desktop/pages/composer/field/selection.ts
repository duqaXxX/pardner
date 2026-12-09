/**
 * The field's selection map (plan 12.6, port of probe C's `c-selection`): a model position to a DOM point and back, through the
 * renderer's elements, and the DOM `Selection` written from the model's and read for it. A point the engine puts where the model has
 * none (inside a chip, on the field or on a list element, before a line's `br`) is read as the nearest model position.
 */

import { type Pos, pos, type Selection, sameSel, sel } from "./model.ts";
import { CHIP_ATTRIBUTE, type Renderer } from "./render.ts";

/** A point of the DOM. */
export interface Point {
  readonly node: Node;
  readonly offset: number;
}

const isElement = (n: Node): n is Element => n.nodeType === Node.ELEMENT_NODE;
const isChip = (n: Node): boolean => isElement(n) && n.hasAttribute(CHIP_ATTRIBUTE);
const indexIn = (n: Node): number => Array.prototype.indexOf.call(n.parentNode?.childNodes, n);

/** The model offset in `line` of the DOM point (`node`, `offset`): text counts its length, a chip one. */
function offsetIn(line: Node, node: Node, offset: number): number {
  let acc = 0;
  let found: number | null = null;
  const walk = (el: Node): boolean => {
    for (let i = 0; i < el.childNodes.length; i++) {
      if (el === node && i === offset) {
        found = acc;
        return true;
      }
      const c = el.childNodes[i] as Node;
      if (c.nodeType === Node.TEXT_NODE) {
        const data = (c as Text).data;
        if (c === node) {
          found = acc + Math.min(offset, data.length);
          return true;
        }
        acc += data.length;
      } else if (isChip(c)) {
        if (c === node || c.contains(node)) {
          found = acc + (c === node && offset === 0 ? 0 : 1);
          return true;
        }
        acc += 1;
      } else if (isElement(c) && walk(c)) return true;
    }
    if (el === node && offset >= el.childNodes.length) {
      found = acc;
      return true;
    }
    return false;
  };
  walk(line);
  return found ?? acc;
}

const lineLength = (line: Node): number => offsetIn(line, line, line.childNodes.length);

/** The model position of a DOM point, or null when it is outside the field. */
export function fromDom(r: Renderer, node: Node | null, offset: number): Pos | null {
  if (!node || !(node === r.root || r.root.contains(node))) return null;
  let line: Node | null = node;
  while (line && line !== r.root && !r.index.has(line)) line = line.parentNode;
  if (line && line !== r.root)
    return pos(r.index.get(line) as number, offsetIn(line, node, offset));
  // On the field or on a list element: the line the point stands before, or the end of the one before it.
  let container: Node = node;
  let at = offset;
  if (node.nodeType === Node.TEXT_NODE) {
    container = node.parentNode as Node;
    at = indexIn(node);
  }
  const lineIn = (n: Node, fromEnd: boolean): Node | null => {
    if (r.index.has(n)) return n;
    const children = [...n.childNodes];
    return (fromEnd ? children.reverse() : children).find((c) => r.index.has(c)) ?? null;
  };
  for (let i = at; i < container.childNodes.length; i++) {
    const l = lineIn(container.childNodes[i] as Node, false);
    if (l) return pos(r.index.get(l) as number, 0);
  }
  for (let i = Math.min(at, container.childNodes.length) - 1; i >= 0; i--) {
    const l = lineIn(container.childNodes[i] as Node, true);
    if (l) return pos(r.index.get(l) as number, lineLength(l));
  }
  if (container !== r.root && container.parentNode)
    return fromDom(r, container.parentNode, indexIn(container));
  return pos(0, 0);
}

/**
 * The DOM point of a model position: inside a text node when one holds it (the end of the earlier one at a boundary). A position
 * past the lines last drawn (the model moved on before the next render) is the end of the last line, or the start of the field
 * when none is drawn.
 */
export function toDom(r: Renderer, p: Pos): Point {
  const last = r.lines.length - 1;
  if (last < 0) return { node: r.root, offset: 0 };
  const line = r.lines[Math.min(p.b, last)] as HTMLElement;
  const o = p.b > last ? lineLength(line) : p.o;
  const leaves: Node[] = [];
  const collect = (el: Node): void => {
    for (const c of el.childNodes) {
      if (c.nodeType === Node.TEXT_NODE || isChip(c)) leaves.push(c);
      else if (isElement(c)) collect(c);
    }
  };
  collect(line);
  let acc = 0;
  for (let i = 0; i < leaves.length; i++) {
    const leaf = leaves[i] as Node;
    if (leaf.nodeType === Node.TEXT_NODE) {
      const length = (leaf as Text).data.length;
      if (o <= acc + length) return { node: leaf, offset: o - acc };
      acc += length;
    } else {
      const parent = leaf.parentNode as Node;
      if (o === acc) return { node: parent, offset: indexIn(leaf) };
      acc += 1;
      const next = leaves[i + 1];
      if (o === acc && !(next && next.nodeType === Node.TEXT_NODE))
        return { node: parent, offset: indexIn(leaf) + 1 };
    }
  }
  return { node: line, offset: leaves.length === 0 ? 0 : line.childNodes.length };
}

/** The model's selection for the DOM's, or null when there is none or it is not in the field. */
export function readSelection(r: Renderer): Selection | null {
  const s = getSelection();
  if (!s || s.rangeCount === 0) return null;
  const a = fromDom(r, s.anchorNode, s.anchorOffset);
  const f = fromDom(r, s.focusNode, s.focusOffset);
  return a && f ? sel(a, f) : null;
}

/**
 * Puts the model's selection in the DOM, and only when the DOM's differs: a write fires `selectionchange` and moves a caret the
 * engine may be about to use. Returns whether it wrote.
 */
export function writeSelection(r: Renderer, s: Selection): boolean {
  const now = readSelection(r);
  if (now && sameSel(now, s)) return false;
  const a = toDom(r, s.a);
  const f = toDom(r, s.f);
  getSelection()?.setBaseAndExtent(a.node, a.offset, f.node, f.offset);
  return true;
}
