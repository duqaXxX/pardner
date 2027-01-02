/**
 * The shape of a value that crosses a boundary, and the TypeScript type it then has. Each message of the app's
 * `host-interface.ts` and each content of the table (`table.ts`) is written once as a shape: the check, the type and,
 * for the table, the reader, the search and the vectors come from it, so they cannot drift. Ours, in place of a
 * library: plain data is all that crosses, which these few checks cover.
 *
 * `is` is the check of a value of the type. `read` is the reading of a message's content, which a later version may
 * have written: it skips what it does not know where `is` refuses it (messages design, section 7).
 */
import { isBytes } from "./bytes.ts";
import { text as readableText } from "./name-rule.ts";

/** What does not read. */
export const BAD: unique symbol = Symbol("bad");

/** What a reading is told and what it met. */
export interface Met {
  /** It met a word of a field of words it does not know, which it left out. */
  word: boolean;
  /** The item's `needed` list: the paths of the fields it may not skip. */
  readonly needed?: readonly string[];
  /** The path of the field being read, as `needed` writes it. */
  at?: string;
}

export interface Shape<T> {
  readonly is: (value: unknown) => value is T;
  /** The value as a message's content reads it, or `BAD`; `undefined` for an absent one and for a word it does not know. A shape of a page's own has none: its reading is its check. */
  readonly read?: (value: unknown, met: Met) => T | typeof BAD | undefined;
  /** A value of the shape, for the vectors; a shape of a page's own has none, nor has one that holds such a shape. */
  readonly sample?: () => T;
  /** The text a search reads. */
  readonly searchable?: true;
  /** A reader that does not know this field treats the whole item as unknown (messages design, section 11). */
  readonly needed?: true;
  /** A reading keeps the keys it does not know (`carrying`). */
  readonly carries?: true;
  /** A value that does not read is dropped and the rest of the record is read (messages design, section 7). */
  readonly skipped?: true;
  /** What the shape holds, for what walks it: the words of `word`, the fields of a record, the item of a list or a map, the shapes of a `union`. */
  readonly words?: readonly string[];
  readonly fields?: Readonly<Record<string, Shape<unknown>>>;
  readonly item?: Shape<unknown>;
  readonly branches?: readonly Shape<unknown>[];
}

/** A shape made here: it reads a content and samples a value. */
export type Form<T> = Shape<T> & Required<Pick<Shape<T>, "read" | "sample">>;

/** What a shape that holds shapes of `S` is: a `Form` when each of them is one, else a `Shape`, which promises no sample. */
type Made<S, T> = [S] extends [Form<unknown>] ? Form<T> : Shape<T>;

/** What `shape` reads of `value`. */
const readWith = <T>(shape: Shape<T>, value: unknown, met: Met): T | typeof BAD | undefined => {
  if (shape.read) return shape.read(value, met);
  return shape.is(value) ? value : BAD;
};

/** A value of `shape`: every shape of a content holds one. */
const sampleOf = <T>(shape: Shape<T>): T => (shape.sample as () => T)();

/** The type a shape accepts. */
export type Of<S> = S extends Shape<infer T> ? T : never;

/** A shape whose reading is its check: the value as it is, or `BAD`. */
const shape = <T>(is: (value: unknown) => value is T, sample: () => T): Form<T> => ({
  is,
  read: (value) => (is(value) ? value : BAD),
  sample,
});

/** `made`, with no sample when a shape it holds has none (a page's own), so that `sample` says whether there is one. */
const sampled = <M extends Shape<unknown>>(made: M, held: readonly Shape<unknown>[]) =>
  held.every((each) => each.sample) ? made : { ...made, sample: undefined };

/** The count `min` to `max` that a sample takes: one, where the limits allow it. */
const one = (min: number, max: number) => Math.max(min, Math.min(max, 1));

/** A plain object: its prototype is none, or the last of a chain, which is every realm's `Object.prototype` (design 2.3: realms differ). */
const plain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || Object.getPrototypeOf(proto) === null;
};

/** What `v` holds under `key`, when it is its own: a name of its prototype is none. */
const own = (v: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(v, key) ? v[key] : undefined;

export const flag = shape(
  (value): value is boolean => typeof value === "boolean",
  () => true,
);

/** A string of `min` to `max` UTF-16 units. */
export const text = (max: number, min = 0) =>
  shape(
    (v): v is string => typeof v === "string" && v.length >= min && v.length <= max,
    () => "a".repeat(one(min, max)),
  );

/**
 * A string of `min` to `max` code points, as the protocol counts a name (`text` of
 * `name-rule.ts`): a code point past U+FFFF is one, two UTF-16 units, and a lone
 * surrogate is one. It judges the count alone: which code points a name may hold is the link's.
 */
export const codePoints = (max: number, min = 0) =>
  shape(
    (v): v is string => {
      // A code point is at most two units: a longer string is refused before it is split.
      if (typeof v !== "string" || v.length > 2 * max) return false;
      const count = [...v].length;
      return count >= min && count <= max;
    },
    () => "a".repeat(one(min, max)),
  );

/**
 * A string of `min` to `max` code points with none a person, a device or a bot's name may not hold: the protocol's `text`
 * (`name-rule.ts`), which a bot's reader of a thread's start applies to its model and effort, so that the app
 * and the bot cannot read one value two ways.
 */
export const visibleCodePoints = (max: number, min = 0) =>
  shape(
    (v): v is string => readableText(v, min, max),
    () => "a".repeat(one(min, max)),
  );

/** A safe integer in `min..max`. */
export const int = (min: number, max: number) =>
  shape(
    (v): v is number => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max,
    () => one(min, max),
  );

/** A finite number in `min..max`, a fraction included. */
export const num = (min: number, max: number) =>
  shape(
    (v): v is number => Number.isFinite(v) && (v as number) >= min && (v as number) <= max,
    () => one(min, max),
  );

/** Lowercase hex of exactly `bytes` bytes: how a page and a content name an id. */
export const hex = (bytes: number) =>
  shape(
    (v): v is string => typeof v === "string" && v.length === 2 * bytes && /^[0-9a-f]*$/.test(v),
    () => "ab".repeat(bytes),
  );

/** Bytes, at most `max` of them. */
export const bytes = (max: number) =>
  shape(
    (v): v is Uint8Array => isBytes(v) && v.byteLength <= max,
    () => new Uint8Array(one(0, max)),
  );

/** One of the given words. A reading leaves out a word it does not know, so the type of a field of words allows none. */
export const word = <const W extends readonly string[]>(...words: W): Form<W[number]> => {
  const is = (v: unknown): v is W[number] => typeof v === "string" && words.includes(v);
  return {
    words,
    is,
    read: (v, met) => {
      if (typeof v !== "string") return BAD;
      if (is(v)) return v;
      met.word = true;
      return undefined;
    },
    sample: () => words[0] as W[number],
  };
};

/** This very value. */
export const only = <const V extends null | boolean | number | string>(value: V) =>
  shape(
    (v): v is V => v === value,
    () => value,
  );

/** What `is` accepts, with a value of it: a rule that another module holds. */
export const checked = <T>(is: (value: unknown) => value is T, sample: T) =>
  shape(is, () => sample);

/**
 * What a codec of its own reads, as it reads it (`undefined` for what does not read; `null` is a reading), with a value of it.
 * The shape lists no fields: the value holds the names a `needed` path may take (`items.ts`), and what the codec leaves
 * out inside what it reads, no `needed` path sees.
 */
export const fromReader = <T>(read: (value: unknown) => T | undefined, sample: T): Form<T> => ({
  is: (v): v is T => read(v) !== undefined,
  read: (v) => {
    const got = read(v);
    return got === undefined ? BAD : got;
  },
  sample: () => sample,
});

/** `inner` as a field a search reads. */
export const searchable = <S extends Shape<unknown>>(inner: S): S => ({
  ...inner,
  searchable: true,
});

/** `inner` as a field that no reader may skip. */
export const needed = <S extends Shape<unknown>>(inner: S): S => ({ ...inner, needed: true });

/** The inner shape, or nothing; the inner one's marks stay. */
export const maybe = <S extends Shape<unknown>>(inner: S) => {
  type T = Of<S> | undefined;
  const made: Shape<T> = {
    ...(inner as Shape<unknown> as Shape<T>),
    is: (v): v is T => v === undefined || inner.is(v),
    read: (v, met) => (v === undefined ? undefined : (readWith(inner, v, met) as T | typeof BAD)),
  };
  return made as Made<S, T>;
};

/**
 * `inner` as a field a record drops when it does not read, unless the item's `needed` list names it, what is
 * under it or what it is under.
 */
export const skipped = <S extends Shape<unknown>>(inner: S) => ({
  ...maybe(inner),
  skipped: true as const,
});

/** Whether `needed` names the field of `path`, one under it or one it is under. */
const named = (needed: readonly string[] | undefined, path: string): boolean =>
  needed?.some(
    (each) => each === path || each.startsWith(`${path}.`) || path.startsWith(`${each}.`),
  ) === true;

/** `min` (none by default) to `max` items, each of the inner shape. */
export const list = <S extends Shape<unknown>>(item: S, max: number, min = 0) => {
  type T = Of<S>;
  const sized = (v: unknown): v is unknown[] =>
    Array.isArray(v) && v.length >= min && v.length <= max;
  const made: Form<T[]> = {
    item,
    is: (v): v is T[] => sized(v) && Array.from(v).every((x) => item.is(x)),
    read: (v, met) => {
      if (!sized(v)) return BAD;
      const out: T[] = [];
      let bad = false;
      // Every item is read, a bad one before it or not: a word unknown to the reader is met wherever it stands.
      for (const each of Array.from(v)) {
        const got = readWith(item, each, met);
        if (got === BAD) bad = true;
        else if (got !== undefined) out.push(got as T);
      }
      return bad ? BAD : out;
    },
    sample: () =>
      Array.from({ length: Math.min(max, Math.max(min, 1)) }, () => sampleOf(item) as T),
  };
  return sampled(made, [item]) as Made<S, T[]>;
};

/**
 * A plain object of at most `max` keys, each of the key shape (4096 units by default) and holding
 * the inner shape. An own `__proto__` key is refused: a copy of the object made by a loop of
 * assignments would take it as the prototype.
 */
export const record = <S extends Shape<unknown>, K extends Shape<string> = Form<string>>(
  inner: S,
  max: number,
  key?: K,
) => {
  type T = Of<S>;
  const keys: Shape<string> = key ?? text(4096);
  const entriesOf = (v: unknown): [string, unknown][] | undefined => {
    if (!plain(v) || Object.hasOwn(v, "__proto__")) return undefined;
    const entries = Object.entries(v);
    return entries.length <= max && entries.every(([name]) => keys.is(name)) ? entries : undefined;
  };
  const made: Form<Record<string, T>> = {
    item: inner,
    is: (v): v is Record<string, T> => entriesOf(v)?.every(([, value]) => inner.is(value)) === true,
    read: (v, met) => {
      const entries = entriesOf(v);
      if (!entries) return BAD;
      const out: [string, T][] = [];
      let bad = false;
      for (const [name, value] of entries) {
        const got = readWith(inner, value, met);
        if (got === BAD) bad = true;
        else if (got !== undefined) out.push([name, got as T]);
      }
      return bad ? BAD : Object.fromEntries(out);
    },
    sample: () => Object.fromEntries(max > 0 ? [[sampleOf(keys), sampleOf(inner) as T]] : []),
  };
  return sampled(made, [inner, keys]) as Made<S | K, Record<string, T>>;
};

/** The first of the shapes that accepts. */
export const union = <const S extends readonly Shape<unknown>[]>(...shapes: S) => {
  type T = Of<S[number]>;
  const made: Form<T> = {
    branches: shapes,
    is: (v): v is T => shapes.some((s) => s.is(v)),
    read: (v, met) => {
      let unknown = false;
      for (const each of shapes) {
        const its = { ...met, word: false };
        const got = readWith(each, v, its);
        if (got === BAD) {
          unknown ||= its.word;
          continue;
        }
        met.word ||= its.word;
        return got as T | undefined;
      }
      met.word ||= unknown;
      return BAD;
    },
    sample: () => sampleOf(shapes[0] as Shape<T>),
  };
  return sampled(made, shapes) as Made<S[number], T>;
};

type Needed<F> = { [K in keyof F as undefined extends Of<F[K]> ? never : K]: Of<F[K]> };
type Left<F> = { [K in keyof F as undefined extends Of<F[K]> ? K : never]?: Of<F[K]> };

/** A sample of each field. */
const samples = (spec: Record<string, Shape<unknown>>) =>
  Object.fromEntries(Object.entries(spec).map(([key, field]) => [key, sampleOf(field)]));

/** A plain object with exactly these fields (a `maybe` field may be left out) and no other. */
export const object = <F extends Record<string, Shape<unknown>>>(spec: F) => {
  const made = shape(
    (v): v is Needed<F> & Left<F> =>
      plain(v) &&
      Object.keys(v).every((key) => Object.hasOwn(spec, key)) &&
      Object.entries(spec).every(([key, field]) => field.is(own(v, key))),
    () => samples(spec) as Needed<F> & Left<F>,
  );
  return sampled(made, Object.values(spec)) as Made<F[keyof F], Needed<F> & Left<F>>;
};

/**
 * A record of a message's content: these fields, any other key skipped, so that a later version may
 * add one. A known field that does not read fails the whole record, but for a `skipped` one, which is left out.
 */
export const fields = <F extends Record<string, Shape<unknown>>>(spec: F) => {
  type T = Needed<F> & Left<F>;
  const made: Form<T> & { readonly fields: F } = {
    fields: spec,
    is: (v): v is T =>
      plain(v) && Object.entries(spec).every(([key, field]) => field.is(own(v, key))),
    read: (v, met) => {
      if (!plain(v)) return BAD;
      const out: [string, unknown][] = [];
      const above = met.at;
      let bad = false;
      // Every field is read, as every item of a `list` is.
      for (const [key, field] of Object.entries(spec)) {
        const path = above === undefined ? key : `${above}.${key}`;
        met.at = path;
        const got = readWith(field, own(v, key), met);
        if (got === BAD) bad ||= !field.skipped || named(met.needed, path);
        else if (got !== undefined) out.push([key, got]);
      }
      met.at = above;
      return bad ? BAD : (Object.fromEntries(out) as T);
    },
    sample: () => samples(spec) as T,
  };
  return sampled(made, Object.values(spec)) as Made<F[keyof F], T> & { readonly fields: F };
};

/**
 * `fields` that keeps the keys it does not know, so that a writer of the whole content carries over what a later version
 * wrote (sidebar sections design 2); the content's own `needed` apart, which its writer sets again.
 */
export const carrying = <F extends Record<string, Shape<unknown>>>(
  spec: F,
): ReturnType<typeof fields<F>> => {
  const known = fields(spec);
  const made = {
    ...known,
    carries: true as const,
    read: (v: unknown, met: Met) => {
      const got = readWith(known, v, met);
      if (got === BAD || got === undefined) return got;
      const rest = Object.entries(v as object).filter(
        ([key]) => !Object.hasOwn(spec, key) && !(met.at === undefined && key === "needed"),
      );
      return Object.fromEntries([...Object.entries(got as object), ...rest]);
    },
  };
  return made as ReturnType<typeof fields<F>>;
};
