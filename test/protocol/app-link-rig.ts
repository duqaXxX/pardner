/**
 * The app link's rig: an `AppLink` on a scene's wire, with the store's answers and the relay's side of a connection played by the
 * test. Shared by the tests of the link (`app-link.test.ts`) and of its pages (`app-link-paged.test.ts`).
 */
import assert from "node:assert/strict";
import { bytesEqual, toHex } from "../../src/protocol/bytes.ts";
import { decodeFrame, encodeFrame, type Frame } from "../../src/protocol/frames.ts";
import {
  type AppEffect,
  type AppLinkOptions,
  type AppOutbox,
  type AppPersist,
  appLink,
  RECEIVE,
  SIGN,
} from "../../src/protocol/index.ts";
import { decodeMessage } from "../../src/protocol/messages.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import { fail } from "../../src/protocol/result.ts";
import { platform } from "../relay/support.ts";
import { fill, type Keyed } from "../relay/world.ts";
import { receivingOf, recoveryOf, type Scene } from "./reading-world.ts";

export const BINDING = fill(9);
export const RELAY_BINDING = fill(10);

/** `app` (the scene's bot unless told) as the app's device: the platform holds its keys under the app's two names. */
export function deviceOf(s: Scene, app: Keyed = s.bot, on: Platform = platform): Platform {
  const names: Record<string, string> = { [SIGN]: app.sign, [RECEIVE]: receivingOf(app) };
  return Object.assign(Object.create(on), {
    sign: (n: string, m: Bytes) => on.sign(names[n] ?? n, m),
    publicKey: (n: string) => on.publicKey(names[n] ?? n),
    hpkeOpen: (n: string, ...rest: [Bytes, Bytes, Bytes, Bytes]) =>
      on.hpkeOpen(names[n] ?? n, ...rest),
  });
}

type Get = Extract<Frame, { type: "get" }>;
const sentOf = (fx: AppEffect[]): Frame[] =>
  fx.flatMap((e) => {
    if (e.do !== "send") return [];
    const f = decodeFrame(e.bytes, false, "relay");
    const g = f.ok ? f : decodeFrame(e.bytes, true, "relay");
    assert.ok(g.ok);
    return [g.value];
  });
const sentTypes = (fx: AppEffect[]) => sentOf(fx).map((f) => f.type);
/** The `get`s among the frames `fx` sends. */
export const getsOf = (fx: AppEffect[]): Get[] =>
  sentOf(fx).filter((f): f is Get => f.type === "get");

/** A platform that opens nothing with alice's recovery key until `open` is called, and nothing again after `shut`. */
export function gate(s: Scene) {
  const { receiving } = recoveryOf(s);
  let shut = true;
  const on: Platform = Object.assign(Object.create(platform), {
    hpkeOpen: (...a: Parameters<Platform["hpkeOpen"]>) =>
      shut && a[0] === receiving ? fail("open-failed") : platform.hpkeOpen(...a),
  });
  return {
    on,
    open: () => {
      shut = false;
    },
    shut: () => {
      shut = true;
    },
  };
}

/**
 * An app link on the scene's wire, which reads as the app does: the first pass of an incarnation as stubs, each `get` answered by the rig as the
 * relay does, and, once `loaded`, every channel that holds a message paged to its oldest, so that the screens hold what a whole first pass gave
 * them (`answering(false)` leaves the `get`s to the test and `serve`, and pages nothing). `write` answers each `persist` (true unless told
 * otherwise) and records it.
 */
export function rig(
  s: Scene,
  over: Partial<AppLinkOptions> = {},
  app: Keyed = s.bot,
  on: Platform = platform,
) {
  const link = appLink(deviceOf(s, app, on), {
    relay: s.wire.key.id,
    person: s.alice.id,
    // The whole device: the rig's reader is the scene's bot unless told, and a bot's id covers its message key too.
    ...app.device,
    ...over,
  });
  const writes: AppPersist[] = [];
  const outWrites: AppOutbox[] = []; // the app outbox's writes, in order
  const lists: AppEffect[][] = []; // every list the link returned
  let fail = (_w: AppPersist) => false;
  let failOutbox = (_w: AppOutbox) => false;
  let hold = false; // the test answers the outbox's write itself
  let conn = 0;
  let answering = true; // the rig answers each `get` the link sends
  const owed: Get[] = []; // the `get`s sent and not yet answered
  let seen: Bytes | undefined; // the incarnation of the last connection
  // Every list the link returns ends with its one `persist` or `write`, if it has one, never both (design 3.3; new channel design 3.1).
  const ends = (fx: AppEffect[]) => {
    const at = fx.findIndex((e) => e.do === "persist" || e.do === "write");
    assert.ok(
      at === -1 || at === fx.length - 1,
      "nothing follows a persist or a write in its list",
    );
    lists.push(fx);
    return fx;
  };
  const settle = (raw: AppEffect[], now: number): AppEffect[] => {
    const out = [...ends(raw)];
    for (let last = out.at(-1); last; ) {
      let more: AppEffect[];
      if (last.do === "persist") {
        writes.push(last.what);
        more = link.persisted(!fail(last.what), now);
      } else if (last.do === "write") {
        outWrites.push(last.outbox);
        if (hold) break;
        more = link.written(!failOutbox(last.outbox), now);
      } else break;
      out.push(...ends(more));
      last = more.at(-1);
    }
    // A held write forbids any other call of the link: the answers wait for the store's.
    if (answering) {
      owed.push(...getsOf(out));
      while (owed.length && !(out.at(-1)?.do === "write" && hold))
        out.push(...give(answerOf(owed.shift() as Get), now));
    }
    return out;
  };
  /** Every channel with a message on the wire is paged to its oldest message, once the link is `loaded`. */
  const pageAll = (now: number): AppEffect[] => {
    if (!answering || !link.loaded) return [];
    const channels = new Map<string, Bytes>();
    for (const i of s.wire.items) {
      if (i.kind !== 4) continue;
      const m = decodeMessage(i.signed);
      if (m.ok) channels.set(toHex(m.value.header.channel), m.value.header.channel);
    }
    const out: AppEffect[] = [];
    for (const channel of channels.values())
      for (;;) {
        const asked = link.page(channel, now);
        if (typeof asked === "string") break; // the space, or a page owed
        const fx = settle(asked.effects, now);
        out.push(...fx);
        const done = fx.find((e) => e.do === "page" && e.page === asked.page);
        if (!done || (done.do === "page" && done.done)) break;
      }
    return out;
  };
  /** What the relay answers a `get`: each position whole, then result `code`. */
  const answerOf = (g: Get, code: Extract<Frame, { type: "result" }>["code"] = 0): Frame[] => [
    ...g.positions.map((p) => s.wire.got(g.request, p.position)),
    { type: "result", request: g.request, code },
  ];
  /** Whether a read sent at once with `served` is the first pass of an incarnation, which the relay answers with stubs: the first connection and a changed incarnation. */
  const first = () => seen === undefined || !bytesEqual(seen, s.wire.incarnation);
  /** The first pass as stubs: each message of it by its stub, a tombstone and the rest as they are. */
  const stubs = (frames: Frame[]) =>
    frames.map((f) => (f.type === "item" && f.kind === 4 ? s.wire.stub(f.position) : f));
  function give(frames: Frame[], now: number, proven = true): AppEffect[] {
    return frames.flatMap((f) => settle(link.received(conn, encodeFrame(f, proven), now), now));
  }
  return {
    link,
    writes,
    outWrites,
    lists,
    settle,
    /** While held, the outbox's writes wait for `answer`. */
    hold: (on: boolean) => {
      hold = on;
    },
    /** The store's answer to the outbox's write. */
    answer: (ok: boolean, now: number) => settle(link.written(ok, now), now),
    /** The store fails the outbox's writes `which` picks. */
    failOutboxWrites: (which: (w: AppOutbox) => boolean) => {
      failOutbox = which;
    },
    /** The store fails the writes `which` picks. */
    failWrites: (which: (w: AppPersist) => boolean) => {
      fail = which;
    },
    stubs,
    /** While off, the `get`s are the test's to answer: `serve`. */
    answering: (on: boolean) => {
      answering = on;
    },
    /** The relay answers every `get` in `fx`, and those the answers bring, with a `got` for each position and result `code`. */
    serve(fx: AppEffect[], now = 0, code: Extract<Frame, { type: "result" }>["code"] = 0) {
      const out = [...fx];
      for (let todo = getsOf(fx); todo.length; ) {
        const next = todo.flatMap((g) => give(answerOf(g, code), now));
        out.push(...next);
        todo = getsOf(next);
      }
      return out;
    },
    /** Dial, hello, then the relay serves and answers a read from `from`, `shape` applied to its frames. */
    connect(now = 0, from = 0, shape: (frames: Frame[]) => Frame[] = (f) => f): AppEffect[] {
      const fx = settle(now === 0 ? link.start(now) : link.tick(now), now);
      const dial = fx.find((e) => e.do === "dial");
      assert.ok(dial && dial.do === "dial", "the link dials");
      conn = dial.conn;
      owed.length = 0;
      const opened = [
        ...fx,
        ...settle(link.opened(conn, BINDING, RELAY_BINDING, now), now),
        ...give([s.wire.hello(fill(4), RELAY_BINDING)], now, false),
      ];
      const served = give([s.wire.served()], now);
      // The relay answers the read the link sent: a `read-light` with stubs, a `read` with items.
      const light = sentTypes(served).includes("read-light");
      const frames = shape(s.wire.read(from));
      seen = s.wire.incarnation;
      const pass = give(light ? stubs(frames) : frames, now);
      return [...opened, ...served, ...pass, ...pageAll(now)];
    },
    give,
    /** The frames in one chunk, as a socket may hand them over. */
    chunk: (frames: Frame[], now: number) => {
      const bytes = frames.map((f) => encodeFrame(f, true));
      return settle(link.received(conn, new Uint8Array(bytes.flatMap((b) => [...b])), now), now);
    },
    /** Dial and hello, then the relay's whole answer in one chunk, as a socket may hand it over. */
    connectInOne(now: number, from = 0): AppEffect[] {
      const fx = settle(link.tick(now), now);
      const dial = fx.find((e) => e.do === "dial");
      assert.ok(dial && dial.do === "dial", "the link dials");
      conn = dial.conn;
      owed.length = 0;
      const read = s.wire.read(from);
      const frames = [s.wire.served(), ...(first() ? stubs(read) : read)].map((f) =>
        encodeFrame(f, true),
      );
      seen = s.wire.incarnation;
      const opened = [
        ...fx,
        ...settle(link.opened(conn, BINDING, RELAY_BINDING, now), now),
        ...give([s.wire.hello(fill(4), RELAY_BINDING)], now, false),
        ...settle(link.received(conn, new Uint8Array(frames.flatMap((f) => [...f])), now), now),
      ];
      return [...opened, ...pageAll(now)];
    },
    drop: (now: number) => {
      owed.length = 0; // a `get` dies with its connection
      return settle(link.closed(conn, now), now);
    },
    /** The link takes alice's recovery key: the epochs sealed to it open, and what waited for them is told. */
    holdRecovery: (now: number) => {
      const held = link.holdRecovery(recoveryOf(s), now);
      assert.ok(held.ok);
      return settle(held.effects, now);
    },
    /** The driver wrote out the last `paced` send of the connection. */
    sent: (now: number) => settle(link.sent(conn, now), now),
  };
}
