/**
 * What the search tests of the protocol stand on (search design 3.1, 3.2): a scene with a conversation channel and the writers of its messages (`world`), the app
 * link on it with the relay's `get`s left to the test (`app`), and the helpers that open a batch and answer it as the relay does. Shared by
 * `app-link-search.test.ts` and the desktop search's end-to-end test.
 */
import assert from "node:assert/strict";
import { decodeFrame, type Frame } from "../../src/protocol/frames.ts";
import type { AppEffect, MessageView } from "../../src/protocol/index.ts";
import { head } from "../../src/protocol/items.ts";
import { spaceNonce } from "../../src/protocol/member-log.ts";
import {
  decodeHeader,
  encodeHeader,
  type MessageHeader,
  type Reference,
  sealMessage,
} from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { RowName } from "../../src/protocol/table.ts";
import { platform } from "../relay/support.ts";
import { fill, type Keyed, sentBy } from "../relay/world.ts";
import { rig } from "./app-link-rig.ts";
import { addChannel, scene } from "./reading-world.ts";

export type Sent<T extends Frame["type"]> = Extract<Frame, { type: T }>;
export const sentFrames = (fx: AppEffect[]): Frame[] =>
  fx.flatMap((e) => {
    if (e.do !== "send") return [];
    const f = decodeFrame(e.bytes, false, "relay");
    const g = f.ok ? f : decodeFrame(e.bytes, true, "relay");
    assert.ok(g.ok);
    return [g.value];
  });
export const gets = (fx: AppEffect[]) =>
  sentFrames(fx).filter((f): f is Sent<"get"> => f.type === "get");
export const asked = (g: Sent<"get">) => g.positions.map((p) => p.position);
export const views = (fx: AppEffect[]): MessageView[] =>
  fx.flatMap((e) => (e.do === "deliver" && e.out.do === "message" ? [e.out] : []));
export type Found = Extract<AppEffect, { do: "found" }>;
export const founds = (fx: AppEffect[]): Found[] =>
  fx.flatMap((e) => (e.do === "found" ? [e] : []));

export const named = (n: number): Bytes =>
  Uint8Array.from([n >> 8, n & 255, ...new Array(14).fill(7)]);
export const T0 = 1_700_000_000_000;

/**
 * alice's first device as the app, her space, a conversation channel with its epoch, and writers that put messages with a body of their own on
 * the wire: `say` her text, `prompt` her prompt to the bot, `bot` the bot's. A message's time is `T0` plus a second for each one before it.
 */
export function world() {
  const s = scene();
  const home = addChannel(s, spaceNonce(platform, s.alice.id));
  const homeEpoch = home.epoch();
  const epoch = s.epoch();
  let counter = 0;
  const put = (
    from: Keyed,
    channel: Bytes,
    e: { id: Bytes; key: Bytes },
    over: Partial<MessageHeader> = {},
    content = "{}",
  ) => {
    const n = ++counter;
    const position = s.wire.put(
      4,
      sentBy(
        from,
        sealMessage(
          platform,
          e.key,
          {
            channel,
            counter: n,
            epoch: e.id,
            sender: from.id,
            run: fill(4, 16),
            incarnation: s.wire.incarnation,
            time: T0 + n * 1000,
            ...head("text"),
            name: named(n),
            ...over,
          },
          { files: [], content },
        ),
      ),
    );
    return { position, ref: { device: from.id, name: over.name ?? named(n) } satisfies Reference };
  };
  const say = (content = "{}", over: Partial<MessageHeader> = {}) =>
    put(s.alice.first, s.channel, epoch, over, content);
  const prompt = (content = "{}", over: Partial<MessageHeader> = {}) =>
    say(content, { ...head("prompt"), to: s.bot.id, ...over });
  const bot = (row: RowName, content = "{}", over: Partial<MessageHeader> = {}) =>
    put(s.bot, s.channel, epoch, { ...head(row), ...over }, content);
  /** Another conversation channel of alice's, with its first epoch. */
  let nonce = 20;
  const channel = () => {
    const c = addChannel(s, fill(++nonce, 16));
    const e = c.epoch();
    return {
      id: c.id,
      say: (content = "{}", over: Partial<MessageHeader> = {}) =>
        put(s.alice.first, c.id, e, over, content),
    };
  };
  const inHome = (over: Partial<MessageHeader> = {}) =>
    put(s.alice.first, home.id, homeEpoch, over);
  return { s, epoch, home, say, prompt, bot, put, channel, inHome };
}
export type World = ReturnType<typeof world>;

/** The app link of `w`, the `get`s left to the test: `launch` reads the first pass as stubs and answers its start set. */
export function app(w: World) {
  const r = rig(w.s, {}, w.s.alice.first);
  r.answering(false);
  return {
    ...r,
    start: (now = 0) => r.connect(now, 0),
    launch: (now = 0) => r.serve(r.connect(now, 0), now),
  };
}
export const EVERYWHERE = {};
export const positionsOf = (list: unknown) => {
  assert.ok(Array.isArray(list), `a list, not ${String(list)}`);
  return list.map((c: { position: number }) => c.position);
};

export type App = ReturnType<typeof app>;
export const text = (markdown: string) => JSON.stringify({ say: "say", markdown });
/** The frames the relay answers `g` with: each position whole, then `code`; `only` leaves the others unanswered. */
export const answer = (
  w: World,
  g: Sent<"get">,
  code: Sent<"result">["code"] = 0,
  only: number[] = asked(g),
): Frame[] => [
  ...only.map((p) => w.s.wire.got(g.request, p)),
  { type: "result", request: g.request, code },
];
/** Opens `positions` as `run` on `a` and returns the effects the call settled to. */
export const open = (a: App, run: number, positions: number[], now: number): AppEffect[] => {
  const r = a.link.searchOpen(run, positions, now);
  assert.ok(typeof r === "object", `the batch is taken, not ${String(r)}`);
  return a.settle(r.effects, now);
};
export const only = (fx: AppEffect[]): Sent<"get"> => {
  const [g, ...more] = gets(fx);
  assert.ok(g && !more.length, "one get");
  return g;
};

/**
 * The app link of `w` launched on a light read in which the relay relabelled the stub at `position` with the header's `to` set to `to` (its id and the running hash
 * hold, so the head passes). The start asks the root whole as any open thread; the relay leaves it out of its answer, which a relay may, so that the link is loaded
 * and the forged stub is met only when a search opens it.
 */
export function launchRelabelled(w: World, position: number, to: Bytes): App {
  const a = app(w);
  const opened = a.connect(0, 0, (frames) =>
    frames.map((f) => {
      if (f.type !== "item" || f.position !== position) return f;
      const real = w.s.wire.stub(position);
      assert.ok(real.type === "stub");
      const d = decodeHeader(real.header);
      assert.ok(d.ok);
      return { ...real, header: encodeHeader({ ...d.value, to }) };
    }),
  );
  let todo = gets(opened);
  for (let n = 0; todo.length && n < 20; n++)
    todo = todo.flatMap((g) => {
      const left = g.positions.some((p) => p.position === position);
      return gets(
        a.give(
          [
            ...g.positions
              .filter((p) => p.position !== position)
              .map((p) => w.s.wire.got(g.request, p.position)),
            { type: "result", request: g.request, code: left ? 1 : 0 },
          ],
          0,
        ),
      );
    });
  return a;
}
