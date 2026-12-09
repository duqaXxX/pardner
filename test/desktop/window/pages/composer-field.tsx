// The composer's field on the real web platform under the app's content policy (plan 12.6, U5c): `mount` makes the field as the card
// does, over a port that records what the card would hear; `core` assembles the same editor, renderer and events with the model in
// reach, which the in-page fuzz checks the DOM and the selection against. The test drives the keys and the input method itself.
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import { Editor, type FieldKey } from "../../../../desktop/pages/composer/field/editor.ts";
import {
  createField,
  type Field,
  type FieldPort,
} from "../../../../desktop/pages/composer/field/field.ts";
import { bindInput } from "../../../../desktop/pages/composer/field/input.ts";
import {
  type Block,
  boundaries,
  emptyDoc,
  type Pos,
  pos,
  sameDoc,
  sameSel,
  textOf,
} from "../../../../desktop/pages/composer/field/model.ts";
import { Renderer } from "../../../../desktop/pages/composer/field/render.ts";
import {
  fromDom,
  readSelection,
  toDom,
  writeSelection,
} from "../../../../desktop/pages/composer/field/selection.ts";

interface Config {
  /** Return sends: the card takes it and counts a send. */
  enterSends?: boolean;
  /** The bot's label is on: Backspace at the start takes it off. */
  label?: boolean;
  /** The bot list is open: it takes Return, Tab, Escape, Up and Down. */
  picking?: boolean;
  placeholder?: string;
  suggestion?: string;
  /** The composer is not ready: the field takes no edit. */
  editable?: boolean;
  /** A text longer than this is refused. */
  refuseOver?: number;
  /** Pictures the card has: id to a thumbnail address. */
  pictures?: Record<string, string>;
}

interface Api {
  mount: (config?: Config) => void;
  /** Changes what the port answers for `editable` from now on, and draws the field again as the card's `refresh` does. */
  setEditable: (editable: boolean) => void;
  field: () => Field;
  seen: () => {
    keys: FieldKey[];
    changes: unknown[];
    files: string[];
    moves: number;
    composing: boolean[];
    sends: number;
    refused: string[];
  };
  forget: () => void;
  lines: () => { tag: string; text: string }[];
  host: () => { children: string[]; listeners: number };
  selected: () => { a: Pos; f: Pos } | null;
  placeSelection: (b: number, o: number, fb?: number, fo?: number) => void;
  sendEvent: (
    type: string,
    init: {
      data?: string;
      types?: Record<string, string>;
      files?: string[];
      effectAllowed?: DataTransfer["effectAllowed"];
      x?: number;
      y?: number;
      inputType?: string;
    },
  ) => { prevented: boolean; copied: string };
  /** The drag events the document heard since the last mount, as the field's handlers left them (a listener on the document runs after the field's). */
  drags: () => { type: string; prevented: boolean; effectAllowed: string; dropEffect: string }[];
  /** A point inside the field that is the end of its text (a drop there lands after it). */
  endPoint: () => { x: number; y: number };
  chipCentre: (index: number) => { x: number; y: number; left: number; width: number } | null;
  firstLineHeight: () => number;
  fill: (lines: number) => void;
  timeKeys: (count: number) => { median: number; max: number };
  fuzz: (
    seed: number,
    runs: number,
    steps: number,
  ) => {
    runs: number;
    steps: number;
    violations: string[];
    undoChecks: number;
    undoFailed: number;
    deepest: number;
  };
  computed: (selector: string, property: string) => string;
}

declare global {
  var ready: boolean;
  var cf: Api;
}

globalThis.cf = {} as Api;

let current: Field | undefined;
let hostEl: HTMLElement | undefined;
const log = {
  keys: [] as FieldKey[],
  changes: [] as unknown[],
  files: [] as string[],
  moves: 0,
  composing: [] as boolean[],
  sends: 0,
  refused: [] as string[],
};
// Listeners added to the document and the field are counted at the platform's own call, so that `destroy` is checked against them.
let listeners = 0;
const add = EventTarget.prototype.addEventListener;
EventTarget.prototype.addEventListener = function (...args: Parameters<typeof add>) {
  const signal = typeof args[2] === "object" ? args[2]?.signal : undefined;
  if (signal) {
    listeners++;
    signal.addEventListener("abort", () => listeners--, { once: true });
  }
  return add.apply(this, args);
};

let dragLog: ReturnType<Api["drags"]> = [];
for (const type of ["dragover", "drop"])
  document.addEventListener(type, (e) => {
    const data = (e as DragEvent).dataTransfer;
    dragLog.push({
      type,
      prevented: e.defaultPrevented,
      effectAllowed: data?.effectAllowed ?? "",
      dropEffect: data?.dropEffect ?? "",
    });
  });
cf.drags = () => dragLog;

cf.mount = (config = {}) => {
  dragLog = [];
  current?.destroy();
  hostEl?.remove();
  editableNow = true;
  hostEl = document.createElement("div");
  hostEl.className = "pd-composer-field scroll";
  document.body.append(hostEl);
  let label = config.label ?? false;
  log.keys = [];
  log.changes = [];
  log.files = [];
  log.moves = 0;
  log.composing = [];
  log.sends = 0;
  log.refused = [];
  const port: FieldPort = {
    key(key) {
      log.keys.push(key);
      if (config.picking && ["Enter", "Tab", "Escape", "ArrowUp", "ArrowDown"].includes(key.key))
        return true;
      if (key.key === "Enter" && !key.shift && config.enterSends) {
        log.sends++;
        return true;
      }
      if (key.key === "Backspace" && label) {
        label = false;
        current?.refresh();
        return true;
      }
      return false;
    },
    files: (files) => void log.files.push(...files.map((f) => f.name)),
    refuses(text) {
      const refused = config.refuseOver !== undefined && text.length > config.refuseOver;
      if (refused) log.refused.push(text);
      return refused;
    },
    moved: () => void log.moves++,
    composing: (on) => void log.composing.push(on),
    change: (change) => void log.changes.push({ ...change.read(), empty: change.empty }),
    label: () => (label ? { id: "bot-1", name: "mini" } : undefined),
    editable: () => (config.editable ?? true) && editableNow,
    hint: () => ({ placeholder: config.placeholder ?? "Message", suggestion: config.suggestion }),
    picture: (id) => {
      const thumbnail = config.pictures?.[id];
      return thumbnail === undefined ? undefined : { thumbnail };
    },
  };
  current = createField(hostEl, port);
  current.focus();
};
let editableNow = true;
cf.setEditable = (editable) => {
  editableNow = editable;
  current?.refresh();
};
cf.field = () => current as Field;
cf.seen = () => ({ ...log });
cf.forget = () => {
  // The drag events too: a drag read after this must be one that came after it.
  dragLog = [];
  log.keys = [];
  log.changes = [];
  log.files = [];
  log.moves = 0;
  log.composing = [];
  log.refused = [];
};
const root = () => hostEl?.querySelector<HTMLElement>(".pd-field") as HTMLElement;
cf.lines = () =>
  [...root().querySelectorAll<HTMLElement>("div, h1, h2, h3, li, blockquote, pre")].map((el) => ({
    tag: el.localName,
    text: el.textContent ?? "",
  }));
cf.host = () => ({
  children: [...(hostEl?.children ?? [])].map((c) => c.className),
  listeners,
});
cf.selected = () => {
  const s = getSelection();
  return s && s.rangeCount > 0 ? { a: pos(0, s.anchorOffset), f: pos(0, s.focusOffset) } : null;
};
/**
 * A selection between two model offsets: inside the line's text node when it has one, else (a line of chips alone, whose
 * children are the chips) at the child of that index.
 */
cf.placeSelection = (b, o, fb = b, fo = o) => {
  const point = (line: number, offset: number): [Node, number] => {
    const el = root().children[line] as HTMLElement;
    const first = el.firstChild as Node;
    return first.nodeType === Node.TEXT_NODE ? [first, offset] : [el, offset];
  };
  const [anchor, anchorAt] = point(b, o);
  const [focus, focusAt] = point(fb, fo);
  getSelection()?.setBaseAndExtent(anchor, anchorAt, focus, focusAt);
};

/** An event the platform builds for the field: a clipboard or drag event over a `DataTransfer` of the event's own, never the system's. */
cf.sendEvent = (type, init) => {
  const data = new DataTransfer();
  if (init.effectAllowed) data.effectAllowed = init.effectAllowed;
  for (const [kind, value] of Object.entries(init.types ?? {})) data.setData(kind, value);
  for (const name of init.files ?? [])
    data.items.add(
      new File(["x"], name, { type: name.endsWith(".png") ? "image/png" : "application/pdf" }),
    );
  let event: Event;
  if (type === "paste" || type === "cut" || type === "copy")
    event = new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true });
  else if (type === "drop" || type === "dragover" || type === "dragstart")
    event = new DragEvent(type, {
      dataTransfer: data,
      clientX: init.x ?? 0,
      clientY: init.y ?? 0,
      bubbles: true,
      cancelable: true,
    });
  else
    event = new InputEvent(type, {
      inputType: init.inputType ?? "insertText",
      data: init.data ?? null,
      bubbles: true,
      cancelable: true,
    });
  root().dispatchEvent(event);
  return { prevented: event.defaultPrevented, copied: data.getData("text/plain") };
};

cf.endPoint = () => {
  const walker = document.createTreeWalker(root(), NodeFilter.SHOW_TEXT);
  let last: Node | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) last = n;
  const range = document.createRange();
  if (last) range.selectNodeContents(last);
  const rect = range.getBoundingClientRect();
  // Just before the end of the last character: the point's nearest caret position is the text's end.
  return { x: Math.round(rect.right - 1), y: Math.round(rect.top + rect.height / 2) };
};
cf.chipCentre = (index) => {
  const chip = root().querySelectorAll("[data-atom]")[index]?.getBoundingClientRect();
  return chip
    ? {
        x: Math.round(chip.left + chip.width / 2),
        y: Math.round(chip.top + chip.height / 2),
        left: chip.left,
        width: chip.width,
      }
    : null;
};
cf.firstLineHeight = () => (root().firstElementChild as HTMLElement).getBoundingClientRect().height;
cf.computed = (selector, property) => {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`no element for ${selector}`);
  return getComputedStyle(el).getPropertyValue(property);
};

// ---- the latency of one keystroke on a long text (probe C's c5)
cf.fill = (count) => {
  const text = Array.from(
    { length: count },
    (_, i) => `line ${i} with some words in it to make it long enough`,
  ).join("\n\n");
  current?.setDraft({ text, markers: [] });
};
cf.timeKeys = (count) => {
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const from = performance.now();
    cf.sendEvent("beforeinput", { inputType: "insertText", data: "x" });
    times.push(performance.now() - from);
  }
  times.sort((a, b) => a - b);
  return {
    median: times[Math.floor(times.length / 2)] as number,
    max: times[times.length - 1] as number,
  };
};

// ---- the in-page fuzz: the editor, the renderer and the events as the field assembles them, with the model in reach
const LETTERS = [
  "a",
  "b",
  "ab c",
  "é",
  "😀",
  "**",
  "x y",
  "\n",
  "[l](http://e.co) ",
  "é",
  "1. ",
  "- ",
  "> ",
];
const TYPES = [
  "insertText",
  "insertText",
  "insertText",
  "insertParagraph",
  "insertLineBreak",
  "deleteContentBackward",
  "deleteContentForward",
  "deleteWordBackward",
  "deleteWordForward",
  "deleteSoftLineBackward",
  "deleteHardLineForward",
  "formatBold",
  "formatItalic",
  "historyUndo",
  "historyRedo",
];
const TOOLS = [
  "strong",
  "em",
  "strike",
  "code",
  "h1",
  "bullet",
  "number",
  "quote",
  "code",
  "p",
] as const;

/** What the DOM is, as data: each element's name and attributes, each text node's text, chips by their id. */
function shape(el: Node): unknown {
  if (el.nodeType === Node.TEXT_NODE) return (el as Text).data;
  const e = el as Element;
  return [
    e.localName,
    e
      .getAttributeNames()
      .sort()
      .map((n) => `${n}=${e.getAttribute(n)}`),
    [...e.childNodes].map(shape),
  ];
}
const ALLOWED = new Set([
  "div",
  "h1",
  "h2",
  "h3",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "strong",
  "em",
  "del",
  "code",
  "a",
  "br",
  "span",
]);

cf.fuzz = (seed, runs, steps) => {
  let s = seed >>> 0;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const out = {
    runs: 0,
    steps: 0,
    violations: [] as string[],
    undoChecks: 0,
    undoFailed: 0,
    deepest: 0,
  };
  const host = document.createElement("div");
  document.body.append(host);
  const el = document.createElement("div");
  el.className = "pd-field";
  el.contentEditable = "true";
  host.append(el);
  const chip = () => {
    const c = document.createElement("span");
    c.className = "pd-chip";
    return c;
  };
  const renderer = new Renderer(el, chip);
  const editor = new Editor({
    draw: (st) => {
      renderer.render(st.doc);
      writeSelection(renderer, st.sel);
    },
    changed: () => {},
    invalidate: (a, b) => {
      for (let i = a; i <= b; i++) renderer.invalidate(i);
    },
    composing: () => {},
  });
  const unbind = bindInput(el, editor, renderer, { key: () => false, files: () => {} });
  el.focus();
  const check = (what: string) => {
    const fail = (why: string) =>
      out.violations.length < 8 && out.violations.push(`${what}: ${why}`);
    const fresh = document.createElement("div");
    new Renderer(fresh, chip).render(editor.state.doc);
    if (
      JSON.stringify([...el.childNodes].map(shape)) !==
      JSON.stringify([...fresh.childNodes].map(shape))
    )
      fail("the DOM is not the render of the model");
    for (const x of el.querySelectorAll("*")) {
      if (!ALLOWED.has(x.localName)) fail(`element ${x.localName}`);
      if (x.hasAttribute("style")) fail("a style attribute");
    }
    const read = readSelection(renderer);
    if (!read || !sameSel(read, editor.state.sel)) fail("the DOM selection is not the model's");
    const f = editor.state.sel.f;
    const dom = toDom(renderer, f);
    const back = fromDom(renderer, dom.node, dom.offset);
    if (!back || back.b !== f.b || back.o !== f.o)
      fail("a model point does not map back to itself");
  };
  for (let r = 0; r < runs; r++) {
    editor.load(emptyDoc());
    el.focus();
    const first = editor.state.doc;
    let atoms = 0;
    for (let i = 0; i < steps; i++) {
      const kind = random();
      if (kind < 0.55) {
        const type = pick(TYPES);
        const data = type === "insertText" ? pick(LETTERS) : null;
        el.dispatchEvent(
          new InputEvent("beforeinput", { inputType: type, data, bubbles: true, cancelable: true }),
        );
      } else if (kind < 0.65) editor.tool(pick(TOOLS));
      else if (kind < 0.72) editor.atom(`pic-${r}-${atoms++}`);
      else if (kind < 0.8) {
        const data = new DataTransfer();
        data.setData("text/plain", pick(LETTERS) + pick(LETTERS));
        el.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      } else if (kind < 0.84) {
        el.dispatchEvent(
          new ClipboardEvent("cut", {
            clipboardData: new DataTransfer(),
            bubbles: true,
            cancelable: true,
          }),
        );
      } else {
        // A caret or a range where the model has a place, written into the DOM as the engine would put it.
        const doc = editor.state.doc;
        const place = (): Pos => {
          const b = Math.floor(random() * doc.blocks.length);
          // The engine puts a caret between Characters, never inside a surrogate pair or a letter with its mark.
          return pos(b, pick(boundaries(textOf(doc.blocks[b] as Block))));
        };
        const a = place();
        const f = random() < 0.5 ? a : place();
        const A = toDom(renderer, a);
        const F = toDom(renderer, f);
        getSelection()?.setBaseAndExtent(A.node, A.offset, F.node, F.offset);
        // The engine's `selectionchange` is a task of its own: the model reads it as the field's handler does.
        editor.sync(readSelection(renderer));
      }
      out.steps++;
      check(`run ${r} step ${i}`);
    }
    out.deepest = Math.max(out.deepest, editor.history.undos.length);
    const last = editor.state.doc;
    const k = editor.history.undos.length;
    for (let i = 0; i < k; i++) editor.undo();
    out.undoChecks++;
    // The history was cleared at the start: undoing every step gives back the empty model the run began with.
    if (!sameDoc(editor.state.doc, first)) out.undoFailed++;
    for (let i = 0; i < k; i++) editor.redo();
    if (!sameDoc(editor.state.doc, last)) out.undoFailed++;
    check(`run ${r} after undo and redo`);
    out.runs++;
  }
  unbind();
  host.remove();
  return out;
};

document.documentElement.dataset.ready = "true";
globalThis.ready = true;
