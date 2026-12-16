/**
 * The search field's state machine (design 2.2 and 3): what the owner typed, the chip, the limited dropdown's rows and selection, and what each key and click means.
 * Nothing is drawn here. The run is the store's; this decides when it starts (250 ms after the last key, from 2 characters), with which scope, and which of the two intents
 * a Return or a click hands out: show the full list of a scope, or open a result. A view renders `snapshot()` and calls the methods; keys that an input method owns are
 * told apart by `isImeKey`.
 */
import { type Clock, realClock } from "./clock.ts";
import type { Filters, Scope, SearchResult, SearchStore } from "./model.ts";
import { EVERYWHERE, sameScope } from "./scope.ts";

/** A row of the dropdown. */
export type Row =
  | { readonly is: "scope"; readonly scope: Scope }
  | { readonly is: "result"; readonly result: SearchResult }
  /** `Show all <count> results <scope>`. */
  | { readonly is: "all"; readonly scope: Scope; readonly count: number };

/** What Escape did, for the view: the second press clears, and one with nothing left to clear gives the keyboard back. */
export type Escaped = "closedDropdown" | "cleared" | "leaves";

export interface FieldSnapshot {
  readonly text: string;
  /** The scope of a field of one scope (the thread panel's), shown inside the field; the top bar's has none and searches everywhere. */
  readonly chip: Scope | undefined;
  /** The scopes the rows offer: everywhere and where the window stands, each once; a field of one scope offers its own. */
  readonly scopes: readonly Scope[];
  /** The scope a new run takes. */
  readonly firstScope: Scope;
  /** The scope the dropdown's matches are of: the run's while the field owns one, else the first. The labels and the last row say it. */
  readonly shownScope: Scope;
  readonly rows: readonly Row[];
  readonly selected: Row | undefined;
  readonly selectedIndex: number | undefined;
  readonly isDropdownOpen: boolean;
  /** How many times the field was asked for the keyboard (⌘F, the thread's magnifier): the view takes it on each change. */
  readonly focusRequests: number;
}

export interface FieldModel {
  snapshot(): FieldSnapshot;
  subscribe(listener: () => void): () => void;
  /** The other field over the same store (the thread's beside the top bar's, and the reverse): one run, so a field that starts one first has the other leave. */
  other: FieldModel | undefined;
  /** Return, or a click on a scope row or the last row: the list of every match of the scope, which the results view draws. */
  showFullList: ((scope: Scope) => void) | undefined;
  /** Return or a click on a result: the message opens at its row. The field keeps its text and chip and the search stays open, so that `← Results` has the list to bring back. */
  openResult: ((result: SearchResult) => void) | undefined;
  /** Called when the field leaves (`leave`): the thread panel takes its row away, and the panel's list with it unless `handsOver`. */
  onLeave: ((handsOver: boolean) => void) | undefined;
  /** What the owner typed. A change starts the wait; while an input method composes it does not. */
  setText(text: string): void;
  /** The scopes of where the window stands, the widest first: the channel shown, then the thread open. */
  setPlace(scopes: readonly Scope[]): void;
  /** Sets the scope of a field of one scope, and asks for the keyboard. */
  setChip(scope: Scope): void;
  requestFocus(): void;
  /** The field took the keyboard: a dropdown closed by Escape or by a click elsewhere comes back over a search that still goes. */
  focused(): void;
  /** The keyboard left the field (Tab, a click on another control): the dropdown closes as it does for a click outside it. */
  focusLost(): void;
  /** A click on the field, or the down arrow, over a dropdown closed by Escape: it opens again when the search of this text still goes. True when it is open. */
  reopen(): boolean;
  /** Down (+1) and up (-1) move the selection, from none to the first and from the first back to none; true when the dropdown took the key. Down over a closed one opens it. */
  move(step: 1 | -1): boolean;
  /** Return: the selected row's act, or the full list of the scope shown with none. True when the key was taken. */
  returnPressed(): boolean;
  /** A click on a row: the owner's last word, so a wait still pending for a key typed before it is cancelled. */
  choose(row: Row): void;
  escape(): Escaped;
  /** A click outside the dropdown and the field closes the dropdown; the search goes on. */
  dismiss(): void;
  /** The list's scope chip was removed: the list is the run of everywhere over the same text and filters. A field of one scope never widens. */
  widen(): void;
  /** The list's From or Date chip changed: the same text and scope run again with these filters, as this field's own run (the other field leaves). */
  refilter(filters: Filters): void;
  /** The list's close button: the field empties and the search closes. */
  closeSearch(): void;
  /**
   * The field's window went: the field empties and the search closes, so that no run goes on unseen and the cache's timer starts. `handsOver` is the other field starting a run:
   * whatever list is on screen may be that run's, and the field leaves it.
   */
  leave(handsOver?: boolean): void;
  compositionStart(): void;
  /** The input method committed its text: it is searched after the wait. */
  compositionEnd(): void;
  /** Whether a key event belongs to an input method, with the composer's whole guard: the event says it composes, or its code is 229, or a composition is open. */
  isImeKey(event: { isComposing: boolean; keyCode: number }): boolean;
  dispose(): void;
}

export interface FieldOptions {
  /** A field of one scope, the thread panel's: its chip is its scope, it offers no other, and Escape closes it where the top bar's clears it. */
  scoped?: boolean;
  clock?: Clock;
}

/** The wait after the last key, and the fewest characters (without the spaces at the ends) that start a run. */
const DELAY = 250;
const LEAST_LENGTH = 2;

const sameRow = (a: Row, b: Row): boolean =>
  a.is === "scope" && b.is === "scope"
    ? sameScope(a.scope, b.scope)
    : a.is === "result" && b.is === "result"
      ? a.result.position === b.result.position
      : a.is === "all" && b.is === "all";

const segmenter = new Intl.Segmenter();
const characters = (text: string): number => [...segmenter.segment(text)].length;

export function createField(search: SearchStore, options: FieldOptions = {}): FieldModel {
  const { scoped = false, clock = realClock } = options;
  let text = "";
  let chip: Scope | undefined;
  let place: readonly Scope[] = [];
  let isDropdownOpen = false;
  let selected: Row | undefined;
  let focusRequests = 0;
  let composing = false;
  /** The text, and whether a wait was pending, when the composition started: a composition that ends on the same text has nothing to search. */
  let textAtStart = "";
  let waitedAtStart = false;
  /** A chip was set during the composition: `begin()` returned then, so the end of the composition runs it. */
  let chipSetWhileComposing = false;
  /** The pending wait's cancel; defined while a wait is pending. */
  let waiting: (() => void) | undefined;
  /** The owner closed the dropdown (Escape, a click outside, the keyboard gone) since the last key: the wait that is pending still starts its run, and no longer opens the dropdown. */
  let closed = false;
  /** The search (`sessions`) this field started last: the run on screen is the field's while that search is open. */
  let session: number | undefined;
  let snap: FieldSnapshot | undefined;
  const listeners = new Set<() => void>();

  const changed = (): void => {
    snap = undefined;
    for (const listener of [...listeners]) listener();
  };
  const offSearch = search.subscribe(changed);

  /** Whether the search that is open is this field's: the other field may have started its own since. */
  const owns = (): boolean => {
    const now = search.snapshot();
    return now.isOpen && session === now.sessions;
  };
  const query = (): string => text.trim();
  const qualifies = (): boolean => characters(query()) >= LEAST_LENGTH;
  /** A wait is pending, or a composition began over one: the key's wait, for ⌘F and the thread's magnifier (U3 c5, c6). */
  const inWait = (): boolean => waiting !== undefined || (composing && waitedAtStart);

  function scopes(): Scope[] {
    if (scoped) return chip ? [chip] : [];
    const all: Scope[] = [];
    for (const scope of [EVERYWHERE, ...place])
      if (!all.some((held) => sameScope(held, scope))) all.push(scope);
    return all;
  }
  const firstScope = (): Scope => scopes()[0] ?? EVERYWHERE;
  const shownScope = (): Scope => (owns() ? search.snapshot().scope : firstScope());

  /** The scope rows (when there is more than one scope to pick), the newest five matches so far, and the last row, which only a match makes. */
  function rows(): Row[] {
    const all = scopes();
    const out: Row[] = all.length > 1 ? all.map((scope) => ({ is: "scope", scope })) : [];
    if (!owns()) return out;
    const now = search.snapshot();
    out.push(...now.top.map((result): Row => ({ is: "result", result })));
    if (now.results.length > 0)
      out.push({ is: "all", scope: shownScope(), count: now.results.length });
    return out;
  }

  function snapshot(): FieldSnapshot {
    if (snap) return snap;
    const held = rows();
    const index = selected && held.findIndex((row) => selected && sameRow(row, selected));
    snap = {
      text,
      chip,
      scopes: scopes(),
      firstScope: firstScope(),
      shownScope: shownScope(),
      rows: held,
      selected,
      selectedIndex: index === undefined || index < 0 ? undefined : index,
      isDropdownOpen,
      focusRequests,
    };
    return snap;
  }

  // typing

  function cancelWait(): void {
    waiting?.();
    waiting = undefined;
  }

  /** The text changed, a new key: what the owner closed or selected since the last key no longer stands. */
  function typed(): void {
    selected = undefined;
    closed = false;
    restartWait();
  }

  /** The wait starts again, and a run starts after it when there is enough to search. Under the least length nothing is searched, and what ran stops. */
  function restartWait(): void {
    cancelWait();
    if (!qualifies()) {
      isDropdownOpen = false;
      if (owns()) search.close();
    } else
      waiting = clock.after(DELAY, () => {
        waiting = undefined;
        begin();
        changed();
      });
    changed();
  }

  /** Starts the run of the first scope and shows the dropdown, unless the owner closed it since the last key: at the end of the wait, at a Return that does not wait for it, and at a change of the chip. Text an input method has not committed is not searched. */
  function begin(): void {
    cancelWait();
    if (composing || !qualifies()) return;
    run(firstScope());
    if (!closed) isDropdownOpen = true;
  }

  /** Starts the run of `scope` unless it already is the one that goes. A stopped run is not: it holds nothing, and `Search again.` asks for this. */
  function run(scope: Scope): void {
    const now = search.snapshot();
    if (owns() && now.state !== "stopped" && now.query === query() && sameScope(now.scope, scope))
      return;
    // The search that is open keeps its filters while the owner refines it (S8): they go when the search closes.
    start(query(), scope, owns() ? now.filters : undefined);
  }

  /** Starts a run of this field's: the other field leaves first, so that its text, its dropdown and its list do not show a run that is no longer its own. */
  function start(words: string, scope: Scope, filters?: Filters): void {
    model.other?.leave(true);
    search.start(words, scope, filters);
    session = search.snapshot().sessions;
  }

  // the chip and the keyboard

  function reopen(): boolean {
    if (!qualifies() || !owns() || search.snapshot().query !== query()) return isDropdownOpen;
    closed = false;
    isDropdownOpen = true;
    changed();
    return true;
  }

  function dismiss(): void {
    isDropdownOpen = false;
    selected = undefined;
    closed = true;
    changed();
  }

  function showAll(scope: Scope): void {
    run(scope);
    isDropdownOpen = false;
    model.showFullList?.(scope);
  }

  function choose(row: Row): void {
    cancelWait();
    selected = undefined;
    if (row.is === "result") {
      isDropdownOpen = false;
      model.openResult?.(row.result);
    } else showAll(row.scope);
    changed();
  }

  function leave(handsOver = false): void {
    cancelWait();
    // The field's input may go while an input method composes: no `compositionend` comes to end it.
    composing = false;
    text = "";
    closed = false;
    isDropdownOpen = false;
    selected = undefined;
    // The other field's run is not this one's to close.
    if (owns()) search.close();
    model.onLeave?.(handsOver);
    changed();
  }

  const model: FieldModel = {
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    other: undefined,
    showFullList: undefined,
    openResult: undefined,
    onLeave: undefined,
    setText(next) {
      if (next === text) return;
      text = next;
      if (!composing) return typed();
      // Text the input method has not committed starts no run: it is searched when the composition ends.
      cancelWait();
      changed();
    },
    setPlace(scopes) {
      place = scopes;
      changed();
    },
    setChip(scope) {
      chip = scope;
      selected = undefined;
      // Within the wait of a key the dropdown stays closed until the next key, and the wait's run takes the new scope (U3 c5, c6).
      if (!inWait()) {
        closed = false;
        chipSetWhileComposing = composing;
        if (qualifies()) begin();
      }
      model.requestFocus();
    },
    requestFocus() {
      focusRequests++;
      if (inWait()) dismiss();
      else changed();
    },
    focused: () => void reopen(),
    focusLost: dismiss,
    reopen,
    move(step) {
      if (!isDropdownOpen) return step > 0 && reopen();
      const held = rows();
      const current = selected && held.findIndex((row) => selected && sameRow(row, selected));
      const next = (current === undefined ? -1 : current) + step;
      selected = held[next] ?? (step < 0 ? undefined : held.at(-1));
      changed();
      return true;
    },
    returnPressed() {
      if (!qualifies()) return false;
      const row = selected && rows().find((held) => selected && sameRow(held, selected));
      if (row) choose(row);
      else {
        // A Return before the wait ended searches now: the rows on screen are of the text before it.
        if (waiting) begin();
        showAll(shownScope());
        changed();
      }
      return true;
    },
    choose,
    escape() {
      if (isDropdownOpen || (waiting && !closed)) {
        dismiss();
        return "closedDropdown";
      }
      if (scoped) {
        leave();
        return "cleared";
      }
      if (text === "") return "leaves";
      model.setText("");
      changed();
      return "cleared";
    },
    dismiss,
    widen() {
      const now = search.snapshot();
      start(now.query, EVERYWHERE, now.filters);
      changed();
    },
    refilter(filters) {
      const now = search.snapshot();
      start(now.query, now.scope, filters);
      changed();
    },
    closeSearch: () => leave(),
    leave,
    compositionStart() {
      composing = true;
      textAtStart = text;
      waitedAtStart = waiting !== undefined;
      chipSetWhileComposing = false;
      cancelWait();
      changed();
    },
    compositionEnd() {
      composing = false;
      // A changed text is a new key; a wait pending at the start is the same key's, so Escape and the selection stand.
      if (text !== textAtStart) typed();
      else if (waitedAtStart) restartWait();
      else if (chipSetWhileComposing) {
        begin();
        // `begin()` opens the dropdown with no change of the store to tell it (the run on screen may already be this one).
        changed();
      }
    },
    isImeKey: (event) => composing || event.isComposing || event.keyCode === 229,
    dispose() {
      cancelWait();
      offSearch();
      listeners.clear();
    },
  };
  return model;
}
