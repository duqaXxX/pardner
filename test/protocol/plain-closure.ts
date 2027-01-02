/**
 * The closure as deletion design 3.2 and messages design 8 define it, with no index, and the draws its cases are made of: what the
 * package's closure and the relay's covers are compared to.
 */
import type { Held } from "../../src/protocol/deletion.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import type { Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { random } from "../support/random.ts";

/** What a case draws from its seed: the same seed gives the same case, and a failure prints it. */
export function seeded(seed: number) {
  const next = random(seed);
  const int = (n: number) => Math.floor(next() * n);
  const chance = (p: number) => next() < p;
  const pick = <T>(list: readonly T[]): T => list[int(list.length)] as T;
  const shuffle = <T>(list: readonly T[]): T[] => {
    const out = [...list];
    for (let i = out.length; i-- > 1; ) {
      const j = int(i + 1);
      [out[i], out[j]] = [out[j] as T, out[i] as T];
    }
    return out;
  };
  return { next, int, chance, pick, shuffle };
}

const key = (h: Held) => refKey({ device: h.sender, name: h.name });
const threadOf = (h: Held) => (h.thread ? refKey(h.thread) : h.re ? refKey(h.re) : key(h));
const saysAs = (a: Held, b: Held) =>
  (a.re && refKey(a.re)) === (b.re && refKey(b.re)) &&
  (a.thread && refKey(a.thread)) === (b.thread && refKey(b.thread));

/** The headers a thread is judged from: those read signed and those the relay wrote, stubs' and tombstones'. Read live. */
export interface Headers {
  signed: readonly Held[];
  relayed?: readonly Held[];
  /** The walk takes each header's word (what only hides): a signed one speaks alone for its name. */
  said?: boolean;
}

/** The closure as it was before the index: ask every row until nothing grows (the plain definition, DD 3.2). */
export class PlainCovered {
  keys = new Map<string, Reference>();
  mine: (sender: Bytes) => boolean;
  headers: Headers;
  constructor(
    held: readonly Held[],
    targets: readonly Reference[],
    mine: (sender: Bytes) => boolean,
    headers: Headers = { signed: held },
  ) {
    this.mine = mine;
    this.headers = headers;
    for (const t of targets) this.feed(t);
    for (let grew = true; grew; ) {
      grew = false;
      for (const h of held) {
        const known = this.keys.size;
        this.covers(h);
        grew ||= this.keys.size > known;
      }
    }
  }
  get size() {
    return this.keys.size;
  }
  /** Messages design 8: what an `re` names is followed inside one thread alone. */
  sameThread(m: Reference, of: string): boolean {
    const { signed, relayed = [], said } = this.headers;
    const is = (h: Held) => key(h) === refKey(m);
    const ours = signed.filter(is);
    const theirs = relayed.filter(is);
    if (said && ours.length > 0) return ours.some((h) => threadOf(h) === of);
    if (ours.length + theirs.length === 0) return true;
    return (
      ours.some((h) => threadOf(h) === of) ||
      theirs.some((h) => threadOf(h) === of || (!said && !ours.some((o) => saysAs(o, h))))
    );
  }
  covers(h: Held): boolean {
    const at = { device: h.sender, name: h.name };
    if (this.keys.has(refKey(at))) return true;
    const covered =
      this.mine(h.sender) &&
      ((h.thread !== undefined && this.keys.has(refKey(h.thread))) ||
        (h.re !== undefined && this.keys.has(refKey(h.re)) && this.sameThread(h.re, threadOf(h))));
    if (covered) this.feed(at);
    return covered;
  }
  feed(m: Reference): void {
    this.keys.set(refKey(m), m);
  }
  /** After `m` joined: every row of `held` that names `m`, or a row that joined after it, joins too, as the walk from `m` reaches them. */
  grow(held: readonly Held[], m: Reference): void {
    const fresh = new PlainCovered([], [m], this.mine, this.headers);
    for (let grew = true; grew; ) {
      grew = false;
      for (const h of held) {
        const at = { device: h.sender, name: h.name };
        if (this.keys.has(refKey(at)) || !fresh.covers(h)) continue;
        this.feed(at);
        grew = true;
      }
    }
  }
}
