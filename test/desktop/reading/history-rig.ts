/**
 * What the history's tests are built on (`FakeHistory` of `HistoryModelTests.swift`): a store over a link that answers each page as the
 * protocol's `AppLink` does, the page's messages as one batch and then its `page` effect, with the floors the pages move. Synthetic ids.
 */
import type { Reading } from "../../../desktop/host-interface.ts";
import {
  type BoardInputs,
  type History,
  type Key,
  keyOf,
} from "../../../desktop/pages/shared/reading/history.ts";
import { fromHex, type Hex, type Ref, refKey } from "../../../desktop/pages/shared/reading/ids.ts";
import {
  type ReadingHost,
  type ReadingStore,
  startReading,
} from "../../../desktop/pages/shared/reading/store.ts";
import type { AppEffect, MessageView } from "../../../src/protocol/index.ts";
import { type FakeLink, fakeLink, taken } from "./fake-link.ts";
import { filled, hexOf } from "./fixtures.ts";

export const CHANNEL = hexOf(1, 32);
export const SECOND = hexOf(4, 32);
export const THIRD = hexOf(5, 32);
export const ELSEWHERE = hexOf(9, 32);
const ALICE = 2;
export const BOT = 3;

/** The reference of Alice's message named `n`. */
export const ref = (n: number): Ref => ({ device: hexOf(ALICE, 32), name: hexOf(n, 16) });
/** The key of the thread rooted at `ref(n)` in `channel`. */
export const threadKey = (n: number, channel: Hex = CHANNEL): Key => ({
  channel,
  thread: refKey(ref(n)),
});
export const channelKey = (channel: Hex): Key => ({ channel });

const bytesRef = (r: Ref) => ({ device: fromHex(r.device), name: fromHex(r.name) });

interface Row {
  kind?: number;
  sender?: number;
  to?: number;
  re?: Ref;
  thread?: Ref;
  content?: unknown;
}

/** A message at `position` of `channel`, named by its place, as the link delivers it. */
export function row(channel: Hex, position: number, options: Row = {}): MessageView {
  const kind = options.kind ?? 1;
  return {
    do: "message",
    position,
    channel: fromHex(channel),
    sender: filled(options.sender ?? ALICE, 32),
    name: filled(position, 16),
    epoch: filled(9, 32),
    time: 1_700_000_000_000 + position * 1000,
    kind,
    blobs: [],
    again: false,
    files: [],
    ...(options.to !== undefined && { to: filled(options.to, 32) }),
    ...(options.re && { re: bytesRef(options.re) }),
    ...(options.thread && { thread: bytesRef(options.thread) }),
    text: JSON.stringify(options.content ?? { text: `row ${position}` }),
  };
}

export const delivered = (...views: unknown[]): Reading => ({ is: "delivered", views }) as Reading;

/** The `page` effect that ends a page of `key`. */
export function pageEvent(key: Key, done: boolean, id = 1): Reading {
  const root = key.thread && {
    device: fromHex(key.thread.slice(0, 64)),
    name: fromHex(key.thread.slice(64)),
  };
  const effect: Extract<AppEffect, { do: "page" }> = {
    do: "page",
    page: id,
    channel: fromHex(key.channel),
    ...(root && { root }),
    done,
  };
  return { is: "page", value: effect } as unknown as Reading;
}

type Arg = Parameters<ReadingHost["page"]>[0];
const keyOfArg = (at: Arg): string => at.channel + (at.root ? refKey(at.root) : "");

export class FakeHistory {
  /** Each key's floor: the position below which a page asks next. A key's starts at 100. */
  readonly floors = new Map<string, number>();
  asked: string[] = [];
  readonly drops: Parameters<ReadingHost["drop"]>[0][] = [];
  /** How many times each of the three requests was sent. */
  sent = 0;
  /** What `page` answers: `asked`, a refusal, `ended`, a rejection as the router makes one, or what the test says later (`later`). */
  outcome: "asked" | "refused" | "ended" | "rejects" | "later" = "asked";
  /** The answers of `page` that wait, under `later`: each is refused when called. */
  readonly later: (() => void)[] = [];
  /** Called as each request is sent, before it is answered. */
  onRequest: (() => void) | undefined;
  /** The rows a page of a key delivers, and whether nothing older is left after it. */
  script: (key: string) => [rows: number, done: boolean] = () => [10, false];
  /** Answers wait in `held` until the test lets them go. */
  holdBack = false;
  held: (() => void)[] = [];
  /** Whether an answered page moves the floor: one the relay refused, or a restart cut, does not. */
  moves = true;
  /** The `countdown`th floor read of `channel` from now waits until `gate()` is called. */
  gateChannel: Hex | undefined;
  gateCountdown = 0;
  gate: (() => void) | undefined;
  /** Whether a floor read or a drop is refused as the router refuses a request. */
  floorRejects = false;
  dropRejects = false;
  #pages = 0;
  readonly #link: FakeLink;

  constructor(link: FakeLink) {
    this.#link = link;
  }

  floorAt = (key: string): number => this.floors.get(key) ?? 100;

  #count(): void {
    this.sent++;
    this.onRequest?.();
  }

  readonly floor: ReadingHost["floor"] = async (at) => {
    this.#count();
    if (!at.root && at.channel === this.gateChannel && --this.gateCountdown === 0) {
      this.gateChannel = undefined;
      await new Promise<void>((resolve) => {
        this.gate = resolve;
      });
    }
    if (this.floorRejects) throw new Error("refused");
    return this.floorAt(keyOfArg(at));
  };

  readonly drop: ReadingHost["drop"] = async (argument) => {
    this.#count();
    this.drops.push(argument);
    if (this.dropRejects) throw new Error("refused");
    // A drop raises the channel's floor to the page it names, as the link's does.
    this.floors.set(argument.channel, Math.max(this.floorAt(argument.channel), argument.upTo));
    return undefined;
  };

  readonly page: ReadingHost["page"] = async (at) => {
    this.#count();
    const key = keyOfArg(at);
    this.asked.push(key);
    if (this.outcome === "rejects") throw new Error("refused");
    if (this.outcome === "refused") return { is: "refused", why: "busy" };
    if (this.outcome === "ended") return { is: "ended" };
    if (this.outcome === "later")
      return new Promise((resolve) =>
        this.later.push(() => resolve({ is: "refused", why: "busy" })),
      );
    const id = ++this.#pages;
    const answer = () => {
      const [rows, done] = this.script(key);
      const floor = this.floorAt(key);
      const views = at.root
        ? []
        : Array.from({ length: rows }, (_, i) => row(at.channel, floor - rows + i));
      if (this.moves) this.floors.set(key, floor - Math.max(rows, 1));
      if (views.length) this.#link.reading(delivered(...views));
      const thread = at.root && { thread: refKey(at.root) };
      this.#link.reading(pageEvent({ channel: at.channel, ...thread }, done, id));
    };
    if (this.holdBack) this.held.push(answer);
    else answer();
    return { is: "asked", page: id };
  };

  release(): void {
    const answers = this.held;
    this.held = [];
    for (const answer of answers) answer();
  }
}

/** Lets every task the history started run as far as it goes: the stand-in answers in microtasks, which all run before the next turn. */
export const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export interface Rig {
  link: FakeLink;
  store: ReadingStore;
  source: FakeHistory;
  history: History;
  state(): ReturnType<ReadingStore["snapshot"]>["history"];
  asking(key: Key): boolean;
  holdsFirst(key: Key): boolean;
  rows(channel: Hex): number;
}

export function rig(options: { loaded?: boolean } = {}): Rig {
  const link = fakeLink();
  const source = new FakeHistory(link);
  const { page, floor, drop } = source;
  const store = startReading({ ...link.host, page, floor, drop }, { messages: true, pages: true });
  if (options.loaded ?? true) link.reading({ is: "loaded" });
  const state = () => store.snapshot().history;
  return {
    link,
    store,
    source,
    history: store.pages as History,
    state,
    asking: (key) => state().asking.has(keyOf(key)),
    holdsFirst: (key) => state().done.has(keyOf(key)),
    rows: (channel) => store.snapshot().reading.channels.get(channel)?.timeline.length ?? 0,
  };
}

/** A prompt to the bot above the head and, when `running`, the bot's start of it (and with `asks` a request open): a thread the model shows running, waiting, or idle. */
export async function promptThread(r: Rig, running: boolean, asks = false): Promise<Ref> {
  const prompt = delivered(row(CHANNEL, 120, { kind: 2, to: BOT, content: { text: "prompt" } }));
  await taken(r.link, r.store, prompt);
  const root = ref(120);
  if (running)
    r.link.reading(delivered(row(CHANNEL, 121, { kind: 3, sender: BOT, re: root, content: {} })));
  if (asks) {
    const content = { thread: refKey(root), title: "Allow?", request: { type: "permission" } };
    const ask = row(CHANNEL, 122, { kind: 9, sender: BOT, re: root, thread: root, content });
    r.link.reading(delivered(ask));
  }
  return root;
}

// MARK: the board's inputs, as the board's own model would build them

/** The channel whose first message is not held and whose floor stands highest (the first of them on a tie), the stand-in's times growing with position. */
function horizonOf(r: Rig, channels: readonly Hex[]): Hex | undefined {
  let horizon: Hex | undefined;
  for (const channel of channels)
    if (!r.holdsFirst(channelKey(channel)))
      if (horizon === undefined || r.source.floorAt(channel) > r.source.floorAt(horizon))
        horizon = channel;
  return horizon;
}

function provideWith(r: Rig, inputs: () => BoardInputs): () => BoardInputs {
  r.history.setBoard(inputs);
  return inputs;
}

/** The shown ended rows are the held rows over `perEnded` (a page of 10 rows adds 10 / `perEnded`). */
export const provide = (
  r: Rig,
  channels: readonly Hex[],
  { perEnded = 2, minus = 0 } = {},
): (() => BoardInputs) =>
  provideWith(r, () => {
    const held = channels.reduce((sum, channel) => sum + r.rows(channel), 0);
    return {
      channels,
      shownEnded: Math.floor(Math.max(held - minus, 0) / perEnded),
      recent: 0,
      recentComplete: true,
      horizonChannel: horizonOf(r, channels),
    };
  });

/** `recent` Recent rows and one more Ended row for each page asked, complete once `completeAfter` were asked. */
export const provideOpening = (
  r: Rig,
  channels: readonly Hex[],
  recent: number,
  completeAfter: number,
): (() => BoardInputs) =>
  provideWith(r, () => ({
    channels,
    shownEnded: recent + r.source.asked.length,
    recent,
    recentComplete: r.source.asked.length >= completeAfter,
    horizonChannel: horizonOf(r, channels),
  }));

/** The opening goal reached (20 ended rows shown) and kept: only the end row asks the goes now, whatever the pages add. */
export const provideGoalReached = (r: Rig, channels: readonly Hex[]): (() => BoardInputs) =>
  provideWith(r, () => ({
    channels,
    shownEnded: 20,
    recent: 0,
    recentComplete: true,
    horizonChannel: channels.find((channel) => !r.holdsFirst(channelKey(channel))),
  }));
