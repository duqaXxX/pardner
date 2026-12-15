/**
 * The message search on the main window's page (design 4.1 to 4.3): a run asks the link for the candidates of a scope and opens them in batches of 256, one at a time,
 * matches each opened text with the query, and keeps the texts in a cache that goes 10 minutes after the search is closed and when the history changes under it. No DOM here;
 * the top bar and the results read `snapshot()`. Created once by the main window and never replaced, so that a run number never repeats.
 */
import type { ArgOf, Candidate, Found, HostApi, Results } from "../../../host-interface.ts";
import { type Hex, isRecord, readBytesId, readRef, refKey } from "../../shared/reading/ids.ts";
import { readMessage } from "../../shared/reading/message.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { type Clock, realClock } from "./clock.ts";
import { type Entry, entryFrom, entryOf } from "./entry.ts";
import { fold, matches, snippetAround } from "./match.ts";
import { EVERYWHERE } from "./scope.ts";

/** Where a search looks, as the link's `search:candidates` takes it. */
export type Scope = ArgOf<"search:candidates">["scope"];

/** What a run keeps: messages of these sender devices (none named, anyone), and no older than `since` (milliseconds). */
export interface Filters {
  readonly from: readonly Hex[];
  readonly since?: number;
}

/**
 * Where a search stands. `waiting`: the link is not ready or is not there yet, and the run goes on at the next `loaded`. `stopped`: the history changed under the run: the list is
 * empty and reads that the search stopped.
 */
export type SearchState = "idle" | "listing" | "waiting" | "running" | "done" | "stopped";

/** A message that matched, with what a row draws of it; it keeps its own copy, so that emptying the cache leaves it whole. */
export interface SearchResult {
  readonly position: number;
  /** The sender then the name: the key a deletion names it by. */
  readonly key: string;
  readonly sender: Hex;
  readonly name: Hex;
  readonly channel: Hex;
  /** The key of the thread's opening prompt; none for a message of the timeline. */
  readonly thread?: string;
  readonly kind: number;
  readonly time: number;
  /** The words around the first match, cut to a line. */
  readonly snippet: string;
}

export interface SearchSnapshot {
  readonly state: SearchState;
  /** Whether the search is open: from `start` until `close`. The cache's timer runs only while it is not. */
  readonly isOpen: boolean;
  /** How many times the search was opened (from closed to open): what a view keeps its state by, so that a list shown in one search is not shown by the next. */
  readonly sessions: number;
  /** The number of the run that was started last, 0 before any: a view that holds a position of the results drops it when this changes. */
  readonly run: number;
  readonly query: string;
  readonly scope: Scope;
  readonly filters: Filters;
  /** Every match so far, newest first. */
  readonly results: readonly SearchResult[];
  /** The results of the limited dropdown: the newest five. */
  readonly top: readonly SearchResult[];
  /** The candidates handled (opened, found in the cache or dropped by the link) of those listed. */
  readonly opened: number;
  readonly total: number;
  /** The share of the candidates handled: 0 until the list is known, and whole for a list with none. */
  readonly progress: number;
  /** The messages the run could not open: no key for their epoch, a body that does not open, or a batch the link refused. */
  readonly unsearched: number;
}

export interface SearchStore {
  snapshot(): SearchSnapshot;
  /** Tells at each change of state and when a batch of up to 256 messages ends, not for each message: the results and the progress move per batch. */
  subscribe(listener: () => void): () => void;
  /** Starts a run of `query` in `scope`, ending the one that goes; an empty query closes the search. */
  start(query: string, scope: Scope, filters?: Filters): void;
  /** Closes the search (the field emptied, the close button, Escape): the run stops, the list goes, and the cache lives 10 minutes more. */
  close(): void;
  /** The window goes (the page is hidden or closed): the run stops at the link, the cache and its timer go, and nothing is heard after. */
  dispose(): void;
  /** The positions the cache holds, for the measurement of its size and for tests. */
  cachedPositions(): number[];
}

/** The members of `window.host` the search uses. */
export type SearchHost = Pick<HostApi, "searchCandidates" | "searchOpen" | "searchStop">;

export interface SearchOptions {
  host: SearchHost;
  reading: Pick<ReadingStore, "onValue">;
  clock?: Clock;
  /** The page's clock: the first run number (C22). */
  now?: () => number;
  /** What tells that the page goes (`pagehide`): the main window's page passes `window`. */
  page?: Pick<EventTarget, "addEventListener" | "removeEventListener">;
}

/** The most positions of one batch (the link's limit), the results of the limited dropdown, and how long the cache lives after the search is closed (S2). */
const BATCH = 256;
const TOP = 5;
const LIFETIME = 600_000;
const NO_FILTERS: Filters = { from: [] };
/** What a failed call counts as: a refusal for a reason no word names. */
const FAILED = { is: "refused", why: "failed" } as const;

export function createSearch(options: SearchOptions): SearchStore {
  const { host, clock = realClock } = options;
  const { page } = options;
  // The link refuses a run below the last it served, and its state outlives a page: a page starts at the clock and adds one (C22).
  let nextRun = (options.now ?? Date.now)();
  let state: SearchState = "idle";
  let isOpen = false;
  let sessions = 0;
  let current = 0;
  let query = "";
  let needle = "";
  let scope: Scope = EVERYWHERE;
  let filters: Filters = NO_FILTERS;
  /** Newest first, changed in place (a copy per match is quadratic); `snapshot()` hands out a copy, made once for the changes since the last one handed out. */
  let results: SearchResult[] = [];
  /** The copy of `results` (and its first five) handed out last; undefined once `results` changed since. */
  let handed: { list: readonly SearchResult[]; top: readonly SearchResult[] } | undefined;
  let opened = 0;
  let total = 0;
  const unsearchedBy = new Map<Hex, Set<number>>();
  const cache = new Map<number, Entry>();
  const channels = new Set<Hex>();
  /** The run that goes now, undefined when none does: every continuation checks it after each await. */
  let active: number | undefined;
  /** The run the link may hold, to stop it. */
  let linked: number | undefined;
  let listed = false;
  /** The channels deleted since this run began: no later answer puts their candidates back or counts them. */
  const deleted = new Set<Hex>();
  /** The `loaded` events seen: one that comes while a call is out and is answered `not-ready` is not lost. */
  let loads = 0;
  let pending: Candidate[] = [];
  /** The groups of a refused batch, one channel each, tried once before the rest. */
  let retries: Candidate[][] = [];
  const inFlight = new Map<number, Candidate>();
  let stopTimer: (() => void) | undefined;
  let disposed = false;
  let snap: SearchSnapshot | undefined;
  const listeners = new Set<() => void>();

  const changed = (): void => {
    snap = undefined;
    for (const listener of [...listeners]) listener();
  };

  function snapshot(): SearchSnapshot {
    handed ??= { list: [...results], top: results.slice(0, TOP) };
    snap ??= {
      state,
      isOpen,
      sessions,
      run: current,
      query,
      scope,
      filters,
      results: handed.list,
      top: handed.top,
      opened,
      total,
      progress: !listed ? 0 : total === 0 ? 1 : opened / total,
      unsearched: [...unsearchedBy.values()].reduce((sum, set) => sum + set.size, 0),
    };
    return snap;
  }

  // the run

  function start(text: string, to: Scope, by: Filters = NO_FILTERS): void {
    if (disposed) return;
    const trimmed = text.trim();
    if (trimmed === "") {
      close();
      return;
    }
    endRun();
    stopTimer?.();
    stopTimer = undefined;
    const run = nextRun++;
    current = run;
    if (!isOpen) sessions++;
    active = run;
    isOpen = true;
    query = trimmed;
    needle = fold(trimmed);
    scope = to;
    filters = by;
    results = [];
    handed = undefined;
    opened = 0;
    total = 0;
    unsearchedBy.clear();
    deleted.clear();
    state = "listing";
    changed();
    void list(run);
  }

  function close(): void {
    if (!isOpen) return;
    endRun();
    isOpen = false;
    query = "";
    needle = "";
    results = [];
    handed = undefined;
    opened = 0;
    total = 0;
    unsearchedBy.clear();
    state = "idle";
    if (cache.size > 0) stopTimer = clock.after(LIFETIME, clearCache);
    changed();
  }

  /** The history changed under the search, or the link was replaced (design 4.3): the run stops and the cache and the results are emptied. The query, scope and filters stay, so that the list can offer to search again. */
  function invalidate(): void {
    endRun();
    results = [];
    handed = undefined;
    opened = 0;
    total = 0;
    unsearchedBy.clear();
    clearCache();
    state = isOpen ? "stopped" : "idle";
    changed();
  }

  function endRun(): void {
    if (linked !== undefined) void host.searchStop({ run: linked }).catch(() => undefined);
    active = undefined;
    linked = undefined;
    listed = false;
    pending = [];
    retries = [];
    inFlight.clear();
  }

  async function list(run: number): Promise<void> {
    const seen = loads;
    const outcome: Results["search:candidates"] = await host
      .searchCandidates({
        scope,
        from: [...filters.from],
        ...(filters.since !== undefined && { since: filters.since }),
      })
      .catch(() => FAILED);
    if (active !== run) return;
    if (outcome.is === "candidates") return begin(outcome.list);
    // No link yet (the connection is starting) or one not ready: the run waits for its `loaded`.
    if (outcome.is === "ended" || outcome.why === "not-ready") {
      if (loads !== seen) return list(run);
      state = "waiting";
    } else if (outcome.why === "bad-input")
      return begin([]); // a channel or thread the link no longer holds: nothing to search
    else state = "stopped";
    changed();
  }

  /** The candidates are listed: the ones the cache holds are matched at once, the others wait for their batch. */
  function begin(listing: Candidate[]): void {
    const candidates = listing.filter((c) => !deleted.has(c.channel));
    listed = true;
    total = candidates.length;
    const missing: Candidate[] = [];
    for (const c of candidates) {
      channels.add(c.channel);
      const entry = cache.get(c.position);
      if (entry && entry.key === c.sender + c.name) {
        opened++;
        consider(c.position, entry);
      } else missing.push(c);
    }
    pending = missing;
    state = "running";
    pump();
    changed();
  }

  /** Sends the next batch when none is out: a refused group first, then the newest 256 left. */
  function pump(): void {
    if (state !== "running" || active === undefined) return;
    const retry = retries.length > 0;
    let batch: Candidate[];
    if (retry) batch = retries.shift() as Candidate[];
    else if (pending.length > 0) batch = pending.splice(0, BATCH);
    else {
      state = "done";
      return;
    }
    inFlight.clear();
    for (const c of batch) if (!inFlight.has(c.position)) inFlight.set(c.position, c);
    linked = active;
    void send(batch, retry, active);
  }

  async function send(sent: Candidate[], retry: boolean, run: number): Promise<void> {
    const seen = loads;
    const outcome: Results["search:open"] = await host
      .searchOpen({ run, positions: sent.map((c) => c.position) })
      .catch(() => FAILED);
    if (active !== run) return;
    // A channel deleted while the batch was out has left the run: what the answer regroups, requeues or counts holds none of it.
    const batch = sent.filter((c) => !deleted.has(c.channel));
    if (outcome.is === "asked") return;
    if (outcome.is === "ended") return invalidate(); // the link is gone under the run: emptied as on any change of the history
    if (outcome.is === "refused" && outcome.why === "not-ready") {
      // The link is not loaded (a new incarnation: its `stopped` is on its way): the batch waits for the next `loaded`.
      requeue(batch, retry);
      if (loads === seen) state = "waiting";
      else pump();
    } else if (outcome.is === "refused" && outcome.why === "busy") {
      // The link still holds the run's last batch: its `found` with `done` sends this one again, and nothing else does.
      requeue(batch, retry);
    } else if (outcome.is === "refused" && outcome.why === "bad-input" && !retry) {
      // A channel of the batch was deleted since the candidates were listed: the link refuses the whole batch. Each channel's share goes once, alone; the share of a channel
      // deleted and not yet told is refused again and counted. A deletion told meanwhile has already dropped that channel's candidates.
      inFlight.clear();
      const groups = new Map<Hex, Candidate[]>();
      for (const c of batch) groups.set(c.channel, [...(groups.get(c.channel) ?? []), c]);
      retries = [...groups.values()].sort((a, b) => (b[0]?.position ?? 0) - (a[0]?.position ?? 0));
      pump();
    } else {
      inFlight.clear();
      unsearch(batch);
      pump();
    }
    changed();
  }

  function requeue(batch: Candidate[], retry: boolean): void {
    inFlight.clear();
    if (batch.length === 0) return; // every channel of it was deleted meanwhile
    if (retry) retries.unshift(batch);
    else pending = [...batch, ...pending];
  }

  /** Counts the candidates of a batch the run will not open as handled, and as messages that could not be searched. */
  function unsearch(batch: Candidate[]): void {
    for (const c of batch) {
      const set = unsearchedBy.get(c.channel) ?? new Set<number>();
      unsearchedBy.set(c.channel, set.add(c.position));
    }
    opened += batch.length;
  }

  // what the reading tells

  /** A `found` value: ignored unless it is of the run that goes (a stopped run's, or an older one's, may still arrive). */
  function takeFound(value: Found): void {
    if (value.run !== active) return;
    if ("stopped" in value) invalidate();
    else if ("done" in value) {
      // What the link left unheard after a refusal could not be searched; what it dropped on its checks (a bad signature, a covered message) is only passed.
      if (value.unsearched !== undefined) unsearch([...inFlight.values()]);
      else opened += inFlight.size;
      inFlight.clear();
      pump();
      changed();
    } else {
      // A position not in the batch is one told twice (a batch asked again after a reconnection): it adds nothing.
      // The readers are told when the batch's last position is, not for each message: a reader of the snapshot would copy the list for each one.
      const c = inFlight.get(value.position);
      if (!c) return;
      inFlight.delete(value.position);
      if ("unread" in value) unsearch([c]);
      else {
        opened++;
        const entry = entryFrom(c, value.text);
        cache.set(value.position, entry);
        consider(value.position, entry);
      }
      if (inFlight.size === 0) changed();
    }
  }

  /** A batch of views: what the table of design 4.3 does with each, and the texts of the messages the screens are delivered while the cache lives. */
  function takeViews(views: readonly unknown[]): void {
    let touched = false;
    for (const view of views) {
      if (!isRecord(view)) continue;
      if (view.do === "message") intake(view);
      else if (view.do === "deletion") touched = remove(view) || touched;
      else if (view.do === "refused" || view.do === "put-back" || view.do === "fault") invalidate();
      else if (view.do === "incarnation" && view.changed === true) invalidate(); // tells its readers on its own
    }
    if (touched) changed();
  }

  /** A message the screens were delivered, of a channel a run listed, joins the cache: the next run finds it without asking the link. */
  function intake(view: unknown): void {
    if (!isOpen && stopTimer === undefined) return;
    const m = readMessage(view);
    if (!m || ![1, 2, 4, 5, 9].includes(m.kind) || m.body.is === "unreadable") return;
    if (channels.has(m.channel)) cache.set(m.position, entryOf(m));
  }

  /** Takes a deletion's messages out; whether it changed what a reader sees (the results, the total, the unsearched). */
  function remove(view: Record<string, unknown>): boolean {
    const channel = readBytesId(view.channel, 32);
    if (channel === undefined) return false;
    const shown = results.length;
    if (view.scope === "channel") {
      for (const [position, entry] of cache) if (entry.channel === channel) cache.delete(position);
      results = results.filter((r) => r.channel !== channel);
      handed = undefined;
      deleted.add(channel);
      channels.delete(channel);
      const held = () =>
        pending.length + retries.reduce((sum, group) => sum + group.length, 0) + inFlight.size;
      const before = held();
      pending = pending.filter((c) => c.channel !== channel);
      retries = retries.map((g) => g.filter((c) => c.channel !== channel)).filter((g) => g.length);
      for (const [position, c] of inFlight) if (c.channel === channel) inFlight.delete(position);
      total -= before - held();
      return unsearchedBy.delete(channel) || before !== held() || results.length !== shown;
    }
    const covered = Array.isArray(view.covered) ? view.covered : [];
    const gone = new Set(covered.flatMap((r) => readRef(r) ?? []).map(refKey));
    for (const [position, entry] of cache) if (gone.has(entry.key)) cache.delete(position);
    results = results.filter((r) => !gone.has(r.key));
    handed = undefined;
    return results.length !== shown;
  }

  /** The link answered `not-ready` and tells it is loaded: the run goes on where it stood. */
  function takeLoaded(): void {
    loads++;
    if (state !== "waiting" || active === undefined) return;
    if (listed) {
      state = "running";
      pump();
    } else {
      state = "listing";
      void list(active);
    }
    changed();
  }

  // the cache

  function clearCache(): void {
    cache.clear();
    channels.clear();
    stopTimer?.();
    stopTimer = undefined;
  }

  // match

  function consider(position: number, entry: Entry): void {
    if (entry.text === undefined || entry.folded === undefined || !matches(entry.folded, needle))
      return;
    // Newest first: a batch is told in ascending order, the batches go down.
    let low = 0;
    let high = results.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((results[mid]?.position ?? 0) > position) low = mid + 1;
      else high = mid;
    }
    if (results[low]?.position === position) return;
    handed = undefined;
    results.splice(low, 0, {
      position,
      key: entry.key,
      sender: entry.sender,
      name: entry.name,
      channel: entry.channel,
      ...(entry.thread !== undefined && { thread: entry.thread }),
      kind: entry.kind,
      time: entry.time,
      snippet: snippetAround(entry.text, query),
    });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    off();
    page?.removeEventListener("pagehide", dispose);
    endRun();
    clearCache();
    isOpen = false;
    state = "idle";
    results = [];
    handed = undefined;
    listeners.clear();
    snap = undefined;
  }

  // `dropped` is the reading letting go of what it holds: the search keeps its own copies and touches nothing (design 4.1).
  const off = options.reading.onValue((event) => {
    if (event.is === "found") takeFound(event.value);
    else if (event.is === "delivered") takeViews(event.views);
    else if (event.is === "loaded") takeLoaded();
    else if (event.is === "reset") invalidate();
  });
  page?.addEventListener("pagehide", dispose);

  return {
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start,
    close,
    dispose,
    cachedPositions: () => [...cache.keys()],
  };
}
