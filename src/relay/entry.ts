/**
 * The relay's list of open texts (entry design 4), in memory alone: one record for each inviting device. It has no transport: a
 * waiting connection is a value the caller hands in, and what to send or close comes back as effects. A restart loses the list.
 */
import { bytesEqual, toHex } from "../protocol/bytes.ts";
import { ENTRY_HOUR, entryTokenHash } from "../protocol/entry-text.ts";
import type { EntryFrame, KnockState } from "../protocol/frames.ts";
import type { Bytes, Platform } from "../protocol/platform.ts";

/** What the list asks of the person's log. */
export interface EntryLog {
  /** An app that is in: not a bot, not a removed one. */
  app(device: Bytes): boolean;
  /** Active by what is on disk. */
  onDisk(device: Bytes): boolean;
}

export type EntryEffect<C> =
  | { do: "tell"; device: Bytes; frame: EntryFrame } // an inviting app, on its served connections
  | { do: "answer"; conn: C; frame: Extract<EntryFrame, { type: "knock-is" }> } // a knocking connection
  | { do: "close"; conn: C };

interface Open<C> {
  by: Bytes;
  hashed: Bytes;
  until: number;
  box?: Bytes;
  knocker?: Bytes;
  /** The waiting connection, one at most. */
  conn?: C | undefined;
  /** `added` was said on it. */
  told?: boolean;
}

const answer = <C>(conn: C, state: KnockState): EntryEffect<C> => ({
  do: "answer",
  conn,
  frame: { type: "knock-is", state },
});
const asked = <C>({ by, hashed }: Open<C>, box: Bytes): EntryEffect<C> => ({
  do: "tell",
  device: by,
  frame: { type: "invite-is", hashed, box },
});

export class Entries<C> {
  #platform: Platform;
  #log: EntryLog;
  #now: () => number;
  #open = new Map<string, Open<C>>(); // by the inviting device

  constructor(platform: Platform, log: EntryLog, now: () => number = Date.now) {
    this.#platform = platform;
    this.#log = log;
    this.#now = now;
  }

  /** `invite` from the device `by`: the same hash again gives back what its record holds, another one replaces it. */
  invite(by: Bytes, hashed: Bytes): EntryEffect<C>[] | "refused" {
    if (!this.#log.app(by)) return "refused";
    const fx = this.sweep();
    const key = toHex(by);
    let open = this.#open.get(key);
    if (open && !bytesEqual(open.hashed, hashed)) {
      this.#end(open, fx);
      open = undefined;
    }
    open ??= { by, hashed, until: 0 };
    open.until = this.#now() + ENTRY_HOUR;
    this.#open.set(key, open);
    if (open.box) fx.push(asked(open, open.box));
    return fx;
  }

  /**
   * `knock` on `conn`, answered in the order of design 4. A `closed` answer ends the connection, which is the caller's to do.
   */
  knock(conn: C, token: Bytes, device: Bytes, box: Bytes): EntryEffect<C>[] {
    const fx = this.sweep();
    if (this.#log.onDisk(device)) return [...fx, answer(conn, "added")];
    const hashed = entryTokenHash(this.#platform, token);
    const open = [...this.#open.values()].find((o) => bytesEqual(o.hashed, hashed));
    if (!open || (open.box && !bytesEqual(open.box, box))) return [...fx, answer(conn, "closed")];
    // The same box again is the same knock: it takes the place of the earlier connection.
    if (open.conn !== undefined && open.conn !== conn) fx.push({ do: "close", conn: open.conn });
    Object.assign(open, { box, knocker: device, conn });
    return [...fx, asked(open, box), answer(conn, "waiting")];
  }

  /** After a write reached the disk: `added` to a waiting device that is now in, and the records of a removed device end. */
  tellAdded(): EntryEffect<C>[] {
    const fx: EntryEffect<C>[] = [];
    for (const open of this.#open.values()) {
      if (!this.#log.onDisk(open.by)) this.#end(open, fx);
      else if (open.conn !== undefined && !open.told && this.#log.onDisk(open.knocker as Bytes)) {
        open.told = true;
        fx.push(answer(open.conn, "added"));
      }
    }
    return fx;
  }

  /** The first proof of `device` was served: its inviter is told, and the record goes. */
  connected(device: Bytes): EntryEffect<C>[] {
    const fx: EntryEffect<C>[] = [];
    for (const open of this.#open.values()) {
      if (!open.knocker || !bytesEqual(open.knocker, device)) continue;
      const { by, hashed } = open;
      const frame = { type: "invite-is", hashed, box: undefined } as const;
      fx.push({ do: "tell", device: by, frame });
      this.#end(open, fx);
    }
    return fx;
  }

  /** A connection ended. */
  gone(conn: C): void {
    for (const open of this.#open.values()) if (open.conn === conn) open.conn = undefined;
  }

  /** Ends the records past their hour. */
  sweep(): EntryEffect<C>[] {
    const fx: EntryEffect<C>[] = [];
    const now = this.#now();
    for (const open of this.#open.values()) if (now >= open.until) this.#end(open, fx);
    return fx;
  }

  /** When the next record ends, for the caller's timer to `sweep`; undefined with none. */
  next(): number | undefined {
    return this.#open.size ? Math.min(...[...this.#open.values()].map((o) => o.until)) : undefined;
  }

  #end(open: Open<C>, fx: EntryEffect<C>[]): void {
    this.#open.delete(toHex(open.by));
    if (open.conn !== undefined) fx.push({ do: "close", conn: open.conn });
  }
}
