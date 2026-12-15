/**
 * The main window's search as its page holds it: the store, the top bar's field, the thread's field and the full list's state over them, joined (design 3, U5): one model serves
 * both fields, and the one that starts a run has the other leave. No DOM here.
 */
import type { Clock } from "./clock.ts";
import { createField, type FieldModel } from "./field.ts";
import { createSearch, type SearchOptions, type SearchStore } from "./model.ts";
import { createResults, type ResultsStore } from "./results.ts";
import { createThreadSearch, type ThreadSearch } from "./thread-search.ts";

export interface MainSearch {
  search: SearchStore;
  /** The top bar's field. */
  field: FieldModel;
  /** The thread panel's. */
  thread: ThreadSearch;
  results: ResultsStore;
  /** The page's end: the fields and the store, which closes the search. */
  dispose(): void;
}

/** `wait` is the 250 ms wait of both fields (a test's clock). */
export function createMainSearch(options: SearchOptions, wait?: Clock): MainSearch {
  const search = createSearch(options);
  const field = createField(search, { ...(wait && { clock: wait }) });
  const results = createResults(search, field.refilter);
  const thread = createThreadSearch(search, results, wait);
  // Return and a click on a scope row or the last row show the list, and one on a result opens it. The list of a thread's scope is the thread panel's, whichever field asked for it.
  // The field's leaving needs no hook here: it closes the search, which takes the list away.
  field.showFullList = (scope) => results.showList(scope.is === "thread");
  field.openResult = results.open;
  field.other = thread.field;
  thread.field.other = field;
  return {
    search,
    field,
    thread,
    results,
    dispose() {
      field.dispose();
      thread.field.dispose();
      search.dispose();
    },
  };
}
