/**
 * What the search's tests stand on: a host that answers the three search calls as a test says, a reading that tells the events a test gives it, a clock the test
 * fires by hand (nothing here waits for real time), and the fixtures of candidates, `found` values and views. Synthetic content.
 */
import type { ArgOf, Candidate, Found, Reading, Results } from "../../../app/host-interface.ts";
import { fromHex, type Hex } from "../../../app/pages/shared/reading/ids.ts";
import type { ReadingSnapshot } from "../../../app/pages/shared/reading/store.ts";
import type { Clock } from "../../../app/pages/shell/search/clock.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";

export const A: Hex = "0a".repeat(32);
export const B: Hex = "0b".repeat(32);
export const ALICE: Hex = "02".repeat(32);

/** The name of message `p`: 16 bytes of its own. */
export const nameOf = (p: number): Hex => `${p.toString(16).padStart(4, "0")}${"07".repeat(14)}`;

export function cand(
  p: number,
  over: {
    channel?: Hex;
    /** The row of the field table, a text by default. */
    row?: RowName;
    thread?: { device: Hex; name: Hex };
    /** The position of the thread's root, as the link gives it with the candidate. */
    root?: number;
  } = {},
): Candidate {
  return {
    position: p,
    channel: over.channel ?? A,
    sender: ALICE,
    time: 1_700_000_000_000 + p * 1000,
    row: over.row ?? "text",
    name: nameOf(p),
    ...(over.thread && { thread: over.thread }),
    ...(over.root !== undefined && { root: over.root }),
  };
}

export const say = (words: string): string => JSON.stringify({ say: "say", markdown: words });

/** The found of an opened message; `bot` is what the link tells of a root: its signed `to`. */
export const found = (run: number, position: number, text: string, bot?: Hex): Found => ({
  do: "found",
  run,
  position,
  text,
  ...(bot && { bot: fromHex(bot) }),
});
export const unread = (
  run: number,
  position: number,
  why: "no-key" | "unopened" = "no-key",
  bot?: Hex,
): Found => ({ do: "found", run, position, unread: why, ...(bot && { bot: fromHex(bot) }) });
export const done = (run: number, unsearched?: number): Found => ({
  do: "found",
  run,
  done: true,
  ...(unsearched !== undefined && { unsearched }),
});
export const stopped = (run: number): Found => ({ do: "found", run, stopped: true });

const bytes = (hex: Hex): Uint8Array => fromHex(hex);

/** A deletion view as the link delivers it: a channel's whole, or the messages `covering` names (sender and name in hex). */
export function deletion(channel: Hex, covering?: [Hex, Hex][]): unknown {
  return {
    do: "deletion",
    channel: bytes(channel),
    scope: covering ? "messages" : "channel",
    covered: (covering ?? []).map(([device, name]) => ({
      device: bytes(device),
      name: bytes(name),
    })),
  };
}

/** A message the screens are delivered. */
export const delivered = (
  p: number,
  over: {
    channel?: Hex;
    /** The row of the field table, a text by default. */
    row?: RowName;
    text: string;
    to?: Hex;
    thread?: { device: Hex; name: Hex };
  },
): unknown => ({
  do: "message",
  position: p,
  channel: bytes(over.channel ?? A),
  sender: bytes(ALICE),
  name: bytes(nameOf(p)),
  time: 1_700_000_000_000 + p * 1000,
  ...head(over.row ?? "text"),
  text: over.text,
  again: false,
  ...(over.to && { to: bytes(over.to) }),
  ...(over.thread && {
    thread: { device: bytes(over.thread.device), name: bytes(over.thread.name) },
  }),
});

/** A sleep the test fires: `fire` runs every timer still waiting, a cancelled one never. */
export class ManualClock implements Clock {
  readonly timers: { ms: number; run: () => void; live: boolean }[] = [];
  after(ms: number, run: () => void): () => void {
    const timer = { ms, run, live: true };
    this.timers.push(timer);
    return () => {
      timer.live = false;
    };
  }
  /** The timers waiting. */
  get sleeping(): number {
    return this.timers.filter((t) => t.live).length;
  }
  /** The wait of every timer ever asked. */
  get durations(): number[] {
    return this.timers.map((t) => t.ms);
  }
  fire(): void {
    for (const timer of this.timers.filter((t) => t.live)) {
      timer.live = false;
      timer.run();
    }
  }
}

/** The events of the reading store, told by the test. */
export function fakeReading() {
  const listeners = new Set<(event: Reading) => void>();
  /** The threads the reading holds, by channel then the thread's key: the bot of its root, and whether it holds the root at all. */
  const threads = new Map<Hex, Map<string, { bot?: Hex; root?: true }>>();
  const hold = (
    channel: Hex,
    thread: { device: Hex; name: Hex },
    held: { bot?: Hex; root?: true },
  ) => {
    const in_ = threads.get(channel) ?? new Map<string, { bot?: Hex; root?: true }>();
    threads.set(channel, in_.set(thread.device + thread.name, held));
  };
  return {
    /** The reading holds `thread` of `channel` with its root, the opening prompt mentioning `bot` (none: a root that names no bot). */
    seat(channel: Hex, thread: { device: Hex; name: Hex }, bot?: Hex) {
      hold(channel, thread, { ...(bot && { bot }), root: true });
    },
    /** The reading holds `thread` of `channel` without its root (the window let it go, or it was never read). */
    seatNoRoot(channel: Hex, thread: { device: Hex; name: Hex }) {
      hold(channel, thread, {});
    },
    /** What the search reads of the store: the threads, their bots and whether their roots are held. */
    snapshot(): ReadingSnapshot {
      const channels = new Map(
        [...threads].map(([id, held]) => [
          id,
          {
            threads: new Map(
              [...held].map(([key, t]) => [
                key,
                { key, ...(t.bot && { bot: t.bot }), ...(t.root && { root: {} }) },
              ]),
            ),
          },
        ]),
      );
      return { reading: { channels } } as unknown as ReadingSnapshot;
    },
    onValue(listener: (event: Reading) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get listening(): number {
      return listeners.size;
    },
    emit(event: Reading) {
      for (const listener of [...listeners]) listener(event);
    },
    found(value: Found) {
      this.emit({ is: "found", value });
    },
    delivered(...views: unknown[]) {
      this.emit({ is: "delivered", views: views as never });
    },
  };
}
export type FakeReading = ReturnType<typeof fakeReading>;

type Opened = Results["search:open"];

/** The link's three search calls, answered as the test says. */
export class FakeHost {
  list: Results["search:candidates"] = { is: "candidates", list: [] };
  /** What the next candidate calls answer, before `list`. */
  listOutcomes: Results["search:candidates"][] = [];
  /** The candidate calls wait until the test lets them go. */
  holdList = false;
  held: (() => void)[] = [];
  lists: ArgOf<"search:candidates">[] = [];
  opens: { run: number; positions: number[] }[] = [];
  /** What each open is answered, in order; `asked` after them. `refuse` answers an open first when it returns something. */
  outcomes: Opened[] = [];
  refuse?: (positions: number[]) => Opened | undefined;
  stops: number[] = [];
  /** Runs while an open is out: the link tells something in the meantime. */
  onOpen?: () => void;
  /** Makes the next candidate call reject, as a refused request does. */
  failList = false;
  /** The open calls wait until the test lets them go. */
  holdOpen = false;
  heldOpens: (() => void)[] = [];
  /** Makes every open call reject. */
  failOpen = false;

  searchCandidates = async (arg: ArgOf<"search:candidates">) => {
    this.lists.push(arg);
    if (this.holdList) await new Promise<void>((resolve) => this.held.push(resolve));
    if (this.failList) throw new Error("refused");
    return this.listOutcomes.shift() ?? this.list;
  };

  searchOpen = async (arg: ArgOf<"search:open">): Promise<Opened> => {
    this.opens.push({ run: arg.run, positions: arg.positions });
    this.onOpen?.();
    this.onOpen = undefined;
    // The answer is decided when the call is made, whenever it is let go.
    const answer = this.refuse?.(arg.positions) ?? this.outcomes.shift() ?? { is: "asked" };
    if (this.holdOpen) await new Promise<void>((resolve) => this.heldOpens.push(resolve));
    if (this.failOpen) throw new Error("refused");
    return answer;
  };

  searchStop = async (arg: ArgOf<"search:stop">): Promise<undefined> => {
    this.stops.push(arg.run);
    return undefined;
  };
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Lets every call and answer that is ready run: the host answers in microtasks, so one turn of the loop is enough. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await turn();
}

/** Waits on `ok`, a turn at a time and with a bound, and fails with `what` if it never holds. */
export async function until(what: string, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ok(); i++) await turn();
  if (!ok()) throw new Error(`never held: ${what}`);
}
