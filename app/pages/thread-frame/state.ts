/**
 * What the strip holds of the host: the tabs of its window, as the main process tells them (`tabs:changed`), started by the entry module
 * before anything is drawn. The main process tells the list when the page has loaded and the preload keeps none, so a listener set by a
 * component would miss it. No thread's data is here: the titles and marks are the main process's.
 */
import type { HostApi, TabList } from "../../host-interface.ts";

export interface StripStore {
  get(): TabList;
  subscribe(listener: () => void): () => void;
}

/** Starts the store on `host`; call it once, before anything is drawn. */
export function startStrip(host: Pick<HostApi, "onTabs">): StripStore {
  let list: TabList = { tabs: [], shown: null };
  const listeners = new Set<() => void>();
  host.onTabs((next) => {
    list = next;
    for (const listener of [...listeners]) listener();
  });
  return {
    get: () => list,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
