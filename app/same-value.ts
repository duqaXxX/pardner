/**
 * Whether two values of the contract are the same all the way down, for shared code that has no
 * `node:util`: arrays by their items, bytes by their content, any other object by its own enumerable
 * keys (a key that holds `undefined` differs from a missing one), anything else by `Object.is`. The
 * contract holds plain objects alone: two `Date`s or two `Map`s would read as the same.
 */
import { bytesEqual, isBytes } from "../src/protocol/bytes.ts";

export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (isBytes(a) || isBytes(b)) return isBytes(a) && isBytes(b) && bytesEqual(a, b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((item, i) => sameValue(item, other[i]));
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) &&
        sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  );
}

/** `value` without its fields that hold `undefined`, which `sameValue` and a spread read apart from absent ones. */
export const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;
