/**
 * What a connection may hold and for how long (design 4.4 and 4.6): counts by address, the pool of
 * connections without a proof with its eviction, the recovery pool, and each kind's lifetime; and how
 * often a bot may ring (push design 7). Pure bookkeeping on a clock the caller gives; nothing here touches a socket.
 */
import { randomInt } from "node:crypto";
import { isIP } from "node:net";

const MINUTE = 60_000;

/** The figures of 4.4 and 4.6: proposals, held as constants (design 2.2). */
export const FIGURES = {
  rate: { fine: 30, coarse: 120, windowMs: MINUTE },
  rings: { perDevice: 30, windowMs: MINUTE },
  unproven: { fine: 4, coarse: 16, all: 64 },
  recovery: { fine: 2, coarse: 4, all: 4 },
  unprovenMs: 10_000,
  recoveryIdleMs: 30_000,
  recoveryTotalMs: 10 * MINUTE,
  activeIdleMs: 15 * MINUTE,
};

/**
 * An address counted at its finest (an IPv4 address, an IPv6 /64) and, for IPv6, at its /56; and its
 * group, the network an eviction weighs it by: an IPv4 /16, an IPv6 /32, an IPv4-mapped IPv6 address as
 * its IPv4 one, and `unknown` for anything else. Transition prefixes (6to4, Teredo, NAT64) are
 * grouped by their IPv6 /32 like any other address, not by the IPv4 address they embed.
 */
export interface Where {
  fine: string;
  coarse?: string;
  group: string;
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function groupsOf(text: string): number[] | null {
  const bare = text.split("%")[0] as string;
  if (isIP(bare) !== 6) return null;
  const quad = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(bare);
  const hex = quad
    ? bare.replace(
        quad[0],
        `${((Number(quad[1]) << 8) | Number(quad[2])).toString(16)}:${((Number(quad[3]) << 8) | Number(quad[4])).toString(16)}`,
      )
    : bare;
  const [head = "", tail] = hex.split("::");
  const take = (part: string) => (part === "" ? [] : part.split(":").map((g) => parseInt(g, 16)));
  const first = take(head);
  const last = tail === undefined ? [] : take(tail);
  return tail === undefined
    ? first
    : [...first, ...new Array<number>(8 - first.length - last.length).fill(0), ...last];
}

/** An IPv4 address written as IPv6 (`::ffff:a.b.c.d`) counts as the IPv4 one (design 4.4). */
export function whereOf(remote: string | undefined): Where {
  const text = (remote ?? "").replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");
  if (isIP(text) === 4) return { fine: `4:${text}`, group: `4/16:${text.split(".", 2).join(".")}` };
  const g = groupsOf(text);
  if (g === null) return { fine: "unknown", group: "unknown" };
  return {
    fine: `6:${g.slice(0, 4).join(":")}`,
    coarse: `6/56:${g.slice(0, 3).join(":")}:${(g[3] as number) >> 8}`,
    group: `6/32:${g
      .slice(0, 2)
      .map((x) => x.toString(16))
      .join(":")}`,
  };
}

/** `unproven` and `upload` are in the pool of connections not served; `active` and `recovery` are served, and `waiting` is a knock that waits. */
export type Kind = "unproven" | "upload" | "active" | "recovery" | "waiting";

/** One connection's standing. `evict` is what the pool calls to cut it. */
export interface Held {
  kind: Kind;
  where: Where;
  since: number;
  /** When the relay said `hello`, from which the lifetime of 4.6 counts. */
  helloAt: number | null;
  /** The last frame the device sent (design 4.6: not what the relay pushes). */
  last: number;
  evict: () => void;
}

export class Limits {
  #now: () => number;
  #f: typeof FIGURES;
  #draw: (n: number) => number;
  #rates = new Map<string, number[]>();
  #rings = new Map<string, number[]>();
  #pool = new Set<Held>();
  #inPool = new Map<string, number>();
  #recovery = new Map<string, number>();
  #recovering = new Set<Held>();
  #counts = { refused: 0, dropped: 0, rings: 0 };

  /** `figures` is replaced by a test that cannot wait ten seconds, `draw` (an index below `n`) by one that picks the victim. */
  constructor(
    now: () => number = Date.now,
    figures: typeof FIGURES = FIGURES,
    draw: (n: number) => number = randomInt,
  ) {
    this.#now = now;
    this.#f = figures;
    this.#draw = draw;
  }

  #keys = (w: Where) => (w.coarse === undefined ? [w.fine] : [w.fine, w.coarse]);
  #bump = (counts: Map<string, number>, w: Where, by: 1 | -1) => {
    for (const key of this.#keys(w)) {
      const next = (counts.get(key) ?? 0) + by;
      if (next === 0) counts.delete(key);
      else counts.set(key, next);
    }
  };
  /** Sets `key` last in the map's order, so that the map is ordered by when each key last changed. */
  #renew = <V>(map: Map<string, V>, key: string, value: V) => {
    map.delete(key);
    map.set(key, value);
  };
  /** Drops the keys at the front of `map`, the longest unchanged, while `stale` says their value is past its window. */
  #expire = <V>(map: Map<string, V>, stale: (value: V) => boolean) => {
    for (const [key, value] of map) {
      if (!stale(value)) break;
      map.delete(key);
    }
  };
  /**
   * The times of each of `keys` in `map` after `since`, kept under it: the caller adds one to count it.
   * Keys of `map` past their window are dropped first, once for all of `keys`: a key just read holds
   * no time yet, and a second drop would take it away.
   */
  #within = (map: Map<string, number[]>, keys: string[], since: number) => {
    this.#expire(map, (times) => (times.at(-1) ?? 0) <= since);
    return keys.map((key) => {
      const times = (map.get(key) ?? []).filter((t) => t > since);
      this.#renew(map, key, times);
      return times;
    });
  };
  #fits = (counts: Map<string, number>, w: Where, fine: number, coarse: number) =>
    (counts.get(w.fine) ?? 0) < fine &&
    (w.coarse === undefined || (counts.get(w.coarse) ?? 0) < coarse);

  /** Whether a new connection from `remote` may go on to TLS: under its rate (counted when taken). */
  admit(remote: string | undefined): boolean {
    const now = this.#now();
    const w = whereOf(remote);
    const since = now - this.#f.rate.windowMs;
    const [fine = [], coarse = []] = this.#within(this.#rates, this.#keys(w), since);
    if (fine.length >= this.#f.rate.fine || coarse.length >= this.#f.rate.coarse)
      return this.drop();
    fine.push(now);
    coarse.push(now);
    return true;
  }

  /** Whether a ring of the bot `device` is under its rate (counted when taken). */
  ring(device: string): boolean {
    const now = this.#now();
    const since = now - this.#f.rings.windowMs;
    const [times = []] = this.#within(this.#rings, [device], since);
    if (times.length >= this.#f.rings.perDevice) {
      this.#counts.rings++;
      return false;
    }
    times.push(now);
    return true;
  }

  /**
   * Takes a connection into the pool of the unserved. Null when its address already holds its share;
   * past 64 in all, one in the pool is cut to make room, drawn at random from the group, or the
   * groups tied, that hold the most entries when that is more than one address may, else from the whole
   * pool (design 4.4).
   */
  open(remote: string | undefined, evict: () => void): Held | null {
    const w = whereOf(remote);
    if (!this.#fits(this.#inPool, w, this.#f.unproven.fine, this.#f.unproven.coarse)) {
      this.drop();
      return null;
    }
    if (this.#pool.size >= this.#f.unproven.all) {
      const victim = this.#victim();
      this.close(victim);
      this.drop();
      victim.evict();
    }
    const now = this.#now();
    const held: Held = { kind: "unproven", where: w, since: now, helloAt: null, last: now, evict };
    this.#pool.add(held);
    this.#bump(this.#inPool, w, 1);
    return held;
  }

  /** The groups tied for the most entries, when that is over one address's share, are the candidates; else the pool. */
  #victim(): Held {
    const pool = [...this.#pool];
    const sizes = new Map<string, number>();
    for (const h of pool) sizes.set(h.where.group, (sizes.get(h.where.group) ?? 0) + 1);
    const most = Math.max(...sizes.values());
    const candidates =
      most > this.#f.unproven.fine ? pool.filter((h) => sizes.get(h.where.group) === most) : pool;
    return candidates[this.#draw(candidates.length)] as Held;
  }

  hello(held: Held): void {
    held.helloAt = this.#now();
  }

  /** A frame from the device: the idle limits count from it. */
  touch(held: Held): void {
    held.last = this.#now();
  }

  /** `prove upload`: it stays in the pool, and evictable, until its `upload done` is answered (4.4). */
  upload(held: Held): void {
    held.kind = "upload";
  }

  /** A knock that waits (entry design 4): it leaves the pool, counted by its record alone, and ends with it, at no time of its own. */
  wait(held: Held): void {
    this.#leave(held);
    held.kind = "waiting";
  }

  /**
   * A proof was served: the connection leaves the pool. A recovery enters its own pool, which is
   * never evicted; false, with the connection no longer held, when it is full for this address or in all.
   */
  serve(held: Held, kind: "active" | "recovery"): boolean {
    if (kind === "recovery") {
      const room =
        this.#recovering.size < this.#f.recovery.all &&
        this.#fits(this.#recovery, held.where, this.#f.recovery.fine, this.#f.recovery.coarse);
      if (!room) {
        this.close(held);
        return this.drop();
      }
    }
    this.#leave(held);
    held.kind = kind;
    held.last = this.#now();
    if (kind === "recovery") {
      this.#bump(this.#recovery, held.where, 1);
      this.#recovering.add(held);
    }
    return true;
  }

  #leave(held: Held): void {
    if (this.#pool.delete(held)) this.#bump(this.#inPool, held.where, -1);
  }

  /** Gives back what a connection held; once is enough, a second call does nothing. */
  close(held: Held): void {
    this.#leave(held);
    if (this.#recovering.delete(held)) this.#bump(this.#recovery, held.where, -1);
  }

  /** A proof refused, whatever its reason, for the relay's line of section 7: an enrolment is no proof. */
  refusedProof(): void {
    this.#counts.refused++;
  }

  /** A connection cut by a limit (4.4, 4.6); returns false, as the refusals that call it do. */
  drop(): false {
    this.#counts.dropped++;
    return false;
  }

  /** The counts since the last call, for the relay's line once a minute (section 7): never an address. */
  take(): { refused: number; dropped: number; rings: number } {
    const counts = this.#counts;
    this.#counts = { refused: 0, dropped: 0, rings: 0 };
    return counts;
  }

  /** When the connection must be cut for its age or idleness, or null while no limit runs (4.6). */
  deadline(held: Held): number | null {
    if (held.kind === "active") return held.last + this.#f.activeIdleMs;
    if (held.helloAt === null || held.kind === "waiting") return null;
    if (held.kind === "recovery") {
      return Math.min(held.last + this.#f.recoveryIdleMs, held.helloAt + this.#f.recoveryTotalMs);
    }
    return held.helloAt + this.#f.unprovenMs;
  }

  /** How many keys the counts and the rates hold: what a test checks falls back to none. */
  get tracked(): number {
    const maps = [this.#rates, this.#rings, this.#inPool, this.#recovery];
    return maps.reduce((n, map) => n + map.size, 0);
  }

  /** How many connections the pool of the unserved holds. */
  get unserved(): number {
    return this.#pool.size;
  }
}
