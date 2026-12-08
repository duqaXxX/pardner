/** How a component reads the window's store (plan 2.5). */
import { useMemo, useSyncExternalStore } from "react";
import type { ReadingSnapshot, ReadingStore } from "./store.ts";

/**
 * What `select` makes of the store's snapshot. The component renders again when the snapshot is replaced, and `select` runs again then and when
 * it is another function: one declared inside the component sees its props of this render. Only the snapshot goes through
 * `useSyncExternalStore`, which needs the same value while the store has not changed, so `select` may return a new object.
 */
export function useReading<T>(store: ReadingStore, select: (snapshot: ReadingSnapshot) => T): T {
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
  return useMemo(() => select(snapshot), [snapshot, select]);
}
