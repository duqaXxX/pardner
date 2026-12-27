/**
 * What a page holds outside its components, and how its listeners hear of a change (#699). A round is run at once, in the task that
 * writes: the value is written, then the listeners of that moment are called in the order they subscribed. So one that leaves in a
 * round may still be called in it, one that arrives is heard from the next, and a write inside a round runs a whole round there.
 * No React and no DOM.
 */

/** Hears a change until the answer is called, as `useSyncExternalStore` takes it. */
export type Subscribe = (listener: () => void) => () => void;

/** A subscription that hears nothing: for a component that has no source to listen to. */
export const unheard: Subscribe = () => () => {};

/** Calls each listener that `skip` lets through, also after one threw; then throws the first error. */
export function callEach(listeners: readonly (() => void)[], skip = () => false): void {
  let failed: { error: unknown } | undefined;
  for (const listener of listeners) {
    try {
      if (!skip()) listener();
    } catch (error) {
      failed ??= { error };
    }
  }
  if (failed !== undefined) throw failed.error;
}

/** Listeners told in the order they subscribed; the same function twice is one listener. */
export function listenerSet() {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    tell: (): void => callEach([...listeners]),
    clear: (): void => listeners.clear(),
  };
}

/** A value replaced whole at each `put`, which tells also of an equal one: who must stay silent then decides it. */
export function heldValue<T>(initial: T) {
  let value = initial;
  const { subscribe, tell } = listenerSet();
  return {
    get: (): T => value,
    put(next: T): void {
      value = next;
      tell();
    },
    subscribe,
  };
}

/** An object into which each `put` merges, telling also when nothing differs. */
export function held<T extends object>(initial: T) {
  let value = initial;
  const { subscribe, tell, clear } = listenerSet();
  return {
    get: (): T => value,
    put(change: Partial<T>): void {
      value = { ...value, ...change };
      tell();
    },
    subscribe,
    /** Lets every listener go; a round already running still tells the ones it began with. */
    clear,
  };
}

/** One subscription to several sources. Made once for them: made again at a render, it would move its listener to the end of the order. */
export function joined(...sources: readonly { subscribe: Subscribe }[]): Subscribe {
  return (listener) => {
    const offs = sources.map((source) => source.subscribe(listener));
    return () => {
      for (const off of offs) off();
    };
  };
}
