/**
 * The field's events on the real page (plan 12.6, U5c; probe C's `c-input`): each is read, the rules of `editor.ts` decide, and the
 * model changes. `beforeinput` is cancelled and turned into an operation, except while an input method composes, when the page
 * rewrites nothing and takes the engine's text at `compositionend` (a `compositionend` on a field that is no longer editable is an abort: nothing is committed). A paste or a drop of files goes to the card through the port and
 * never into the field's DOM; text goes in through the model. No clipboard is read but the event's own `DataTransfer`. A drag is heard on
 * the `zone` (the card around the field, the field itself where it has none): a file dropped anywhere on the zone is what a paste of it is,
 * at the caret, and at the point where it lands when that is on the field; a text is taken on the field alone.
 */
import {
  beforeInputVerdict,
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
import type { Renderer } from "./render.ts";
import { fromDom, readSelection } from "./selection.ts";

/** What the events ask of the card. */
export interface InputPort {
  /** Answers true when the card used the key (it picked a bot, sent, took the suggestion, removed the label): the field then does nothing with it. */
  key(key: FieldKey): boolean;
  /** Files pasted or dropped; the card reads them and holds them in its row of attachments. */
  files(files: readonly File[]): void;
  /** Whether a whole text is refused, for a Character past the mark limit or a draft past the bound main keeps; the card tells the owner itself. */
  refuses?(text: string): boolean;
  /** The selection moved, or a tool changed the typing marks, with no edit: the tools that are on may have changed. */
  moved?(): void;
}

/** Binds the field's events to `root`; the answer takes every one of them off again. */
export function bindInput(
  root: HTMLElement,
  editor: Editor,
  renderer: Renderer,
  port: InputPort,
  zone: HTMLElement = root,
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

  /** The model position of a point of the page. */
  const dropPoint = (x: number, y: number): Pos | null => {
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
    // Null means nothing was cut.
    const text = editor.cut();
    if (text !== null) e.clipboardData?.setData("text/plain", text);
  });

  /** Whether a drag event is over the field, where a text may land; elsewhere on the zone only a file is taken. */
  const overField = (e: DragEvent): boolean => e.target instanceof Node && root.contains(e.target);

  /** Whether the zone takes this drag at all: over the field anything, off it only a drag of files. `dragover` and `drop` ask the same, so a drag shown as accepted is one that drops. */
  const takesDrop = (e: DragEvent): e is DragEvent & { dataTransfer: DataTransfer } =>
    e.dataTransfer != null && (overField(e) || e.dataTransfer.types.includes("Files"));

  on<DragEvent>(root, "dragstart", (e) => e.dataTransfer?.setData(ownDrag, ""));
  on<DragEvent>(zone, "dragover", (e) => {
    // A field that takes no edit, or composes, takes no drop: the pointer shows it, and no `drop` comes.
    if (editor.composing || !root.isContentEditable || !takesDrop(e)) return;
    const effect = dropEffect(e.dataTransfer.effectAllowed);
    if (effect === "none") return;
    e.preventDefault();
    e.dataTransfer.dropEffect = effect;
  });
  on<DragEvent>(zone, "drop", (e) => {
    if (!takesDrop(e)) return;
    e.preventDefault();
    // A field that takes no edit (the composer is not ready) takes no drop either, a file included.
    if (editor.composing || !root.isContentEditable) return;
    if (e.dataTransfer.types.includes(ownDrag)) return;
    const files = [...e.dataTransfer.files];
    const got = pasted(files, e.dataTransfer.getData("text/plain"));
    const inside = overField(e);
    if (got.is === "none" || (!inside && got.is === "text")) return;
    if (got.is === "files") {
      port.files(files);
      return;
    }
    const at = inside ? dropPoint(e.clientX, e.clientY) : null;
    if (at) editor.moveTo(at);
    if (!insertRefused(got.text)) editor.paste(got.text);
  });

  // A move the engine makes with no input event (an arrow, a click) reaches the model here.
  on(document, "selectionchange", () => {
    if (root.isConnected && document.activeElement === root) sync();
  });
  return () => off.abort();
}
