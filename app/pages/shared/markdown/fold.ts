import { useSyncExternalStore } from "react";

/**
 * Which long blocks the owner has opened, in memory for the page's life (long block rule 2026-11-27):
 * a row drawn again as it scrolls into view finds its block as it was left. A key names a block by its message and
 * its place among the message's pieces, so the state outlives the element. For an image's key (`shared/files`) an open
 * block is one folded away.
 */
// The keys of the open blocks; each reader takes from it what it draws.
let opened: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether the block named `key` is open; a block with no key is never folded. */
export const useOpen = (key: string | undefined): boolean =>
  useSyncExternalStore(subscribe, () => key !== undefined && opened.has(key));

/**
 * Which of `keys` are open, for a list that builds its rows from them (`buildRows`): the list renders again only when
 * one of its own blocks opens or closes.
 */
export function useOpened(keys: readonly string[]): ReadonlySet<string> {
  const among = useSyncExternalStore(subscribe, () =>
    keys.filter((key) => opened.has(key)).join("\n"),
  );
  return new Set(among.split("\n"));
}

/** Opens the blocks named `keys`; one already open stays so. */
export function openBlocks(keys: readonly string[]): void {
  if (keys.every((key) => opened.has(key))) return;
  opened = new Set([...opened, ...keys]);
  for (const listener of listeners) listener();
}

/** Opens the block named `key`, or closes it. */
export function toggle(key: string): void {
  const next = new Set(opened);
  if (!next.delete(key)) next.add(key);
  opened = next;
  for (const listener of listeners) listener();
}
