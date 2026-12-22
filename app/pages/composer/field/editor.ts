/**
 * What the field decides without the DOM (plan 12.6, U5c; the decisions of probe C's `c-input`): the state and its history, the
 * edit each `beforeinput` type makes, the composition's rule, what a paste, a cut, a drop or a copy does to the model, and the
 * plain functions the events use (which key the card is asked about, which clipboard part wins, where a drop lands). The page's
 * events and the DOM are `input.ts`; this file is tested in Node with a fake event source.
 */
import { exceedsLimit, showHidden } from "../../shared/markdown/marks.ts";
import {
  ATOM,
  collapsed,
  type Doc,
  emptyDoc,
  type FieldState,
  lengthOf,
  type MarkName,
  nextGrapheme,
  ordered,
  type Pos,
  pos,
  prevGrapheme,
  type Selection,
  sameSel,
  sel,
  textOf,
} from "./model.ts";
import * as ops from "./ops.ts";
import { serialize } from "./serialize.ts";
import { applyTool, formatShortcut, type ToolId } from "./tools.ts";
import { History, type StepKind } from "./undo.ts";

/** The text of the field as the card keeps it, and the marker of each chip in order. */
export interface DraftText {
  readonly text: string;
  readonly markers: readonly (string | undefined)[];
}

/** What the card is told of an edit: whether the field is blank, and the draft to read when it wants it (one object for one document). */
export interface Change {
  readonly read: () => DraftText;
  readonly empty: boolean;
}

/** What the editor asks of the page that draws it. */
export interface Hooks {
  /** The state to draw: its model, and its selection where the field has the focus. */
  draw(st: FieldState): void;
  /** The model changed by an edit, an undo or a redo: the card hears it, and reads the draft in its own time. */
  changed(change: Change): void;
  /** The engine wrote into blocks `first` to `last`: they are built again at the next draw. */
  invalidate(first: number, last: number): void;
  /** A composition began or ended. */
  composing(on: boolean): void;
}

/** A key the card is asked about (the list, Send, the suggestion, the label, the window); the field acts on it only when the card does not. */
export interface FieldKey {
  readonly key:
    | "Enter"
    | "Tab"
    | "Escape"
    | "ArrowUp"
    | "ArrowDown"
    | "ArrowRight"
    | "Backspace"
    | "g";
  readonly shift: boolean;
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly repeat: boolean;
  /** The field holds no text. */
  readonly empty: boolean;
}

/** The parts of a `KeyboardEvent` the rules read. */
export interface KeyInfo {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
}

export const isBlank = (d: Doc): boolean =>
  d.blocks.length === 1 &&
  lengthOf(d.blocks[0] as Doc["blocks"][number]) === 0 &&
  d.blocks[0]?.type === "p";

const ASKED = new Set(["Tab", "Escape", "ArrowUp", "ArrowDown"]);

/**
 * The key to hand the card, if this one is the card's to answer: Return (also with Command, which sends in a window), Tab, Escape and
 * the up and down arrows (the bot list; Shift keeps its own meaning, which the card tells), the right arrow in an empty field (the
 * suggestion), Backspace with the caret at the very start (the label), and Control-G (the window). Never a key the field
 * keeps for itself: Tab is not a list key, and the Backspace at an item's start is the field's own.
 */
export function keyAsked(e: KeyInfo, st: FieldState): FieldKey | undefined {
  const flags = {
    shift: e.shiftKey,
    meta: e.metaKey,
    ctrl: e.ctrlKey,
    repeat: e.repeat,
    empty: isBlank(st.doc),
  };
  const bare = !e.metaKey && !e.ctrlKey && !e.altKey;
  if (e.key === "Enter" && !e.ctrlKey && !e.altKey) return { key: "Enter", ...flags };
  if (ASKED.has(e.key) && bare) return { key: e.key as FieldKey["key"], ...flags };
  if (e.key === "ArrowRight" && bare && !e.shiftKey && flags.empty)
    return { key: "ArrowRight", ...flags };
  if (e.key === "Backspace" && bare && !e.shiftKey) {
    const { a, f } = st.sel;
    if (a.b === 0 && a.o === 0 && f.b === 0 && f.o === 0) return { key: "Backspace", ...flags };
  }
  if (e.key.toLowerCase() === "g" && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey)
    return { key: "g", ...flags };
  return undefined;
}

export type Shortcut = "strong" | "em" | "undo" | "redo" | "swallow";

/**
 * Command-B and Command-I as `formatShortcut` reads them (Shift makes them other keys), Command-Z and Shift-Z; Command-U
 * is swallowed (the field has no underline).
 */
export function shortcutOf(e: KeyInfo): Shortcut | undefined {
  if (!e.metaKey || e.ctrlKey || e.altKey) return undefined;
  const format = formatShortcut(e);
  if (format) return format;
  switch (e.key.toLowerCase()) {
    case "u":
      return "swallow";
    case "z":
      return e.shiftKey ? "redo" : "undo";
    default:
      return undefined;
  }
}

export type Verdict = "apply" | "cancel" | "leave";

/**
 * What a `beforeinput` gets: outside a composition the event is cancelled and its edit made by the model (`apply`), except a paste or
 * a drop, whose own events carry the text (`cancel`); during one the page rewrites nothing (`leave`), and cancels only a new line
 * where the engine lets it (every `beforeinput` is cancelable but `insertCompositionText`).
 */
export function beforeInputVerdict(
  composing: boolean,
  e: { inputType: string; isComposing: boolean; cancelable: boolean },
): Verdict {
  if (composing || e.isComposing)
    return e.cancelable && (e.inputType === "insertParagraph" || e.inputType === "insertLineBreak")
      ? "cancel"
      : "leave";
  return e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop" ? "cancel" : "apply";
}

export type Pasted = { is: "files" } | { is: "text"; text: string } | { is: "none" };

/** Whether `text` is the names of `files` and nothing else, one a line in any order (Finder puts a copied file's name beside it as a string). */
function namesOnly(files: readonly { name?: string }[], text: string): boolean {
  const lines = text.split(/\r\n?|\n/).filter((l) => l !== "");
  const names = files.map((f) => f.name ?? "");
  if (lines.length !== names.length || names.includes("")) return false;
  lines.sort();
  names.sort();
  return lines.every((l, i) => l === names[i]);
}

/**
 * What a clipboard or a drag holds that the field takes: a file that is no picture, or a picture with no text beside it, goes to the
 * card as files (a file's own name beside it is no text, whatever the file, and a picture copied from a page or a
 * sheet comes with its text, which wins); else the text without any U+FFFC, which only a chip may be, and with each hidden code point
 * written as its number (`showHidden`). A text of nothing but chips and blanks is none.
 */
export function pasted(files: readonly { type: string; name?: string }[], text: string): Pasted {
  if (
    files.some((f) => !f.type.startsWith("image/")) ||
    (files.length > 0 && (text === "" || namesOnly(files, text)))
  )
    return { is: "files" };
  const rest = text.replaceAll(ATOM, "");
  if (rest === "" || (rest !== text && rest.trim() === "")) return { is: "none" };
  // The hidden code points are written as numbers in the draft itself, so that the field draws what is sent. A text with a stack of marks past the
  // limit is left whole for the card to refuse (its notice), not written over.
  return { is: "text", text: exceedsLimit(rest) ? rest : showHidden(rest.replace(/\r\n?/g, "\n")) };
}

/**
 * `text` as a whole paste is judged for the mark limit: with the Character before the selection and the one after it, which it would
 * join. Characters never join across a line end.
 */
export function withNeighbours(d: Doc, s: Selection, text: string): string {
  const [S, E] = ordered(s);
  const before = textOf(d.blocks[S.b] as Doc["blocks"][number]).slice(0, S.o);
  const after = textOf(d.blocks[E.b] as Doc["blocks"][number]).slice(E.o);
  const head = before.slice(prevGrapheme(before, before.length));
  const tail = after.slice(0, nextGrapheme(after, 0));
  return head + text + tail;
}

/**
 * The text a copy or a cut puts on the clipboard: the lines of the selection, a chip as `[Image N]` for its number among the markers of
 * the whole text; a chip with no marker (`bare-N`, one the reader made) is no text.
 */
export function selectedText(d: Doc, s: Selection): string {
  const [S, E] = ordered(s);
  let rank = 0;
  const lines: string[] = [];
  d.blocks.forEach((b, i) => {
    const from = i === S.b ? S.o : 0;
    const to = i === E.b ? E.o : lengthOf(b);
    let at = 0;
    let line = "";
    for (const r of b.runs) {
      const marked = r.atom !== undefined && !isBare(r.atom);
      if (marked) rank++;
      const lo = Math.max(from, at);
      const hi = Math.min(to, at + r.text.length);
      if (i >= S.b && i <= E.b && lo < hi) {
        if (r.atom === undefined) line += r.text.slice(lo - at, hi - at);
        else if (marked) line += `[Image ${rank}]`;
      }
      at += r.text.length;
    }
    if (i >= S.b && i <= E.b) lines.push(line);
  });
  return lines.join("\n");
}

/** Where a drop lands: a point on a chip goes to its near edge (before it left of its middle), where the engine would put it inside. */
export function dropEdge(x: number, chip: { left: number; width: number }, before: Pos): Pos {
  return x < chip.left + chip.width / 2 ? before : pos(before.b, before.o + 1);
}

/** Whether the first line holds a picture, which makes it taller than a line of text (decision 9: a 32 pixel chip); the label follows it down. */
export const firstLineTall = (d: Doc): boolean =>
  (d.blocks[0]?.runs ?? []).some((r) => r.atom !== undefined);

const isBare = (id: string): boolean => /^bare-\d+$/.test(id);

/**
 * The number each chip shows, from the ids of the chips in order: the markers up to and including it, a chip with no marker of its
 * own taking the count before it and never less than 1, which a copy writes too.
 */
export function chipRanks(ids: readonly string[]): number[] {
  let rank = 0;
  return ids.map((id) => {
    if (!isBare(id)) rank++;
    return Math.max(rank, 1);
  });
}

/** The ids of the chips in order, a chip of the reader with no marker of its own (`bare-N`) as none. */
export function markersOf(d: Doc): (string | undefined)[] {
  return d.blocks.flatMap((b) =>
    b.runs.flatMap((r) => (r.atom === undefined ? [] : [isBare(r.atom) ? undefined : r.atom])),
  );
}

/** The effect a drop over the field takes, among the ones the source allows (`effectAllowed`): a copy, else a move, else none. */
export function dropEffect(allowed: string): "copy" | "move" | "none" {
  if (["all", "copy", "copyMove", "copyLink", "uninitialized"].includes(allowed)) return "copy";
  return allowed === "move" || allowed === "linkMove" ? "move" : "none";
}

const DELETES: Record<string, ["back" | "fwd", "char" | "word" | "line"]> = {
  deleteContentBackward: ["back", "char"],
  deleteContentForward: ["fwd", "char"],
  deleteWordBackward: ["back", "word"],
  deleteWordForward: ["fwd", "word"],
  deleteSoftLineBackward: ["back", "line"],
  deleteHardLineBackward: ["back", "line"],
  deleteSoftLineForward: ["fwd", "line"],
  deleteHardLineForward: ["fwd", "line"],
};
const FORMATS: Record<string, MarkName> = {
  formatBold: "strong",
  formatItalic: "em",
  formatStrikeThrough: "strike",
};

/** The editor: the state, its undo history, and every way the model changes. */
export class Editor {
  state: FieldState = { doc: emptyDoc(), sel: sel(pos(0, 0)), pending: null };
  readonly history = new History();
  readonly #hooks: Hooks;
  #composing: { sel: Selection } | null = null;
  /** A draft given during a composition, which the engine's text must not meet: it is taken when the composition ends. */
  #queued: Doc | null = null;
  /** The chips that came during a composition, which the engine's text must not meet either: they go in when it ends. */
  #queuedAtoms: string[] = [];
  #drafted: { doc: Doc; value: DraftText } | null = null;

  constructor(hooks: Hooks) {
    this.#hooks = hooks;
  }

  get composing(): boolean {
    return this.#composing !== null;
  }

  /** The DOM's selection read into the model: a move the field did not make drops the typing marks and ends a typing step. True when it moved. */
  sync(read: Selection | null): boolean {
    if (this.#composing || !read || sameSel(read, this.state.sel)) return false;
    this.state = { ...this.state, sel: read, pending: null };
    this.history.close();
    return true;
  }

  #commit(kind: StepKind, next: FieldState): void {
    if (next === this.state) return;
    const before = { doc: this.state.doc, sel: this.state.sel };
    const changed = next.doc !== this.state.doc;
    this.state = next;
    if (changed) this.history.record(kind, before, { doc: next.doc, sel: next.sel });
    else this.history.close();
    this.#hooks.draw(next);
    if (changed) this.#hooks.changed(this.#change());
  }

  #restore(s: { doc: Doc; sel: Selection }): void {
    this.state = { doc: s.doc, sel: s.sel, pending: null };
    this.#hooks.draw(this.state);
    this.#hooks.changed(this.#change());
  }

  /** What the card is told: the emptiness now, and the draft as it reads it later (the model's draft then, serialized once for a document). */
  #change(): Change {
    return { read: () => this.draft(), empty: isBlank(this.state.doc) };
  }

  /** A draft the card gave: its model, the caret at its end, no history (a text that is set drops the undo). */
  load(d: Doc): void {
    if (this.#composing) {
      this.#queued = d;
      // The chips that came before it belonged to the text it replaces; those that come after belong to it.
      this.#queuedAtoms = [];
      return;
    }
    const last = d.blocks.length - 1;
    this.state = {
      doc: d,
      sel: sel(pos(last, lengthOf(d.blocks[last] as Doc["blocks"][number]))),
      pending: null,
    };
    this.history.clear();
    this.#hooks.draw(this.state);
  }

  /** A tool (`applyTool`'s own operation) as one step; false during a composition and when a link's address is refused. */
  tool(id: ToolId, address?: string | null): boolean {
    if (this.#composing) return false;
    const next = applyTool(this.state, id, address);
    if (next === null) return false;
    this.#commit("tool", next);
    return true;
  }

  /** A chip at the caret; during a composition it waits for its end, as a draft does. */
  atom(id: string): void {
    if (this.#composing) this.#queuedAtoms.push(id);
    else this.#commit("chip", ops.insertAtom(this.state, id));
  }

  /** Takes the chip `id` out of the text, as an edit that an undo brings back; false when there is none. During a composition it leaves the queue. */
  removeAtom(id: string): boolean {
    if (this.#composing) {
      const at = this.#queuedAtoms.indexOf(id);
      if (at < 0) return false;
      this.#queuedAtoms.splice(at, 1);
      return true;
    }
    for (let b = 0; b < this.state.doc.blocks.length; b++) {
      let at = 0;
      for (const r of this.state.doc.blocks[b]?.runs ?? []) {
        if (r.atom === id) {
          this.#commit("chip", ops.deleteRange(this.state, pos(b, at), pos(b, at + 1)));
          return true;
        }
        at += r.text.length;
      }
    }
    return false;
  }

  undo(): boolean {
    const s = this.#composing ? null : this.history.undo();
    if (s) this.#restore(s);
    return s !== null;
  }

  redo(): boolean {
    const s = this.#composing ? null : this.history.redo();
    if (s) this.#restore(s);
    return s !== null;
  }

  /**
   * An edit by its `beforeinput` type; `target` is the event's range when the engine gave one, ordered. True when a formatting type
   * applied a tool, which may change only the typing marks: the card is told so that the row's lit tools follow.
   */
  input(type: string, data: string | null, target: readonly [Pos, Pos] | null = null): boolean {
    if (this.#composing) return false;
    const st = this.state;
    if (type === "insertText") this.#commit("typing", ops.insertText(st, data ?? ""));
    else if (type === "insertReplacementText") {
      const at = target ? { ...st, sel: sel(target[0], target[1]), pending: null } : st;
      this.#commit("paste", ops.insertText(at, data ?? ""));
    } else if (type === "insertParagraph" || type === "insertLineBreak")
      this.#commit("return", ops.newline(st));
    else if (DELETES[type]) {
      const [dir, unit] = DELETES[type];
      // A delete by a word or a line takes the engine's own range when it gave one; the model's boundaries are the fallback.
      if (unit !== "char" && collapsed(st.sel) && target)
        this.#commit("deleting", ops.deleteRange(st, target[0], target[1]));
      else
        this.#commit(
          "deleting",
          dir === "back" ? ops.deleteBackward(st, unit) : ops.deleteForward(st, unit),
        );
    } else if (type === "deleteByCut" || type === "deleteContent" || type === "deleteByDrag") {
      if (!collapsed(st.sel)) this.#commit("deleting", ops.deleteRange(st, ...ordered(st.sel)));
    } else if (type === "historyUndo") this.undo();
    else if (type === "historyRedo") this.redo();
    else if (FORMATS[type]) return this.tool(FORMATS[type] as MarkName);
    return false;
  }

  /** A text pasted: one step of its own, in place of the selection. */
  paste(text: string): void {
    if (!this.#composing) this.#commit("paste", ops.insertText(this.state, text));
  }

  /**
   * The cut: what to put on the clipboard, and the selection taken out; none when nothing is selected or a composition runs. A
   * selection of chips with no marker gives an empty text, which is written as it is.
   */
  cut(): string | null {
    if (this.#composing || collapsed(this.state.sel)) return null;
    const text = selectedText(this.state.doc, this.state.sel);
    this.#commit("cut", ops.deleteRange(this.state, ...ordered(this.state.sel)));
    return text;
  }

  /** The caret goes to `p` (a drop point): a move of its own, which ends a typing step. */
  moveTo(p: Pos): void {
    if (this.#composing) return;
    this.state = { ...this.state, sel: sel(p), pending: null };
    this.history.close();
    this.#hooks.draw(this.state);
  }

  compositionStart(): void {
    this.#composing = { sel: this.state.sel };
    this.#hooks.composing(true);
  }

  /** The composition ends: the engine wrote its text into the DOM; the model takes `data` in place of what was selected, and every block is drawn again. */
  compositionEnd(data: string): void {
    this.#end(data);
  }

  /** The composition is over with no text of its own (the field stopped taking edits): the model stays as it was, drawn again over the engine's text. */
  abortComposition(): void {
    this.#end(null);
  }

  #end(data: string | null): void {
    const c = this.#composing;
    this.#composing = null;
    if (!c) return;
    this.#hooks.composing(false);
    const queued = this.#queued;
    this.#queued = null;
    const atoms = this.#queuedAtoms;
    this.#queuedAtoms = [];
    this.#hooks.invalidate(0, this.state.doc.blocks.length - 1);
    // A draft the card gave in the meantime is the whole text now: the chips queued before it were dropped when it came, those after it go in.
    if (queued) this.load(queued);
    else if (data === null) this.#hooks.draw(this.state);
    else {
      const base = { ...this.state, sel: c.sel };
      this.state = base;
      const next = ops.insertText(base, data);
      if (next === base) this.#hooks.draw(base);
      else this.#commit("composition", next);
    }
    for (const id of atoms) this.#commit("chip", ops.insertAtom(this.state, id));
  }

  /** The draft of the model now; the same object for one document, which is serialized once. */
  draft(): DraftText {
    const d = this.state.doc;
    if (this.#drafted?.doc !== d)
      this.#drafted = {
        doc: d,
        value: Object.freeze({
          text: serialize(d),
          markers: Object.freeze(markersOf(d)),
        }),
      };
    return this.#drafted.value;
  }

  active(): string[] {
    return [...ops.active(this.state)];
  }
}
