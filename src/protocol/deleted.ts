/**
 * What a device holds of the deletions it read (deletion design 3.6), written once for the bot and the
 * app: one closure per deletion, built at its place as the relay builds it, the messages of the person
 * the device sent, and the names fed from outside the sequence. Pure; the caller drops its own copies
 * and files with `covers`.
 */

import { bytesEqual } from "./bytes.ts";
import { ClosureIndex, Covered, type Deletion, type Held, type Origin } from "./deletion.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { Reference } from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";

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
  /** Who names whom among the messages read signed with a `re` or a thread, and the headers of stubs and tombstones, which the relay wrote and no one signed: what the closures grow over. The closure that decides what a device hides, drops, refuses and sweeps reads the messages read signed alone; the judge's and the relay's read the relay's headers too (stub headers design 2.1). */
  index: ClosureIndex;
  /** `closure` is what this device covers; `judge` what a tombstone is judged by, over every row, built when the first tombstone is judged; `relay` what the relay erased, from the targets, `re` and thread (no fed name), built when `owed` first finds a row to ask it of. They grow as rows are noted. `held` is a deletion made here and not read back. */
  deletions: {
    name: Bytes;
    held: boolean;
    targets: Reference[];
    /** The targets and the names fed when the deletion was applied: what its closures start from. */
    base: Reference[];
    mine: (sender: Bytes) => boolean;
    closure: Covered;
    judge?: Covered;
    relay?: Covered;
  }[];
  /** The device's own rows: the sweep's candidates, of which `examined` were asked and `owed` held. */
  own: number[];
  examined: number;
  owed: Map<string, Reference>;
}

export class Deleted {
  #platform: Platform;
  #fed: Fed[];
  #channels = new Map<string, Channel>();
  // The deletions this device made and has not read back: they outlive a reset, which forgets what was read.
  #local: { channel: Bytes; deletion: Deletion; mine: (sender: Bytes) => boolean }[] = [];
  // The deletions whose deciding closure a row read signed made grow since the last `grown`, by channel and name.
  #grown = new Map<string, { channel: Bytes; name: Bytes }>();

  /** `fed` is the device's stored list, which this object appends to. */
  constructor(platform: Platform, fed: Fed[]) {
    this.#platform = platform;
    this.#fed = fed;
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
   * A message read signed (whole, or a `got` that passed); `own` is a message of this device, `thread` the root its header names. It grows
   * every closure; a deciding closure it grows walks from it to the rows read before it that name it (stub headers design 2.3), the sweep
   * asks its own rows again, and the deletion is listed by `grown`.
   */
  note(channel: Bytes, h: Held, own = false, thread?: Reference): void {
    if (!h.re && !thread) return;
    const c = this.#channel(channel);
    const row = thread ? { ...h, thread } : h;
    const at = c.index.add(row);
    for (const d of c.deletions) {
      const known = d.closure.size;
      d.closure.reaches(row);
      if (d.closure.size > known) {
        this.#grown.set(`${idKey(channel)} ${idKey(d.name)}`, { channel, name: d.name });
        c.examined = 0;
        c.owed.clear();
      }
      d.judge?.covers(row);
      d.relay?.covers(row);
    }
    if (own && at !== undefined) c.own.push(at);
  }

  /** A stub's header: the relay's word until its `got` passes. It grows the judge's closure and the relay's, never the one that decides what the device hides. */
  noteStub(channel: Bytes, h: Held): void {
    this.#relayed(channel, h, "stub");
  }

  /** A tombstone's header: the relay's word, kept apart as a stub's is. */
  noteTombstone(channel: Bytes, h: Held): void {
    this.#relayed(channel, h, "tombstone");
  }

  #relayed(channel: Bytes, h: Held, origin: Origin): void {
    if (!h.re && !h.thread) return;
    const c = this.#channel(channel);
    c.index.add(h, origin);
    for (const d of c.deletions) {
      d.judge?.covers(h);
      d.relay?.covers(h);
    }
  }

  /** The deletions whose deciding closure grew through `note` since the last call and that still stand, which the screens and the outbox hear of again; emptied by the call. */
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
      c.owed.clear();
      // Every name fed in it is covered by the channel now, and nothing asks for one again.
      for (let i = this.#fed.length; i-- > 0; )
        if (bytesEqual((this.#fed[i] as Fed).channel, channel)) this.#fed.splice(i, 1);
      return;
    }
    const fed = this.#fed.filter((f) => bytesEqual(f.channel, channel));
    c.deletions.push({
      name: d.name,
      held,
      targets: d.targets,
      base: [...d.targets, ...fed],
      mine,
      closure: new Covered(this.#platform, c.index, [...d.targets, ...fed], mine, {
        relayed: false,
      }),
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
        if (read && d.held) return false;
        if (read) return this.#judge(c, d).covers(row);
        const known = d.closure.size;
        const covered = d.closure.covers(row);
        if (d.closure.size > known) {
          // A row newly covered may be what an own row named: ask them again.
          c.examined = 0;
          c.owed.clear();
        }
        return covered;
      })
    );
  }

  #judge(c: Channel, d: Channel["deletions"][number]): Covered {
    d.judge ??= new Covered(this.#platform, c.index, d.base, d.mine);
    return d.judge;
  }

  /**
   * Whether a write into `channel`, into the thread rooted at `thread` or answering the message `re` is refused: the
   * channel, the root or the message is covered by a deletion, held or read. Nothing is fed.
   */
  refuses(channel: Bytes, thread?: Reference, re?: Reference): boolean {
    const c = this.#channels.get(idKey(channel));
    if (!c) return false;
    const covered = (m: Reference | undefined) => {
      if (m === undefined) return false;
      const row = { sender: m.device, name: m.name };
      return c.deletions.some((d) => d.closure.covers(row));
    };
    return c.whole || c.hidden || covered(thread) || covered(re);
  }

  /** The messages the deletion `name` of `channel` covers, for the screens to drop (design 3.8): its targets, and what its closure grew to hold from the messages read. A name fed from an outbox was never on a screen. A channel's deletion lists none. */
  members(channel: Bytes, name: Bytes): Reference[] {
    const fed = new Set(
      this.#fed
        .filter((f) => bytesEqual(f.channel, channel))
        .map((f) => refKey({ device: f.device, name: f.name })),
    );
    const seen = new Map<string, Reference>();
    for (const d of this.#channels.get(idKey(channel))?.deletions ?? []) {
      if (!bytesEqual(d.name, name)) continue;
      for (const m of d.closure.members()) if (!fed.has(refKey(m))) seen.set(refKey(m), m);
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
      (d.relay ??= new Covered(this.#platform, c.index, d.targets, d.mine));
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
