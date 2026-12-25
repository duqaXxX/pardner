/** How a component reads the window's store (plan 2.5). */
import { useMemo, useSyncExternalStore } from "react";
import type { ReadingState } from "./reading.ts";
import type { ReadingSnapshot, ReadingStore } from "./store.ts";

/** What a component asks of the store. */
type Read = Pick<ReadingStore, "subscribe" | "snapshot">;

/**
 * What `select` makes of the store's snapshot. The component renders again when the snapshot is replaced, and `select` runs again then and when
 * it is another function: one declared inside the component sees its props of this render. Only the snapshot goes through
 * `useSyncExternalStore`, which needs the same value while the store has not changed, so `select` may return a new object.
 */
export function useReading<T>(store: Read, select: (snapshot: ReadingSnapshot) => T): T {
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
  return useMemo(() => select(snapshot), [snapshot, select]);
}

/**
 * One value of the reading, its component drawn again only when the value is another, so that a reply that streams draws nothing
 * that does not read it. `pick` gives the same value for the same reading: it makes no new object or list.
 */
export function useReadingValue<T>(store: Read, pick: (reading: ReadingState) => T): T {
  return useSyncExternalStore(store.subscribe, () => pick(store.snapshot().reading));
}

/** The whole reading, its component drawn again at each new one. */
export const useReadingState = (store: Read): ReadingState =>
  useReadingValue(store, (reading) => reading);
