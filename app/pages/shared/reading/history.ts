/**
 * The paged history on the page's side (paged-history design 5.1 to 5.4, channel view paging design): what asks the link for the pages of
 * the channel shown, of the thread open and of the sessions board, and what is let go when the person unticks `Done`, leaves the board or
 * closes a thread. A channel is read in two ways, with its `Done` threads and without them: what its column shows.
 * The link holds the floors; this holds the asking. What the screens read of it is in the store's snapshot (`HistoryState`), which is written
 * through the door; the three requests of the link are all it asks.
 *
 * A request can answer after the link started over or the store stopped: what runs then belongs to an `epoch` that ended, and it asks and
 * writes nothing more.
 */
import { reached } from "./drawn.ts";
import { type Hex, isRecord, type Ref, readBytesId, readRef, refKey, refOfKey } from "./ids.ts";
import type { HistoryDoor, HistoryFeed, PagingHost, ReadingStore } from "./store.ts";
import { threadState } from "./thread.ts";

/** A channel's pages, or a thread's (`thread` is its key). */
export interface Key {
  readonly channel: Hex;
  readonly thread?: string;
  /** The channel read without its `Done` threads. */
  readonly open?: true;
}

/** A channel's key, never a thread's. */
export type ChannelKey = Pick<Key, "channel">;

/** A key as the history's state holds it: a channel's id, alone or with a thread's key or the mark of the reading without `Done`. */
export const keyOf = (key: Key): string => key.channel + (key.thread ?? (key.open ? "open" : ""));

/** The reading of `channel` that a column showing `Done` threads, or hiding them, is drawn from. */
export const viewOf = (channel: Hex, done: boolean): Key =>
  done ? { channel } : { channel, open: true };

/** Whether `id` is the key of one of a channel's two readings, not of a thread. */
const ofView = (id: string): boolean => {
  const channel = id.slice(0, 64);
  return id === channel || id === keyOf(viewOf(channel, false));
};

/** How many rows the board's `Done` group opens on, and how many more each `Show 20 more` adds. */
export const DONE_ROWS = 20;
/** A go asks pages until the channel holds this many rows its pages reached (on opening) or this many more (scrolling), or `PAGES_PER_GO` were asked. */
const ROWS = 30;
const PAGES_PER_GO = 5;

/** What the board go reads of the board, which the board's own model builds: the listed channels, the done sessions loaded, and the channel whose next page moves the horizon. */
export interface BoardInputs {
  readonly channels: readonly Hex[];
  readonly shownDone: number;
  readonly horizonChannel: Hex | undefined;
}

/** What the screens tell the history and ask of it. Every member works detached. */
export interface History {
  /**
   * The channel on screen, or none, and whether its column shows the `Done` threads. The one shown asks its pages unless that reading was
   * read already, and the one left keeps what it holds. Hiding `Done` lets every `Done` thread at rest go, but the panel's.
   */
  show(channel: Hex | undefined, done?: boolean): void;
  /**
   * The sessions board, or the `Repositories` page, is on screen: the channel shown is left, and a board go reads the listed channels
   * (`setBoard` comes first).
   */
  showBoard(): void;
  /** The thread panel opened, or closed: closing drops the thread's pages below its channel's floor. */
  open(thread: Key | undefined): void;
  /** The top row of a channel's conversation came on screen: the next go. A thread has no such row: its one page brings the whole of it. */
  scrolledToTop(key: ChannelKey): void;
  /** That row went off screen. */
  leftTop(key: ChannelKey): void;
  /** The board's `Done` group wants `rows` rows loaded, none when folded: older pages are asked until it has them or none is left. */
  wantDone(rows: number): void;
  /** Loads the thread down to its root by its own pages, so that a deletion lists every member: false when a page could not be asked or was cut. */
  loadThread(channel: Hex, root: Ref): Promise<boolean>;
  /** Loads the pages of `channel` until `settled` holds or its first message is held: false when a page could not be asked or was cut. */
  loadChannel(channel: Hex, settled: () => boolean): Promise<boolean>;
  /** The board's first pages are still being read, so that an empty board shows its spinner: never once no read will end. */
  readsFirstPages(channels: readonly Hex[]): boolean;
  /** Whether a board go has more to ask: the horizon channel's next page, or the first of a listed channel that does not hold its first message. */
  boardHasMore(horizon: Hex | undefined, channels: readonly Hex[]): boolean;
  /** What the board go reads of the board: with none it does nothing. */
  setBoard(board: (() => BoardInputs) | undefined): void;
}

/** What a page came to for its asker: nothing older is left, more is, or nothing was answered (refused, cut, or the floor did not move). */
type End = "done" | "more" | "stuck";

/** A page asked and not answered: `answer` ends it, and `over` is what it comes to for its askers once the floor after it is noted. */
interface Flight {
  readonly answer: (end: End) => void;
  readonly over: Promise<End>;
}

/** `set` with `value`, the same set when it already holds it. */
const added = <T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> =>
  set.has(value) ? set : new Set(set).add(value);

/** `set` without `value`, the same set when it does not hold it. */
function removed<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  if (!set.has(value)) return set;
  const next = new Set(set);
  next.delete(value);
  return next;
}

/** A view after which the link reads no more for now: refused, put back, at fault, or stopped at an entry of a newer form. */
export const endsReading = (view: unknown): boolean =>
  isRecord(view) && ENDINGS.has(view.do as string);
const ENDINGS = new Set(["refused", "put-back", "fault", "update-needed"]);

/** The history of one store: what the store tells it (`HistoryFeed`) and what the screens call (`screens`). */
export function paging(
  door: HistoryDoor,
  source: PagingHost,
): HistoryFeed & { readonly screens: History } {
  /** The channel on screen (none on the board), whether the board is, and the thread open in the panel, whatever is shown. */
  let shown: Hex | undefined;
  let onBoard = false;
  /** The channels whose column shows the `Done` threads: the filter as the screens told it, which outlives a reset. */
  const shows = new Set<Hex>();
  /** The readings (`keyOf`) whose go ended since `loaded`: shown again, they hold what they held. */
  const read = new Set<string>();
  /** How many times `loaded` was told: a go started under an earlier one read what may lack messages since. */
  let loads = 0;
  let thread: Key | undefined;
  let board: (() => BoardInputs) | undefined;
  let epoch = 0;
  let over = false;
  /** Each page asked and not answered, by key: the object is also what tells one ask of a key from another. */
  const flights = new Map<string, Flight>();
  /** Where each channel's floor, `Done` threads included, stood once its first page was answered: what leaving the board drops below. */
  const homes = new Map<Hex, number>();
  /** The drops of channels the board paged and was left, waiting for the channel's pages to end; the value is where they drop to. */
  const leaves = new Map<Hex, number>();
  /** The channels whose closed thread panel waits to drop the thread's pages. */
  const closes = new Set<Hex>();
  /** The channels whose `Done` was unticked, waiting to let their `Done` threads go. */
  const forgets = new Set<Hex>();
  const going = new Set<Hex>();
  /** The channels whose top row appeared while their go ran: one more go starts when it ends, if the row is still on screen. */
  const scrolledDuringGo = new Set<Hex>();
  /** How many instances of each channel's top row are on screen: a list that grew makes the row again before the old one goes. */
  const atTop = new Map<Hex, number>();
  /** The channel the board go pages now, which no drop touches; and the ones it paged past their home, dropped back when the board is left unless their `Done` is ticked. */
  let boardPaging: Hex | undefined;
  const boardPaged = new Set<Hex>();
  /** The rows of `Done` the board shows, none while it is folded: what the board go reads older pages for. */
  let wanted = 0;

  const state = () => door.snapshot().history;
  /** The reading the column of `channel` is drawn from. */
  const view = (channel: Hex): Key => viewOf(channel, shows.has(channel));
  /** The rows the pages reached: one held below the floor, a thread's for its state, is no part of what was read. */
  const rows = (channel: Hex): number => {
    const id = keyOf(view(channel));
    const reach = { floor: state().floors.get(id), done: state().done.has(id) };
    const timeline = door.snapshot().reading.channels.get(channel)?.timeline ?? [];
    return timeline.filter((position) => reached(reach, position)).length;
  };

  // MARK: asking

  /** The floor of a reading of a channel, none when the link holds none or the request was refused. */
  async function floorOf(key: Key): Promise<number | null> {
    try {
      return await source.floor({ channel: key.channel, ...(key.open && { open: true }) });
    } catch {
      return null;
    }
  }

  function note(key: Key, floor: number): void {
    const { floors } = state();
    const id = keyOf(key);
    if (floors.get(id) !== floor) door.write({ floors: new Map(floors).set(id, floor) });
  }

  /**
   * Notes the floors of both readings of `channel`, which a page or a drop of one moves in the other too. A floor 0 without `Done` says
   * with no page that nothing older is left to ask.
   */
  async function noteBoth(channel: Hex, since: number): Promise<void> {
    const open = await floorOf(viewOf(channel, false));
    if (since !== epoch) return;
    const all = await floorOf({ channel });
    if (since !== epoch || open === null || all === null) return;
    const id = keyOf(viewOf(channel, false));
    const { floors, done } = state();
    const same = floors.get(id) === open && floors.get(channel) === all;
    door.write({
      floors: same ? floors : new Map(floors).set(id, open).set(channel, all),
      done: open === 0 ? added(done, id) : removed(done, id),
    });
  }

  /** The page of `id` is answered: its row goes and whoever waited for it goes on. */
  function end(id: string, how: End, done = false): void {
    const flight = flights.get(id);
    flights.delete(id);
    const held = state();
    door.write({
      asking: removed(held.asking, id),
      ...(done && { done: added(held.done, id) }),
    });
    flight?.answer(how);
    runDrops();
  }

  /** Every page in flight ends as one nothing answered. */
  function endPages(): void {
    const waiting = [...flights.values()];
    flights.clear();
    if (state().asking.size > 0) door.write({ asking: new Set() });
    for (const flight of waiting) flight.answer("stuck");
  }

  /** Asks the next page of `key` and waits for its answer; a page already asked is waited for, not asked twice. */
  async function older(key: Key): Promise<End> {
    const id = keyOf(key);
    const flight = flights.get(id);
    if (flight) return flight.over;
    const root = key.thread === undefined ? undefined : refOfKey(key.thread);
    if (!state().loaded || state().done.has(id) || (key.thread !== undefined && !root))
      return "stuck";
    const since = epoch;
    let answer: (end: End) => void = () => {};
    const answered = new Promise<End>((resolve) => {
      answer = resolve;
    });
    let settle: (end: End) => void = () => {};
    const mine: Flight = {
      answer,
      over: new Promise<End>((resolve) => {
        settle = resolve;
      }),
    };
    flights.set(id, mine);
    door.write({ asking: added(state().asking, id) });
    const at = { channel: key.channel, ...(root && { root }), ...(key.open && { open: true }) };
    let before: number | null = null;
    const ask = async () => {
      try {
        before = await source.floor(at);
        // Ended while the floor was read: by a connection that ended, a restart or `stop()`.
        if (flights.get(id) !== mine) return;
        // Noted before the page's messages arrive: what a channel holds below it is told from what it read.
        if (!root && before !== null) note(key, before);
        // A subscriber told of it may have stopped the store.
        if (flights.get(id) !== mine || (await source.page(at)).is === "asked") return;
      } catch {
        // A request the router refuses: the page ends as not answered.
      }
      if (flights.get(id) === mine) end(id, "stuck");
    };
    if (flights.get(id) === mine) void ask();
    const how = await answered;
    const came = await after(key, at, since, how, before);
    settle(came);
    return came;
  }

  /** What an answered page comes to: the channel's floors after it are noted here, before anyone who waits for the page goes on. */
  async function after(
    key: Key,
    at: Parameters<PagingHost["floor"]>[0],
    since: number,
    how: End,
    before: number | null,
  ): Promise<End> {
    if (since !== epoch) return "stuck";
    // The floor after a page is the stuck check's, and the board's: a channel shown needs it for neither once its page was the last.
    let now: number | null = null;
    if (how === "more" || (key.thread === undefined && onBoard)) {
      try {
        now = await source.floor(at);
      } catch {
        return how === "done" ? how : "stuck";
      }
      if (since !== epoch) return "stuck";
    }
    if (key.thread === undefined && (now !== null || how === "done"))
      await noteBoth(key.channel, since);
    if (since !== epoch) return "stuck";
    // A page the relay refused, or one a restart cut, moves nothing and says nothing is left: asking again would ask the same.
    return how === "more" && before !== null && now !== null && now >= before ? "stuck" : how;
  }

  /** The floor of the channel's first page, kept once: a restart while it is read leaves it unread, so that the first page is asked again. */
  async function readHome(channel: Hex, since: number): Promise<void> {
    if (since !== epoch || homes.has(channel)) return;
    const home = await floorOf({ channel });
    if (since === epoch && home !== null && !homes.has(channel)) homes.set(channel, home);
  }

  // MARK: a channel's goes

  const goFurther = (channel: Hex) => go(channel, rows(channel) + ROWS);

  function go(channel: Hex, goal: number): void {
    if (going.has(channel)) return;
    going.add(channel);
    void runGo(channel, goal);
  }

  /**
   * One go of a channel: pages of the reading its column shows, one after the other, until it has `goal` rows, its first message is held,
   * `PAGES_PER_GO` were asked, or the person left. A go belongs to one reading: it stops after its page when the filter changes or
   * `loaded` is told again.
   */
  async function runGo(channel: Hex, goal: number): Promise<void> {
    const since = epoch;
    const told = loads;
    const key = view(channel);
    const id = keyOf(key);
    const current = () => shown === channel && keyOf(view(channel)) === id && loads === told;
    const before = rows(channel);
    let last: End = "stuck";
    for (let pages = 1; since === epoch && current() && pages <= PAGES_PER_GO; pages++) {
      last = await older(key);
      if (since !== epoch) return;
      // A first page the link refused still ends the cover; one a restart cut (`loaded` is off again) is asked again at `loaded`.
      if (pages === 1 && shown === channel && (last !== "stuck" || state().loaded))
        door.write({ answered: added(state().answered, channel) });
      if (last === "stuck") break;
      if (pages === 1 && !key.open) await readHome(channel, since);
      if (last === "done" || rows(channel) >= goal) break;
    }
    if (since !== epoch) return;
    going.delete(channel);
    // A go a restart cut is not counted: `loaded` makes it again, and the column waits for that one.
    if (current() && state().loaded) {
      read.add(id);
      door.write({ opened: added(state().opened, id) });
    }
    runDrops();
    const scrolled = scrolledDuringGo.delete(channel);
    if (shown !== channel || !state().loaded) return;
    // The filter changed or the link read again while the go ran: what the column shows now has a go of its own.
    const now = keyOf(view(channel));
    if (!read.has(now)) return go(channel, ROWS);
    // Another go when the top row asked meanwhile, or when this one ended on a page that moved the floor and added no row: the row stays
    // on screen, makes no new appearance and nothing else asks. Each page moves the floor or ends the go stuck, so the goes end.
    const stalled = now === id && last === "more" && rows(channel) <= before;
    if ((atTop.get(channel) ?? 0) > 0 && !state().done.has(now) && (scrolled || stalled))
      goFurther(channel);
  }

  // MARK: the board's goes

  /** A listed channel whose first page the board go is to ask: it has no home or no floor, and its first message is not held already. */
  const lacksFirstPage = (channel: Hex): boolean =>
    !state().done.has(channel) && (!homes.has(channel) || !state().floors.has(channel));

  const boardHasMore = (horizon: Hex | undefined, channels: readonly Hex[]): boolean =>
    horizon !== undefined || channels.some((channel) => !state().done.has(channel));

  /** The board pages `channel` now: a drop held back for it is taken back, and a page past its home goes back to it when the board is left. */
  function takeBoardPage(channel: Hex): void {
    boardPaging = channel;
    leaves.delete(channel);
    if (homes.has(channel)) boardPaged.add(channel);
  }

  /**
   * Every channel the board paged past its home goes back to it, the one shown now too: leaving a channel drops nothing, so no later
   * drop would take what the board read there. `leave` spares a channel whose `Done` is ticked.
   */
  function releaseBoardPaged(): void {
    for (const channel of boardPaged) leave(channel);
    boardPaged.clear();
  }

  function boardGo(): void {
    const inputs = state().loaded && onBoard && !state().boardAsking ? board?.() : undefined;
    if (!inputs) return;
    const since = epoch;
    door.write({ boardAsking: true });
    void runBoardGo(inputs, since);
  }

  /**
   * One board go: one page of each listed channel with no home or no floor, then pages of the horizon channel, `PAGES_PER_GO` at most, while
   * `Done` has fewer rows than the board wants. Another follows while it still has and a page was answered, and one for a channel listed
   * meanwhile with no first page, however this one ended.
   */
  async function runBoardGo(inputs: BoardInputs, since: number): Promise<void> {
    const there = () => since === epoch && onBoard;
    let last: End = "stuck";
    let unanswered = false;
    for (const channel of inputs.channels) {
      if (!there() || !lacksFirstPage(channel)) continue;
      takeBoardPage(channel);
      last = await older({ channel });
      if (last === "stuck") {
        unanswered = true;
        break;
      }
      await readHome(channel, since);
    }
    for (let pages = 0; !unanswered && there() && pages < PAGES_PER_GO; pages++) {
      const now = board?.();
      const channel = now && now.shownDone < wanted ? now.horizonChannel : undefined;
      if (channel === undefined) break;
      takeBoardPage(channel);
      last = await older({ channel });
      if (last === "stuck") break;
    }
    if (since !== epoch) return;
    boardPaging = undefined;
    // As a channel's go: one a restart cut, or one the person left, is not counted.
    door.write({ boardAsking: false, ...(onBoard && state().loaded && { boardOpened: true }) });
    // The person left while a page was on its way: leaving found the go running and left this to it.
    if (!onBoard) releaseBoardPaged();
    runDrops();
    const after = board?.();
    if (!onBoard || !after) return;
    const more = last !== "stuck" && after.shownDone < wanted && after.horizonChannel !== undefined;
    // A channel can have been listed while the go ran: no other go reads a channel this one was not given.
    const listed = (channel: Hex) => !inputs.channels.includes(channel) && lacksFirstPage(channel);
    if (more || after.channels.some(listed)) boardGo();
  }

  /** Notes the floor of every channel held and of every one the board lists. */
  async function readFloors(): Promise<void> {
    const since = epoch;
    const held = door.snapshot().reading.channels.keys();
    for (const channel of new Set([...held, ...(board?.().channels ?? [])]))
      if (since === epoch) await readFloor(channel);
  }

  const readFloor = (channel: Hex): Promise<void> => noteBoth(channel, epoch);

  // MARK: letting go

  /** The board paged `channel` past its first page: it drops below it, once nothing pages it. Not one whose `Done` is ticked: what was read stays. */
  function leave(channel: Hex): void {
    const home = homes.get(channel);
    if (home !== undefined && !shows.has(channel))
      leaves.set(channel, Math.max(leaves.get(channel) ?? 0, home));
  }

  const busy = (channel: Hex): boolean =>
    going.has(channel) ||
    boardPaging === channel ||
    [...flights.keys()].some((id) => id.startsWith(channel));

  /** Every drop whose channel has no page in flight and is paged by no go. */
  function runDrops(): void {
    if (over) return;
    for (const channel of new Set([...leaves.keys(), ...closes, ...forgets])) {
      // Read again at each turn: a restart or `stop()` during one drop's request leaves none of the others to run.
      if (busy(channel) || !(leaves.has(channel) || closes.has(channel) || forgets.has(channel)))
        continue;
      // Before `loaded` a drop gives nothing back: an untick waits for it.
      if (forgets.has(channel) && !state().loaded) continue;
      const home = leaves.get(channel);
      leaves.delete(channel);
      void letGo(channel, home, closes.delete(channel));
    }
  }

  /** The threads a drop of `channel` spares: the ones the screens show running or waiting, and the one open in the panel. */
  function keptOf(channel: Hex): Ref[] {
    const threads = door.snapshot().reading.channels.get(channel)?.threads.values() ?? [];
    const kept = new Set([...threads].filter((t) => threadState(t) !== "idle").map((t) => t.key));
    if (thread?.channel === channel && thread.thread !== undefined) kept.add(thread.thread);
    return [...kept].flatMap((key) => refOfKey(key) ?? []);
  }

  /**
   * `Done` was unticked: every `Done` thread at rest goes, but the panel's, and the reading with them starts anew, so that the channel is
   * read from its newest message when `Done` is ticked again.
   */
  async function forget(channel: Hex, since: number): Promise<void> {
    homes.delete(channel);
    read.delete(channel);
    const { done, opened } = state();
    const open = keyOf(viewOf(channel, false));
    door.write({
      done: new Set([...done].filter((id) => !id.startsWith(channel) || id === open)),
      opened: removed(opened, channel),
    });
    if (since !== epoch) return;
    try {
      await source.drop?.({ channel, keep: keptOf(channel) });
    } catch {
      // A request the router refuses lets nothing go.
    }
    if (since === epoch) await noteBoth(channel, since);
  }

  /** One drop of `channel`: an untick's, or `home` when the board was left, `closed` when its thread panel was closed. */
  async function letGo(channel: Hex, home: number | undefined, closed: boolean): Promise<void> {
    const since = epoch;
    if (forgets.delete(channel)) return forget(channel, since);
    const floor = (await floorOf({ channel })) ?? 0;
    if (since !== epoch) return;
    // The board's drop is taken back when, once the floor is read, `Done` is ticked, or the board paged it and is shown
    // (`releaseBoardPaged` makes that drop when the board is left). A closed thread's drop is not taken back.
    const takenBack = shows.has(channel) || (onBoard && boardPaged.has(channel));
    // Checked again: a go or a page can start while the floor is read, and avoiding a drop beside a page is left to the
    // link's caller (`page` of `src/protocol/index.ts`). The drop waits once more, but for a leave taken back.
    if (busy(channel)) {
      if (closed) closes.add(channel);
      if (home !== undefined && !takenBack) leave(channel);
      return;
    }
    if (takenBack && !closed) return;
    // What leaving the board would have dropped is kept when that was taken back.
    const upTo = Math.max(takenBack ? 0 : (home ?? 0), floor);
    // The panel's thread is read now, not when the drop was asked: a drop held back by a go outlives the thread that closed.
    const keep = keptOf(channel);
    // A thread's floor goes back to the channel's, and a channel's above the floor it had: what lies below is not held, so no first message is.
    const { done } = state();
    const open = keyOf(viewOf(channel, false));
    const left = [...done].filter(
      (id) => !id.startsWith(channel) || id === open || (id === channel && upTo <= floor),
    );
    if (left.length < done.size) door.write({ done: new Set(left) });
    if (since !== epoch) return;
    try {
      await source.drop?.({ channel, upTo, keep });
    } catch {
      // A request the router refuses lets nothing go.
    }
    if (since === epoch) await noteBoth(channel, since);
  }

  /** A new connection reads the sequence again: nothing asked before it is answered, and nothing held is held. */
  function startOver(): void {
    epoch++;
    for (const held of [homes, leaves, closes, forgets, read, going, scrolledDuringGo, boardPaged])
      held.clear();
    boardPaging = undefined;
    endPages();
  }

  // MARK: what the screens call

  const screens: History = {
    show(channel, done = true) {
      const filtered = channel !== undefined && shows.has(channel) !== done;
      if (channel === shown && !onBoard && !filtered) return;
      if (filtered) {
        if (done) {
          shows.add(channel);
          forgets.delete(channel);
        } else {
          shows.delete(channel);
          forgets.add(channel);
        }
      }
      const left = shown;
      const fromBoard = onBoard;
      shown = channel;
      onBoard = false;
      // A board go still running does this when its page ends.
      if (fromBoard && !state().boardAsking) releaseBoardPaged();
      const unread = channel !== undefined && !read.has(keyOf(view(channel)));
      // Written also when nothing in it changed: `startEnded` reads the channel shown. A reading not asked again is answered already.
      let { answered } = state();
      if (left !== undefined && left !== channel) answered = removed(answered, left);
      if (channel !== undefined && !unread) answered = added(answered, channel);
      door.write({ answered });
      runDrops();
      if (unread && state().loaded) go(channel, ROWS);
    },
    showBoard() {
      if (onBoard) return;
      const left = shown;
      shown = undefined;
      onBoard = true;
      if (left !== undefined) {
        door.write({ answered: removed(state().answered, left) });
        runDrops();
      }
      if (!state().loaded) return;
      void readFloors();
      boardGo();
    },
    open(key) {
      if ((key && keyOf(key)) === (thread && keyOf(thread))) return;
      const closed = thread;
      thread = key;
      if (closed) {
        closes.add(closed.channel);
        runDrops();
      }
      if (key && state().loaded) void older(key);
    },
    scrolledToTop(key) {
      const { channel } = key;
      atTop.set(channel, (atTop.get(channel) ?? 0) + 1);
      if (!state().loaded || state().done.has(keyOf(view(channel)))) return;
      if (going.has(channel)) scrolledDuringGo.add(channel);
      else goFurther(channel);
    },
    leftTop(key) {
      const count = atTop.get(key.channel);
      if (count === undefined) return;
      if (count > 1) atTop.set(key.channel, count - 1);
      else atTop.delete(key.channel);
    },
    wantDone(rows) {
      wanted = rows;
      // A go that runs reads `wanted` before each of its pages.
      if (rows > 0 && state().loaded && onBoard) boardGo();
    },
    async loadThread(channel, root) {
      const key = { channel, thread: refKey(root) };
      // The page's own answer ends the loop too: a drop can take `done` back before the answer is read here.
      while (!state().done.has(keyOf(key))) {
        const how = await older(key);
        if (how === "stuck") return false;
        if (how === "done") break;
      }
      return true;
    },
    async loadChannel(channel, settled) {
      while (!state().done.has(channel) && !settled()) {
        const how = await older({ channel });
        if (how === "stuck") return false;
        if (how === "done") break;
      }
      return true;
    },
    readsFirstPages(channels) {
      const { stopped, floors, boardAsking } = state();
      if (stopped) return false;
      return (
        channels.some((channel) => !floors.has(channel)) ||
        (boardAsking && channels.some(lacksFirstPage))
      );
    },
    boardHasMore,
    setBoard(inputs) {
      if (!over) board = inputs;
    },
  };

  // MARK: what the store tells

  return {
    screens,
    get shown() {
      return shown;
    },
    views(views) {
      if (views.some(endsReading)) endPages();
    },
    loaded() {
      // Told again when all is read again: no reading counts as read then, and none holds its first message until a floor or a page says so.
      loads++;
      read.clear();
      door.write({ done: new Set([...state().done].filter((id) => !ofView(id))) });
      if (shown !== undefined) go(shown, ROWS);
      if (thread && !state().done.has(keyOf(thread))) void older(thread);
      // Also of a channel never shown: it may hold what was read before, and nothing else says how far that was read.
      void readFloors();
      if (onBoard) boardGo();
      runDrops();
    },
    page(effect) {
      if (!isRecord(effect)) return;
      const channel = readBytesId(effect.channel, 32);
      const root = readRef(effect.root);
      // A root that does not read names no page: it is not the channel's.
      if (channel === undefined || (effect.root != null && root === undefined)) return;
      const done = effect.done === true;
      const key: Key = {
        channel,
        ...(root && { thread: refKey(root) }),
        ...(effect.open === true && { open: true }),
      };
      const waited = flights.has(keyOf(key));
      end(keyOf(key), done ? "done" : "more", done);
      // A refusal elsewhere can end an ask before its page lands: what the page brought is drawn only from the floor it left.
      if (!waited && !root) void readFloor(channel);
    },
    reset: startOver,
    stop() {
      over = true;
      shown = undefined;
      thread = undefined;
      onBoard = false;
      board = undefined;
      atTop.clear();
      startOver();
    },
  };
}

/**
 * Waits until the screens hold the thread rooted at `root`, its page asked if they do not: one the device's copy has is there at once, with no
 * connection too, and the others when the relay gives them. It ends too when no page can bring the thread.
 */
export async function threadHeld(
  { snapshot, subscribe, pages }: ReadingStore,
  channel: Hex,
  root: Ref,
): Promise<void> {
  const held = () => snapshot().reading.channels.get(channel)?.threads.has(refKey(root)) === true;
  if (held()) return;
  let off = () => {};
  const shown = new Promise<void>((resolve) => {
    off = subscribe(() => held() && resolve());
  });
  await Promise.race([shown, pages?.loadThread(channel, root)]);
  off();
}
