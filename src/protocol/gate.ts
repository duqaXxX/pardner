/**
 * The one way of a conversation message to the screens (whole-threads design, 2026-12-20): a message is told only once every message of
 * its thread has been answered by the relay. Two messages are of one thread when one names the other by `thread` or `re`, whoever names
 * whom, and the headers alone say it. Pure: it reads headers and what the link holds, and says what to tell and what to ask.
 */

import { bytesEqual, toHex } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { AppEffect } from "./index.ts";
import type { MessageHeader } from "./messages.ts";
import type { Bytes } from "./platform.ts";
import type { Stub } from "./reading.ts";

/** A conversation message the link holds: its header, and whether it was told with its text. */
export interface Held {
  h: MessageHeader;
  opened: boolean;
}

/** What the gate asks of the link that holds it. */
export interface GateLink {
  /** The channels the reading holds headers of. */
  channels(): readonly Bytes[];
  /** The headers of `channel`, in position order; a rewind gives a new list. */
  heads(channel: Bytes): readonly Stub[];
  /** Runs one channel's analysis of its stubs: a throw puts the channel out of reach (`readable`) and answers `neutral`. */
  guard<T>(channel: Bytes, neutral: T, work: () => T): T;
  /** Whether `channel` is still read: one the guard gave up on is not entered, and nothing of it waits. */
  readable(channel: Bytes): boolean;
  /** The message at `position`, when the relay gave it. */
  held(position: number): Held | undefined;
  /** Lets go of the message at `position`, which comes again with its thread. */
  forget(position: number): void;
  /** Whether a `get` owed or in flight holds `position`. */
  asked(position: number): boolean;
  /** Whether a message of `channel` is the screens' at all: a space's is not. */
  conversation(channel: Bytes): boolean;
  /** Whether a waiting message is reason enough to ask what its thread lacks: a title, or a state that leaves its thread done, is not. */
  opens(position: number, h: MessageHeader): boolean;
  /** Whether the message of `h` is a field of its thread. */
  isField(h: MessageHeader): boolean;
}

interface Group {
  positions: number[];
  names: string[];
}

/** The threads of one channel's headers, joined as they are read: the list only grows until a rewind gives a new one. */
class Threads {
  readonly heads: readonly Stub[];
  #read = 0;
  #byName = new Map<string, Group>();
  #byPosition = new Map<number, Group>();
  #headers = new Map<number, MessageHeader>();

  constructor(heads: readonly Stub[]) {
    this.heads = heads;
  }

  of(position: number): readonly number[] | undefined {
    for (; this.#read < this.heads.length; this.#read++) this.#join(this.heads[this.#read] as Stub);
    return this.#byPosition.get(position)?.positions;
  }

  header(position: number): MessageHeader | undefined {
    return this.#headers.get(position);
  }

  #join({ position, h }: Stub): void {
    const names = [{ device: h.sender, name: h.name }, h.thread, h.re].flatMap((r) =>
      r ? [refKey(r)] : [],
    );
    const found = [...new Set(names.flatMap((n) => this.#byName.get(n) ?? []))];
    const into = found.sort((a, b) => b.positions.length - a.positions.length)[0] ?? {
      positions: [],
      names: [],
    };
    // The smaller group goes into the larger, so that no message is moved more than a logarithm of times.
    for (const group of found.slice(1)) {
      for (const p of group.positions) {
        into.positions.push(p);
        this.#byPosition.set(p, into);
      }
      for (const n of group.names) {
        into.names.push(n);
        this.#byName.set(n, into);
      }
    }
    into.positions.push(position);
    this.#byPosition.set(position, into);
    this.#headers.set(position, h);
    for (const n of names)
      if (!this.#byName.has(n)) {
        into.names.push(n);
        this.#byName.set(n, into);
      }
  }
}

/** Whether `e` tells a message opened: its text is there. */
export const isOpened = (e: AppEffect): boolean =>
  e.do === "deliver" && e.out.do === "message" && e.out.text !== undefined;

/** The view `e` of a message with its `again` set: whether the screens were told it before. */
export const withAgain = (e: AppEffect, again: boolean): AppEffect =>
  e.do === "deliver" && e.out.do === "message" ? { ...e, out: { ...e.out, again } } : e;

const sameMessage = (a: MessageHeader, b: MessageHeader): boolean =>
  bytesEqual(a.sender, b.sender) && bytesEqual(a.name, b.name);

export class Gate {
  #link: GateLink;
  #threads = new Map<string, Threads>();
  #waiting = new Map<number, AppEffect>(); // heard, and not told before its thread is whole
  #told = new Map<number, Held>(); // what the screens hold, by position: it outlives a relay restart
  #denied = new Map<number, Bytes>(); // asked, and refused by the relay: asked again by a page, a live message or a restart; by channel
  #again = new Set<number>(); // of `#denied`, those a live message of their thread asks once more
  #none = new Set<number>(); // answered with no message

  constructor(link: GateLink) {
    this.#link = link;
  }

  /** The positions the screens hold, whatever the reading has read again since. */
  get told(): Iterable<number> {
    return this.#told.keys();
  }

  /** The channels in which a message waits, or of which the relay refused one that is still not answered, in a stable order. */
  get waitingIn(): Bytes[] {
    const found = new Map<string, Bytes>();
    for (const position of this.#waiting.keys()) {
      const channel = this.#link.held(position)?.h.channel;
      if (channel) found.set(toHex(channel), channel);
    }
    for (const [position, channel] of this.#denied)
      if (this.#link.conversation(channel) && !this.answered(position))
        found.set(toHex(channel), channel);
    return [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, c]) => c);
  }

  /** The positions of the thread of `position` in `channel`; the position alone while its header is not known. */
  thread(channel: Bytes, position: number): readonly number[] {
    return this.#in(channel).of(position) ?? [position];
  }

  /** Whether the relay has answered `position`: with a message, or with none, a covered one's included. A stub's header never answers it (stub headers design 2.2). */
  answered(position: number): boolean {
    return this.#link.held(position) !== undefined || this.#none.has(position);
  }

  /** The positions of the threads of `positions` in `channel` that are not answered. */
  owing(channel: Bytes, positions: Iterable<number>): number[] {
    const found: number[] = [];
    // A thread is one array, walked once however many of its positions are asked.
    const walked = new Set<readonly number[]>();
    for (const p of positions) {
      const thread = this.thread(channel, p);
      if (walked.has(thread)) continue;
      walked.add(thread);
      for (const q of thread) if (!this.answered(q)) found.push(q);
    }
    return found;
  }

  /** A `get` of `positions` was answered with a code but 0. */
  refused(positions: readonly number[]): void {
    const wanted = new Set(positions);
    for (const channel of this.#link.channels())
      for (const { position } of this.#link.heads(channel))
        if (wanted.has(position)) this.#denied.set(position, channel);
  }

  /** A `get` answered 0 gave no message for `position`, or the message it gave is erased by a deletion read since. */
  none(position: number): void {
    this.#none.add(position);
  }

  /** A message of `channel` arrived live: what the relay refused of its thread is asked again. */
  arrived(channel: Bytes, position: number): void {
    if (!this.#link.readable(channel)) return;
    const thread = this.#link.guard(channel, [], () => this.thread(channel, position));
    for (const p of thread) if (this.#denied.has(p)) this.#again.add(p);
  }

  /** The link gave up on `channel`: what waits of it, and what the relay refused of it, is forgotten, so that no count of the screens waits for it for ever. */
  forgetChannel(channel: Bytes): void {
    for (const p of [...this.#waiting.keys()]) {
      const h = this.#link.held(p)?.h;
      if (h && bytesEqual(h.channel, channel)) this.#waiting.delete(p);
    }
    for (const [p, c] of [...this.#denied])
      if (bytesEqual(c, channel)) {
        this.#denied.delete(p);
        this.#again.delete(p);
      }
  }

  /** The message at `position` is held no more: dropped, or covered by a deletion. */
  remove(position: number): void {
    this.#denied.delete(position);
    this.#waiting.delete(position);
    this.#told.delete(position);
  }

  /** A deletion: what the screens hold, or waits for them, of the messages `hit` takes is forgotten. */
  erase(hit: (h: MessageHeader) => boolean): void {
    for (const [p, { h }] of this.#told) if (hit(h)) this.#told.delete(p);
    for (const p of this.#waiting.keys()) {
      const h = this.#link.held(p)?.h;
      if (!h || hit(h)) this.#waiting.delete(p);
    }
  }

  /** The relay restarted: what waits and what was answered belong to the old sequence. What the screens hold is remembered. */
  rewind(): void {
    this.#threads.clear();
    this.#waiting.clear();
    this.#denied.clear();
    this.#again.clear();
    this.#none.clear();
  }

  /**
   * Holds back the message views of `effects` and tells those whose thread is whole, ahead of any `page`, `loaded` or `states` of the
   * list. `lacks` is what the threads that wait lack and no `get` is bringing, and `urgent` what a `get` owes of a thread in which a
   * message other than a field waits; with `fieldsWait`, a thread of which fields alone wait is left to the ask of the open threads that
   * follows the states.
   */
  pass(
    effects: AppEffect[],
    fieldsWait: boolean,
  ): { effects: AppEffect[]; lacks: number[]; urgent: number[] } {
    const out: AppEffect[] = [];
    let at: number | undefined; // where the released views go
    for (const e of effects) {
      if (e.do === "deliver" && e.out.do === "message" && this.#link.conversation(e.out.channel)) {
        at ??= out.length;
        // One erased in this same call is told no more.
        if (this.#link.held(e.out.position) && this.#link.readable(e.out.channel))
          this.#waiting.set(e.out.position, e);
        continue;
      }
      if (e.do === "page" || e.do === "loaded" || e.do === "states") at ??= out.length;
      out.push(e);
    }
    const judged = this.#judge(fieldsWait);
    // A channel the judging gave up on has left `#waiting`: nothing of it is released or asked from what was judged before.
    const free = judged.free.filter((p) => {
      const h = this.#link.held(p)?.h;
      return this.#waiting.has(p) && !!h && this.#link.readable(h.channel);
    });
    const owed = (p: number) => {
      const channel = judged.channelOf.get(p);
      return !channel || this.#link.readable(channel);
    };
    const [lacks, urgent] = [judged.lacks.filter(owed), judged.urgent.filter(owed)];
    out.splice(at ?? out.length, 0, ...this.#release(free));
    return { effects: out, lacks, urgent };
  }

  /** The waiting positions whose thread is whole, and what the others lack; a waiting message with no reason to ask is let go. */
  #judge(fieldsWait: boolean): {
    free: number[];
    lacks: number[];
    urgent: number[];
    channelOf: Map<number, Bytes>;
  } {
    const channelOf = new Map<number, Bytes>(); // each owed position, with the channel of the thread it was judged in
    const free: number[] = [];
    const lacks: number[] = [];
    const urgent: number[] = [];
    const threads = new Map<readonly number[], { waiting: number[]; channel: Bytes }>();
    for (const position of this.#waiting.keys()) {
      const held = this.#link.held(position);
      if (!held) {
        this.#waiting.delete(position);
        continue;
      }
      const { channel } = held.h;
      const thread = this.#link.guard(channel, undefined, () => this.#in(channel).of(position));
      if (!thread) continue; // its header is not known: nothing is known of its thread
      const group = threads.get(thread);
      if (group) group.waiting.push(position);
      else threads.set(thread, { waiting: [position], channel });
    }
    for (const [thread, { waiting, channel }] of threads) {
      // A channel an earlier group's guard put in the set has no held headers left: `pass` drops what is left of it.
      if (!this.#link.readable(channel)) continue;
      const owed = thread.filter((q) => !this.answered(q));
      if (!owed.length) {
        free.push(...waiting);
        continue;
      }
      const headers = waiting.map((p) => (this.#link.held(p) as Held).h);
      const fields = headers.every((h) => this.#link.isField(h));
      if (fieldsWait && fields) continue;
      // A thread the relay refused was wanted, and still is: only its answer ends that.
      const stays =
        owed.some((q) => this.#denied.has(q)) ||
        thread.some((q) => this.#told.has(q) || this.#link.asked(q)) ||
        waiting.some((p, i) =>
          this.#link.guard(channel, false, () => this.#link.opens(p, headers[i] as MessageHeader)),
        );
      if (!stays) {
        for (const p of waiting) {
          this.#waiting.delete(p);
          this.#link.forget(p);
        }
        continue;
      }
      for (const q of owed) channelOf.set(q, channel);
      for (const q of owed)
        if (!this.#link.asked(q)) {
          if (!this.#denied.has(q) || this.#again.delete(q)) lacks.push(q);
        } else if (!fields) urgent.push(q);
    }
    return { free, lacks, urgent, channelOf };
  }

  // In position order. A message the screens hold is told again only when it now opens, or no longer does.
  #release(positions: number[]): AppEffect[] {
    const out: AppEffect[] = [];
    for (const position of positions.sort((a, b) => a - b)) {
      const view = this.#waiting.get(position) as AppEffect;
      const { h } = this.#link.held(position) as Held;
      this.#waiting.delete(position);
      const before = this.#told.get(position);
      const again = !!before && sameMessage(before.h, h);
      if (again && before?.opened === isOpened(view)) continue;
      this.#told.set(position, { h, opened: isOpened(view) });
      out.push(withAgain(view, again));
    }
    return out;
  }

  #in(channel: Bytes): Threads {
    const key = idKey(channel);
    const heads = this.#link.heads(channel);
    let threads = this.#threads.get(key);
    if (!threads || threads.heads !== heads) {
      threads = new Threads(heads);
      // An empty list is no list to keep: the reading has not made this channel's yet.
      if (heads.length) this.#threads.set(key, threads);
    }
    return threads;
  }
}
