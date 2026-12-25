/**
 * The store writes of a device, the app's and the bot's (design 3.3): what the store has confirmed of `kept`, the one write it has not answered, and the names covered
 * outside the relay's sequence that no confirmed write holds yet, which the outbox's write waits for.
 */
import type { AppPersist, Stored, StoredHead } from "./app-link-types.ts";
import { isCount, isRecord, sized } from "./bytes.ts";
import type { Fed } from "./deleted.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { relayKeyId } from "./ids.ts";
import type { Effect, Link, Persist } from "./link.ts";
import type { Bytes, Platform } from "./platform.ts";
import { type Kept, newKept, type Reading } from "./reading.ts";
import { ID_SIZE, ITEM_SIZE } from "./records.ts";

/** What a store gave back as the reading keeps it: the head names its relay by the pinned key `relay`, which a store does not repeat. */
export const keptOf = (
  platform: Platform,
  relay: Bytes,
  s: Omit<Stored, "fault" | "incarnation"> | undefined,
): Kept =>
  newKept(
    s && {
      ids: s.ids,
      ...(s.items && { items: s.items }),
      head: s.head && {
        head: { relay: relayKeyId(platform, relay), n: s.head.n, chain: s.head.chain },
        sig: s.head.sig,
      },
      putBack: s.putBack,
      fed: s.fed?.slice() ?? [],
    },
  );

/** A head as a store holds it: without its relay, whose key the store keeps once. */
export const storedHead = (h: { head: Omit<StoredHead, "sig">; sig: Bytes }): StoredHead => ({
  n: h.head.n,
  chain: h.head.chain,
  sig: h.sig,
});

/** Whether `value`, read from a store or given to one, is a head. */
export const isStoredHead = (value: unknown): value is StoredHead =>
  isRecord(value) && isCount(value.n) && sized(value.chain, ID_SIZE) && sized(value.sig, 64);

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
    this.#savedItems = kept.items.length;
    this.#fedStored = new Set(kept.fed.map(fedKey));
  }

  /** What the store writes for the link's `persist`, held until `persisted` answers it. */
  write(w: Persist): AppPersist {
    const k = this.#reading.kept;
    const what: AppPersist = {
      kept: {
        from: this.#saved,
        ids: k.ids.since(this.#saved),
        itemsFrom: this.#savedItems,
        items: k.items.since(this.#savedItems),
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
      this.#saved = held.kept.from + held.kept.ids.length / ID_SIZE;
      this.#savedItems = held.kept.itemsFrom + held.kept.items.length / ITEM_SIZE;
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

/** A fed name as one string, to tell the names stored from the ones not yet stored. */
const fedKey = (f: Fed): string => `${idKey(f.channel)} ${refKey(f)}`;
