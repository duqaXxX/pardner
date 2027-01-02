/**
 * The message search on the main window's page (local copy design 8): a run asks the link for its batches one at a time, those of the device's
 * copy first, and, once the full list is asked, those of the older threads; the link matches, and the run holds what it found. No DOM here; the
 * top bar and the results read `snapshot()`. Created once by the main window and never replaced, so that a run number never repeats.
 */
import type { ArgOf, Found, HostApi, Results, SearchHit } from "../../../host-interface.ts";
import { endsReading } from "../../shared/reading/history.ts";
import { type Hex, isRecord, readBytesId, readRef, refKey } from "../../shared/reading/ids.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { listenerSet } from "../../shared/store.ts";
import { EVERYWHERE } from "./scope.ts";

/** Where a search looks, as the link's `search:open` takes it. */
export type Scope = ArgOf<"search:open">["scope"];

/** What a run keeps: messages of these sender devices (none named, anyone), and no older than `since` (milliseconds). */
export interface Filters {
  readonly from: readonly Hex[];
  readonly since?: number;
}

/**
 * Where a search stands. `waiting`: the link is not ready or is not there yet, and the run goes on at the next `loaded`. `done`: nothing is left to
 * look in, or older threads alone, which `goOn` looks in. `stopped`: the history changed under the run: the list is empty and reads that the
 * search stopped.
 */
export type SearchState = "idle" | "waiting" | "running" | "done" | "stopped";

/** A message that matched, with what a row draws of it. */
export type SearchResult = Readonly<SearchHit>;

export interface SearchSnapshot {
  readonly state: SearchState;
  /** Whether the search is open: from `start` until `close`. */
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
  /** The share of the scope's messages searched: 0 until the first batch ends, and whole for a scope with none. */
  readonly progress: number;
  /** The messages the run could not search: no key for their epoch, a body that does not open, or a thread the relay refused. */
  readonly unsearched: number;
  /** The channels of the scope the link could not read. */
  readonly unreadable: number;
}

export interface SearchStore {
  snapshot(): SearchSnapshot;
  /** Tells at each change of state and at the end of a batch. */
  subscribe(listener: () => void): () => void;
  /** Starts a run of `query` in `scope`, ending the one that goes: it looks in the device's copy alone until `goOn`. An empty query closes the search. */
  start(query: string, scope: Scope, filters?: Filters): void;
  /** The run looks in the older threads too, after the copy. */
  goOn(): void;
  /** Closes the search (the field emptied, the close button, Escape): the run stops, and the list goes. */
  close(): void;
  /** The window goes (the page is hidden or closed): the search closes, and nothing is heard after. */
  dispose(): void;
}

/** The members of `window.host` the search uses. */
export type SearchHost = Pick<HostApi, "searchOpen" | "searchStop">;

export interface SearchOptions {
  host: SearchHost;
  reading: Pick<ReadingStore, "onValue">;
  /** The page's clock: the first run number (C22). */
  now?: () => number;
  /** What tells that the page goes (`pagehide`): the main window's page passes `window`. */
  page?: Pick<EventTarget, "addEventListener" | "removeEventListener">;
}

/** The results of the limited dropdown. */
const TOP = 5;
const NO_FILTERS: Filters = { from: [] };
/** What a failed call counts as: a refusal for a reason no word names. */
const FAILED = { is: "refused", why: "failed" } as const;
/** What a run holds before its first batch. */
const NOTHING = { results: [], top: [], progress: 0, unsearched: 0, unreadable: 0 } as const;

export function createSearch(options: SearchOptions): SearchStore {
  const { host, page } = options;
  // The link's state outlives a page: a page starts at the clock and adds one, so that it never takes the run of an earlier page for its own (C22).
  let nextRun = (options.now ?? Date.now)();
  let snap: SearchSnapshot = {
    state: "idle",
    isOpen: false,
    sessions: 0,
    run: 0,
    query: "",
    scope: EVERYWHERE,
    filters: NO_FILTERS,
    ...NOTHING,
  };
  /** The run goes on to the older threads. */
  let older = false;
  /** Where the run's next batch is, as its last one said. */
  let left: Found["left"];
  /** The `loaded` events seen: one that comes while a call is out and is answered `not-ready` is not lost. */
  let loads = 0;
  let disposed = false;
  const { subscribe, tell, clear } = listenerSet();

  function set(over: Partial<SearchSnapshot>): void {
    snap = { ...snap, ...over, ...(over.results && { top: over.results.slice(0, TOP) }) };
    tell();
  }

  function start(text: string, scope: Scope, filters: Filters = NO_FILTERS): void {
    if (disposed) return;
    const query = text.trim();
    if (query === "") {
      close();
      return;
    }
    // The link ends the run before as it takes this one, and keeps the older texts it fetched.
    const run = nextRun++;
    older = false;
    left = undefined;
    const sessions = snap.sessions + (snap.isOpen ? 0 : 1);
    set({ ...NOTHING, state: "running", isOpen: true, sessions, run, query, scope, filters });
    void next(run);
  }

  function goOn(): void {
    if (!snap.isOpen || older) return;
    older = true;
    if (snap.state !== "done" || left === undefined) return;
    set({ state: "running" });
    void next(snap.run);
  }

  function stop(): void {
    if (snap.isOpen) void host.searchStop({ run: snap.run }).catch(() => undefined);
  }

  function close(): void {
    if (!snap.isOpen) return;
    stop();
    set({ ...NOTHING, state: "idle", isOpen: false, query: "" });
  }

  /** The history changed under the search, or the link was replaced (design 4.3): the run stops and the results go. The query, scope and filters stay, so that the list can offer to search again. */
  function invalidate(): void {
    if (!snap.isOpen) return;
    stop();
    set({ ...NOTHING, state: "stopped" });
  }

  const goes = (run: number): boolean => snap.run === run && snap.state === "running";

  /** Asks the next batch of `run`. */
  async function next(run: number): Promise<void> {
    const seen = loads;
    const { scope, query, filters } = snap;
    const outcome: Results["search:open"] = await host
      .searchOpen({
        run,
        query,
        scope,
        from: [...filters.from],
        ...(filters.since !== undefined && { since: filters.since }),
        older,
      })
      .catch(() => FAILED);
    if (!goes(run) || outcome.is === "asked") return;
    // The link went under a run that had begun: emptied as on any change of the history.
    if (outcome.is === "ended" && left !== undefined) invalidate();
    // No link yet (the connection is starting) or one not ready: the run waits for its `loaded`.
    else if (outcome.is === "ended" || outcome.why === "not-ready") {
      if (loads === seen) set({ state: "waiting" });
      else await next(run);
    } else if (outcome.why === "bad-input")
      set({ state: "done", progress: 1 }); // a channel or a thread the link no longer holds: nothing to search
    else if (outcome.why !== "busy") invalidate(); // of a busy link the batch it has is told
  }

  /** A batch ended: ignored unless it is of the run that goes (an older one's may still arrive). */
  function takeFound(found: Found): void {
    if (!goes(found.run)) return;
    left = found.left;
    const more = left === "copy" || (left === "older" && older);
    const { searched, total, unsearched, unreadable, hits } = found;
    const results = hits.length
      ? [...snap.results, ...hits].sort((a, b) => b.position - a.position)
      : snap.results;
    const progress = total === 0 ? 1 : searched / total;
    set({ state: more ? "running" : "done", results, progress, unsearched, unreadable });
    if (more && goes(found.run)) void next(found.run);
  }

  function takeViews(views: readonly unknown[]): void {
    for (const view of views) {
      if (!isRecord(view)) continue;
      if (view.do === "deletion") remove(view);
      // A channel back after a refused deletion is listed again by the next run alone.
      else if (view.do === "channel-back" || endsReading(view)) invalidate();
      else if (view.do === "incarnation" && view.changed === true) invalidate();
    }
  }

  /** Takes a deletion's messages out of the results. */
  function remove(view: Record<string, unknown>): void {
    const channel = readBytesId(view.channel, 32);
    const covered = Array.isArray(view.covered) ? view.covered : [];
    const gone = new Set(covered.flatMap((r) => readRef(r) ?? []).map(refKey));
    const results = snap.results.filter((r) =>
      view.scope === "channel" ? r.channel !== channel : !gone.has(r.key),
    );
    if (results.length !== snap.results.length) set({ results });
  }

  /** The link answered `not-ready` and tells it is loaded: the run goes on where it stood. */
  function takeLoaded(): void {
    loads++;
    if (snap.state !== "waiting") return;
    set({ state: "running" });
    void next(snap.run);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    off();
    page?.removeEventListener("pagehide", dispose);
    clear();
    close();
  }

  const off = options.reading.onValue((event) => {
    if (event.is === "found") takeFound(event.value);
    else if (event.is === "delivered") takeViews(event.views);
    else if (event.is === "loaded") takeLoaded();
    else if (event.is === "reset") invalidate();
  });
  page?.addEventListener("pagehide", dispose);

  return { snapshot: () => snap, subscribe, start, goOn, close, dispose };
}
