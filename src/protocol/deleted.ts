/**
 * What a device holds of the deletions it read (deletion design 3.6), written once for the bot and the
 * app: one closure per deletion, built at its place as the relay builds it, the messages of the person
 * the device sent, and the names fed from outside the sequence. Pure; the caller drops its own copies
 * and files with `covers`.
 */

import { bytesEqual } from "./bytes.ts";
import { ClosureIndex, Covered, type Deletion, type Held } from "./deletion.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { Reference } from "./messages.ts";
import type { Bytes } from "./platform.ts";

/** A name covered by something outside the sequence (a dropped outbox entry), which no read brings back: kept with the device's store (design 3.2). */
export interface Fed {
  channel: Bytes;
  device: Bytes;
  name: Bytes;
}

interface Channel {
  whole: boolean;
  /** A deletion of the channel made here and not read back: what is read of it is hidden, nothing more (design 3.8, D7). */
  hidden: boolean;
  /** Who names whom among the messages read signed with a `re` or a thread, and the headers of stubs and tombstones, which the relay wrote and no one signed: what the closures grow over. The closure that decides what a device drops, refuses and sweeps reads the messages read signed alone; what only hides, the judge's and the relay's read the relay's headers too (stub headers design 2.1, messages design 8). */
  index: ClosureIndex;
  /** `closure` is what this device covers and drops by; `said` what it hides beside that, walking the rows read signed, the stubs' and the tombstones' and taking each row's thread as it says (messages design 8), which decides nothing else; `judge` what a tombstone is judged by, over every row, built when the first tombstone is judged; `relay` what the relay erased, from the targets, `re` and thread (no fed name), built when `owed` first finds a row to ask it of. They grow as rows are noted. `held` is a deletion made here and not read back. */
  deletions: {
    name: Bytes;
    held: boolean;
    targets: Reference[];
    /** The targets and the names fed when the deletion was applied: what its closures start from. */
    base: Reference[];
    mine: (sender: Bytes) => boolean;
    closure: Covered;
    said: Covered;
    judge?: Covered;
    relay?: Covered;
  }[];
  /** The device's own rows: the sweep's candidates, of which `examined` were asked and `owed` held. */
  own: number[];
  examined: number;
  owed: Map<string, Reference>;
}

export class Deleted {
  #fed: Fed[];
  #channels = new Map<string, Channel>();
  // The deletions this device made and has not read back: they outlive a reset, which forgets what was read.
  #local: { channel: Bytes; deletion: Deletion; mine: (sender: Bytes) => boolean }[] = [];
  // The deletions whose closures a row made grow since the last `grown`, by channel and name.
  #grown = new Map<string, { channel: Bytes; name: Bytes }>();
  #taken = 0;

  /** `fed` is the device's stored list, which this object appends to. */
  constructor(fed: Fed[]) {
    this.#fed = fed;
  }

  /**
   * Goes up whenever `drops` may take a message it did not take before, and never back, not at a `reset` either: who asked it
   * of what is kept and found nothing asks again once this moved.
   */
  get taken(): number {
    return this.#taken;
  }

  /** Forgets every deletion read, for a reading that begins again; the stored `fed` and the deletions held stay. */
  reset(): void {
    this.#channels.clear();
    this.#grown.clear();
    for (const l of this.#local) this.#apply(l.channel, l.deletion, l.mine, true);
  }

  /** A deletion held is no more: read back, refused or dropped. Its hold goes with it, and a reset does not bring it back. */
  release(channel: Bytes, name: Bytes): void {
    const at = this.#local.findIndex(
      (l) => bytesEqual(l.channel, channel) && bytesEqual(l.deletion.name, name),
    );
    if (at < 0) return;
    this.#local.splice(at, 1);
    const c = this.#channel(channel);
    c.deletions = c.deletions.filter((d) => !(d.held && bytesEqual(d.name, name)));
    c.hidden = this.#local.some(
      (l) => l.deletion.scope === "channel" && bytesEqual(l.channel, channel),
    );
    c.examined = 0;
    c.owed.clear();
  }

  #channel(channel: Bytes): Channel {
    const key = idKey(channel);
    const held = this.#channels.get(key);
    if (held) return held;
    const c: Channel = {
      whole: false,
      hidden: false,
      index: new ClosureIndex(),
      deletions: [],
      own: [],
      examined: 0,
      owed: new Map(),
    };
    this.#channels.set(key, c);
    return c;
  }

  /** Whether a deletion of `channel` was read: what a message of it may be asked of. */
  has(channel: Bytes): boolean {
    const c = this.#channels.get(idKey(channel));
    return c !== undefined && (c.whole || c.hidden || c.deletions.length > 0);
  }

  /** Whether a deletion of the channel itself was read. */
  deleted(channel: Bytes): boolean {
    return this.#channels.get(idKey(channel))?.whole === true;
  }

  /**
   * A message read signed (whole, or a `got` that passed); `own` is a message of this device, `thread` the root its header names. Every
   * closure takes it (`Covered.noted`): where one changes, the sweep asks its own rows again and the deletion is listed by `grown`.
   */
  note(channel: Bytes, h: Held, own = false, thread?: Reference): void {
    const c = this.#channel(channel);
    const row = thread ? { ...h, thread } : h;
    const at = c.index.add(row);
    for (const d of c.deletions) this.#take(channel, c, d, row, false);
    if (own && (row.re || row.thread)) c.own.push(at);
  }

  // The closures of `d` take a row the index of `c` just took.
  #take(
    channel: Bytes,
    c: Channel,
    d: Channel["deletions"][number],
    row: Held,
    relayed: boolean,
  ): void {
    const decides = d.closure.noted(row, relayed);
    const hides = d.said.noted(row, relayed);
    d.judge?.noted(row, relayed);
    const erased = d.relay?.noted(row, relayed);
    if (decides || hides) this.#mark(channel, d);
    if (decides || erased) {
      c.examined = 0;
      c.owed.clear();
    }
  }

  #mark(channel: Bytes, d: { name: Bytes }): void {
    this.#grown.set(`${idKey(channel)} ${idKey(d.name)}`, { channel, name: d.name });
  }

  /** A stub's header: the relay's word until its `got` passes. It grows the judge's closure, the relay's and what is hidden, never the one that decides what the device drops (messages design 8). */
  noteStub(channel: Bytes, h: Held): void {
    this.#relayed(channel, h);
  }

  /** A tombstone's header: the relay's word, taken as a stub's is. */
  noteTombstone(channel: Bytes, h: Held): void {
    this.#relayed(channel, h);
  }

  #relayed(channel: Bytes, h: Held): void {
    const c = this.#channel(channel);
    c.index.add(h, true);
    for (const d of c.deletions) this.#take(channel, c, d, h, true);
  }

  /** The deletions whose closures grew since the last call and that still stand, which the screens and the outbox hear of again; emptied by the call. */
  grown(): { channel: Bytes; name: Bytes }[] {
    const all = [...this.#grown.values()].filter((g) =>
      this.#channels.get(idKey(g.channel))?.deletions.some((d) => bytesEqual(d.name, g.name)),
    );
    this.#grown.clear();
    return all;
  }

  /** A deletion read and checked, at its place: `mine` is the person's devices as the log names them there. A channel already deleted takes nothing more. */
  add(channel: Bytes, d: Deletion, mine: (sender: Bytes) => boolean): void {
    this.#apply(channel, d, mine, false);
  }

  /**
   * A deletion this device made, from the click until the relay's sequence gives it back (design 3.8, D7): it
   * covers what a deletion read does, and a restart or a rewind keeps it, until `release`. `mine` is asked at each
   * message, so it reads the person's devices as the log stands then.
   */
  hold(channel: Bytes, d: Deletion, mine: (sender: Bytes) => boolean): void {
    this.#local.push({ channel, deletion: d, mine });
    this.#apply(channel, d, mine, true);
  }

  #apply(channel: Bytes, d: Deletion, mine: (sender: Bytes) => boolean, held: boolean): void {
    const c = this.#channel(channel);
    if (c.whole) return;
    if (d.scope === "channel" && held) {
      c.hidden = true;
      return;
    }
    if (d.scope === "channel") {
      Object.assign(c, {
        whole: true,
        index: new ClosureIndex(),
        deletions: [],
        own: [],
        examined: 0,
      });
      this.#taken += 1;
      c.owed.clear();
      // Every name fed in it is covered by the channel now, and nothing asks for one again.
      for (let i = this.#fed.length; i-- > 0; )
        if (bytesEqual((this.#fed[i] as Fed).channel, channel)) this.#fed.splice(i, 1);
      return;
    }
    const fed = this.#fed.filter((f) => bytesEqual(f.channel, channel));
    const joined = () => {
      this.#taken += 1;
    };
    c.deletions.push({
      name: d.name,
      held,
      targets: d.targets,
      base: [...d.targets, ...fed],
      mine,
      closure: new Covered(c.index, [...d.targets, ...fed], mine, { relayed: false, joined }),
      said: new Covered(c.index, [...d.targets, ...fed], mine, { said: true }),
    });
    c.examined = 0; // a closure that grew may cover what was asked before
    c.owed.clear();
  }

  /**
   * Whether the deletions of `channel` cover a message: the channel deleted, the closure of a deletion's
   * targets, or, for a message of `mine`, a thread whose root a deletion covers (`thread`, when the row was not noted with it). A message
   * found covered feeds the closure, so that what names it is covered too. The deletions held count, which hide
   * at once; `read` asks the deletions read alone, through their judge closure, which grows over tombstone headers
   * too and feeds nothing the others hold (3.6 point 2).
   */
  covers(channel: Bytes, h: Held, thread?: Reference, read = false): boolean {
    const c = this.#channels.get(idKey(channel));
    if (!c) return false;
    const row = thread ? { ...h, thread } : h;
    return (
      c.whole ||
      (!read && c.hidden) ||
      c.deletions.some((d) => {
        if (read) return !d.held && this.#judge(c, d).covers(row);
        return this.#takes(c, d, row);
      })
    );
  }

  // Whether the closure of `d` that decides takes `row`, which then joins it.
  #takes(c: Channel, d: Channel["deletions"][number], row: Held): boolean {
    const known = d.closure.size;
    const covered = d.closure.covers(row);
    if (d.closure.size > known) {
      // A row newly covered may be what an own row named: ask them again.
      c.examined = 0;
      c.owed.clear();
    }
    return covered;
  }

  /**
   * What `decided.covers` answers, feeding nothing: for a header that may be the relay's word alone, which a reading holds
   * and gives a device to keep (local copy design 9).
   */
  drops(channel: Bytes, h: Held, thread?: Reference): boolean {
    const c = this.#channels.get(idKey(channel));
    if (!c) return false;
    const row = thread ? { ...h, thread } : h;
    return c.whole || c.deletions.some((d) => !d.held && d.closure.includes(row));
  }

  /**
   * What the deletion `name` of `channel` just read takes and no other read one does, asked of a header held: what it is new
   * to erase (local copy design 9). The others are asked of a header only once this one takes it.
   */
  newlyDrops(channel: Bytes, name: Bytes): (h: Held) => boolean {
    const { read, of } = this.#lastRead(channel, name);
    const others = read.filter((d) => d !== of);
    return (h) => of?.closure.includes(h) === true && !others.some((d) => d.closure.includes(h));
  }

  /**
   * What the deletion `name` of `channel` just read hides by what only hides, the relay's headers included, feeding
   * nothing: what it hides and does not drop hangs on the relay's word.
   */
  newlyHides(channel: Bytes, name: Bytes): (h: Held) => boolean {
    const { of } = this.#lastRead(channel, name);
    return (h) => of?.said.includes(h) === true;
  }

  /** The messages the deletion `name` of `channel` just read takes, each with the key of the thread it is of, as the rows noted say. */
  threadsTaken(channel: Bytes, name: Bytes): (readonly [thread: string, m: Reference])[] {
    const index = this.#channels.get(idKey(channel))?.index;
    const taken = this.#lastRead(channel, name).of?.closure.members() ?? [];
    return taken.flatMap((m) => (index?.threadsOf(m) ?? []).map((thread) => [thread, m] as const));
  }

  // The deletions of `channel` read, and of them the one named `name`: two devices can give their deletions one name, and
  // the last read is meant.
  #lastRead(channel: Bytes, name: Bytes) {
    const read = this.#channels.get(idKey(channel))?.deletions.filter((d) => !d.held) ?? [];
    return { read, of: read.findLast((d) => bytesEqual(d.name, name)) };
  }

  /**
   * What `dropCovered` asks, of the deletions read alone: a deletion held hides what it covers, and takes and feeds
   * nothing until it is read back, so that a refusal leaves no trace (messages design 10).
   */
  get decided(): Pick<Deleted, "covers" | "deleted" | "keep"> {
    return {
      covers: (channel, h, thread) => {
        const c = this.#channels.get(idKey(channel));
        if (!c) return false;
        const row = thread ? { ...h, thread } : h;
        return c.whole || c.deletions.some((d) => !d.held && this.#takes(c, d, row));
      },
      deleted: (channel) => this.deleted(channel),
      keep: (channel, m) => this.keep(channel, m),
    };
  }

  /**
   * Whether a screen hides a message as covered: what `covers` takes, and what a walk over the rows read signed, the
   * stubs' and the tombstones' takes, each row's thread as it says (messages design 8), so that a deleted reply a relay at fault
   * keeps stays hidden. It decides nothing else: nothing is dropped, refused, swept or faulted by it.
   */
  hides(channel: Bytes, h: Held, thread?: Reference): boolean {
    if (this.covers(channel, h, thread)) return true;
    const row = thread ? { ...h, thread } : h;
    return !!this.#channels.get(idKey(channel))?.deletions.some((d) => d.said.covers(row));
  }

  #judge(c: Channel, d: Channel["deletions"][number]): Covered {
    d.judge ??= new Covered(c.index, d.base, d.mine);
    return d.judge;
  }

  /**
   * Whether a write into `channel`, into the thread rooted at `thread` or answering the message `re` is refused: the
   * channel, the root or the message, one of the write's own thread (messages design 8), is covered by a deletion,
   * held or read. Nothing is fed.
   */
  refuses(channel: Bytes, thread?: Reference, re?: Reference): boolean {
    const c = this.#channels.get(idKey(channel));
    if (!c) return false;
    const covered = (m: Reference | undefined) => {
      if (m === undefined) return false;
      const row = { sender: m.device, name: m.name };
      return c.deletions.some((d) => d.closure.covers(row));
    };
    const above = () => {
      if (!re) return false;
      return covered(re) && c.index.sameThread(re, refKey(thread ?? re), false);
    };
    return c.whole || c.hidden || covered(thread) || above();
  }

  /** The messages the deletion `name` of `channel` hides, for the screens to drop (design 3.8): its targets (a message waiting in the outbox that the deletion takes is one), what its closure grew to hold from the messages read, and what is hidden beside it (`hides`). A name fed from an outbox is listed only as a target. A channel's deletion lists none. */
  members(channel: Bytes, name: Bytes): Reference[] {
    const fed = new Set(
      this.#fed
        .filter((f) => bytesEqual(f.channel, channel))
        .map((f) => refKey({ device: f.device, name: f.name })),
    );
    const seen = new Map<string, Reference>();
    for (const d of this.#channels.get(idKey(channel))?.deletions ?? []) {
      if (!bytesEqual(d.name, name)) continue;
      for (const m of [...d.closure.members(), ...d.said.members()])
        if (!fed.has(refKey(m))) seen.set(refKey(m), m);
      for (const t of d.targets) seen.set(refKey(t), t);
    }
    return [...seen.values()];
  }

  /**
   * `m` was covered and left an outbox, not the sequence: the closure grew when `covers` said so, and the name joins
   * `fed`, once, for the next read. It reaches the disk with the device's next write of `kept` (the driver writes it
   * when `fed` grew, at a rest), so a stop before that loses it (deletion design, case 22).
   */
  keep(channel: Bytes, m: Reference): void {
    if (
      this.deleted(channel) || // the channel covers every name already
      this.#fed.some(
        (f) =>
          bytesEqual(f.channel, channel) &&
          bytesEqual(f.device, m.device) &&
          bytesEqual(f.name, m.name),
      )
    )
      return;
    this.#fed.push({ channel, device: m.device, name: m.name });
    // A seed of every closure that stands, which a walk begun again starts from.
    for (const d of this.#channels.get(idKey(channel))?.deletions ?? []) {
      d.closure.feed(m);
      d.said.feed(m);
    }
  }

  /**
   * The messages of its own this device owes a deletion (3.6 point 4): covered by a deletion read, and not taken by
   * the closure the relay computes from the deletions' targets, their `re` and their thread, which is
   * all it erased: what is left is a row covered through a name fed from an outbox. Asked once the
   * read has reached the relay's end; only the rows noted since the last call are asked, and every
   * one again after a deletion was added.
   */
  owed(channel: Bytes): Reference[] {
    const c = this.#channels.get(idKey(channel));
    if (!c || c.whole) return [];
    const relay = (d: Channel["deletions"][number]) =>
      (d.relay ??= new Covered(c.index, d.targets, d.mine));
    for (; c.examined < c.own.length; c.examined++) {
      const at = c.own[c.examined] as number;
      if (!c.deletions.some((d) => !d.held && d.closure.mayCover(at))) continue;
      const row = c.index.held(at);
      const ref = { device: row.sender, name: row.name };
      if (
        !c.owed.has(refKey(ref)) &&
        c.deletions.some((d) => !d.held && d.closure.covers(row)) &&
        !c.deletions.some((d) => relay(d).covers(row))
      )
        c.owed.set(refKey(ref), ref);
    }
    return [...c.owed.values()];
  }
}
