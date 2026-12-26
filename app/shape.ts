/**
 * The shape of a value that crosses a boundary, and the TypeScript type it then has. Each message of
 * `host-interface.ts` is written once as a shape: the router checks the argument with it, and the
 * contract's type is read off it, so the two cannot drift. Ours, in place of a library (the base
 * adds no dependency): a page and an IPC message are plain data, which these few checks cover.
 */
import { text as readableText } from "../src/protocol/name-rule.ts";
import { utf8Decode } from "./utf8.ts";

export interface Shape<T> {
  readonly is: (value: unknown) => value is T;
}

/** The type a shape accepts. */
export type Of<S> = S extends Shape<infer T> ? T : never;

/** The value of `bytes` that are JSON in UTF-8 of the shape `wanted`; undefined for any other bytes. */
export function fromJson<T>(bytes: Uint8Array, wanted: Shape<T>): T | undefined {
  const text = utf8Decode(bytes);
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return wanted.is(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const shape = <T>(is: (value: unknown) => value is T): Shape<T> => ({ is });

export const flag = shape((value): value is boolean => typeof value === "boolean");

/** A string of `min` to `max` UTF-16 units. */
export const text = (max: number, min = 0) =>
  shape((v): v is string => typeof v === "string" && v.length >= min && v.length <= max);

/**
 * A string of `min` to `max` code points, as the protocol counts a name (`text` of
 * `src/protocol/name-rule.ts`): a code point past U+FFFF is one, two UTF-16 units, and a lone
 * surrogate is one. It judges the count alone: which code points a name may hold is the link's.
 */
export const codePoints = (max: number, min = 0) =>
  shape((v): v is string => {
    // A code point is at most two units: a longer string is refused before it is split.
    if (typeof v !== "string" || v.length > 2 * max) return false;
    const count = [...v].length;
    return count >= min && count <= max;
  });

/**
 * A string of `min` to `max` code points with none a person, a device or a bot's name may not hold: the protocol's `text`
 * (`src/protocol/name-rule.ts`), which a bot's reader of a thread's start applies to its model, effort and advisor, so that the app
 * and the bot cannot read one value two ways.
 */
export const visibleCodePoints = (max: number, min = 0) =>
  shape((v): v is string => readableText(v, min, max));

/** A safe integer in `min..max`. */
export const int = (min: number, max: number) =>
  shape(
    (v): v is number => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max,
  );

/** Lowercase hex of exactly `bytes` bytes: how a page names an id. */
export const hex = (bytes: number) =>
  shape(
    (v): v is string => typeof v === "string" && v.length === 2 * bytes && /^[0-9a-f]*$/.test(v),
  );

/** Bytes, at most `max` of them. */
export const bytes = (max: number) =>
  shape((v): v is Uint8Array => v instanceof Uint8Array && v.byteLength <= max);

/** One of the given words. */
export const word = <const W extends readonly string[]>(...words: W) =>
  shape((v): v is W[number] => typeof v === "string" && words.includes(v));

/** This very value. */
export const only = <const V extends null | boolean | number | string>(value: V) =>
  shape((v): v is V => v === value);

/** The inner shape, or nothing. */
export const maybe = <T>(inner: Shape<T>) =>
  shape((v): v is T | undefined => v === undefined || inner.is(v));

/** `min` (none by default) to `max` items, each of the inner shape. */
export const list = <T>(item: Shape<T>, max: number, min = 0) =>
  shape(
    (v): v is T[] =>
      Array.isArray(v) &&
      v.length >= min &&
      v.length <= max &&
      Array.from(v).every((x) => item.is(x)),
  );

/**
 * A plain object of at most `max` keys, each of the key shape (4096 units by default) and holding
 * the inner shape. An own `__proto__` key is refused: a copy of the object made by a loop of
 * assignments would take it as the prototype.
 */
export const record = <T>(inner: Shape<T>, max: number, key: Shape<string> = text(4096)) =>
  shape((v): v is Record<string, T> => {
    if (typeof v !== "object" || v === null) return false;
    const proto = Object.getPrototypeOf(v);
    const entries = Object.entries(v);
    return (
      (proto === Object.prototype || proto === null) &&
      !Object.hasOwn(v, "__proto__") &&
      entries.length <= max &&
      entries.every(([name, value]) => key.is(name) && inner.is(value))
    );
  });

/** The first of the shapes that accepts. */
export const union = <const S extends readonly Shape<unknown>[]>(...shapes: S) =>
  shape((v): v is Of<S[number]> => shapes.some((s) => s.is(v)));

type Needed<F> = { [K in keyof F as undefined extends Of<F[K]> ? never : K]: Of<F[K]> };
type Left<F> = { [K in keyof F as undefined extends Of<F[K]> ? K : never]?: Of<F[K]> };

/** A plain object with exactly these fields (a `maybe` field may be left out) and no other. */
export const object = <F extends Record<string, Shape<unknown>>>(fields: F) =>
  shape((v): v is Needed<F> & Left<F> => {
    if (typeof v !== "object" || v === null) return false;
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return false;
    const record = v as Record<string, unknown>;
    return (
      Object.keys(record).every((key) => Object.hasOwn(fields, key)) &&
      Object.entries(fields).every(([key, field]) => field.is(record[key]))
    );
  });
