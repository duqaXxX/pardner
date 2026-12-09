/**
 * The field's events on the real page (plan 12.6, U5c; probe C's `c-input`): each is read, the rules of `editor.ts` decide, and the
 * model changes. `beforeinput` is cancelled and turned into an operation, except while an input method composes, when the page
 * rewrites nothing and takes the engine's text at `compositionend` (a `compositionend` on a field that is no longer editable is an abort: nothing is committed). A paste or a drop of files goes to the card through the port and
 * never into the field's DOM; text goes in through the model. No clipboard is read but the event's own `DataTransfer`.
 */
import {
  beforeInputVerdict,
  dropEdge,
  dropEffect,
  type Editor,
  type FieldKey,
  keyAsked,
  pasted,
  selectedText,
  shortcutOf,
  withNeighbours,
} from "./editor.ts";
import { collapsed, ordered, type Pos, samePos, sel } from "./model.ts";
import { CHIP_ATTRIBUTE, type Renderer } from "./render.ts";
import { fromDom, readSelection } from "./selection.ts";

/** What the events ask of the card. */
export interface InputPort {
  /** Answers true when the card used the key (it picked a bot, sent, took the suggestion, removed the label): the field then does nothing with it. */
  key(key: FieldKey): boolean;
  /** Files pasted or dropped, with the caret where they go; the card reads them and puts a chip in with `insertAtom`. */
  files(files: readonly File[]): void;
  /** Whether a whole text is refused, for a Character past the mark limit or a draft past the bound main keeps; the card tells the owner itself. */
  refuses?(text: string): boolean;
  /** The selection moved, or a tool changed the typing marks, with no edit: the tools that are on may have changed. */
  moved?(): void;
}

const indexIn = (n: Node): number => Array.prototype.indexOf.call(n.parentNode?.childNodes, n);

/** Binds the field's events to `root`; the answer takes every one of them off again. */
export function bindInput(
  root: HTMLElement,
  editor: Editor,
  renderer: Renderer,
  port: InputPort,
): () => void {
  const off = new AbortController();
  const { signal } = off;
  const on = <E extends Event>(target: EventTarget, type: string, handler: (e: E) => void): void =>
    target.addEventListener(type, handler as EventListener, { signal });
  /**
   * A drag that began in the field is the engine's own to move: its drop here changes nothing. It is known by a type its `dragstart`
   * adds to the drag's data, so that no state outlives a drag whose source is drawn again before `dragend` (which then never comes).
   */
  const ownDrag = `application/x-pardner-field-${Math.random().toString(36).slice(2)}`;

  const sync = () => {
    if (editor.sync(readSelection(renderer))) port.moved?.();
  };

  /** The range the engine names for an edit, in the model, or none for a caret. */
  const target = (e: InputEvent): [Pos, Pos] | null => {
    const r = e.getTargetRanges()[0];
    if (!r || r.collapsed) return null;
    const a = fromDom(renderer, r.startContainer, r.startOffset);
    const b = fromDom(renderer, r.endContainer, r.endOffset);
    if (!a || !b || samePos(a, b)) return null;
    return ordered(sel(a, b));
  };

  /** The model position of a point of the page; a point on a chip is its near edge. */
  const dropPoint = (x: number, y: number): Pos | null => {
    const chip = document.elementFromPoint(x, y)?.closest(`[${CHIP_ATTRIBUTE}]`);
    if (chip?.parentNode && root.contains(chip)) {
      const before = fromDom(renderer, chip.parentNode, indexIn(chip));
      if (before) return dropEdge(x, chip.getBoundingClientRect(), before);
    }
    const caret = document.caretPositionFromPoint?.(x, y);
    if (caret) return fromDom(renderer, caret.offsetNode, caret.offset);
    const range = document.caretRangeFromPoint?.(x, y);
    return range ? fromDom(renderer, range.startContainer, range.startOffset) : null;
  };

  /** Puts a text in through the model, unless the card refuses it. */
  const insertRefused = (text: string): boolean =>
    port.refuses?.(withNeighbours(editor.state.doc, editor.state.sel, text)) === true;

  on<KeyboardEvent>(root, "keydown", (e) => {
    if (e.isComposing || e.keyCode === 229 || editor.composing) return;
    sync();
    const shortcut = shortcutOf(e);
    if (shortcut) {
      e.preventDefault();
      if (shortcut === "strong" || shortcut === "em") {
        // A tool at a caret changes the typing marks and nothing else: the card is told so that the row's lit tools follow.
        if (editor.tool(shortcut)) port.moved?.();
      } else if (shortcut === "undo") editor.undo();
      else if (shortcut === "redo") editor.redo();
      return;
    }
    const asked = keyAsked(e, editor.state);
    // Command-Return sends where the card says so and is never a new line.
    if ((asked && port.key(asked)) || (e.key === "Enter" && e.metaKey)) e.preventDefault();
  });

  on<InputEvent>(root, "beforeinput", (e) => {
    const verdict = beforeInputVerdict(editor.composing, e);
    if (verdict === "leave") return;
    e.preventDefault();
    if (verdict === "cancel") return;
    sync();
    // A format command of the menu changes the typing marks at a caret and nothing else: the card is told, as for a key.
    if (
      editor.input(e.inputType, e.data ?? e.dataTransfer?.getData("text/plain") ?? null, target(e))
    )
      port.moved?.();
  });

  on(root, "compositionstart", () => {
    sync();
    editor.compositionStart();
  });
  on<CompositionEvent>(root, "compositionend", (e) => {
    // Chromium commits a composition at once when the field stops being editable (the composer is not ready), and sends this event
    // with the text it committed: a composer that takes no edit takes that text no more than a paste (measured, Electron's Chromium).
    if (root.isContentEditable) editor.compositionEnd(e.data ?? "");
    else editor.abortComposition();
  });

  on<ClipboardEvent>(root, "paste", (e) => {
    e.preventDefault();
    if (editor.composing || !root.isContentEditable || !e.clipboardData) return;
    sync();
    const files = [...e.clipboardData.files];
    const got = pasted(files, e.clipboardData.getData("text/plain"));
    if (got.is === "files") port.files(files);
    else if (got.is === "text" && !insertRefused(got.text)) editor.paste(got.text);
  });

  on<ClipboardEvent>(root, "copy", (e) => {
    e.preventDefault();
    sync();
    if (!collapsed(editor.state.sel))
      e.clipboardData?.setData("text/plain", selectedText(editor.state.doc, editor.state.sel));
  });

  on<ClipboardEvent>(root, "cut", (e) => {
    e.preventDefault();
    if (editor.composing || !root.isContentEditable) return;
    sync();
    // An empty text is written too, as a copy does and Swift's `writeSelection` does for chips with no marker; none is nothing cut.
    const text = editor.cut();
    if (text !== null) e.clipboardData?.setData("text/plain", text);
  });

  on<DragEvent>(root, "dragstart", (e) => e.dataTransfer?.setData(ownDrag, ""));
  on<DragEvent>(root, "dragover", (e) => {
    // A field that takes no edit, or composes, takes no drop: the pointer shows it, and no `drop` comes.
    if (editor.composing || !root.isContentEditable || !e.dataTransfer) return;
    const effect = dropEffect(e.dataTransfer.effectAllowed);
    if (effect === "none") return;
    e.preventDefault();
    e.dataTransfer.dropEffect = effect;
  });
  on<DragEvent>(root, "drop", (e) => {
    e.preventDefault();
    // A field that takes no edit (the composer is not ready) takes no drop either, a file included.
    if (editor.composing || !root.isContentEditable || !e.dataTransfer) return;
    if (e.dataTransfer.types.includes(ownDrag)) return;
    const files = [...e.dataTransfer.files];
    const got = pasted(files, e.dataTransfer.getData("text/plain"));
    if (got.is === "none") return;
    const at = dropPoint(e.clientX, e.clientY);
    if (got.is === "files") {
      if (at) editor.moveTo(at);
      port.files(files);
      return;
    }
    if (at) editor.moveTo(at);
    if (!insertRefused(got.text)) editor.paste(got.text);
  });

  // A move the engine makes with no input event (an arrow, a click) reaches the model here.
  on(document, "selectionchange", () => {
    if (root.isConnected && document.activeElement === root) sync();
  });
  return () => off.abort();
}
