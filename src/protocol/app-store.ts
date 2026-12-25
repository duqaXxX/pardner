/**
 * The app's store writes (design 3.3): what the store has confirmed of `kept`, the one write it has not answered, and the names covered
 * outside the relay's sequence that no confirmed write holds yet, which the outbox's write waits for.
 */
import type { AppPersist } from "./app-link-types.ts";
import type { Fed } from "./deleted.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { Effect, Link, Persist } from "./link.ts";
import type { KeptItem, Reading } from "./reading.ts";

/** What the store writes ask of the link that holds them. */
export interface StoreLink {
  store: Link["store"];
  reading: Pick<Reading, "kept">;
}

export class StoreWrites {
  #store: StoreLink["store"];
  #reading: StoreLink["reading"];
  #saved: number; // the ids the store confirmed
  #savedItems: number; // the items the store confirmed, which may be fewer than the ids
  #held: AppPersist | undefined;
  // The fed names a write the store confirmed holds, and whether a `store` was asked since: the outbox's write waits until every name it
  // dropped is stored (stub headers design 2.5).
  #fedStored: Set<string>;
  #storing = false;

  constructor(o: StoreLink) {
    this.#store = o.store;
    this.#reading = o.reading;
    // What the reading keeps is what the store gave at launch.
    const kept = o.reading.kept;
    this.#saved = kept.ids.length;
    this.#savedItems = (kept.items as KeptItem[]).length;
    this.#fedStored = new Set((kept.fed as Fed[]).map(fedKey));
  }

  /** What the store writes for the link's `persist`, held until `persisted` answers it. */
  write(w: Persist): AppPersist {
    const k = this.#reading.kept;
    const what: AppPersist = {
      kept: {
        from: this.#saved,
        ids: k.ids.slice(this.#saved),
        itemsFrom: this.#savedItems,
        items: (k.items ?? []).slice(this.#savedItems),
        head: k.head && { n: k.head.head.n, chain: k.head.head.chain, sig: k.head.sig },
        putBack: k.putBack,
        fed: (k.fed ?? []).slice(),
      },
      ...("incarnation" in w && { incarnation: w.incarnation }),
      ...("fault" in w && { fault: true as const }),
    };
    this.#held = what;
    return what;
  }

  /** The store's answer to the last `persist`: `false` when the write failed. */
  persisted(ok: boolean): void {
    const held = this.#held;
    this.#held = undefined;
    if (ok && held) {
      this.#saved = held.kept.from + held.kept.ids.length;
      this.#savedItems = held.kept.itemsFrom + held.kept.items.length;
      this.#fedStored = new Set(held.kept.fed.map(fedKey));
      this.#storing = false;
    } else if (held) this.#storing = true; // no `store` until a write holds them: the next rest's `persist` is emitted again
  }

  /** Whether `fed` holds a name no write the store confirmed carried. */
  unstored(): boolean {
    return (this.#reading.kept.fed ?? []).some((f) => !this.#fedStored.has(fedKey(f)));
  }

  /** Adds to `closing`, the effects that end a list, a `persist` for the names `unstored` when none ends it and none is out. */
  closing(closing: Effect[]): void {
    if (!closing.length && !this.#held && !this.#storing && this.unstored()) {
      closing.push(...this.#store());
      if (closing.length) this.#storing = true;
      else this.#fedStored = new Set(this.#reading.kept.fed?.map(fedKey)); // the store holds them already
    }
  }
}

/** A fed name as one string, to tell the names stored from the ones not yet stored. */
const fedKey = (f: Fed): string => `${idKey(f.channel)} ${refKey(f)}`;
