/**
 * The store writes of a device, the app's and the bot's (design 3.3): what the store has confirmed of `kept`, the one write it has not answered, and the names covered
 * outside the relay's sequence that no confirmed write holds yet, which the outbox's write waits for.
 */
import type { AppPersist, Stored, StoredHead } from "./app-link-types.ts";
import { isCount, isRecord, sized } from "./bytes.ts";
import type { Fed } from "./deleted.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { Effect, Link, Persist } from "./link.ts";
import type { Bytes } from "./platform.ts";
import { type Kept, newKept, type Reading } from "./reading.ts";
import { ID_SIZE } from "./records.ts";

/** What a store gave back as the reading keeps it: the head names its relay by the pinned id `relay`, which a store does not repeat. The bot's gives its index too. */
export const keptOf = (
  relay: Bytes,
  s: (Omit<Stored, "fault" | "incarnation"> & Partial<Pick<Kept, "ids" | "items">>) | undefined,
): Kept =>
  newKept(
    s && {
      ...(s.ids && { ids: s.ids }),
      ...(s.items && { items: s.items }),
      head: s.head && {
        head: { relay, n: s.head.n, chain: s.head.chain },
        mark: s.head.mark,
      },
      putBack: s.putBack,
      fed: s.fed.slice(),
    },
  );

/** A head as a store holds it: without its relay, whose id the store keeps once. */
export const storedHead = (h: { head: Omit<StoredHead, "mark">; mark: Bytes }): StoredHead => ({
  n: h.head.n,
  chain: h.head.chain,
  mark: h.mark,
});

/** Whether `value`, read from a store or given to one, is a head. */
export const isStoredHead = (value: unknown): value is StoredHead =>
  isRecord(value) && isCount(value.n) && sized(value.chain, ID_SIZE) && sized(value.mark, 32);

/** What the store writes ask of the link that holds them. */
export interface StoreLink {
  store: Link["store"];
  reading: Pick<Reading, "kept">;
}

export class StoreWrites {
  #store: StoreLink["store"];
  #reading: StoreLink["reading"];
  #held: AppPersist | undefined;
  // The fed names a write the store confirmed holds, and whether a `store` was asked since: the outbox's write waits until every name it
  // dropped is stored (stub headers design 2.5).
  #fedStored: Set<string>;
  #storing = false;

  constructor(o: StoreLink) {
    this.#store = o.store;
    this.#reading = o.reading;
    // What the reading keeps is what the store gave at launch.
    this.#fedStored = new Set(o.reading.kept.fed.map(fedKey));
  }

  /** What the store writes for the link's `persist`, held until `persisted` answers it. */
  write(w: Persist): AppPersist {
    const k = this.#reading.kept;
    const what: AppPersist = {
      kept: {
        head: k.head && storedHead(k.head),
        putBack: k.putBack,
        fed: k.fed.slice(),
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
      this.#fedStored = new Set(held.kept.fed.map(fedKey));
      this.#storing = false;
    } else if (held) this.#storing = true; // no `store` until a write holds them: the next rest's `persist` is emitted again
  }

  /** Whether `fed` holds a name no write the store confirmed carried. */
  unstored(): boolean {
    return this.#reading.kept.fed.some((f) => !this.#fedStored.has(fedKey(f)));
  }

  /** Adds to `closing`, the effects that end a list, a `persist` for the names `unstored` when none ends it and none is out. */
  closing(closing: Effect[]): void {
    if (!closing.length && !this.#held && !this.#storing && this.unstored()) {
      closing.push(...this.#store());
      if (closing.length) this.#storing = true;
      else this.#fedStored = new Set(this.#reading.kept.fed.map(fedKey)); // the store holds them already
    }
  }
}

/**
 * A write of the bot's store, which keeps the index of every item read: `kept` holds too the records of the ids after the `from` the store
 * last confirmed, and those of the items after `itemsFrom`, which may be fewer.
 */
export interface IndexPersist extends AppPersist {
  kept: AppPersist["kept"] & { from: number; ids: Bytes; itemsFrom: number; items: Bytes };
}

/** The store writes of the bot, with its index. */
export class IndexWrites extends StoreWrites {
  #kept: Kept;
  #saved: readonly [ids: number, items: number]; // what the store confirmed of each
  #out: readonly [ids: number, items: number] | undefined; // and will have, with the write it has not answered

  constructor(o: StoreLink) {
    super(o);
    this.#kept = o.reading.kept;
    this.#saved = this.#counts();
  }

  #counts() {
    return [this.#kept.ids.length, this.#kept.items.length] as const;
  }

  override write(w: Persist): IndexPersist {
    const { kept, ...what } = super.write(w);
    const [from, itemsFrom] = this.#saved;
    const { ids, items } = this.#kept;
    this.#out = this.#counts();
    const index = { from, ids: ids.since(from), itemsFrom, items: items.since(itemsFrom) };
    return { ...what, kept: { ...index, ...kept } };
  }

  override persisted(ok: boolean): void {
    if (ok && this.#out) this.#saved = this.#out;
    this.#out = undefined;
    super.persisted(ok);
  }
}

/** A fed name as one string, to tell the names stored from the ones not yet stored. */
const fedKey = (f: Fed): string => `${idKey(f.channel)} ${refKey(f)}`;
