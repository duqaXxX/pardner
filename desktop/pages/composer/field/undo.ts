/**
 * The field's own undo (port of probe C's `c-undo`): one step per edit. Typing and deleting join the step before them while the
 * caret has not moved since; a tool, a Return, a paste, a cut, a composition and a chip are steps of their own. A step keeps the
 * model and the selection before and after; the models are frozen, so a step holds references, not copies.
 */
import { type Doc, type Selection, sameSel } from "./model.ts";

export type StepKind =
  | "typing"
  | "deleting"
  | "tool"
  | "return"
  | "paste"
  | "cut"
  | "composition"
  | "chip";

/** What a step restores: the document and the selection. */
export interface Snapshot {
  readonly doc: Doc;
  readonly sel: Selection;
}

interface Step {
  readonly kind: StepKind;
  readonly before: Snapshot;
  after: Snapshot;
}

const JOINS: ReadonlySet<StepKind> = new Set(["typing", "deleting"]);

export class History {
  /** The most steps kept: the oldest goes first, so that a long session does not grow without bound. */
  static readonly LIMIT = 1000;

  readonly #undos: Step[] = [];
  readonly #redos: Step[] = [];
  #open = false;

  /** The steps that can be undone, the oldest first: a copy, so a caller cannot change the stack. */
  get undos(): readonly Readonly<Step>[] {
    return this.#undos.slice();
  }

  /** The steps that can be redone, the next last: a copy, so a caller cannot change the stack. */
  get redos(): readonly Readonly<Step>[] {
    return this.#redos.slice();
  }

  /**
   * Records an edit that took the field from `before` to `after`; one that changed neither is not a step and leaves the history as
   * it was, except that one of another kind than the step on top closes it (a mark toggled at a caret is such an edit). Typing and deleting join the step on top when it ended with the model and the selection `before` holds.
   */
  record(kind: StepKind, before: Snapshot, after: Snapshot): void {
    const top = this.#undos[this.#undos.length - 1];
    if (before.doc === after.doc && sameSel(before.sel, after.sel)) {
      if (top && top.kind !== kind) this.#open = false;
      return;
    }
    if (
      this.#open &&
      top &&
      top.kind === kind &&
      JOINS.has(kind) &&
      top.after.doc === before.doc &&
      sameSel(top.after.sel, before.sel)
    ) {
      top.after = after;
    } else {
      this.#undos.push({ kind, before, after });
      if (this.#undos.length > History.LIMIT) this.#undos.shift();
    }
    this.#open = true;
    this.#redos.length = 0;
  }

  /** The caret moved, or an edit of another kind came: the next typing is a step of its own. */
  close(): void {
    this.#open = false;
  }

  /** What the field holds after one step is undone, or null when there is none. */
  undo(): Snapshot | null {
    const step = this.#undos.pop();
    if (!step) return null;
    this.#redos.push(step);
    this.#open = false;
    return step.before;
  }

  /** What the field holds after one undone step is done again, or null when there is none. */
  redo(): Snapshot | null {
    const step = this.#redos.pop();
    if (!step) return null;
    this.#undos.push(step);
    this.#open = false;
    return step.after;
  }

  /** Forgets every step, as a new draft starts with none. */
  clear(): void {
    this.#undos.length = 0;
    this.#redos.length = 0;
    this.#open = false;
  }
}
