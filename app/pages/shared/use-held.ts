/** How a component draws from a store of `store.ts`. */
import { useSyncExternalStore } from "react";
import type { Subscribe } from "./store.ts";

/** The value `store` holds, drawn again when it holds another. */
export const useHeld = <T>(store: { get(): T; subscribe: Subscribe }): T =>
  useSyncExternalStore(store.subscribe, store.get);
