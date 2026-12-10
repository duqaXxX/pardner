/** A value a pane's component draws from, held outside it: `useSyncExternalStore` takes its two members. */
export function createStore<T extends object>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set(change: Partial<T>) {
      value = { ...value, ...change };
      for (const listener of [...listeners]) listener();
    },
  };
}
