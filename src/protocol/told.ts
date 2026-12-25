/** What the app was last told of one value per bot, its profile or its usage (design 4.2, 4.8). */

import { idKey } from "./device-log.ts";
import type { Bytes } from "./platform.ts";

export class Told<T> {
  #shown = new Map<string, { bot: Bytes; value: T }>(); // as last told
  #touched = new Map<string, Bytes>(); // the bots whose value a message of this call may have changed
  #recheck = new Map<string, Bytes>(); // bots shown before a rewind: looked at again at the next rest

  /** A message may have changed what `bot` shows. */
  touch(bot: Bytes): void {
    this.#touched.set(idKey(bot), bot);
  }

  /** The reading rewinds: every bot shown is looked at again once the pass reaches rest. */
  rewound(): void {
    for (const [k, { bot }] of this.#shown) this.#recheck.set(k, bot);
  }

  /** The pass reached rest: the next `changes` looks at the bots a rewind left. */
  rested(): void {
    for (const [k, bot] of this.#recheck) this.#touched.set(k, bot);
    this.#recheck.clear();
  }

  /**
   * Once per call, each bot touched whose value differs from the one told, `null` when `of` has none left. By the content `encode`
   * gives: after a rewind the same value is read again into a new object.
   */
  changes(
    of: (bot: Bytes) => T | undefined,
    encode: (value: T) => string,
  ): { bot: Bytes; value: T | null }[] {
    const out: { bot: Bytes; value: T | null }[] = [];
    for (const [k, bot] of this.#touched) {
      const value = of(bot);
      const had = this.#shown.get(k);
      if (had ? value && encode(had.value) === encode(value) : !value) continue;
      if (value) this.#shown.set(k, { bot, value });
      else this.#shown.delete(k);
      out.push({ bot, value: value ?? null });
    }
    this.#touched.clear();
    return out;
  }
}
