/**
 * The composer's field as the card holds it (plan 12.6, U5c): `createField(host, port)` makes the editable element and the bot's
 * label in `host`, which React left empty, and answers the handle the card calls. The model is the source of truth and the DOM is
 * only drawn from it. The card keeps the draft (its label, what it sends): the field tells it each change through the
 * port and is told a draft through `setDraft`. The card's own look is its CSS; the field's is `field.css` and `chips.css`.
 */
import { type DraftText, Editor, type FieldKey, isBlank } from "./editor.ts";
import { bindInput, type InputPort } from "./input.ts";
import type { Caret, Doc, Pos } from "./model.ts";
import { plain, restored } from "./parse.ts";
import { Renderer } from "./render.ts";
import { writeSelection } from "./selection.ts";
import type { ToolId } from "./tools.ts";
import "./field.css";
import "./chips.css";

export type { FieldKey, ToolId };

/** What the card keeps of the draft, and what the field says of it: the Markdown and the bot label. */
export interface Draft {
  readonly text: string;
  readonly label?: string | undefined;
  /** Block 0's own line, as `DraftText.first` says. */
  readonly first: string;
  /** Where the caret is when the draft is read, for a mention (`Editor.caret`); none where no mention can be made. */
  readonly caret: Caret | null;
}

/** The bot label the card holds, as the chip over the first line draws it. */
export interface LabelView {
  readonly id: string;
  readonly name: string;
}

/** What the empty field says: its placeholder, or the bot's guess in its place (already made safe for display, drawn as a text and never as markup). */
export interface Hint {
  readonly placeholder: string;
  readonly suggestion?: string | undefined;
}

/**
 * What the card hears of an edit: whether the field is blank now, and the draft to read when it wants it (it reads in its frame, not
 * on each key: the draft of a long text costs milliseconds). One read serializes once for a document.
 */
export interface DraftChange {
  readonly read: () => Draft;
  readonly empty: boolean;
}

export interface FieldPort extends InputPort {
  /** The text changed by an edit, an undo or a redo (not by `setDraft`). */
  change(change: DraftChange): void;
  label(): LabelView | undefined;
  hint(): Hint;
  /** Whether the field takes edits now (the composer is ready); true when the port says nothing. */
  editable?(): boolean;
  /** An input method began or ended a composition: the Send button is off while one holds uncommitted text. */
  composing?(on: boolean): void;
}

/** What the card reads of the field now. */
export interface FieldInfo {
  /** The tools that are on at the caret or the selection: marks, `link` and `block:<type>`. */
  readonly active: readonly string[];
  readonly blank: boolean;
  readonly composing: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface Field {
  /** Gives the field a draft (`typed` reads it as typed, as the bot's guess is); nothing changes when it is the draft already held. */
  setDraft(draft: Pick<Draft, "text">, typed?: boolean): void;
  draft(): Draft;
  /** The model the draft is written from. */
  doc(): Doc;
  focus(): void;
  /** Where a mention is made (`Editor.caret`); none where `@` is no mention (a selection, a code block, an input method composing). */
  caret(): Caret | null;
  /** The text from `from` to `to` (the `@name` of a mention) taken out, as a step an undo brings back; false while an input method composes or for a range the text does not hold. */
  cut(from: Pos, to: Pos): boolean;
  /** `text` typed at the caret, in place of the selection, as a paste is; false while an input method composes. */
  insert(text: string): boolean;
  /** A tool as one step (a mark, a block, the code block or a link: its address as typed, null takes it away); false when the address is refused or an input method composes. */
  tool(id: ToolId, address?: string | null): boolean;
  undo(): boolean;
  redo(): boolean;
  state(): FieldInfo;
  /** What the port answers changed (the label, a thumbnail, the hint): draw it again. */
  refresh(): void;
  /** Takes every listener and the field's elements away. */
  destroy(): void;
}

/** Makes the field in `host`; `zone` is the element that takes a file dropped anywhere on it (the card around the field), the field itself with none. */
export function createField(host: HTMLElement, port: FieldPort, zone?: HTMLElement): Field {
  const root = document.createElement("div");
  root.className = "pd-field";
  root.contentEditable = "true";
  root.setAttribute("role", "textbox");
  root.setAttribute("aria-multiline", "true");
  const label = document.createElement("span");
  label.className = "pd-label";
  label.hidden = true;
  const renderer = new Renderer(root);

  const paint = (d: Doc) => {
    const blank = isBlank(d) && !editor.composing;
    root.classList.toggle("blank", blank);
    if (blank) {
      const hint = port.hint();
      root.setAttribute("data-placeholder", hint.placeholder);
      if (hint.suggestion === undefined) root.removeAttribute("data-suggestion");
      else root.setAttribute("data-suggestion", hint.suggestion);
      root.setAttribute("aria-placeholder", hint.suggestion ?? hint.placeholder);
    }
  };

  const editor: Editor = new Editor({
    draw: (st) => {
      renderer.render(st.doc);
      paint(st.doc);
      // A selection written into a field that has not the focus would take the page's selection from where the owner left it.
      if (document.activeElement === root) writeSelection(renderer, st.sel);
    },
    changed: (change) => port.change({ read: () => withLabel(change.read()), empty: change.empty }),
    invalidate: (first, last) => {
      for (let b = first; b <= last; b++) renderer.invalidate(b);
    },
    composing: (on) => {
      if (on) root.classList.remove("blank");
      port.composing?.(on);
    },
  });

  const withLabel = (held: DraftText): Draft => ({
    ...held,
    label: port.label()?.id,
    caret: editor.caret(),
  });
  const draft = (): Draft => withLabel(editor.draft());

  host.append(label, root);
  const unbind = bindInput(root, editor, renderer, port, zone);
  const refresh = () => {
    const shown = port.label();
    const editable = port.editable?.() !== false;
    root.contentEditable = editable ? "true" : "false";
    // A field that stops taking edits has its composition committed by the engine, whose `compositionend` the input events turn into
    // an abort: the model stays as it was (an empty text in place of a selection would take the selection out).
    label.hidden = shown === undefined;
    if (shown && label.textContent !== shown.name) label.textContent = shown.name;
    paint(editor.state.doc);
  };
  renderer.render(editor.state.doc);
  refresh();

  return {
    setDraft(next, typed = false) {
      const held = editor.draft();
      if (held.text !== next.text) editor.load((typed ? plain : restored)(next.text));
      refresh();
    },
    draft,
    doc: () => editor.state.doc,
    focus() {
      root.focus();
      writeSelection(renderer, editor.state.sel);
    },
    caret: () => editor.caret(),
    cut: (from, to) => editor.remove(from, to),
    insert(text) {
      if (editor.composing) return false;
      editor.paste(text);
      return true;
    },
    tool: (id, address) => editor.tool(id, address),
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    state: () => ({
      active: editor.active(),
      blank: isBlank(editor.state.doc),
      composing: editor.composing,
      canUndo: editor.history.undos.length > 0,
      canRedo: editor.history.redos.length > 0,
    }),
    refresh,
    destroy() {
      unbind();
      label.remove();
      root.remove();
    },
  };
}
