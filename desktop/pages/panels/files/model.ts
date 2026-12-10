/**
 * What the Files panel keeps while it is not drawn (`FilesPanelModel` of the Swift app): its one handle on the exchange, which holds the
 * list, and the filter, the folders open and the pick of `Send to`. One for a pairing, outside the React tree: the panel unmounts when the
 * column goes back to the thread.
 */
import { type Exchange, type Panel, type PanelPlace, samePlace } from "../exchange/exchange.ts";
import { type FilesRead, readFiles } from "./list.ts";
import { FILES_WORDS } from "./words.ts";

export interface FilesKept {
  readonly place?: PanelPlace | undefined;
  readonly filter: string;
  /** The paths of the folders open. */
  readonly expanded: ReadonlySet<string>;
  /** The thread picked in `Send to`; none for a new thread. */
  readonly target?: string | undefined;
}

/** What is kept of `place`: nothing of another, whose filter and folders are of other files; the pick starts on the open thread. */
export const keptAt = (kept: FilesKept, place: PanelPlace | undefined): FilesKept =>
  samePlace(kept.place, place)
    ? kept
    : { place, filter: "", expanded: new Set(), target: place?.thread };

export interface FilesModel {
  /** The request and its answer. */
  readonly list: Panel<FilesRead>;
  get(): FilesKept;
  subscribe(listener: () => void): () => void;
  /** The panel is about `place`. With `retrying` (the panel appears) a failure that is not the bot's refusal is asked again. */
  follow(place: PanelPlace | undefined, options?: { retrying?: boolean }): void;
  setFilter(filter: string): void;
  /** Opens or closes the folder at `path`. */
  toggle(path: string): void;
  pick(thread: string | undefined): void;
}

export function createFilesModel(exchange: Pick<Exchange, "panel">): FilesModel {
  const list = exchange.panel<FilesRead>({ word: "files", words: FILES_WORDS, read: readFiles });
  const listeners = new Set<() => void>();
  let kept = keptAt({ filter: "", expanded: new Set() }, undefined);
  const put = (next: FilesKept): void => {
    if (next === kept) return;
    kept = next;
    for (const listener of [...listeners]) listener();
  };

  return {
    list,
    get: () => kept,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    follow(place, options) {
      put(keptAt(kept, place));
      list.follow(place, options);
    },
    setFilter(filter) {
      put({ ...kept, filter });
    },
    toggle(path) {
      const expanded = new Set(kept.expanded);
      if (!expanded.delete(path)) expanded.add(path);
      put({ ...kept, expanded });
    },
    pick(target) {
      put({ ...kept, target });
    },
  };
}
