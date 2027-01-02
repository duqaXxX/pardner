/**
 * What the full list of the message search holds apart from the run (design 2.3 to 2.5, 3): whether the list is on screen, whether `← Results` stands in the channel header,
 * where the list was scrolled to, the opening of a result that the window carries out, and the From and Date filters of the list's chips. The run and its results are the
 * store's (`model.ts`). No DOM here.
 */
import type { Hex } from "../../shared/reading/ids.ts";
import { listenerSet } from "../../shared/store.ts";
import type { Filters, SearchResult, SearchStore } from "./model.ts";

/** A result the owner opened, from the list or the dropdown: the window shows its channel and brings its row into view (`shell/opening.ts`; one of a thread is the next unit's). */
export interface Opening {
  /** One per opening: the same result opened twice is two openings. */
  readonly serial: number;
  readonly result: SearchResult;
  /** The query of the run the result came from, which its row marks. */
  readonly query: string;
}

export interface ResultsSnapshot {
  /** The list replaces the channel's messages and composer in the centre column. */
  readonly isListed: boolean;
  /** The list replaces the thread panel's rows (the thread's own search). */
  readonly isListedInPanel: boolean;
  /** `← Results` stands at the left of the channel header. */
  readonly canReturn: boolean;
  /** The last opening asked and not yet taken. */
  readonly opening: Opening | undefined;
}

export interface ResultsStore {
  snapshot(): ResultsSnapshot;
  subscribe(listener: () => void): () => void;
  /** The position of the card at the top of the list when it was last drawn: the list comes back as it was. The view writes it as it leaves; no change is told. */
  listTop: number | undefined;
  /** Return, or a click on a scope row or the last row of the dropdown: the list of the run that goes, from its top; in the thread panel for the thread's own field. */
  showList(inPanel?: boolean): void;
  /** The centre column shows something else (a channel of the sidebar, the board): the list waits behind `← Results`. */
  leaveList(): void;
  /** The thread's search ended (its thread went, Files covers it): the panel's list goes, with no `← Results` to bring it back. */
  leavePanel(): void;
  /** `← Results`: the same run, filters, results and scroll. */
  back(): void;
  /** A result opened: the list is left, and the window gets its opening. */
  open(result: SearchResult): void;
  /** The window took the opening; one that was replaced meanwhile stays. */
  took(opening: Opening): void;
  /** Whether `opening` is the last one the owner asked: a click on another result while one still loads makes the first stop. */
  isLatest(opening: Opening): boolean;
  /** The same search with other filters: the run starts again from the top, and the list with it; the filters it already has start nothing. */
  apply(filters: Filters): void;
  /** The From chip's choice: these senders, none for anyone. */
  pickFrom(from: readonly Hex[]): void;
  /** The Date chip's choice, counted from `now`; the one the run already has starts nothing, whatever the time since it was picked. */
  pickDate(choice: DateChoice, now?: number): void;
}

/** The Date chip's choices (design 2.3). */
export type DateChoice = "any" | "week" | "month";
export const DATE_CHOICES: readonly DateChoice[] = ["any", "week", "month"];

const DAY = 86_400_000;

/** The earliest time the choice keeps, counted from `now`; none keeps everything. */
export const sinceOf = (choice: DateChoice, now: number): number | undefined =>
  choice === "any" ? undefined : now - (choice === "week" ? 7 : 30) * DAY;

/** The choice a run's filters were made by. A `since` is `now` less 7 or 30 days when picked and older by the time since: the nearer of the two says it. */
export function dateChoiceOf(filters: Filters, now: number): DateChoice {
  if (filters.since === undefined) return "any";
  return now - filters.since < 18.5 * DAY ? "week" : "month";
}

/** Whether two sets of senders are the same, whatever their order. */
export const sameSenders = (a: readonly Hex[], b: readonly Hex[]): boolean => {
  const held = new Set(a);
  return held.size === new Set(b).size && b.every((id) => held.has(id));
};

const sameFilters = (a: Filters, b: Filters): boolean =>
  a.since === b.since && sameSenders(a.from, b.from);

/** `refilter` starts the run again with other filters: the top bar's field's, which owns the list of the centre column and so the chips above it. */
export function createResults(
  search: SearchStore,
  refilter: (filters: Filters) => void,
): ResultsStore {
  /** The search (`sessions`) the list is on screen in, and the one whose list `← Results` brings back: a list belongs to the search that showed it. */
  let listedIn: number | undefined;
  let leftIn: number | undefined;
  /** The search whose list is the thread panel's: a flag of that search alone, so that the next one starts with the centre column's. */
  let panelIn: number | undefined;
  let opening: Opening | undefined;
  let serial = 0;
  let version = 0;
  let snap: { version: number; of: object; value: ResultsSnapshot } | undefined;
  const { subscribe, tell } = listenerSet();

  /** The full list on screen looks in the older threads too, whatever run is under it: the one that showed it, or one a filter or a refinement started (local copy design 8). */
  const reach = (): void => {
    const { isListed, isListedInPanel } = snapshot();
    if (isListed || isListedInPanel) search.goOn();
  };

  const changed = (): void => {
    version++;
    reach();
    tell();
  };

  // The search opening, closing or starting again changes what is listed: its readers are told too. The store ends with the search it reads.
  search.subscribe(() => {
    reach();
    tell();
  });

  function snapshot(): ResultsSnapshot {
    const now = search.snapshot();
    if (snap && snap.version === version && snap.of === now) return snap.value;
    const listed = now.isOpen && listedIn === now.sessions;
    const inPanel = panelIn === now.sessions;
    const value: ResultsSnapshot = {
      isListed: listed && !inPanel,
      isListedInPanel: listed && inPanel,
      canReturn: now.isOpen && leftIn === now.sessions && !listed && !inPanel,
      opening,
    };
    // The run's batches change the search many times and none of what is held here: the window reads this snapshot, and draws again only for another one.
    const kept = snap?.value;
    const same =
      kept !== undefined &&
      kept.isListed === value.isListed &&
      kept.isListedInPanel === value.isListedInPanel &&
      kept.canReturn === value.canReturn &&
      kept.opening === value.opening;
    snap = { version, of: now, value: same ? kept : value };
    return snap.value;
  }

  const model: ResultsStore = {
    snapshot,
    subscribe,
    listTop: undefined,
    showList(panel = false) {
      const { sessions } = search.snapshot();
      listedIn = sessions;
      panelIn = panel ? sessions : undefined;
      model.listTop = undefined;
      changed();
    },
    leaveList() {
      if (!snapshot().isListed) return;
      leftIn = search.snapshot().sessions;
      listedIn = undefined;
      changed();
    },
    leavePanel() {
      if (!snapshot().isListedInPanel) return;
      listedIn = undefined;
      changed();
    },
    back() {
      if (!snapshot().canReturn) return;
      listedIn = search.snapshot().sessions;
      changed();
    },
    open(result) {
      const now = search.snapshot();
      listedIn = undefined;
      leftIn = now.sessions;
      opening = { serial: ++serial, result, query: now.query };
      changed();
    },
    took(taken) {
      if (opening !== taken) return;
      opening = undefined;
      changed();
    },
    isLatest: (held) => held.serial === serial,
    apply(filters) {
      const now = search.snapshot();
      if (sameFilters(filters, now.filters)) return;
      model.listTop = undefined;
      refilter(filters);
    },
    pickFrom(from) {
      const { filters } = search.snapshot();
      model.apply({ from, ...(filters.since !== undefined && { since: filters.since }) });
    },
    pickDate(choice, now = Date.now()) {
      const { filters } = search.snapshot();
      if (dateChoiceOf(filters, now) === choice) return;
      const since = sinceOf(choice, now);
      model.apply({ from: filters.from, ...(since !== undefined && { since }) });
    },
  };
  return model;
}
