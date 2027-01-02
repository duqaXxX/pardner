/**
 * A scene on the wire for the tests of what a light reading gives a device to go on from, and of the copy made of it:
 * alice's app reading light, what puts threads on the wire, and what asks the reading for them.
 */
import assert from "node:assert/strict";
import type { CopyDisk } from "../../src/protocol/app-link-types.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import { COPY_KEY } from "../../src/protocol/copy-box.ts";
import { idKey } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import { head } from "../../src/protocol/items.ts";
import { decodeMessage, type MessageHeader, type Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import {
  newKept,
  type Out,
  type Point,
  type PointStub,
  Reading,
  type Who,
} from "../../src/protocol/reading.ts";
import type { RowName } from "../../src/protocol/table.ts";
import { platform } from "../relay/support.ts";
import { fill, type Keyed, message, numbered, signedDeletion } from "../relay/world.ts";
import { type Item, play, receivingOf, scene } from "./reading-world.ts";

type Got = Extract<Frame, { type: "got" }>;

/** alice's app reading light, a scene with an epoch, and what puts messages on the wire: a message's name and time are its number. */
export function rig() {
  const s = scene();
  const epoch = s.epoch();
  const alice = s.alice.first;
  const bot = s.bot;
  const who: Who = { ...s.who, self: alice.id, receiving: receivingOf(alice), light: true };
  let counter = 0;
  let request = 0;
  const ref = (by: Keyed, n: number): Reference => ({ device: by.id, name: numbered(n) });
  const item = (
    by: Keyed,
    row: RowName,
    n: number,
    over: Partial<MessageHeader> = {},
    content?: string,
  ): Item => ({
    kind: 4,
    ...message(
      by,
      s.channel,
      epoch,
      {
        ...head(row, over.closes),
        name: numbered(n),
        counter: ++counter,
        incarnation: s.wire.incarnation,
        time: n,
        ...over,
      },
      [],
      content,
    ),
  });
  const put = (
    by: Keyed,
    row: RowName,
    n: number,
    over: Partial<MessageHeader> = {},
    content?: string,
  ) => {
    const made = item(by, row, n, over, content);
    return s.wire.put(made.kind, made);
  };
  const prompt = (n: number) => put(alice, "prompt", n, { to: bot.id });
  const started = (n: number, prompt: number) => put(bot, "started", n, { re: ref(alice, prompt) });
  /** A part of the turn `turn`, in the thread of the prompt `root`. */
  const part = (row: RowName, n: number, turn: number, root: number, content?: string) =>
    put(bot, row, n, { re: ref(bot, turn), thread: ref(alice, root) }, content);
  /** A change of the bot's item `of`, in the thread `root`. */
  const change = (row: RowName, n: number, of: number, root: number, closes = false) =>
    put(bot, row, n, { re: ref(bot, of), thread: ref(alice, root), closes });
  const del = (n: number, targets: Reference[]) => {
    const sorted = [...targets].sort((a, b) =>
      (toHex(a.device) + toHex(a.name)).localeCompare(toHex(b.device) + toHex(b.name)),
    );
    return s.wire.put(
      6,
      signedDeletion(alice, {
        channel: s.channel,
        signerPerson: s.alice.id,
        name: numbered(n),
        targets: sorted,
      }),
    );
  };
  const reading = (kept = newKept(), stored: { incarnation?: Uint8Array; fault?: boolean } = {}) =>
    new Reading(who, kept, stored);
  /** The tombstone the relay keeps of the message at `position`, as a `got`. */
  const tombOf = (request: number, position: number) => {
    const { signed } = s.wire.items[position] as Item;
    const m = decodeMessage(signed);
    assert.ok(m.ok);
    const { sender, name, re, thread } = m.value.header;
    return {
      type: "got" as const,
      request,
      position,
      kind: 5 as const,
      tombstone: {
        id: signedId(platform, signed),
        kind: 4 as const,
        channel: s.channel,
        header: { sender, name, re, thread },
      },
    };
  };
  /** Serves `r` and gives it the relay's light read from its cursor, the items at `erased` as their tombstones. */
  const read = (r: Reading, erased: number[] = []) =>
    play(r, [
      s.wire.served(),
      ...s.wire.readLight(r.cursor).map((f): Frame => {
        if (f.type !== "stub" || !erased.includes(f.position)) return f;
        const { tombstone } = tombOf(0, f.position);
        return { type: "item", position: f.position, kind: 5, tombstone };
      }),
    ]);
  /** A rested reading takes what was put since, whole. */
  const follow = (r: Reading) => play(r, s.wire.push(r.cursor));
  const got = (request: number, position: number) => s.wire.got(request, position) as Got;
  /** A message with the header of the one at `position` and another body: what a relay at fault writes there. */
  const altered = (request: number, position: number, by: Keyed): Frame => {
    const m = decodeMessage((s.wire.items[position] as Item).signed);
    assert.ok(m.ok);
    const made = message(by, s.channel, epoch, m.value.header, [], '{"text":"other"}');
    return { type: "got", request, position, kind: 4, ...made };
  };
  const keyOf = (n: number) => idKey(s.channel) + refKey(ref(alice, n));
  /**
   * Asks `r` for `positions`, those of the thread of the record `key` when given, in `get`s of 256, each position answered
   * by `as`: what `r` gave.
   */
  const answer = (
    r: Reading,
    positions: readonly number[],
    key?: string,
    as: (request: number, position: number) => Frame = got,
  ) => {
    const outs: Out[] = [];
    for (let i = 0; i < positions.length; i += 256) {
      const lot = positions.slice(i, i + 256);
      const asked = ++request;
      assert.equal(r.ask(asked, lot, key === undefined ? undefined : [key]).ok, true);
      const frames = lot.map((p) => as(asked, p));
      outs.push(...play(r, [...frames, { type: "result", request: asked, code: 0 }]));
    }
    return outs;
  };
  /** Asks `r` the whole of the thread rooted at the message `n` of alice, or of the record key `n`, each position answered by `as`. */
  const fetch = (
    r: Reading,
    n: number | string,
    as?: (request: number, position: number) => Frame,
  ) => {
    const key = typeof n === "string" ? n : keyOf(n);
    const positions = r.fetchThread(key);
    assert.ok(positions, "a record to fetch");
    return answer(r, positions, key, as);
  };
  /** As of a device whose files hold all that passed, unless `of.has` says otherwise. */
  const pointOf = (r: Reading, of?: Partial<Parameters<Reading["point"]>[0]>): Point => {
    const point = r.point({ has: (p) => r.passed(p), ...of });
    assert.ok(point, "a point");
    return point;
  };
  /** A reading that goes on from `point`, with the head `from` holds and no index of what was read. */
  const resume = (from: Reading, point: Point, held?: PointStub[]) => {
    const r = reading(newKept({ head: from.kept.head }), { incarnation: fill(7, 16) });
    const outs = r.restore(point, held);
    return { r, outs };
  };
  /** Asks `r` all it has still to fetch and answers it: the positions it gave. */
  const giveAll = (r: Reading) => messagesOf(answer(r, pointOf(r).toFetch)).map((o) => o.position);
  /** What a device's files hold of the messages given at `positions`. */
  const heldOf = (positions: number[]): PointStub[] =>
    positions.map((position) => {
      const { signed } = s.wire.items[position] as Item;
      const m = decodeMessage(signed);
      assert.ok(m.ok);
      return { position, id: signedId(platform, signed), h: m.value.header };
    });
  /** A reading from the start, of the wire as it stands. */
  const fromStart = (erased: number[] = []) => {
    const r = reading();
    read(r, erased);
    return r;
  };
  /** The number a message on the wire was put with. */
  const nameOf = (position: number) => {
    const { name } = (heldOf([position])[0] as PointStub).h;
    return new DataView(name.buffer, name.byteOffset).getUint32(0);
  };
  const record = (r: Reading, n: number) =>
    r.records(s.channel).find((x) => x.thread === refKey(ref(alice, n)));
  const open = (r: Reading, n: number) => record(r, n)?.open.toSorted();
  return {
    ...{ s, who, alice, bot, ref, item, put, prompt, started, part, change, del },
    ...{
      reading,
      read,
      follow,
      tombOf,
      got,
      altered,
      answer,
      fetch,
      keyOf,
      pointOf,
      resume,
      fromStart,
    },
    ...{ record, open, giveAll, heldOf, nameOf },
  };
}
export type Rig = ReturnType<typeof rig>;

export const messagesOf = (outs: Out[]) => outs.flatMap((o) => (o.do === "message" ? [o] : []));
export const kinds = (outs: Out[]) => outs.map((o) => o.do);
export const faultOf = (outs: Out[]) => outs.flatMap((o) => (o.do === "fault" ? [o.why] : []));

/** A closed thread (10), a thread at work (20), two names of the channel and a control (30). */
export function before(t: Rig) {
  t.put(t.alice, "channel-name", 1);
  t.put(t.alice, "channel-name", 2);
  t.prompt(10);
  t.started(11, 10);
  t.part("line", 12, 11, 10);
  t.change("line-change", 13, 12, 10, true);
  t.part("piece", 14, 11, 10);
  t.part("closing", 15, 11, 10);
  t.prompt(20);
  t.started(21, 20);
  t.part("line", 22, 21, 20);
  t.change("line-change", 23, 22, 20);
  t.part("piece", 24, 21, 20);
  t.part("request", 25, 21, 20);
  t.put(t.alice, "control", 30, { to: t.bot.id });
}

/** The thread at work ends, a newer name, and a new thread at work. */
export function after(t: Rig) {
  t.change("line-change", 26, 22, 20, true);
  t.change("outcome", 27, 25, 20, true);
  t.part("closing", 28, 21, 20);
  t.put(t.alice, "channel-name", 3);
  t.prompt(40);
  t.started(41, 40);
}

/** A folder in memory that takes `left` more writes and removals and then no more, as a process that stopped. */
export class Disk implements CopyDisk {
  files = new Map<string, Bytes>();
  left = Number.POSITIVE_INFINITY;
  changes: string[] = [];
  broken = false;
  list(): string[] {
    this.#usable();
    return [...this.files.keys()];
  }
  read(name: string): Bytes | undefined {
    this.#usable();
    return this.files.get(name);
  }
  write(name: string, bytes: Bytes): void {
    this.#change(`write ${name}`);
    this.files.set(name, bytes);
  }
  remove(name: string): void {
    this.#usable();
    if (!this.files.has(name)) return;
    this.#change(`remove ${name}`);
    this.files.delete(name);
  }
  // Its order, the key first, is the store's to keep (`copy-store.test.ts`).
  erase(): void {
    this.#change("erase");
    this.files.clear();
  }
  clone(): Disk {
    const disk = new Disk();
    disk.files = new Map(this.files);
    return disk;
  }
  /** The names of the threads' files. */
  threads(): string[] {
    return [...this.files.keys()].filter((name) => name !== COPY_KEY && name !== "state").sort();
  }
  #usable(): void {
    if (this.broken) throw new Error("the folder cannot be read now");
  }
  #change(what: string): void {
    this.#usable();
    if (this.left <= 0) throw new Error("stopped");
    this.left -= 1;
    this.changes.push(what);
  }
}
