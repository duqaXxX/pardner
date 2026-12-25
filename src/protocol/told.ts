/** What the app was last told of one value per thing shown: a bot's profile or usage (design 4.2, 4.8), or a name (names design 3). */

export class Told<T, Id> {
  #shown = new Map<string, { id: Id; value: T }>(); // as last told
  #touched = new Map<string, Id>(); // those whose value a message of this call may have changed
  #recheck = new Map<string, Id>(); // those shown before a rewind: looked at again at the next rest
  #keyOf: (id: Id) => string;

  /** `keyOf` tells two ids apart. */
  constructor(keyOf: (id: Id) => string) {
    this.#keyOf = keyOf;
  }

  /** A message may have changed what `id` shows. */
  touch(id: Id): void {
    this.#touched.set(this.#keyOf(id), id);
  }

  /** The reading rewinds: everything shown is looked at again once the pass reaches rest. */
  rewound(): void {
    for (const [k, { id }] of this.#shown) this.#recheck.set(k, id);
  }

  /** The pass reached rest: the next `changes` looks at what a rewind left. */
  rested(): void {
    for (const [k, id] of this.#recheck) this.#touched.set(k, id);
    this.#recheck.clear();
  }

  /**
   * Once per call, each one touched whose value differs from the one told, `null` when `of` has none left. By the content `encode`
   * gives: after a rewind the same value is read again into a new object.
   */
  changes(
    of: (id: Id) => T | undefined,
    encode: (value: T) => string,
  ): { id: Id; value: T | null }[] {
    const out: { id: Id; value: T | null }[] = [];
    for (const [k, id] of this.#touched) {
      const value = of(id);
      const had = this.#shown.get(k);
      if (had ? value && encode(had.value) === encode(value) : !value) continue;
      if (value) this.#shown.set(k, { id, value });
      else this.#shown.delete(k);
      out.push({ id, value: value ?? null });
    }
    this.#touched.clear();
    return out;
  }
}
