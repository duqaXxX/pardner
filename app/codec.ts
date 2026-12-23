/**
 * A value as text and back (iPhone app design, M4): the wire between the phone's two contexts, and
 * its page bridge. The Mac uses none of it. JSON, with bytes, `undefined` and a `Map` as objects of the tag key alone:
 * bytes hold their base64, `undefined` holds 0, a `Map` its entries. An object whose own key starts with the tag has one more tag
 * character before it, so it never reads as either. Non-finite numbers read as `null`, as JSON
 * writes them; no value of the contract is one. It uses no global of a JavaScript host.
 */

/// <reference lib="esnext.typedarrays" />
import { isBytes } from "../src/protocol/bytes.ts";

const TAG = "~";

const escaped = (key: string) => (key.startsWith(TAG) ? TAG + key : key);
const unescaped = (key: string) => (key.startsWith(TAG) ? key.slice(1) : key);

/** `value` with its keys renamed by `rename`, when one of them starts with the tag. */
function renamed(value: object, rename: (key: string) => string): object {
  return Object.keys(value).some((key) => key.startsWith(TAG))
    ? Object.fromEntries(Object.entries(value).map(([key, v]) => [rename(key), v]))
    : value;
}

/** The text of `value`: plain objects, arrays, maps, bytes, strings, numbers, booleans, `null`, `undefined`. */
export function encode(value: unknown): string {
  return JSON.stringify(value, function (this: Record<string, unknown>, key, written: unknown) {
    // The value before any `toJSON` of its own (a Node `Buffer` has one).
    const raw = this[key];
    if (raw === undefined) return { [TAG]: 0 };
    if (isBytes(raw)) return { [TAG]: raw.toBase64() };
    // JSON writes both as `{}`, which the other side would read as an empty one. By their tag, not by
    // `instanceof`: a value may be of another realm.
    const kind = Object.prototype.toString.call(raw);
    if (kind === "[object Map]") return { [TAG]: [...(raw as Map<unknown, unknown>)] };
    if (kind === "[object Set]") throw new TypeError("the codec carries no Set");
    if (typeof written !== "object" || written === null || Array.isArray(written)) return written;
    return renamed(written, escaped);
  });
}

/** What the parsed JSON stands for, its arrays and objects changed in place. */
function revived(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = revived(value[i]);
    return value;
  }
  const object = value as Record<string, unknown>;
  if (Object.hasOwn(object, TAG)) {
    const held = object[TAG];
    if (Object.keys(object).length === 1) {
      if (typeof held === "string") return Uint8Array.fromBase64(held);
      if (held === 0) return undefined;
      if (Array.isArray(held) && held.every((entry) => Array.isArray(entry) && entry.length === 2))
        return new Map(revived(held) as [unknown, unknown][]);
    }
    throw new SyntaxError("not the codec's: a tag of the wrong form");
  }
  // `JSON.parse` makes every key an own one, `__proto__` included: assigning to it changes the field.
  for (const key of Object.keys(object)) object[key] = revived(object[key]);
  return renamed(object, unescaped);
}

/** The value `encode` wrote; throws for a text that is not its form. */
export const decode = (text: string): unknown => revived(JSON.parse(text));
