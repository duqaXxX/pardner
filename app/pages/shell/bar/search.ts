/** The main window's search, as its page holds it: made once with the page and ended with it. */
import { useEffect, useState } from "react";
import type { HostOf } from "../../../host-interface.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { createMainSearch, type MainSearch } from "../search/main.ts";

/**
 * The search with its two fields, created with the first render and disposed when the shell goes. `pagehide` ends the search too (the store hears it).
 * The Edit menu's Find… (`host.onFind`) asks the top bar's field for the keyboard: the thread's field has none to give.
 */
export function useSearch(host: HostOf<"main">, reading: ReadingStore): MainSearch {
  const [held] = useState<MainSearch>(() => createMainSearch({ host, reading, page: window }));
  useEffect(() => host.onFind(() => held.field.requestFocus()), [host, held]);
  useEffect(() => held.dispose, [held]);
  return held;
}
