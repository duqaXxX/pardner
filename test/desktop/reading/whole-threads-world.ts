/**
 * The world of the whole-thread checks (whole-threads design, section 11): one person, one bot, two conversation channels on a scripted
 * relay, the app's link and the app's own fold of what it tells. The test answers every `get` itself, so that the order in which the
 * relay answers is the test's. Synthetic content.
 */
import assert from "node:assert/strict";
import { waitingTotal } from "../../../app/pages/requests/board/board.ts";
import { type Session, sessionOf } from "../../../app/pages/requests/board/rows.ts";
import type { Channel } from "../../../app/pages/shared/reading/channel.ts";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  emptyReading,
  type ReadingState,
  setOwn,
  takeDropped,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { recipientsOf } from "../../../src/protocol/device-log.ts";
import { sealEpochKey } from "../../../src/protocol/epochs.ts";
import { type FieldValue, fieldDraft } from "../../../src/protocol/fields.ts";
import { decodeFrame, type Frame } from "../../../src/protocol/frames.ts";
import type { AppEffect } from "../../../src/protocol/index.ts";
import { spaceNonce } from "../../../src/protocol/member-log.ts";
import {
  decodeMessage,
  type MessageHeader,
  messageChecker,
  type Reference,
  sealMessage,
} from "../../../src/protocol/messages.ts";
import type { Bytes, Platform } from "../../../src/protocol/platform.ts";
import { rig } from "../../protocol/app-link-rig.ts";
import { addChannel, historySeal, scene } from "../../protocol/reading-world.ts";
import { platform } from "../../relay/support.ts";
import { fill, type Keyed, signedBy, signedDeletion } from "../../relay/world.ts";

/** A message put on the wire: its reference and its position. */
export type Put = Reference & { position: number };
export type Get = Extract<Frame, { type: "get" }>;

export const idOf = (r: Reference): string => toHex(r.device) + toHex(r.name);
export const bare = ({ device, name }: Reference): Reference => ({ device, name });

/** The kinds the histories write. */
export const PROMPT = 2;
export const START = 3;
export const PART = 4;
export const ANSWER = 5;
export const CUT = 6;
export const REQUEST = 9;
export const REPLY = 10;
export const EDIT = 11;

export function world() {
  const s = scene();
  addChannel(s, spaceNonce(platform, s.alice.id)).epoch();
  const first = s.epoch();
  const other = addChannel(s, fill(5, 16));
  const app = s.alice.first;
  const bot = s.bot;
  const channels = [
    { id: s.channel, epochs: s.epochs, epoch: { id: first.id, key: first.key } },
    { id: other.id, epochs: other.epochs, epoch: other.epoch() },
  ];
  let counter = 0;
  let locked: { epoch: Bytes; key: Bytes } | undefined;
  const erased = new Set<string>();
  const rows: { own: string; names: string[] }[] = [];
  /** As the relay: what names an erased message is erased with it. */
  const closeErased = () => {
    for (let grew = true; grew; ) {
      grew = false;
      for (const m of rows)
        if (!erased.has(m.own) && m.names.some((x) => erased.has(x))) {
          erased.add(m.own);
          grew = true;
        }
    }
  };
  /**
   * Puts a message of `by` in channel `c`. As the relay, a message that names an erased one is not placed: the reference comes back with
   * the position -1.
   */
  const put = (
    c: number,
    by: Keyed,
    kind: number,
    body: unknown,
    over: Partial<MessageHeader> = {},
  ): Put => {
    const channel = channels[c] as (typeof channels)[number];
    const n = ++counter;
    const name = over.name ?? Uint8Array.from([n >> 8, n & 255, ...new Array(14).fill(7)]);
    const ref = { device: by.id, name };
    const names = [over.re, over.thread].flatMap((x) => (x ? [idOf(x)] : []));
    if (names.some((x) => erased.has(x))) {
      erased.add(idOf(ref));
      return { ...ref, position: -1 };
    }
    rows.push({ own: idOf(ref), names });
    const header: MessageHeader = {
      channel: channel.id,
      epoch: channel.epoch.id,
      sender: by.id,
      run: fill(4, 16),
      time: 1_700_000_000_000 + n * 1000,
      incarnation: s.wire.incarnation,
      counter: n,
      blobs: [],
      kind,
      name,
      ...over,
    };
    const position = s.wire.put(
      4,
      signedBy(
        by,
        sealMessage(platform, channel.epoch.key, header, {
          files: [],
          content: JSON.stringify(body),
        }),
      ),
    );
    return { ...ref, position };
  };
  const field = (c: number, by: Keyed, root: Reference, value: FieldValue): Put => {
    const draft = fieldDraft(platform, by.id, bare(root), value);
    assert.ok(draft.ok);
    return put(c, by, EDIT, JSON.parse(draft.value.content), {
      thread: bare(root),
      re: draft.value.re,
    });
  };
  const state = (
    c: number,
    root: Reference,
    value: "active" | "verify" | "publish" | "done",
  ): Put => field(c, app, root, { slot: "state", state: value });
  /** A deletion of `targets` placed by the relay, as another device of the person made it. */
  const erase = (c: number, targets: Reference[]) => {
    if (targets.some((x) => erased.has(idOf(x)))) return;
    const n = ++counter;
    const name = Uint8Array.from([9, n >> 8, n & 255, ...new Array(13).fill(9)]);
    s.wire.put(
      6,
      signedDeletion(app, {
        channel: (channels[c] as (typeof channels)[number]).id,
        name,
        signerPerson: s.alice.id,
        targets: targets.map(bare),
      }),
    );
    for (const x of targets) erased.add(idOf(x));
    closeErased();
  };
  return {
    s,
    app,
    bot,
    channels,
    put,
    field,
    state,
    erase,
    erased,
    /** The deletion the app's own click made, placed by the relay. */
    place(deletion: { signed: Bytes; sig: Bytes }, target: Reference) {
      s.wire.put(6, deletion);
      erased.add(idOf(target));
      closeErased();
    },
    /** From now on channel 0 writes in an epoch whose key this app is sealed wrongly: it holds no key until `unlock`. */
    lock() {
      const wrong = platform.random(32);
      const channel = channels[0] as (typeof channels)[number];
      const seals = recipientsOf(platform, s.log).map((r) => {
        const sealed = sealEpochKey(
          platform,
          channel.id,
          s.epochs.at(-1)?.id,
          r.id,
          r.receiving,
          wrong,
        );
        assert.ok(sealed.ok);
        return sealed.value;
      });
      const epoch = s.epoch({ seals });
      channel.epoch = { id: epoch.id, key: epoch.key };
      locked = { epoch: epoch.id, key: epoch.key };
    },
    /** The bot gives the app the locked epoch's key: the next read carries the seal. */
    unlock() {
      const held = s.epochs.find((e) => locked && toHex(e.id) === toHex(locked.epoch));
      if (!held || !locked) return;
      s.wire.seals = [historySeal(held, bot, app, locked.key)];
      locked = undefined;
    },
    get locked() {
      return locked !== undefined;
    },
  };
}
export type World = ReturnType<typeof world>;

const emptyFor = (w: World): ReadingState =>
  setOwn(emptyReading(), new Set([toHex(w.app.id)]), new Set([toHex(w.bot.id)]));

const viewsOf = (fx: readonly AppEffect[]) =>
  fx.flatMap((e) =>
    e.do === "deliver" && (e.out.do === "message" || e.out.do === "deletion") ? [e.out] : [],
  );

/**
 * What the link says is still on its way. `signals` is false on a link with no such effect, and `all` then stands for "nothing known":
 * the checks compare at every step.
 */
export interface Coming {
  all: boolean;
  channels: Set<string>;
}

/** An app on the world's wire: the link, what the relay owes it and the app's fold of what it was told. */
export function appScreens(w: World, over: { heard?: (s: Screens, fx: AppEffect[]) => void } = {}) {
  const r = rig(w.s, {}, w.app);
  r.answering(false);
  const x = {
    rig: r,
    link: r.link,
    owed: [] as Get[],
    submits: [] as Extract<Frame, { type: "submit" }>[],
    reading: emptyFor(w),
    /** The positions the screens were told a message at and have not been told to let go. */
    told: new Map<number, { channel: string; ref: string }>(),
    // A screen that has heard no `coming` is loading.
    coming: { all: true, channels: new Set<string>() } as Coming,
    effects: [] as AppEffect[],
    take(fx: AppEffect[]): AppEffect[] {
      for (const e of fx) {
        x.effects.push(e);
        if (e.do === "send") {
          const open = decodeFrame(e.bytes, false, "relay");
          const f = open.ok ? open : decodeFrame(e.bytes, true, "relay");
          assert.ok(f.ok);
          if (f.value.type === "get") x.owed.push(f.value);
          if (f.value.type === "submit") x.submits.push(f.value);
        }
        if (e.do === "deliver" && e.out.do === "message")
          x.told.set(e.out.position, {
            channel: toHex(e.out.channel),
            ref: idOf({ device: e.out.sender, name: e.out.name }),
          });
        if (e.do === "deliver" && e.out.do === "deletion") {
          const gone = new Set(e.out.covered.map(idOf));
          for (const [p, m] of x.told) if (gone.has(m.ref)) x.told.delete(p);
        }
        const said = e as { do: string; all?: boolean; channels?: readonly Bytes[] };
        if (said.do === "coming")
          x.coming = {
            all: said.all === true,
            channels: new Set((said.channels ?? []).map(toHex)),
          };
      }
      const views = viewsOf(fx);
      if (views.length) x.reading = takeViews(x.reading, views);
      over.heard?.(x, fx);
      return fx;
    },
    connect: (now = 0, from = 0) => x.take(r.connect(now, from)),
    drop(now: number) {
      x.owed = [];
      return x.take(r.drop(now));
    },
    /** The relay answers the owed get `i`; with `code` not 0 it refuses it after `sent` of its positions. */
    answer(i = 0, now = 1, code: 0 | 1 = 0, sent?: number) {
      const [g] = x.owed.splice(i, 1);
      assert.ok(g, "a get is owed");
      const positions = code ? g.positions.slice(0, sent ?? 0) : g.positions;
      return x.take(
        r.give(
          [
            ...positions.map((p) => w.s.wire.got(g.request, p.position)),
            { type: "result", request: g.request, code },
          ],
          now,
        ),
      );
    },
    /** Every get answered, those the answers bring included. */
    all(now = 1) {
      for (let n = 0; x.owed.length; n++) {
        assert.ok(n < 100_000, "the gets end");
        x.answer(0, now);
      }
    },
    /** What `write` puts on the wire is pushed to the app. */
    live<T>(write: () => T, now = 1): T {
      const from = w.s.wire.items.length;
      const made = write();
      if (w.s.wire.items.length > from) x.take(r.give(w.s.wire.push(from), now));
      return made;
    },
    drops(c: number, upTo: number) {
      const channel = (w.channels[c] as World["channels"][number]).id;
      const gone = x.link.drop(channel, upTo);
      const names = new Set(gone.map(idOf));
      for (const [p, m] of x.told) if (names.has(m.ref)) x.told.delete(p);
      x.reading = takeDropped(x.reading, { channel, gone });
      return gone;
    },
    page(c: number, now: number, root?: Reference) {
      const channel = (w.channels[c] as World["channels"][number]).id;
      const asked = x.link.page(channel, now, root && bare(root));
      if (typeof asked !== "string") x.take(r.settle(asked.effects, now));
      return asked;
    },
    channel(c = 0): Channel | undefined {
      return x.reading.channels.get(toHex((w.channels[c] as World["channels"][number]).id));
    },
    row(root: Reference, c = 0): Session | undefined {
      return rowOf(x.channel(c), root);
    },
    /** Whether the link says the channel `c` is being read. */
    loading(c = 0): boolean {
      const id = toHex((w.channels[c] as World["channels"][number]).id);
      return x.coming.all || x.coming.channels.has(id);
    },
    waiting: () => waitingTotal(x.reading),
  };
  return x;
}
export type Screens = ReturnType<typeof appScreens>;

export function rowOf(channel: Channel | undefined, root: Reference): Session | undefined {
  const thread = channel?.threads.get(
    refKey({ device: toHex(root.device), name: toHex(root.name) }),
  );
  return thread?.root && channel ? sessionOf(thread, channel) : undefined;
}

/** The wire up to `upTo` items read whole by another run of the app, every page asked. */
export function wholeOf(w: World, upTo = w.s.wire.items.length, on?: Platform) {
  const wire = Object.assign(Object.create(Object.getPrototypeOf(w.s.wire)), w.s.wire, {
    items: w.s.wire.items.slice(0, upTo),
  });
  const fx = rig({ ...w.s, wire }, {}, w.app, on).connect(0, 0);
  const views = viewsOf(fx);
  const positions = new Map<number, string>();
  for (const v of views)
    if (v.do === "message") positions.set(v.position, idOf({ device: v.sender, name: v.name }));
  const gone = new Set(views.flatMap((v) => (v.do === "deletion" ? v.covered.map(idOf) : [])));
  for (const [p, ref] of positions) if (gone.has(ref)) positions.delete(p);
  const reading = takeViews(emptyFor(w), views);
  const channel = (c: number) =>
    reading.channels.get(toHex((w.channels[c] as World["channels"][number]).id));
  return {
    reading,
    positions: new Set(positions.keys()),
    /** The names a deletion covers. */
    gone,
    channel,
    row: (root: Reference, c = 0) => rowOf(channel(c), root),
    waiting: () => waitingTotal(reading),
  };
}

/** A platform that checks each signature once: the verdict goes by the key, the message and the signature alone. */
function verifyingOnce(): Platform {
  const verdicts = new Map<string, boolean>();
  return Object.assign(Object.create(platform), {
    verify(key: Bytes, message: Bytes, signature: Bytes): boolean {
      // The key and the signature have one length each, so the three cannot run into one another.
      const at = Buffer.concat([key, signature, message]).toString("latin1");
      const verdict = verdicts.get(at) ?? platform.verify(key, message, signature);
      verdicts.set(at, verdict);
      return verdict;
    },
  });
}

/**
 * `wholeOf` of a wire that only grows, read again when its prefix or the seals moved: `upTo` never goes back from one call to the next.
 * `holds` says whether it has the message at `position`. It asks no new reading for one the last reading lacked that no longer prefix can
 * bring: one a deletion read covers, as the deletion stays on the wire, and one the message check refuses, which goes by the signed bytes
 * and the logs alone. Any other absent message may still come, with the root or the key it waits for, so it is read again.
 */
export function wholeReadings(w: World) {
  let last: ReturnType<typeof wholeOf> | undefined;
  let lastAt = "";
  let lastUpTo = 0;
  const known = new Map<number, { name: string; refused: boolean }>();
  const on = verifyingOnce();
  const read = (upTo: number) => {
    const at = `${upTo} ${w.s.wire.seals.length}`;
    if (at !== lastAt) [last, lastAt, lastUpTo] = [wholeOf(w, upTo, on), at, upTo];
    return last as ReturnType<typeof wholeOf>;
  };
  const check = (position: number) => {
    const { signed, sig } = w.s.wire.items[position] as World["s"]["wire"]["items"][number];
    const m = decodeMessage(signed);
    assert.ok(m.ok, "a message");
    const h = m.value.header;
    const channel = w.channels.find((c) => toHex(c.id) === toHex(h.channel));
    assert.ok(channel, "of a channel of this world");
    const verdict = messageChecker(platform, channel.epochs, [w.s.log], false)(signed, sig);
    return { name: idOf({ device: h.sender, name: h.name }), refused: !verdict.ok };
  };
  return {
    read,
    holds(upTo: number, position: number): boolean {
      if (last && position < lastUpTo && !last.positions.has(position)) {
        const m = known.get(position) ?? check(position);
        known.set(position, m);
        if (m.refused || last.gone.has(m.name)) return false;
      }
      return read(upTo).positions.has(position);
    },
  };
}

/**
 * Everything the fold holds of a thread, as one string: every value a screen can read of it, whatever it is, so that two readings that
 * differ anywhere in a thread are told apart.
 */
export const stableOf = (value: unknown): string =>
  JSON.stringify(value, (_key, v) => {
    if (v instanceof Map) return ["map", [...v].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))];
    if (v instanceof Set) return ["set", [...v].sort()];
    if (v instanceof Uint8Array) return toHex(v);
    // The order an object's keys were set in says nothing of what a row reads.
    if (v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)));
    return v;
  });
