/**
 * The world the tests of the app link's history stand on: alice's channel with what people and her bot write in it, the app on it,
 * and what its effects asked and told. Shared by the tests of its pages (`app-link-paged.test.ts`) and of its copy (`app-link-copy.test.ts`).
 */
import assert from "node:assert/strict";
import { toHex } from "../../src/protocol/bytes.ts";
import { idKey } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { fieldDraft } from "../../src/protocol/fields.ts";
import { decodeFrame, type Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import type { AppEffect, AppPersist, MessageView, Stored } from "../../src/protocol/index.ts";
import { head, writeItem } from "../../src/protocol/items.ts";
import { spaceNonce } from "../../src/protocol/member-log.ts";
import {
  decodeMessage,
  type MessageHeader,
  type Reference,
  sealMessage,
} from "../../src/protocol/messages.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import type { RowName } from "../../src/protocol/table.ts";
import type { WorkState } from "../../src/protocol/words.ts";
import { platform } from "../relay/support.ts";
import { fill, type Keyed, message, sentBy, signedDeletion } from "../relay/world.ts";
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

export const reads = (fx: AppEffect[]) =>
  sentFrames(fx).filter((f) => f.type === "read" || f.type === "read-light");

export const asked = (fx: AppEffect[]) =>
  gets(fx).flatMap((g) => g.positions.map((p) => p.position));

export const views = (fx: AppEffect[]): MessageView[] =>
  fx.flatMap((e) => (e.do === "deliver" && e.out.do === "message" ? [e.out] : []));

export const has = (fx: AppEffect[], d: AppEffect["do"]) => fx.some((e) => e.do === d);

export const at = (fx: AppEffect[], d: AppEffect["do"]) => fx.findIndex((e) => e.do === d);

/** A name made of `n`: 16 bytes, so that hundreds of messages have each their own. */
export const named = (n: number): Bytes =>
  Uint8Array.from([n >> 8, n & 255, ...new Array(14).fill(7)]);

/**
 * alice's first device as the app, her space, a conversation channel with its epoch, and writers that put messages on the wire: `say` her
 * text or prompt, `bot` the bot's own. Every message has a counter and a name of its own.
 */
export function world(second?: Keyed) {
  const s = scene();
  if (second) s.entry(s.alice.add(s.log, second)); // another bot of alice's, before the epochs seal to her devices
  const home = addChannel(s, spaceNonce(platform, s.alice.id));
  const homeEpoch = home.epoch();
  const epoch = s.epoch();
  let counter = 0;
  const put = (
    from: typeof s.alice.first,
    channel: Bytes,
    e: Pick<typeof epoch, "id" | "key">,
    over: Partial<MessageHeader>,
    files: Bytes[] = [],
    content?: string,
  ) => {
    const n = ++counter;
    const position = s.wire.put(
      4,
      message(
        from,
        channel,
        e,
        { name: named(n), counter: n, incarnation: s.wire.incarnation, ...over },
        files,
        content,
      ),
    );
    return { position, ref: { device: from.id, name: named(n) } satisfies Reference };
  };
  const say = (over: Partial<MessageHeader> = {}, files: Bytes[] = []) =>
    put(s.alice.first, s.channel, epoch, { ...head("text"), ...over }, files);
  const prompt = (over: Partial<MessageHeader> = {}) =>
    say({ ...head("prompt"), to: s.bot.id, ...over });
  const bot = (row: RowName, over: Partial<MessageHeader> = {}) =>
    put(s.bot, s.channel, epoch, { ...head(row), ...over });
  /** A message of the bot's with a content of its own, in the space or the channel. */
  const sealed = (inHome: boolean, row: RowName, content: string) => {
    const n = ++counter;
    const [channel, e] = inHome ? [home.id, homeEpoch] : [s.channel, epoch];
    return s.wire.put(
      4,
      sentBy(
        s.bot,
        sealMessage(
          platform,
          e.key,
          {
            channel,
            counter: n,
            epoch: e.id,
            sender: s.bot.id,
            run: fill(4, 16),
            incarnation: s.wire.incarnation,
            time: 1_700_000_000_000,
            ...head(row),
            name: named(n),
          },
          { files: [], content },
        ),
      ),
    );
  };
  const inSpace = (row: RowName, content: string) => sealed(true, row, content);
  const state = (content: string) => sealed(false, "channel", content);
  return { s, epoch, home, homeEpoch, say, prompt, bot, inSpace, state, put };
}

export type World = ReturnType<typeof world>;

/** The content of a bot's state that names the threads rooted at `roots` working. */
export const working = (...roots: Reference[]) =>
  writeItem("channel", {
    folder: "/work/a",
    state: "usable",
    defaults: { model: "m", effort: "high", mode: "normal" },
    working: roots.map((r) => ({ sender: toHex(r.device), name: toHex(r.name) })),
  });

let states = 4000;

/** A `state` field of `by`'s in the thread rooted at `root`, sealed with its value, or with a content this app does not know. */
export function stateField(
  w: Pick<World, "s" | "epoch">,
  by: Keyed,
  root: Reference,
  value: WorkState | { raw: string },
  time = 1_700_000_000_000,
) {
  const draft = fieldDraft(root, {
    slot: "state",
    state: typeof value === "string" ? value : "active",
  });
  assert.ok(draft.ok);
  const n = ++states;
  const position = w.s.wire.put(
    4,
    sentBy(
      by,
      sealMessage(
        platform,
        w.epoch.key,
        {
          channel: w.s.channel,
          counter: n,
          epoch: w.epoch.id,
          sender: by.id,
          run: fill(4, 16),
          incarnation: w.s.wire.incarnation,
          time,
          ...head("state"),
          name: named(n),
          thread: root,
        },
        { files: [], content: typeof value === "string" ? draft.value.content : value.raw },
      ),
    ),
  );
  return { position, ref: { device: by.id, name: named(n) } satisfies Reference };
}

/** The owner closes the thread rooted at `root` (thread state design 2): a thread with no state is `Active`, and the link holds its digest. */
export const closed = (w: World, root: Reference) => stateField(w, w.s.alice.first, root, "done");

/**
 * A thread set `Done`, a prompt and its answer: what a drop may still take, a text between people being kept (channel view paging design,
 * V2). Two messages of the channel's pages, and the state, which the start asks.
 */
export function finished(w: World, files: Bytes[] = []) {
  const root = w.say({ ...head("prompt"), to: w.s.bot.id }, files);
  const answer = w.bot("not-run", { re: root.ref, thread: root.ref });
  const state = closed(w, root.ref);
  return { ...root, answer, state };
}

/** The app link of `w` and its relay's side: the `get`s are left to the test, `serve` answers them as the relay does. */
export function app(w: Pick<World, "s">, over: Parameters<typeof rig>[1] = {}, on?: Platform) {
  const r = rig(w.s, over, w.s.alice.first, on);
  r.answering(false);
  return {
    ...r,
    /** The first pass as stubs, not yet answered. */
    start: (now = 0) => r.connect(now, 0),
    /** The first pass as stubs, every `get` answered. */
    launch: (now = 0) => r.serve(r.connect(now, 0), now),
  };
}

/** The page effects of `fx`, in order. */
export const pages = (fx: AppEffect[]) =>
  fx.flatMap((e) => (e.do === "page" ? [{ page: e.page, done: e.done, root: e.root }] : []));

/** `frames` with the message at `position` as the relay sends it once it erased it: its tombstone, whole. */
export function erasing(w: World, position: number) {
  return (frames: Frame[]): Frame[] =>
    frames.map((f) => {
      if (f.type !== "item" || f.position !== position || f.kind !== 4) return f;
      const m = decodeMessage(f.signed);
      assert.ok(m.ok);
      const h = m.value.header;
      return {
        type: "item",
        position: f.position,
        kind: 5,
        tombstone: {
          id: signedId(platform, f.signed),
          kind: 4,
          channel: w.s.channel,
          header: { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
        },
      };
    });
}

/** A deletion by the bot of `targets` in the channel, put on the wire. */
export const deletes = (w: World, targets: Reference[], name = fill(60, 16)) =>
  w.s.wire.put(
    6,
    signedDeletion(w.s.bot, {
      channel: w.s.channel,
      signerPerson: w.s.alice.id,
      name,
      targets,
    }),
  );

export const sorted = (positions: number[]) => [...positions].sort((a, b) => a - b);

/** The relay's answer to the `get` `g` with result `code`: its messages first, unless refused. */
export const answer = (w: World, g: Sent<"get">, code: 0 | 1 = 0): Frame[] => [
  ...(code === 0 ? g.positions.map((p) => w.s.wire.got(g.request, p.position)) : []),
  { type: "result", request: g.request, code },
];

/** The relay answers the `get`s in `fx` and no other. */
export const answers = (
  a: ReturnType<typeof app>,
  w: World,
  fx: AppEffect[],
  code: 0 | 1 = 0,
  now = 1,
) => gets(fx).flatMap((g) => a.give(answer(w, g, code), now));

/** What the store holds after `writes`, each answered `true`. */
export function storedOf(writes: readonly AppPersist[]): Stored {
  const last = writes.at(-1)?.kept;
  return {
    head: last?.head,
    putBack: false,
    fed: last?.fed ?? [],
    incarnation: writes.findLast((p) => p.incarnation)?.incarnation,
    fault: false,
  };
}

export const askedLists = (fx: AppEffect[]) =>
  gets(fx).map((g) => g.positions.map((p) => p.position));

export const toldAt = (fx: AppEffect[]) => views(fx).map((v) => v.position);

/** Asks a page of the channel of `w`, as the screens do. */
export const pageOn = (w: World, a: ReturnType<typeof app>, now = 1, open?: boolean) => {
  const r = a.link.page(w.s.channel, now, undefined, open);
  assert.ok(typeof r === "object", String(r));
  return { page: r.page, fx: a.settle(r.effects, now) };
};

export const keyIn = (w: World, root: Reference) => idKey(w.s.channel) + refKey(root);
