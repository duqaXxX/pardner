import { useSyncExternalStore } from "react";

/**
 * Which long blocks the owner has opened, in memory for the page's life (`OpenBlocks`, long block rule 2026-11-27):
 * a row drawn again as it scrolls into view finds its block as it was left. A key names a block by its message and
 * its place among the message's pieces, so the state outlives the element.
 */
const opened = new Set<string>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether the block named `key` is open; a block with no key is never folded. */
export const useOpen = (key: string | undefined): boolean =>
  useSyncExternalStore(subscribe, () => key !== undefined && opened.has(key));

/** Opens the block named `key`, or closes it. */
export function toggle(key: string): void {
  if (!opened.delete(key)) opened.add(key);
  for (const listener of listeners) listener();
}
