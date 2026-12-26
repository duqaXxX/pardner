import type { BrowserWindow } from "electron";
import type { Content, Held } from "../../app/host-interface.ts";
import { createContentStore } from "./content-store.ts";

/**
 * The pages of the windows and tabs that are open, by the id of their contents, and what each was opened with. One for the app: the end
 * of a pairing destroys threads' windows and others in one order.
 */
export interface OpenPages {
  /** A page in `window`, added before it loads; one of `ofPairing` ends with the pairing. */
  add(id: number, window: BrowserWindow, ofPairing: boolean): void;
  /** The page is in another window: a tab that left its host. It keeps its place among the pairing's. */
  moved(id: number, to: BrowserWindow): void;
  windowOf(id: number): BrowserWindow | undefined;
  /** The pages that are open, in the order added. */
  ids(): number[];
  /** What the page pulls once: the content it was opened with, a file's bytes beside it. What is left out is kept as it was. */
  keep(id: number, content?: Content, held?: Held): void;
  take(id: number): Content | null;
  takeHeld(id: number): Held | null;
  /** The page is gone: nothing is kept for it. */
  over(id: number): void;
  /**
   * The windows of the ids go, and none attaches its thread: as at `close`, every preview goes while its window is still there; then
   * each window is destroyed once, which ends the other tabs a host holds.
   */
  end(ids: number[]): void;
  /** `end` for the pages of the pairing, in the order opened. */
  endPairing(): void;
}

/** The open pages; `ended` is told of each one `end` is about to take, while its window is still there. */
export function createOpenPages(ended: (id: number) => void): OpenPages {
  const byId = new Map<number, BrowserWindow>();
  // In the order opened.
  const ofPairing = new Set<number>();
  const contents = createContentStore();
  const helds = createContentStore<Held>();

  const end = (ids: number[]) => {
    const windows = new Set(ids.map((id) => byId.get(id)));
    for (const id of ids) ended(id);
    // Not `close()`, which a page's `beforeunload` may refuse, and which a host of several tabs answers by closing one.
    for (const window of windows)
      if (window !== undefined && !window.isDestroyed()) window.destroy();
  };

  return {
    add(id, window, ends) {
      byId.set(id, window);
      if (ends) ofPairing.add(id);
    },
    moved: (id, to) => void byId.set(id, to),
    windowOf: (id) => byId.get(id),
    ids: () => [...byId.keys()],
    keep(id, content, held) {
      if (content !== undefined) contents.keep(id, content);
      if (held !== undefined) helds.keep(id, held);
    },
    take: (id) => contents.take(id),
    takeHeld: (id) => helds.take(id),
    over(id) {
      contents.drop(id);
      helds.drop(id);
      byId.delete(id);
      ofPairing.delete(id);
    },
    end,
    endPairing: () => end([...ofPairing]),
  };
}
