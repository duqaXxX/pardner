/**
 * The closure as deletion design 3.2 defines it, with no index, and the draws its cases are made of: what the
 * package's closure and the relay's covers are compared to.
 */
import type { Held } from "../../src/protocol/deletion.ts";
import { idKey } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { answerName, type Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { platform } from "../relay/support.ts";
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

/** The closure as it was before the index: ask every row until nothing grows (the plain definition, DD 3.2). */
export class PlainCovered {
  keys = new Map<string, Reference>();
  answers = new Set<string>();
  mine: (sender: Bytes) => boolean;
  constructor(
    held: readonly Held[],
    targets: readonly Reference[],
    mine: (sender: Bytes) => boolean,
  ) {
    this.mine = mine;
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
  covers(h: Held): boolean {
    const at = { device: h.sender, name: h.name };
    if (this.keys.has(refKey(at))) return true;
    const covered =
      this.mine(h.sender) &&
      ((h.thread !== undefined && this.keys.has(refKey(h.thread))) ||
        (h.re !== undefined &&
          (this.keys.has(refKey(h.re)) || this.answers.has(idKey(h.re.name)))));
    if (covered) this.feed(at);
    return covered;
  }
  feed(m: Reference): void {
    this.keys.set(refKey(m), m);
    this.answers.add(idKey(answerName(platform, m)));
  }
  /** After `m` joined: every row of `held` that names `m`, or a row that joined after it, joins too, as the walk from `m` reaches them. */
  grow(held: readonly Held[], m: Reference): void {
    const fresh = new PlainCovered([], [m], this.mine);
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
