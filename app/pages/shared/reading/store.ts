/**
 * The page's one store of the reading model (plan 2.2 to 2.4): it hears the link's readings and the
 * device list, takes them in order through one queue, and holds one snapshot, replaced only when the model or the history's state changed.
 * What it holds is the page's memory alone, emptied by a reset and by `stop()` (plan 3).
 */
import type { DevicesState, HostApi, PendingCard, Reading } from "../../../host-interface.ts";
import { callEach } from "../store.ts";
import { listedChannels } from "./derived.ts";
import { endsReading, type History, paging } from "./history.ts";
import { type Hex, isRecord, readHex, toHex } from "./ids.ts";
import {
  emptyReading,
  listOf,
  type ReadingState,
  setBotAvatars,
  setBotCards,
  setBotLabels,
  setBotNames,
  setOwn,
  takeArrangement,
  takeDropped,
  takeNames,
  takeProfile,
  takeProfileWrite,
  takeUsage,
  takeViews,
} from "./reading.ts";

/** Where the reading of the older history stands: a key (`keyOf`) is a channel's id, or it with a thread's key or the mark of the reading without `Done`. */
export interface HistoryState {
  /** What a launch shows is on screen, from the device's copy or from the relay, until all is read again. */
  readonly loaded: boolean;
  /** The relay has answered the start set, each ask of it granted or refused, until all is read again: what was written while the app was closed is on screen. */
  readonly settled: boolean;
  /** Every thread's state, and each thread not `done` whole, are held (thread state design 5 point 2): the board's open groups are complete. */
  readonly stated: boolean;
  /** `stated` by the relay's answers: a launch from the device's copy tells `states` before the relay is there (local copy design 6). */
  readonly current: boolean;
  /** The threads on their way (whole-threads design 4): everything until the link says the start ended, then these channels. */
  readonly coming: Coming;
  /** Each channel's newest header when `loaded` was told, and where the pass that led to it ended: what the notifier starts from. */
  readonly heads: ReadonlyMap<Hex, number>;
  readonly passed: ReadonlyMap<Hex, number>;
  /** The link reported a state in which no read ends. */
  readonly stopped: boolean;
  /**
   * Whether the desktop's start cover may go: the list is read (`isListed`) and, unless no read will end or there is no listed
   * channel, the shown one's first page is answered too.
   */
  readonly startEnded: boolean;
  readonly asking: ReadonlySet<string>;
  readonly done: ReadonlySet<string>;
  readonly answered: ReadonlySet<Hex>;
  /** The readings of channels (`keyOf`) whose go ended on screen, until a reset or an untick: their column is drawn, before that it waits. */
  readonly opened: ReadonlySet<string>;
  /** By reading of a channel (`keyOf`). */
  readonly floors: ReadonlyMap<string, number>;
  readonly boardAsking: boolean;
  /** A board go ended on the board, until a reset: its rows are drawn, before that it waits. */
  readonly boardOpened: boolean;
}

export interface Coming {
  readonly all: boolean;
  readonly channels: ReadonlySet<Hex>;
}

/** A page that has heard none is loading. */
const EVERYTHING: Coming = { all: true, channels: new Set() };

/**
 * Whether the start set is read and the threads on their way at the start have arrived, or no read will end. With no listed
 * channel, no thread is on its way, and only the relay's answer says that there is none: the device's copy may have been written before the
 * first one. A channel that still lacks a thread does not hold it: the relay may never send one.
 */
export const isListed = (
  history: Pick<HistoryState, "loaded" | "settled" | "stopped" | "coming">,
  reading: ReadingState,
): boolean =>
  history.stopped ||
  (listedChannels(reading).length === 0 ? history.settled : history.loaded && !history.coming.all);

/**
 * Whether what is counted over `channel`, or over every channel, may still lack a thread that is on its way: no number is said then. Not once
 * no read will end: what is held is all there is to say.
 */
export const isComing = (
  history: Pick<HistoryState, "coming" | "stopped">,
  channel?: Hex,
): boolean =>
  !history.stopped &&
  (history.coming.all ||
    (channel === undefined
      ? history.coming.channels.size > 0
      : history.coming.channels.has(channel)));

/** The open groups still fill: the link has not told the threads not done, so their counts are not known. Not once no read will end. */
export const isFilling = (
  history: Pick<HistoryState, "stated" | "stopped">,
  online: boolean,
): boolean => !history.stated && !history.stopped && online;

/** What the history's pages write: the rest of `HistoryState` the store makes from the link's events. */
export type Paging = Pick<
  HistoryState,
  "asking" | "done" | "answered" | "opened" | "floors" | "boardAsking" | "boardOpened"
>;

export interface ReadingSnapshot {
  readonly reading: ReadingState;
  readonly history: HistoryState;
}

/** What the store gives the history of its pages. */
export interface HistoryDoor {
  /** What the store holds now, the event being taken included. */
  snapshot(): ReadingSnapshot;
  /** Puts what the pages changed into the snapshot, told with the event being taken, if one is. Called also after `shown` changed. After `stop()` it does nothing. */
  write(change: Partial<Paging>): void;
}

/** What the store tells the history of its pages, each in the link's order and after what the store itself took of it. */
export interface HistoryFeed {
  /** What the screens call, the store's `pages`. */
  readonly screens?: History;
  /** The channel on screen, whose first page `startEnded` waits for. */
  readonly shown: Hex | undefined;
  /** The views of a `delivered`, before they are folded. */
  views(views: readonly unknown[]): void;
  loaded(): void;
  /** The value of a `page` event. */
  page(effect: unknown): void;
  /** The store has already put every field of `HistoryState` back to its start: what is left is the history's own state. */
  reset(): void;
  /** The store stopped: nothing is to be asked or written after. */
  stop(): void;
}

/** One window's reading model. Every member works detached from the store, as `useSyncExternalStore` takes them. */
export interface ReadingStore {
  snapshot(): ReadingSnapshot;
  subscribe(listener: () => void): () => void;
  /** The older history, for a window that may ask it (`pages`): the main window, and a thread's own, which pages and never drops (#115). */
  readonly pages?: History;
  /** The events as they came, in order, each after it is taken. */
  onValue(listener: (event: Reading) => void): () => void;
  /** Empties the store for good: each `subscribe` listener is told once, of the empty snapshot, and every listener is dropped. */
  stop(): void;
}

/** The members of `window.host` the reading uses, and no other. */
export type ReadingHost = Pick<HostApi, "onReading" | "onDevices">;

/** What a window that pages asks older messages with; without `drop` it lets none of them go. */
export type PagingHost = Pick<HostApi, "page" | "floor"> & Partial<Pick<HostApi, "drop">>;

const START: HistoryState = {
  loaded: false,
  settled: false,
  stated: false,
  current: false,
  coming: EVERYTHING,
  heads: new Map(),
  passed: new Map(),
  stopped: false,
  startEnded: false,
  asking: new Set(),
  done: new Set(),
  answered: new Set(),
  opened: new Set(),
  floors: new Map(),
  boardAsking: false,
  boardOpened: false,
};

/** What a batch says of the link: a view that ends the connection says no read will end, and a `changed` incarnation that the start set is asked again. */
const linkOf = (views: readonly unknown[]): Partial<HistoryState> => {
  const said = views.filter(isRecord);
  return {
    ...(said.some(endsReading) && { stopped: true }),
    ...(said.some((v) => v.do === "incarnation" && v.changed === true) && {
      loaded: false,
      settled: false,
      stated: false,
      current: false,
      coming: EVERYTHING,
    }),
  };
};

/** The `heads` and `passed` of a `loaded` effect; empty where the event carries none. */
const positionsOf = (effect: unknown): Pick<HistoryState, "heads" | "passed"> => {
  const read = (map: unknown): ReadonlyMap<Hex, number> =>
    map instanceof Map ? (map as Map<Hex, number>) : new Map();
  const { heads, passed } = isRecord(effect) ? effect : {};
  return { heads: read(heads), passed: read(passed) };
};

/** A `coming` effect, its channels as ids. */
const comingOf = (effect: unknown): Coming => {
  const { all, channels } = isRecord(effect) ? effect : {};
  return {
    all: all === true,
    channels: new Set(listOf(channels).flatMap((c) => (c instanceof Uint8Array ? [toHex(c)] : []))),
  };
};

/** Whether a view says of a channel that it was deleted, or that it is back after a refused deletion. */
const saysOfChannel = (view: unknown): boolean =>
  isRecord(view) &&
  (view.do === "channel-back" || (view.do === "deletion" && view.scope === "channel"));

/** The entries of a record keyed by a device's id, each value read by `read`; one that does not read is left out. */
function byDevice<V>(record: unknown, read: (value: unknown) => V | undefined): Map<Hex, V> {
  const entries = Object.entries(isRecord(record) ? record : {});
  return new Map(
    entries.flatMap(([key, value]) => {
      const id = readHex(key, 32);
      const held = read(value);
      return id === undefined || held === undefined ? [] : [[id, held] as const];
    }),
  );
}

/** The pairing label of each bot of a device list's rows, a removed one's too; a row that does not read gives none. */
export function botLabels(rows: readonly unknown[]): Map<Hex, string> {
  return new Map(
    rows.flatMap((row) => {
      if (!isRecord(row) || row.kind !== "bot" || typeof row.label !== "string") return [];
      const id = readHex(row.id, 32);
      return id === undefined ? [] : [[id, row.label] as const];
    }),
  );
}

/**
 * One device list: the person's own apps are the active ones, the own bots every one the log names, removed ones
 * too, beside the apps it names as removed (what one answered stays on its cards), and the bots' labels, display names, avatars and pending card edits. Their bytes are the event's own, a copy made for this page: the model
 * keeps those very arrays, so nothing here writes into them.
 */
function withDevices(reading: ReadingState, list: unknown): ReadingState {
  if (!isRecord(list) || !Array.isArray(list.rows)) return reading;
  const apps = new Set<Hex>();
  const bots = new Set<Hex>();
  const gone = new Set<Hex>();
  const goneApps = new Set<Hex>();
  for (const row of list.rows) {
    if (!isRecord(row)) continue;
    const id = readHex(row.id, 32);
    if (id === undefined) continue;
    if (row.kind === "bot") {
      bots.add(id);
      if (row.active === false) gone.add(id);
    } else if (row.kind === "app") {
      if (row.active === true) apps.add(id);
      else if (row.active === false) goneApps.add(id);
    }
  }
  const names = byDevice(list.notes, (note) =>
    isRecord(note) && typeof note.name === "string" ? note.name : undefined,
  );
  const avatars = byDevice(list.avatars, (bytes) =>
    bytes instanceof Uint8Array ? bytes : undefined,
  );
  const cards = byDevice(list.cards, (card) =>
    isRecord(card) ? (card as PendingCard) : undefined,
  );
  const own = setOwn(reading, apps, bots, gone, goneApps);
  const named = setBotLabels(setBotNames(own, names), botLabels(list.rows));
  return setBotCards(setBotAvatars(named, avatars), cards);
}

/**
 * Starts the window's one store, which listens before this returns: call it while the entry module is evaluated, before `createRoot`
 * (plan 2.3). `messages: false` is a window that draws no message and so holds none; `pages` is what a window that may ask older ones
 * asks them with, and `history` makes what does (`history.ts`), told of every event of the link that concerns it.
 */
export function startReading(
  host: ReadingHost,
  options: { messages: boolean; pages?: PagingHost },
  history: (door: HistoryDoor, source: PagingHost) => HistoryFeed = paging,
): ReadingStore {
  let snapshot: ReadingSnapshot = { reading: emptyReading(), history: START };
  let told = snapshot;
  let stopped = false;
  let taking = false;
  let pages: HistoryFeed | undefined;
  const listeners = new Set<() => void>();
  const valueListeners = new Set<(event: Reading) => void>();

  /** The snapshot with `reading` and the history's `change`: the same object when neither differs. */
  function put(reading: ReadingState, change: Partial<HistoryState> = {}): void {
    const held = snapshot.history;
    const next = { ...held, ...change };
    const shown = pages?.shown;
    const startEnded =
      isListed(next, reading) &&
      (next.stopped ||
        listedChannels(reading).length === 0 ||
        (!!shown && next.answered.has(shown)));
    const whole: HistoryState = { ...next, startEnded };
    const same = (Object.keys(whole) as (keyof HistoryState)[]).every((k) => whole[k] === held[k]);
    if (reading !== snapshot.reading || !same) snapshot = { reading, history: same ? held : whole };
  }

  function tell(): void {
    if (snapshot === told) return;
    told = snapshot;
    callEach([...listeners], () => stopped);
  }

  function take(event: Reading): void {
    const { reading } = snapshot;
    switch (event.is) {
      case "delivered": {
        const views = listOf(event.views);
        put(reading, linkOf(views));
        pages?.views(views);
        // A window with no messages still takes a channel's deletion, and its end: `erased` leaves its name free.
        const folded = options.messages ? views : views.filter(saysOfChannel);
        put(takeViews(snapshot.reading, folded, options.messages));
        break;
      }
      case "loaded":
        put(reading, { loaded: true, ...positionsOf(event.value) });
        pages?.loaded();
        break;
      case "coming":
        put(reading, { coming: comingOf(event.value) });
        break;
      case "settled":
        put(reading, { settled: true });
        break;
      case "states":
        put(reading, { stated: true, current: snapshot.history.settled });
        break;
      case "page":
        pages?.page(event.value);
        break;
      case "reached":
        put(reading, { stopped: false });
        break;
      case "unreached":
        put(reading, { stopped: true });
        break;
      case "reset": {
        // The list and the readings are two streams: a new connection's list can come before its reset, so what it said stays.
        const { generation, ownApps, ownBots, goneBots, goneApps } = reading;
        const { botNames, botLabels, botAvatars, botCards } = reading;
        const kept = {
          generation: generation + 1,
          ownApps,
          ownBots,
          goneBots,
          goneApps,
          botNames,
          botLabels,
          botAvatars,
          botCards,
        };
        put({ ...emptyReading(), ...kept }, START);
        pages?.reset();
        break;
      }
      case "dropped":
        put(takeDropped(reading, event.value));
        break;
      case "names":
        put(takeNames(reading, event.value));
        break;
      case "arrangement":
        put(takeArrangement(reading, event.value));
        break;
      case "profile":
        put(takeProfile(reading, event.value));
        break;
      case "usage":
        put(takeUsage(reading, event.value));
        break;
      case "profile-write":
        put(takeProfileWrite(reading, event.value));
        break;
    }
  }

  const queue: (() => void)[] = [];
  let busy = false;

  /** Runs the queue in order: what a job makes the link or a listener say waits behind it. */
  function pump(): void {
    if (busy) return;
    busy = true;
    try {
      for (let job = queue.shift(); job !== undefined; job = queue.shift()) job();
    } finally {
      busy = false;
      // A job that threw left the ones behind it: they are taken in a microtask, and the error goes on up.
      if (queue.length > 0) queueMicrotask(pump);
    }
  }

  function enter(job: () => void): void {
    queue.push(job);
    pump();
  }

  pages =
    options.pages &&
    history(
      {
        snapshot: () => snapshot,
        write(change) {
          if (stopped) return;
          put(snapshot.reading, change);
          if (!taking) tell();
        },
      },
      options.pages,
    );

  const offReading = host.onReading((event) => {
    if (stopped || !isRecord(event)) return;
    enter(() => {
      taking = true;
      try {
        take(event);
      } finally {
        taking = false;
      }
      tell();
      for (const listener of [...valueListeners]) if (!stopped) listener(event);
    });
  });
  const offDevices = host.onDevices((list: DevicesState) => {
    if (stopped) return;
    enter(() => {
      put(withDevices(snapshot.reading, list));
      tell();
    });
  });

  return {
    snapshot: () => snapshot,
    ...(pages?.screens && { pages: pages.screens }),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onValue(listener) {
      valueListeners.add(listener);
      return () => void valueListeners.delete(listener);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      offReading();
      offDevices();
      queue.length = 0;
      valueListeners.clear();
      snapshot = { reading: emptyReading(), history: START };
      told = snapshot;
      pages?.stop();
      // Told once, so that what a listener drew or kept of the reading goes too (plan 3).
      const last = [...listeners];
      listeners.clear();
      callEach(last);
    },
  };
}
