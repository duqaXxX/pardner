/**
 * The message search on the main window's page (design 4.1 to 4.3): a run asks the link for the candidates of a scope and opens them in batches of 256, one at a time,
 * matches each opened text with the query, and keeps the texts in a cache that goes 10 minutes after the search is closed and when the history changes under it. No DOM here;
 * the top bar and the results read `snapshot()`. Created once by the main window and never replaced, so that a run number never repeats.
 * A thread's title counts only under the thread's verdict, which three verified sources give: a found root's signed `to`, a root the screens were delivered and the reading's
 * thread when it holds its root; never a stub's `to` (search by title design 2026-12-22, stub headers design R5).
 */
import { beginsThread, rootRow, searched } from "../../../../src/protocol/items.ts";
import type { RowName } from "../../../../src/protocol/table.ts";
import type { ArgOf, Candidate, Found, HostApi, Results } from "../../../host-interface.ts";
import { fold, matches, snippetAround } from "../../shared/match.ts";
import { endsReading } from "../../shared/reading/history.ts";
import { type Hex, isRecord, readBytesId, readRef, refKey } from "../../shared/reading/ids.ts";
import { readMessage } from "../../shared/reading/message.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { listenerSet } from "../../shared/store.ts";
import { type Clock, realClock } from "./clock.ts";
import { type Entry, entryFrom, entryOf } from "./entry.ts";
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
  readonly row: RowName;
  readonly time: number;
  /** The words around the first match, cut to a line. */
  readonly snippet: string;
  /** The message is the session's title of its thread, which no row draws: the result opens the thread from its start. */
  readonly title?: true;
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
  /** The channels of the scope the link could not read, so that none of their messages was listed: told with the list, 0 until it is known. */
  readonly unreadable: number;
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
  /** `snapshot` says the bot of a thread whose root the reading holds: one source of the verdict on who names a thread (the others are the link's roots). */
  reading: Pick<ReadingStore, "onValue" | "snapshot">;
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

/** A thread's root the run owes a position to: where it is, and the thread it opens by channel and key. */
interface Root {
  readonly position: number;
  readonly channel: Hex;
  readonly thread: string;
}

/**
 * Who names a thread, decided once per run: `bot` (the `to` of its verified root), `none` (no root, a root with no `to`, a root the link dropped) or `refused`
 * (the relay refused the batch that asked its root, so its titles could not be searched).
 */
type Verdict = { readonly is: "bot"; readonly bot: Hex } | { readonly is: "none" | "refused" };

/** What one `search:open` asks: candidates of the run, and the roots of threads they or a cached title owe, which are no candidates. */
interface Batch {
  cands: Candidate[];
  extras: Root[];
}

/** A thread, by its channel then its root's key. */
const threadKey = (channel: Hex, thread: string): string => channel + thread;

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
  /** The position of the newest title message of each thread the run has seen: an older one is no longer the thread's title. */
  const titles = new Map<string, number>();
  /** The verdict on each thread of this run, set once (design 2.2). */
  const verdicts = new Map<string, Verdict>();
  /** The verified bot of each thread, with the cache's life: a root's `to` is signed and never changes, and the cache is emptied on every change of history. */
  const bots = new Map<string, Hex>();
  /** The title entries that wait for their thread's verdict, by thread: held, told to no one, until the root's found or the end of the batch that asked it. */
  const waiting = new Map<string, { position: number; entry: Entry }[]>();
  /** The roots the run owes and no batch carries yet: those of cached titles, and the ones a requeue gave back. */
  let owed = new Map<string, Root>();
  /** The planning mark of a root in the batch out, by thread: no verdict, and cleared by `requeue`. */
  const rootOut = new Map<string, Root>();
  /** The extra positions of the batch out (roots no candidate stands for), by position: no `total`, no `opened`, no progress. */
  const roots = new Map<number, Root>();
  const unsearchedBy = new Map<Hex, Set<number>>();
  let unreadable = 0;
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
  let retries: Batch[] = [];
  const inFlight = new Map<number, Candidate>();
  let stopTimer: (() => void) | undefined;
  let disposed = false;
  let snap: SearchSnapshot | undefined;
  const { subscribe, tell, clear } = listenerSet();

  const changed = (): void => {
    snap = undefined;
    tell();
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
      unreadable,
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
    titles.clear();
    unsearchedBy.clear();
    unreadable = 0;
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
    unreadable = 0;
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
    titles.clear();
    unsearchedBy.clear();
    unreadable = 0;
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
    roots.clear();
    owed = new Map();
    rootOut.clear();
    verdicts.clear();
    waiting.clear();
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
    if (outcome.is === "candidates") {
      unreadable = outcome.unreadable ?? 0;
      return begin(outcome.list);
    }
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
        consider(c.position, entry, c.root);
      } else missing.push(c);
    }
    pending = missing;
    state = "running";
    pump();
    changed();
  }

  /** Sends the next batch when none is out: a refused group first, then the owed roots and the newest candidates that fit in 256 positions. */
  function pump(): void {
    if (state !== "running" || active === undefined) return;
    const retry = retries.length > 0;
    let batch: Batch;
    if (retry) {
      batch = retries.shift() as Batch;
      for (const root of rootsOf(batch)) rootOut.set(threadKey(root.channel, root.thread), root);
    } else if (pending.length > 0 || owed.size > 0) batch = plan();
    else {
      state = "done";
      return;
    }
    inFlight.clear();
    roots.clear();
    for (const c of batch.cands) if (!inFlight.has(c.position)) inFlight.set(c.position, c);
    for (const root of batch.extras) roots.set(root.position, root);
    linked = active;
    void send(batch, retry, active);
  }

  /** The roots a batch asks, whether as candidates (a prompt with no thread names its own key) or as extras, that no verdict decided yet. */
  function rootsOf(batch: Batch): Root[] {
    const own = batch.cands
      .filter((c) => rootRow(c.row, c.thread))
      .map((c): Root => ({ position: c.position, channel: c.channel, thread: c.sender + c.name }));
    return [...own, ...batch.extras].filter((r) => !verdicts.has(threadKey(r.channel, r.thread)));
  }

  /**
   * The next batch (design 2.3): the roots owed first, then the candidates newest first, each with the root it owes, up to 256 positions. A root that is a candidate
   * of the run goes in as that candidate, so that it is opened once; any other is an extra position.
   */
  function plan(): Batch {
    const cands: Candidate[] = [];
    const extras: Root[] = [];
    const taken = new Set<number>();
    const byPosition = new Map(pending.map((c) => [c.position, c]));
    const put = (root: Root): void => {
      const key = threadKey(root.channel, root.thread);
      owed.delete(key);
      rootOut.set(key, root);
      if (taken.has(root.position)) return;
      taken.add(root.position);
      const candidate = byPosition.get(root.position);
      if (candidate) cands.push(candidate);
      else extras.push(root);
    };
    for (const root of [...owed.values()]) {
      if (taken.size >= BATCH) break;
      put(root);
    }
    for (const c of pending) {
      if (taken.has(c.position)) continue;
      const need = rootOwedBy(c);
      if (taken.size + 1 + (need && !taken.has(need.position) ? 1 : 0) > BATCH) break;
      cands.push(c);
      taken.add(c.position);
      if (need) put(need);
    }
    pending = pending.filter((c) => !taken.has(c.position));
    return { cands, extras };
  }

  /** The root a title candidate owes: none when its thread has a verdict or its root is owed or out already, or the link named none. */
  function rootOwedBy(c: Candidate): Root | undefined {
    if (c.row !== "title" || !c.thread || c.root === undefined) return undefined;
    const thread = refKey(c.thread);
    const key = threadKey(c.channel, thread);
    if (verdictOf(c.channel, thread) || rootOut.has(key) || owed.has(key)) return undefined;
    return { position: c.root, channel: c.channel, thread };
  }

  async function send(sent: Batch, retry: boolean, run: number): Promise<void> {
    const seen = loads;
    const outcome: Results["search:open"] = await host
      .searchOpen({
        run,
        positions: [...sent.cands.map((c) => c.position), ...sent.extras.map((r) => r.position)],
      })
      .catch(() => FAILED);
    if (active !== run) return;
    // A channel deleted while the batch was out has left the run: what the answer regroups, requeues or counts holds none of it.
    const batch: Batch = {
      cands: sent.cands.filter((c) => !deleted.has(c.channel)),
      extras: sent.extras.filter((r) => !deleted.has(r.channel)),
    };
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
      // A channel of the batch was deleted since the candidates were listed: the link refuses the whole batch. Each channel's share goes once, alone, with its extras;
      // the share of a channel deleted and not yet told is refused again and counted. A deletion told meanwhile has already dropped that channel's candidates.
      inFlight.clear();
      roots.clear();
      rootOut.clear();
      const groups = new Map<Hex, Batch>();
      const group = (channel: Hex): Batch => {
        const held = groups.get(channel) ?? { cands: [], extras: [] };
        groups.set(channel, held);
        return held;
      };
      for (const c of batch.cands) group(c.channel).cands.push(c);
      for (const root of batch.extras) group(root.channel).extras.push(root);
      const top = (g: Batch) => g.cands[0]?.position ?? g.extras[0]?.position ?? 0;
      retries = [...groups.values()].sort((a, b) => top(b) - top(a));
      pump();
    } else {
      inFlight.clear();
      roots.clear();
      unsearch(batch.cands);
      closeBatch(true);
      pump();
    }
    changed();
  }

  /** The batch goes back whole: its candidates first, and the roots it carried owed again (a retry group keeps its own extras and marks them when it goes). */
  function requeue(batch: Batch, retry: boolean): void {
    inFlight.clear();
    roots.clear();
    if (!retry) owed = new Map([...rootOut, ...owed]);
    rootOut.clear();
    if (batch.cands.length === 0 && batch.extras.length === 0) return; // every channel of it was deleted meanwhile
    if (retry) retries.unshift(batch);
    else pending = [...batch.cands, ...pending];
  }

  /** Counts the candidates of a batch the run will not open as handled, and as messages that could not be searched. */
  function unsearch(batch: Candidate[]): void {
    for (const c of batch) markUnsearched(c.channel, c.position);
    opened += batch.length;
  }

  function markUnsearched(channel: Hex, position: number): void {
    const set = unsearchedBy.get(channel) ?? new Set<number>();
    unsearchedBy.set(channel, set.add(position));
  }

  // what the reading tells

  /** A `found` value: ignored unless it is of the run that goes (a stopped run's, or an older one's, may still arrive). */
  function takeFound(value: Found): void {
    if (value.run !== active) return;
    if ("stopped" in value) invalidate();
    else if ("done" in value) {
      // What the link left unheard after a refusal could not be searched; what it dropped on its checks (a bad signature, a covered message) is only passed.
      const refused = value.unsearched !== undefined;
      if (refused) unsearch([...inFlight.values()]);
      else opened += inFlight.size;
      inFlight.clear();
      roots.clear();
      closeBatch(refused);
      pump();
      changed();
    } else {
      // A position not in the batch is one told twice (a batch asked again after a reconnection): it adds nothing.
      // The readers are told when the batch's last position is, not for each message: a reader of the snapshot would copy the list for each one.
      const bot = readBytesId(value.bot, 32);
      const extra = roots.get(value.position);
      if (extra) {
        roots.delete(value.position);
        if (bot) learn(extra, bot);
        else decide(extra.channel, extra.thread, { is: "none" });
      } else {
        const c = inFlight.get(value.position);
        if (!c) return;
        inFlight.delete(value.position);
        if (bot && rootRow(c.row, c.thread))
          learn({ position: c.position, channel: c.channel, thread: c.sender + c.name }, bot);
        if ("unread" in value) unsearch([c]);
        else {
          opened++;
          const entry = entryFrom(c, value.text);
          cache.set(value.position, entry);
          consider(value.position, entry, c.root);
        }
      }
      if (inFlight.size === 0 && roots.size === 0) changed();
    }
  }

  /** The batch ends: a thread whose root was in it and has no verdict reads `bots` once more (a root delivered meanwhile), else is refused when the batch was, else has none. */
  function closeBatch(refused: boolean): void {
    for (const root of [...rootOut.values()]) {
      const bot = bots.get(threadKey(root.channel, root.thread));
      decide(
        root.channel,
        root.thread,
        bot !== undefined ? { is: "bot", bot } : { is: refused ? "refused" : "none" },
      );
    }
    rootOut.clear();
  }

  // a thread's verdict

  /** A root's found carried its signed `to`: the thread's bot, kept with the cache. */
  function learn(root: Root, bot: Hex): void {
    bots.set(threadKey(root.channel, root.thread), bot);
    decide(root.channel, root.thread, { is: "bot", bot });
  }

  /**
   * The verdict of a thread of this run, from the run's own, then `bots`, then the reading's thread when it holds its root; undefined while none says.
   * Not a pure query: a verdict found in `bots` or in the reading is settled for the run on the spot, which judges the titles that waited for it and may change the results.
   */
  function verdictOf(channel: Hex, thread: string): Verdict | undefined {
    const key = threadKey(channel, thread);
    let verdict = verdicts.get(key);
    if (verdict) return verdict;
    const bot = bots.get(key);
    if (bot !== undefined) verdict = { is: "bot", bot };
    else {
      const held = options.reading.snapshot().reading.channels.get(channel)?.threads.get(thread);
      if (held?.root)
        verdict = held.bot !== undefined ? { is: "bot", bot: held.bot } : { is: "none" };
    }
    return verdict && settle(key, verdict);
  }

  /** Sets a thread's verdict, once per run, and judges the titles that waited for it. Returns the verdict of the run, the first set. */
  function settle(key: string, verdict: Verdict): Verdict {
    const set = verdicts.get(key) ?? verdict;
    verdicts.set(key, set);
    const titled = waiting.get(key) ?? [];
    waiting.delete(key);
    for (const { position, entry } of titled) judge(position, entry, set);
    return set;
  }

  /** A root's found or the end of its batch decides the thread: the root is no longer out. */
  function decide(channel: Hex, thread: string, verdict: Verdict): void {
    const key = threadKey(channel, thread);
    rootOut.delete(key);
    settle(key, verdict);
  }

  /** A batch of views: what the table of design 4.3 does with each, and the texts of the messages the screens are delivered while the cache lives. */
  function takeViews(views: readonly unknown[]): void {
    let touched = false;
    for (const view of views) {
      if (!isRecord(view)) continue;
      if (view.do === "message") intake(view);
      else if (view.do === "deletion") touched = remove(view) || touched;
      // A channel back after a refused deletion is listed again by the next run alone.
      else if (view.do === "channel-back" || endsReading(view)) invalidate();
      else if (view.do === "incarnation" && view.changed === true) invalidate(); // tells its readers on its own
    }
    if (touched) changed();
  }

  /** A message the screens were delivered, of a channel a run listed, joins the cache: the next run finds it without asking the link. */
  function intake(view: unknown): void {
    if (!isOpen && stopTimer === undefined) return;
    const m = readMessage(view);
    // A root the screens were delivered names its thread's bot, signed and checked: the verdict's second source.
    if (m && beginsThread(m) && m.to !== undefined) bots.set(threadKey(m.channel, m.key), m.to);
    if (!m?.row || !searched(m.row) || m.body.is === "unreadable") return;
    const content = isRecord(view) && typeof view.text === "string" ? view.text : undefined;
    const entry = channels.has(m.channel) ? entryOf(m, content) : undefined;
    if (entry) cache.set(m.position, entry);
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
      // The channel's threads leave with it: their verdicts, bots, waiting titles and roots owed or out, which `held()` never counted.
      for (const map of [verdicts, bots, waiting, owed, rootOut])
        for (const key of [...map.keys()]) if (key.startsWith(channel)) map.delete(key);
      for (const [position, root] of roots) if (root.channel === channel) roots.delete(position);
      const held = () =>
        pending.length +
        retries.reduce((sum, group) => sum + group.cands.length, 0) +
        inFlight.size;
      const before = held();
      pending = pending.filter((c) => c.channel !== channel);
      retries = retries
        .map((g) => ({
          cands: g.cands.filter((c) => c.channel !== channel),
          extras: g.extras.filter((r) => r.channel !== channel),
        }))
        .filter((g) => g.cands.length > 0 || g.extras.length > 0);
      for (const [position, c] of inFlight) if (c.channel === channel) inFlight.delete(position);
      total -= before - held();
      return unsearchedBy.delete(channel) || before !== held() || results.length !== shown;
    }
    const covered = Array.isArray(view.covered) ? view.covered : [];
    const gone = new Set(covered.flatMap((r) => readRef(r) ?? []).map(refKey));
    for (const [position, entry] of cache) if (gone.has(entry.key)) cache.delete(position);
    // A title covered while it waits for its root is never counted, and a covered root no longer names its thread.
    for (const [key, titled] of [...waiting]) {
      const kept = titled.filter((t) => !gone.has(t.entry.key));
      if (kept.length > 0) waiting.set(key, kept);
      else waiting.delete(key);
    }
    for (const key of [...bots.keys()])
      if (key.startsWith(channel) && gone.has(key.slice(channel.length))) bots.delete(key);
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
    bots.clear();
    channels.clear();
    stopTimer?.();
    stopTimer = undefined;
  }

  // match

  /** Notes `position` as a title of `thread`; false when a newer title is known. A result of an older one, told before, goes: only the newest is the thread's name. */
  function newestTitle(position: number, thread: string): boolean {
    const known = titles.get(thread);
    if (known !== undefined && known > position) return false;
    titles.set(thread, position);
    if (known !== undefined && known !== position) {
      const at = results.findIndex((r) => r.position === known);
      if (at >= 0) {
        results.splice(at, 1);
        handed = undefined;
      }
    }
    return true;
  }

  /**
   * A cached or opened entry. A title message names its thread only from the thread's bot, which only a verdict says (design 2.2): a thread with none yet holds the title
   * back, told to no one, while its root is opened beside it (`root` is the position the link named for it), and a title candidate with no root takes its verdict at once.
   */
  function consider(position: number, entry: Entry, root?: number): void {
    if (!entry.title || entry.thread === undefined) {
      show(position, entry);
      return;
    }
    const verdict = verdictOf(entry.channel, entry.thread);
    const key = threadKey(entry.channel, entry.thread);
    if (verdict) judge(position, entry, verdict);
    else if (root === undefined) judge(position, entry, settle(key, { is: "none" }));
    else {
      waiting.set(key, [...(waiting.get(key) ?? []), { position, entry }]);
      if (!rootOut.has(key) && !owed.has(key))
        owed.set(key, { position: root, channel: entry.channel, thread: entry.thread });
    }
  }

  /** A title entry under its thread's verdict: counted when the sender is the bot and no newer title is known; a refused thread's matching title is counted as unsearched. */
  function judge(position: number, entry: Entry, verdict: Verdict): void {
    if (verdict.is === "refused") {
      if (matched(entry)) markUnsearched(entry.channel, position);
    } else if (
      verdict.is === "bot" &&
      verdict.bot === entry.sender &&
      newestTitle(position, entry.thread as string)
    )
      show(position, entry);
  }

  const matched = (entry: Entry): boolean =>
    entry.text !== undefined && entry.folded !== undefined && matches(entry.folded, needle);

  function show(position: number, entry: Entry): void {
    if (!matched(entry) || entry.text === undefined) return;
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
      row: entry.row,
      time: entry.time,
      snippet: snippetAround(entry.text, query),
      ...(entry.title && { title: true as const }),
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
    clear();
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
    subscribe,
    start,
    close,
    dispose,
    cachedPositions: () => [...cache.keys()],
  };
}
