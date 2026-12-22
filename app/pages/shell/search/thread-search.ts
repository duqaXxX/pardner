/**
 * The thread's own search (design 2.6, U5): the field row under the thread panel's head and what ends it. The field is a field of one scope over the same store as the top bar's,
 * and the list it asks for is the thread panel's. This holds only whether the row stands; the field's text, chip and dropdown are the field's, and the run and its list the store's.
 */
import type { Clock } from "./clock.ts";
import { createField, type FieldModel } from "./field.ts";
import type { Scope, SearchStore } from "./model.ts";
import type { ResultsStore } from "./results.ts";
import { sameScope } from "./scope.ts";

export interface ThreadSearchSnapshot {
  /** The field row stands under the panel's head, and the panel's rows give way to the list while it is shown. */
  readonly isOpen: boolean;
  /** The scope the row was opened for, the thread's: a panel of another thread, drawn before the search ends with the old one, does not draw the row. None while it is closed. */
  readonly scope: Scope | undefined;
}

export interface ThreadSearch {
  readonly field: FieldModel;
  snapshot(): ThreadSearchSnapshot;
  subscribe(listener: () => void): () => void;
  /** The magnifier: the row opens with the chip of `scope` and the keyboard (the row asks for it as it appears, or at once when it already stands). */
  open(scope: Scope): void;
  /** The row's close button, the thread going, a tab over it: the field empties, the search closes and the panel shows its rows; so does a top bar run of this thread. Ending what is not open changes nothing. */
  close(): void;
}

export function createThreadSearch(
  search: SearchStore,
  results: ResultsStore,
  clock?: Clock,
): ThreadSearch {
  const field = createField(search, { scoped: true, ...(clock && { clock }) });
  let state: ThreadSearchSnapshot = { isOpen: false, scope: undefined };
  const listeners = new Set<() => void>();
  const put = (isOpen: boolean, scope?: Scope): void => {
    if (
      state.isOpen === isOpen &&
      (scope && state.scope ? sameScope(state.scope, scope) : state.scope === scope)
    )
      return;
    state = { isOpen, scope };
    for (const listener of [...listeners]) listener();
  };
  // The same two intents as the top bar's: the list, here in the panel, and a result opened where it stands.
  field.showFullList = () => results.showList(true);
  field.openResult = results.open;
  // The field leaves for its own reasons too: Escape, the other field starting a run. A list in the panel with no row to own it goes, unless the run that starts is the one it shows.
  field.onLeave = (handsOver) => {
    put(false);
    if (!handsOver) results.leavePanel();
  };
  return {
    field,
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    open(scope) {
      put(true, scope);
      field.setChip(scope);
    },
    close() {
      field.leave();
      // A top bar run of this thread has nowhere to be drawn once the thread's search ends: it ends too. One of a channel or of everywhere is the top bar's own.
      const now = search.snapshot();
      if (now.isOpen && now.scope.is === "thread") field.other?.leave();
    },
  };
}
