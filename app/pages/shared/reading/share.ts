/**
 * Structural sharing of the reading model (plan 4): a fold copies what it writes once and writes a value only when it differs, so an unchanged
 * part keeps its object; after a rebuild `reuse` gives each old object back where a fresh fold made an equal one, over every field the fold
 * wrote, the hidden ones that later folds read back included.
 */
import type { Hex } from "./ids.ts";

type Collection = Map<unknown, unknown> | Set<unknown> | unknown[];
type KeyOf<C> = C extends ReadonlyMap<infer K, unknown> ? K : never;
type ValueOf<C> = C extends ReadonlyMap<unknown, infer V> ? V : never;
type ItemOf<C> = C extends ReadonlySet<infer V> ? V : C extends readonly (infer V)[] ? V : never;

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** How an item of a list is told from the others when a list is read again: a message by its key, an answer by its place, a line by its reference; none for a value that is no item (an `Entry` holds its item in a field of the same name). */
function identity(value: unknown): string | undefined {
  if (!isObject(value) || !("item" in value) || typeof value.item !== "string") return undefined;
  const o = value as {
    item: string;
    key?: string;
    ref?: { device: Hex; name: Hex };
    position?: number;
    at?: number;
  };
  if (o.item === "message") return `m${o.key}`;
  const ref = o.ref ? o.ref.device + o.ref.name : "";
  return o.item === "answer" ? `a${ref}${o.position}.${o.at}` : `l${ref}`;
}

/** The result of reading `fresh` against `old` child by child: `old` when every child is the old one, `fresh` when none was replaced, else a copy of `fresh` with the old children put back. */
function settle<T>(
  old: T,
  fresh: T,
  same: boolean,
  pairs: [unknown, unknown, unknown][],
  build: (children: unknown[]) => T,
): T {
  const children = pairs.map(([, child, held]) => reuse(held, child));
  if (same && children.every((child, i) => child === pairs[i]?.[2])) return old;
  return children.every((child, i) => child === pairs[i]?.[1]) ? fresh : build(children);
}

/**
 * `old` when `fresh` holds the same value in every field (and so a part that holds it renders nothing again), else `fresh` with each of its
 * parts that is equal to an old one replaced by the old one. A byte string is equal by its bytes, a list of items by the identity of its items.
 */
export function reuse<T>(old: unknown, fresh: T): T {
  if (old === fresh || !isObject(fresh) || !isObject(old)) return fresh;
  if (fresh instanceof Uint8Array)
    return (old instanceof Uint8Array && sameBytes(old, fresh) ? old : fresh) as T;
  if (fresh instanceof Set)
    return old instanceof Set && old.size === fresh.size && [...fresh].every((v) => old.has(v))
      ? (old as T)
      : fresh;
  if (fresh instanceof Map) {
    if (!(old instanceof Map)) return fresh;
    const keys = [...fresh.keys()];
    return settle(
      old as T,
      fresh,
      old.size === fresh.size && keys.every((k) => old.has(k)),
      keys.map((k) => [k, fresh.get(k), old.get(k)]),
      (children) => new Map(keys.map((k, i) => [k, children[i]])) as T,
    );
  }
  if (Array.isArray(fresh)) {
    if (!Array.isArray(old)) return fresh;
    const byIdentity = fresh.length > 0 && identity(fresh[0]) !== undefined;
    const held = byIdentity ? new Map(old.map((v) => [identity(v), v])) : undefined;
    // A list in the same order: matched by identity, an entry that moved is no longer at its old place.
    const inPlace = !held || fresh.every((v, i) => held.get(identity(v)) === old[i]);
    return settle(
      old as T,
      fresh,
      old.length === fresh.length && inPlace,
      fresh.map((v, i) => [i, v, held ? held.get(identity(v)) : old[i]]),
      (children) => children as T,
    );
  }
  if (Array.isArray(old) || old instanceof Map || old instanceof Set) return fresh;
  const a = old as Record<string, unknown>;
  const b = fresh as Record<string, unknown>;
  // A field that is absent and one that holds `undefined` are the same.
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return settle(
    old as T,
    fresh,
    true,
    keys.map((k) => [k, b[k], a[k]]),
    (children) =>
      Object.fromEntries(
        keys.flatMap((k, i) => (children[i] === undefined && !(k in b) ? [] : [[k, children[i]]])),
      ) as T,
  );
}

/** Whether two values hold the same in every field. */
export const equal = (a: unknown, b: unknown): boolean => reuse(a, b) === a;

/**
 * A record being written. Each collection is copied the first time one is written (a fold of a batch copies what it touches once), a value is
 * written only when it differs from what the record holds, and `result()` is the record the draft started from when nothing was written.
 */
export class Draft<T extends object> {
  readonly base: T;
  /** What the draft holds now: read it, write it only through the methods. */
  readonly now: { -readonly [K in keyof T]: T[K] };
  readonly #copied = new Set<keyof T>();
  #changed = false;

  constructor(base: T) {
    this.base = base;
    this.now = { ...base };
  }

  /** The collection `name`, copied once so that the base keeps what it held. */
  own(name: keyof T): Collection {
    const held = this.now[name] as unknown as Collection;
    if (!this.#copied.has(name)) {
      const copy =
        held instanceof Map ? new Map(held) : held instanceof Set ? new Set(held) : [...held];
      (this.now as Record<keyof T, unknown>)[name] = copy;
      this.#copied.add(name);
      this.#changed = true;
    }
    return this.now[name] as unknown as Collection;
  }

  #map(name: keyof T): Map<unknown, unknown> {
    return this.own(name) as Map<unknown, unknown>;
  }

  /** `value` under `key` of the map `name`, unless it holds an equal one. */
  put<K extends keyof T>(name: K, key: KeyOf<T[K]>, value: ValueOf<T[K]>): void {
    const held = (this.now[name] as unknown as ReadonlyMap<unknown, unknown>).get(key);
    if (held !== undefined && equal(held, value)) return;
    this.#map(name).set(key, value);
  }

  /** Removes `key` from the map `name` when it holds it. */
  drop<K extends keyof T>(name: K, key: KeyOf<T[K]>): void {
    if ((this.now[name] as unknown as ReadonlyMap<unknown, unknown>).has(key))
      this.#map(name).delete(key);
  }

  /** Adds `value` to the set `name` unless it is there. */
  add<K extends keyof T>(name: K, value: ItemOf<T[K]>): void {
    if (!(this.now[name] as unknown as ReadonlySet<unknown>).has(value))
      (this.own(name) as Set<unknown>).add(value);
  }

  /** Appends to the list `name`. */
  push<K extends keyof T>(name: K, value: ItemOf<T[K]>): void {
    (this.own(name) as unknown[]).push(value);
  }

  /** The list `name` without the entries `test` takes out, untouched when it holds none. */
  remove<K extends keyof T>(name: K, test: (value: ItemOf<T[K]>) => boolean): void {
    const held = this.now[name] as unknown as ItemOf<T[K]>[];
    if (!held.some(test)) return;
    this.now[name] = held.filter((v) => !test(v)) as T[K];
    this.#copied.add(name);
    this.#changed = true;
  }

  /** A field that is no collection, written unless it holds the same. */
  set<K extends keyof T>(name: K, value: T[K]): void {
    if (this.now[name] === value || (isObject(value) && equal(this.now[name], value))) return;
    this.now[name] = value;
    this.#changed = true;
  }

  /** The record: the base itself when nothing was written. */
  result(): T {
    return this.#changed ? { ...this.now } : this.base;
  }
}
