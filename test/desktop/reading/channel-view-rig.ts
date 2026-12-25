/**
 * What the tests of a channel's two readings are built on (channel view paging design, section 11): the real link on a scripted relay,
 * the real reading store and the column's own pick of rows. Synthetic content.
 */
import assert from "node:assert/strict";
import { setImmediate as turn } from "node:timers/promises";
import type { HostApi } from "../../../app/host-interface.ts";
import { Hub } from "../../../app/link/hub.ts";
import { hiddenByState } from "../../../app/pages/conversation/state-filter.ts";
import { messageAt } from "../../../app/pages/shared/reading/derived.ts";
import { drawnPositions } from "../../../app/pages/shared/reading/drawn.ts";
import { keyOf, viewOf } from "../../../app/pages/shared/reading/history.ts";
import { fromHex, refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  type PagingHost,
  type ReadingStore,
  startReading,
} from "../../../app/pages/shared/reading/store.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import type { WorkState } from "../../../src/protocol/fields.ts";
import type { AppEffect } from "../../../src/protocol/index.ts";
import type { Reference } from "../../../src/protocol/messages.ts";
import { fill } from "../../relay/world.ts";
import { appScreens, bare, type Put, type World } from "./whole-threads-world.ts";

/** The count of the reading events of an open rig's store, while it holds some it was given and has not taken. */
const lagging = new Set<{ given: number; taken: number }>();

/**
 * Lets every task the history and the scripted relay started run as far as it goes, and every store take what it was given: a batch with
 * a prompt waits for its answer names, which Web Crypto makes off the main thread, so on a loaded machine they can come after any count of turns.
 */
export const settle = async (): Promise<void> => {
  const end = Date.now() + 30_000;
  do {
    for (let i = 0; i < 200; i++) await turn();
    assert.ok(Date.now() < end, "a store never took every reading event it was given");
  } while (lagging.size > 0);
};

export const shownStates = (done: boolean): readonly WorkState[] =>
  done ? ["active", "verify", "publish", "done"] : ["active", "verify", "publish"];

interface Options {
  /** The relay answers nothing by itself: the test does. */
  manual?: boolean;
}

export function open(w: World, options: Options = {}) {
  const readings = new Set<(e: never) => void>();
  /** What was asked and told since `reset()`. */
  const step = { told: 0, asked: 0, dropped: 0 };
  const drops: { upTo: number | undefined; gone: number }[] = [];
  /** While set, a floor read's answer waits for it. */
  const held: { floor?: Promise<void> | undefined } = {};
  const fed = { given: 0, taken: 0 };
  const hub = new Hub((m: { is: string; event?: string; payload?: unknown }) => {
    if (m.is !== "event" || m.event !== "link:reading") return;
    const payload = m.payload as { is: string; views?: { do?: string }[] };
    if (payload.is === "delivered")
      step.told += payload.views?.filter((v) => v.do === "message").length ?? 0;
    fed.given += readings.size;
    if (fed.given > fed.taken) lagging.add(fed);
    for (const listener of readings) listener(payload as never);
  });
  const x = appScreens(w, {
    heard: (_, fx: AppEffect[]) => {
      let views: unknown[] = [];
      const flush = () => {
        if (views.length) hub.heard({ do: "delivered", views } as never);
        views = [];
      };
      for (const e of fx)
        if (e.do === "deliver") views.push(e.out);
        else {
          flush();
          hub.heard(e as never);
        }
      flush();
    },
  });
  const rootOf = (root: { device: string; name: string } | undefined) =>
    root && { device: fromHex(root.device), name: fromHex(root.name) };
  const page: PagingHost["page"] = async (at) => {
    step.asked++;
    return new Promise((done) =>
      setImmediate(() => {
        const asked = x.link.page(fromHex(at.channel), 1, rootOf(at.root), at.open);
        if (typeof asked === "string") return done({ is: "refused", why: asked });
        done({ is: "asked", page: asked.page });
        x.take(x.rig.settle(asked.effects, 1));
        if (!options.manual) x.all();
      }),
    );
  };
  const floor: PagingHost["floor"] = async (at) => {
    const answer = x.link.floor(fromHex(at.channel), rootOf(at.root), at.open);
    await held.floor;
    return answer;
  };
  const drop: HostApi["drop"] = async (a) => {
    const channel = fromHex(a.channel);
    const gone = x.link.drop(
      channel,
      a.upTo,
      a.keep.map((r) => rootOf(r) as Reference),
    );
    step.dropped += gone.length;
    drops.push({ upTo: a.upTo, gone: gone.length });
    hub.heard({ do: "dropped", channel, gone } as never);
    return undefined;
  };
  const store: ReadingStore = startReading(
    {
      onReading: (listener) => {
        readings.add(listener as never);
        return () => void readings.delete(listener as never);
      },
      onDevices: (listener) => {
        const row = (id: string, kind: string) => ({
          id,
          kind,
          shortForm: "",
          adder: { is: "none" },
          position: 0,
          active: true,
          isThisMac: kind === "app",
          onlyHolderEpochs: 0,
          addedWhileRemoving: false,
          isEarlierKeys: false,
        });
        listener({
          rows: [row(toHex(w.app.id), "app"), row(toHex(w.bot.id), "bot")],
          pendingEntry: false,
          removing: [],
          seenTogether: true,
          notes: {},
          avatars: {},
        } as never);
        return () => {};
      },
    },
    { messages: true, pages: { page, floor, drop } },
  );
  store.onValue(() => {
    if (++fed.taken === fed.given) lagging.delete(fed);
  });
  const history = () => store.snapshot().history;
  const c = (n: number) => toHex((w.channels[n] as World["channels"][number]).id);
  const viewId = (n: number, done: boolean) => keyOf(viewOf(c(n), done));
  const timeline = (n: number): readonly number[] =>
    store.snapshot().reading.channels.get(c(n))?.timeline ?? [];
  /** The positions of the rows the column of channel `n` draws, as `conversation.tsx` picks them. */
  const rows = (n: number, done: boolean): number[] => {
    const channel = store.snapshot().reading.channels.get(c(n));
    if (!channel) return [];
    const id = viewId(n, done);
    const reach = { floor: history().floors.get(id), done: history().done.has(id) };
    return drawnPositions(channel, reach).filter((position) => {
      const message = messageAt(channel, position);
      return (
        message !== undefined &&
        !hiddenByState(channel.threads.get(message.key), channel, shownStates(done), undefined)
      );
    });
  };
  const pages = store.pages as NonNullable<ReadingStore["pages"]>;
  const a = {
    w,
    x,
    store,
    pages,
    step,
    drops,
    held,
    history,
    c,
    viewId,
    rows,
    timeline,
    reset: () => Object.assign(step, { told: 0, asked: 0, dropped: 0 }),
    key: (r: Reference) => refKey({ device: toHex(r.device), name: toHex(r.name) }),
    /** The start set read, nothing shown. */
    async start() {
      x.connect();
      x.all();
      await settle();
    },
    async show(n: number, done = false) {
      pages.show(c(n), done);
      await settle();
    },
    /** The top row comes on screen once and leaves. */
    async scroll(n: number) {
      pages.scrolledToTop({ channel: c(n) });
      await settle();
      pages.leftTop({ channel: c(n) });
    },
    async board(channels: readonly number[], horizon: number | undefined, rowsWanted = 0) {
      pages.setBoard(() => ({
        channels: channels.map(c),
        shownDone: 0,
        horizonChannel: horizon === undefined ? undefined : c(horizon),
      }));
      pages.wantDone(rowsWanted);
      pages.showBoard();
      await settle();
      pages.setBoard(undefined);
    },
    /** The connection ends and another starts under a new incarnation of the relay, `meanwhile` written between: nothing is answered yet. */
    async restart(incarnation: number, now: number, meanwhile: () => void = () => {}) {
      x.drop(now);
      meanwhile();
      w.s.wire.incarnation = fill(incarnation, 16);
      x.connect(now + 600_000, 0);
      await settle();
    },
    /** Every get the relay owes answered, and what follows from the answers. */
    async finish(now = 600_002) {
      for (let i = 0; i < 6; i++) {
        x.all(now);
        await settle();
      }
    },
  };
  return a;
}
export type Screens = ReturnType<typeof open>;

/** A session of channel `c`: a prompt, the bot's start, `parts` parts and an answer; `state` when told. Returns the prompt. */
export function session(w: World, c: number, parts = 2, state?: "done" | "active"): Put {
  const prompt = w.put(c, w.app, 2, { text: "do" }, { to: w.bot.id });
  const root = bare(prompt);
  w.put(c, w.bot, 3, {}, { re: root, thread: root });
  // A part names its bot's answer (`messages.ts`, `own`): one that names the prompt is refused by the reader and never told.
  const name = Uint8Array.from([
    250,
    prompt.position >> 8,
    prompt.position & 255,
    c,
    ...new Array(12).fill(6),
  ]);
  for (let i = 0; i < parts; i++)
    w.put(c, w.bot, 4, { markdown: "part" }, { re: { device: w.bot.id, name }, thread: root });
  w.put(c, w.bot, 5, { markdown: "done" }, { re: root, thread: root, name });
  if (state) w.state(c, root, state);
  return prompt;
}

/** A text between people: it belongs to no thread. */
export const text = (w: World, c: number): Put =>
  w.put(c, w.app, 1, { say: "tell", markdown: "line" });
