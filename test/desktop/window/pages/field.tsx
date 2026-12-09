// The field's renderer and selection map on the real web platform under the app's content policy (plan 12.6): the test draws
// models, re-draws them with some blocks kept, writes and reads the DOM selection, and reads the answers back.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import "../../../../desktop/pages/composer/field/field.css";
import {
  block,
  type Doc,
  doc,
  type Marks,
  type Pos,
  run,
  type Selection,
  sel,
} from "../../../../desktop/pages/composer/field/model.ts";
import { Renderer } from "../../../../desktop/pages/composer/field/render.ts";
import {
  fromDom,
  readSelection,
  toDom,
  writeSelection,
} from "../../../../desktop/pages/composer/field/selection.ts";
import { Markdown } from "../../../../desktop/pages/shared/markdown/view.tsx";

type RunSpec = readonly [text: string, marks?: Marks, atom?: string];
type BlockSpec = readonly [type: Parameters<typeof block>[0], runs: readonly RunSpec[]];
type Edit =
  | { replace: number; block: BlockSpec }
  | { insert: number; block: BlockSpec }
  | { remove: number };

declare global {
  var ready: boolean;
  var draw: (blocks: readonly BlockSpec[]) => void;
  var change: (edit: Edit) => void;
  var redraw: () => void;
  var remember: () => void;
  var same: (before: number, after: number) => boolean;
  var observe: () => void;
  var mutated: () => { type: string; line: number; name: string | null }[];
  var inventory: () => { elements: string[]; attributes: string[]; styled: number; text: string };
  var shape: () => { tag: string; parent: string }[];
  var unmarked: () => { index: number; style: string }[];
  var put: (s: { a: Pos; f: Pos }) => boolean;
  var writes: () => number;
  var got: () => Selection | null;
  var domPoint: (p: Pos) => { text: string; offset: number; node: string };
  var back: (p: Pos) => Pos | null;
  var rawSelect: (path: readonly number[], offset: number) => Selection | null;
  var rawRange: (
    from: readonly [readonly number[], number],
    to: readonly [readonly number[], number],
  ) => Selection | null;
  var clear: () => void;
  var view: (markdown: string) => void;
  var computed: (selector: string, properties: readonly string[]) => Record<string, string>;
  var selectPast: (
    b: number,
    o: number,
    fresh?: boolean,
  ) => { text: string; offset: number; node: string };
}

const root = document.createElement("div");
root.className = "pd-field";
root.contentEditable = "true";
document.body.append(root);

const renderer = new Renderer(root, (id) => {
  const chip = document.createElement("span");
  chip.className = "chip";
  chip.textContent = `[${id}]`;
  return chip;
});

let current: Doc = doc([]);
const toBlock = ([type, runs]: BlockSpec) =>
  block(
    type,
    runs.map(([text, marks, atom]) => run(text, marks, atom)),
  );

globalThis.draw = (blocks) => {
  current = doc(blocks.map(toBlock));
  renderer.render(current);
};

globalThis.change = (edit) => {
  const blocks = [...current.blocks];
  if ("replace" in edit) blocks[edit.replace] = toBlock(edit.block);
  else if ("insert" in edit) blocks.splice(edit.insert, 0, toBlock(edit.block));
  else blocks.splice(edit.remove, 1);
  current = doc(blocks);
  renderer.render(current);
};

globalThis.redraw = () => renderer.render(current);

let remembered: HTMLElement[] = [];
globalThis.remember = () => {
  remembered = [...renderer.lines];
};
globalThis.same = (before, after) => remembered[before] === renderer.lines[after];

// The observer's callback runs at the end of the task that made the records, before the test's next call: it keeps them.
const log: MutationRecord[] = [];
const observer = new MutationObserver((records) => log.push(...records));
globalThis.observe = () => {
  observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
};
/** The records since the last call, each with the index of the line it fell in (-1 for the field or a list element). */
globalThis.mutated = () =>
  [...log.splice(0), ...observer.takeRecords()].map((record) => {
    let line: Node | null = record.target;
    while (line && !renderer.index.has(line)) line = line.parentNode;
    // A removed line is gone from the index: its record's target is its list or the field.
    return {
      type: record.type,
      line: line ? (renderer.index.get(line) as number) : -1,
      name: record.attributeName,
    };
  });

globalThis.inventory = () => {
  const elements = new Set<string>();
  const attributes = new Set<string>();
  let styled = 0;
  for (const el of root.querySelectorAll("*")) {
    elements.add(el.localName);
    for (const name of el.getAttributeNames()) attributes.add(`${el.localName}[${name}]`);
    if (el.hasAttribute("style") || (el as HTMLElement).style.length > 0) styled++;
  }
  return {
    elements: [...elements].sort(),
    attributes: [...attributes].sort(),
    styled,
    text: root.textContent ?? "",
  };
};

globalThis.shape = () =>
  renderer.lines.map((line) => ({
    tag: line.localName,
    parent: line.parentElement === root ? "root" : (line.parentElement?.localName ?? ""),
  }));

globalThis.unmarked = () =>
  renderer.lines.flatMap((line, index) =>
    line.classList.contains("unmarked")
      ? [{ index, style: getComputedStyle(line).listStyleType }]
      : [],
  );

// The selection: writes are counted at the platform's own call.
let calls = 0;
const original = Selection.prototype.setBaseAndExtent;
Selection.prototype.setBaseAndExtent = function (...args: Parameters<typeof original>) {
  calls++;
  return original.apply(this, args);
};
globalThis.writes = () => calls;
globalThis.put = (s) => writeSelection(renderer, sel(s.a, s.f));
globalThis.got = () => readSelection(renderer);
globalThis.domPoint = (p) => {
  const { node, offset } = toDom(renderer, p);
  return {
    text: node.nodeType === Node.TEXT_NODE ? (node as Text).data : "",
    offset,
    node: node.nodeName.toLowerCase(),
  };
};
globalThis.back = (p) => {
  const { node, offset } = toDom(renderer, p);
  return fromDom(renderer, node, offset);
};

/** The node at `path` of child indexes from the field. */
const at = (path: readonly number[]): Node =>
  path.reduce<Node>((n, i) => n.childNodes[i] as Node, root);
globalThis.rawSelect = (path, offset) => {
  const node = at(path);
  getSelection()?.setBaseAndExtent(node, offset, node, offset);
  return readSelection(renderer);
};
globalThis.rawRange = ([fromPath, fromOffset], [toPath, toOffset]) => {
  getSelection()?.setBaseAndExtent(at(fromPath), fromOffset, at(toPath), toOffset);
  return readSelection(renderer);
};
globalThis.clear = () => getSelection()?.removeAllRanges();

// The message view beside the field, to compare what each draws: the field's type follows the message view's rules.
const shown = document.createElement("div");
shown.id = "view";
document.body.append(shown);
const viewRoot = createRoot(shown);
globalThis.view = (markdown) =>
  flushSync(() => viewRoot.render(createElement(Markdown, { text: markdown })));
globalThis.computed = (selector, properties) => {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`no element for ${selector}`);
  const style = getComputedStyle(el);
  return Object.fromEntries(properties.map((p) => [p, style.getPropertyValue(p)]));
};
/** `toDom` of a position, on the field drawn so far or, with `fresh`, on a renderer that has drawn nothing. */
globalThis.selectPast = (b, o, fresh) => {
  const target = fresh
    ? new Renderer(document.createElement("div"), () => document.createElement("span"))
    : renderer;
  const { node, offset } = toDom(target, { b, o });
  return {
    text: node.nodeType === Node.TEXT_NODE ? (node as Text).data : "",
    offset,
    node: node === target.root ? "root" : node.nodeName.toLowerCase(),
  };
};

document.documentElement.dataset.ready = "true";
globalThis.ready = true;
