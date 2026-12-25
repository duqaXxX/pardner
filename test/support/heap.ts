/**
 * What is still reachable, asked of the heap itself: for the rule that a stopped or reset store keeps no copy
 * of what it read (plan 3), for what the relay keeps after its deletions, and for what a fold holds.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

/** `gc()` with no `--expose-gc` on the command line: the flag is set at run time and read from a fresh context. */
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

/** The names of `refs` whose object survives a collection, in a later task than the one that made the reference, which holds it until it ends. */
export async function stillHeld(refs: Record<string, WeakRef<object>>): Promise<string[]> {
  await new Promise((resolve) => setImmediate(resolve));
  gc();
  return Object.keys(refs).filter((name) => refs[name]?.deref() !== undefined);
}

/** The heap's bytes in use after a collection, and those of the buffers outside it, which a large array is. */
export function memoryUsed(): number {
  return heapUsed() + process.memoryUsage().external;
}

/** The heap's bytes in use after a collection. */
export function heapUsed(): number {
  gc();
  return process.memoryUsage().heapUsed;
}
