/**
 * The composer's field as the card holds it (plan 12.6, U5c): `createField(host, port)` makes the editable element and the bot's
 * label in `host`, which React left empty, and answers the handle the card calls. The model is the source of truth and the DOM is
 * only drawn from it. The card keeps the draft (its label, its markers, what it sends): the field tells it each change through the
 * port and is told a draft through `setDraft`. The card's own look is its CSS; the field's is `field.css` and `chips.css`.
 */
import { chipRanks, Editor, type FieldKey, firstLineTall, isBlank } from "./editor.ts";
import { bindInput, type InputPort } from "./input.ts";
import type { Doc } from "./model.ts";
import { plain, restored } from "./parse.ts";
import { CHIP_ATTRIBUTE, Renderer } from "./render.ts";
import { writeSelection } from "./selection.ts";
import type { ToolId } from "./tools.ts";
import "./field.css";
import "./chips.css";

export type { FieldKey, ToolId };

/** What the card keeps of the draft, and what the field says of it: the Markdown, the bot label, and the marker of each U+FFFC in order. */
export interface Draft {
  readonly text: string;
  readonly label?: string | undefined;
  readonly markers: readonly (string | undefined)[];
}

/** The bot label the card holds, as the chip over the first line draws it. */
export interface LabelView {
  readonly id: string;
  readonly name: string;
}

/** What a picture chip shows once the card has it: a thumbnail's address, and whether its read is still going. */
export interface PictureView {
  readonly thumbnail?: string | undefined;
  readonly reading?: boolean | undefined;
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
  picture(id: string): PictureView | undefined;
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
  setDraft(draft: Pick<Draft, "text" | "markers">, typed?: boolean): void;
  draft(): Draft;
  /** The model the draft is written from. */
  doc(): Doc;
  focus(): void;
  /** A picture chip at the caret, in place of the selection. */
  insertAtom(id: string): void;
  /** Takes the chip `id` out, as an edit an undo brings back; false when there is none. */
  removeAtom(id: string): boolean;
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

/** Makes the field in `host`. */
export function createField(host: HTMLElement, port: FieldPort): Field {
  const root = document.createElement("div");
  root.className = "pd-field";
  root.contentEditable = "true";
  root.setAttribute("role", "textbox");
  root.setAttribute("aria-multiline", "true");
  const label = document.createElement("span");
  label.className = "pd-label";
  label.hidden = true;
  const renderer = new Renderer(root, () => {
    const chip = document.createElement("span");
    chip.className = "pd-chip";
    return chip;
  });

  /** The chips say their number in the text (the markers up to them) and, once the card has the picture, show it; a number changes with an edit before the chip. */
  const paintChips = () => {
    const chips = root.querySelectorAll<HTMLElement>(`[${CHIP_ATTRIBUTE}]`);
    const ids = Array.from(chips, (chip) => chip.getAttribute(CHIP_ATTRIBUTE) ?? "");
    const ranks = chipRanks(ids);
    chips.forEach((chip, i) => {
      const view = port.picture(ids[i] as string);
      const words = `Image ${ranks[i]}${view?.reading ? "…" : ""}`;
      if (view?.thumbnail) {
        let img = chip.firstElementChild as HTMLImageElement | null;
        if (img?.localName !== "img") {
          img = document.createElement("img");
          // A chip is dragged as part of the text, never as its picture.
          img.draggable = false;
          chip.replaceChildren(img);
        }
        if (img.getAttribute("src") !== view.thumbnail) img.setAttribute("src", view.thumbnail);
        if (img.alt !== words) img.alt = words;
      } else if (chip.childElementCount > 0 || chip.textContent !== words) chip.textContent = words;
    });
  };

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
    label.classList.toggle("tall", firstLineTall(d));
    paintChips();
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

  const withLabel = (held: Pick<Draft, "text" | "markers">): Draft => ({
    ...held,
    label: port.label()?.id,
  });
  const draft = (): Draft => withLabel(editor.draft());

  host.append(label, root);
  const unbind = bindInput(root, editor, renderer, port);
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
      const same =
        held.text === next.text &&
        held.markers.length === next.markers.length &&
        held.markers.every((m, i) => m === next.markers[i]);
      if (!same) editor.load((typed ? plain : restored)(next.text, next.markers));
      refresh();
    },
    draft,
    doc: () => editor.state.doc,
    focus() {
      root.focus();
      writeSelection(renderer, editor.state.sel);
    },
    insertAtom: (id) => editor.atom(id),
    removeAtom: (id) => editor.removeAtom(id),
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
