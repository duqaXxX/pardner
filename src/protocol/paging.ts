/**
 * Which messages the app asks of the relay, chosen from the headers of the stubs (paged-history design 4.3 point 4, 5.2, 5.3),
 * the same code for any driver. It reads headers and answers positions, and `threadsOf` keeps what it found for a list.
 */

import { bytesEqual } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { FieldSlot } from "./fields.ts";
import { rowOf } from "./items.ts";
import type { Reference } from "./messages.ts";
import type { Stub } from "./reading.ts";
import type { RowName } from "./table.ts";

/** The newest messages a page asks: its size is a proposal for the first measurements (design 5.2). */
export const PAGE = 100;

/** Whether a header's writer may send its row, into a channel of its class and naming what it names (`rowRule`); a row the table does not hold, any may. A header of one that may not is not read (messages design 8). */
export type Written = (s: Stub) => boolean;

/** The key a stub has as the root of a thread. */
export const rootKey = (s: Stub): string => refKey({ device: s.h.sender, name: s.h.name });

// Nothing makes a name unique among one sender's messages, so a key can name a stub that is no root beside the one that is.
const isRoot = (s: Stub): boolean => !!s.h.to && !s.h.thread;

/** The messages of the thread rooted at `root` (4.3 point 4): the root, what names it as `thread` and what names it by `re` (a root's notices carry no thread, 4.7). */
export const membersOf = (heads: readonly Stub[], root: Reference): Stub[] => {
  const key = refKey(root);
  return heads.filter(
    (s) =>
      rootKey(s) === key ||
      (s.h.thread && refKey(s.h.thread) === key) ||
      (s.h.re && refKey(s.h.re) === key),
  );
};

/** A thread of a channel: its root, and the messages of its thread as `membersOf` has them (the root among them). */
export interface Thread {
  root: Stub;
  members: readonly Stub[];
}

/** The threads found in a list of headers, and how many headers it held then. */
const kept = new WeakMap<readonly Stub[], { read: number; threads: ReadonlyMap<string, Thread> }>();

/**
 * Every root of a channel (a header with a `to` and no `thread`) by its `refKey`, with the messages of its thread as `membersOf` has them,
 * found in one pass over `heads`. Of several roots of one key the first is the root; every caller takes it from here but the search, which wants the oldest prompt's root of the key among the members.
 * Kept for this list while it holds as many headers: a list of headers only grows, and a rewind gives another (`Reading.headers`).
 */
export function threadsOf(heads: readonly Stub[]): ReadonlyMap<string, Thread> {
  const found = kept.get(heads);
  if (found?.read === heads.length) return found.threads;
  const threads = gather(heads, heads.filter(isRoot));
  kept.set(heads, { read: heads.length, threads });
  return threads;
}

// Each of `roots` by its key, the first of a key, with the messages of its thread as `membersOf` has them, in one pass over `heads`.
function gather(heads: readonly Stub[], roots: readonly Stub[]): ReadonlyMap<string, Thread> {
  const threads = new Map<string, { root: Stub; members: Stub[] }>();
  for (const s of roots) {
    const key = rootKey(s);
    if (!threads.has(key)) threads.set(key, { root: s, members: [] });
  }
  for (const s of heads) {
    const { thread, re } = s.h;
    for (const key of new Set([rootKey(s), thread && refKey(thread), re && refKey(re)]))
      if (key) threads.get(key)?.members.push(s);
  }
  return threads;
}

/**
 * The threads of a channel that are open by their headers (messages design 6), by the root's `refKey`, each with its
 * messages. A root has a `to` (the thread's bot), or starts a turn no prompt opened, with no `re` and no `thread` (its
 * writer is the bot); and the thread holds a prompt, a request, a line or such a start that bot has not ended. An item is
 * ended by one with `closes` of the bot that names it; a prompt also by the end of the start that names it. What its
 * writer may not send holds no thread open, ends nothing and roots none. Wider than the fold on purpose: the fold alone
 * decides a thread's state over the messages it is given.
 */
export function openThreads(
  heads: readonly Stub[],
  written: Written,
): Map<string, readonly Stub[]> {
  const ended = new Set<string>();
  const starts = new Map<string, string[]>(); // by the sender and what a start names, the starts
  const unprompted: Stub[] = [];
  for (const s of heads) {
    const { h } = s;
    if (rowOf(h) === "started" && !h.re && !h.thread && written(s)) unprompted.push(s);
    if (!h.re || !written(s)) continue;
    const named = idKey(h.sender) + refKey(h.re);
    if (h.closes) ended.add(named);
    if (rowOf(h) === "started")
      starts.set(named, [...(starts.get(named) ?? []), refKey({ device: h.sender, name: h.name })]);
  }
  const open = new Map<string, readonly Stub[]>();
  const turns = unprompted.length > 0 ? gather(heads, unprompted) : [];
  for (const [key, { root, members }] of [...threadsOf(heads), ...turns]) {
    if (!written(root)) continue;
    const bot = root.h.to ?? root.h.sender;
    const ends = (of: string) => ended.has(idKey(bot) + of);
    const waits = members.some((s) => {
      if (!written(s)) return false;
      const { h } = s;
      const row = rowOf(h);
      const at = refKey({ device: h.sender, name: h.name });
      if (row === "prompt")
        return !ends(at) && !starts.get(idKey(bot) + at)?.some((start) => ends(start));
      // A request and a line are the thread's bot's; so is a start of a turn that names no prompt.
      const asks = row === "request" || row === "line" || (row === "started" && !h.re);
      return asks && bytesEqual(h.sender, bot) && !ends(at);
    });
    if (waits) open.set(key, members);
  }
  return open;
}

/** The stubs of each sender and row among `rows`, oldest first, by row and sender. */
export function newest(heads: readonly Stub[], rows: readonly RowName[]): Map<string, Stub[]> {
  const by = new Map<string, Stub[]>();
  for (const s of heads) {
    const row = rowOf(s.h);
    if (!row || !rows.includes(row)) continue;
    const key = `${row} ${idKey(s.h.sender)}`;
    const list = by.get(key);
    if (list) list.push(s);
    else by.set(key, [s]);
  }
  return by;
}

/**
 * What the start set asks of a channel at its first rest (4.3 point 4): of the person's space every message but a bot's profile or usage
 * a later one of the same bot and kind replaces; of a conversation channel the newest name its writer may send and each bot's
 * newest state. The open threads join through `openThreads`, each whole.
 */
export function startSet(heads: readonly Stub[], space: boolean, written: Written): number[] {
  if (space) {
    const old = new Set<number>();
    for (const list of newest(heads, ["profile", "usage"]).values())
      for (const s of list.slice(0, -1)) old.add(s.position);
    return heads.filter((s) => !old.has(s.position)).map((s) => s.position);
  }
  const names = heads.filter((s) => rowOf(s.h) === "channel-name" && written(s)).at(-1);
  const states = [...newest(heads, ["channel"]).values()].map((l) => l.at(-1) as Stub);
  return [...(names ? [names] : []), ...states].map((s) => s.position);
}

/** The message before the newest of each sender and row among `rows` that `reads` does not take: asked once the newest are answered (4.3 point 4), for a newest item that does not read. */
export function fallbacks(
  heads: readonly Stub[],
  rows: readonly RowName[],
  reads: (sender: Uint8Array, row: RowName) => boolean,
): number[] {
  return [...newest(heads, rows).values()]
    .filter((l) => {
      const first = l[0] as Stub;
      return l.length > 1 && !reads(first.h.sender, rowOf(first.h) as RowName);
    })
    .map((l) => (l.at(-2) as Stub).position);
}

/**
 * The newest field message of each slot and sender of each root in `roots` (`refKey`s) among `heads`, in position order (thread fields
 * design 6): what the device holds of a root's fields beside the root. `slotOf` gives a stub's slot, `undefined` for any other message.
 */
export function newestFields(
  heads: readonly Stub[],
  roots: ReadonlySet<string>,
  slotOf: (s: Stub) => FieldSlot | undefined,
): Stub[] {
  const newest = new Map<string, Stub>();
  for (const s of heads) {
    const root = s.h.thread && refKey(s.h.thread);
    const slot = root && roots.has(root) ? slotOf(s) : undefined;
    if (slot) newest.set(`${root} ${slot} ${idKey(s.h.sender)}`, s);
  }
  return [...newest.values()];
}

/** The newest messages a page asks for (5.2, 5.3), the lowest position of them (the new floor) and whether nothing older is left to ask. */
export interface Page {
  positions: number[];
  lowest: number | undefined;
  done: boolean;
}

/** Whether a stub takes a place in a page: a field comes with its thread and a channel's newest state with the start set. */
export const inPages = (s: Stub, isField: (s: Stub) => boolean): boolean =>
  !isField(s) && rowOf(s.h) !== "channel";

/**
 * The page of a channel, or of the thread rooted at `root`: the newest `count` messages below `floor` that `held` does not hold, as
 * positions, ascending. The link asks each with the whole of its thread (whole-threads design 4). A field message (`isField`) takes none
 * of the `count` places and leaves nothing older to ask: it comes with its thread (thread fields design 6 point 6). A channel's state
 * neither: the start set brings each bot's newest, and an older one says nothing that holds.
 */
export function pageOf(
  heads: readonly Stub[],
  floor: number,
  held: (position: number) => boolean,
  isField: (s: Stub) => boolean,
  root?: Reference,
  count = PAGE,
): Page {
  const members = root && new Set(membersOf(heads, root).map((s) => s.position));
  const below = heads.filter(
    (s) =>
      s.position < floor &&
      !held(s.position) &&
      (!members || members.has(s.position)) &&
      inPages(s, isField),
  );
  const positions = below.slice(-count).map((s) => s.position);
  // A thread's page brings the whole thread: nothing of it is left to ask.
  return { positions, lowest: positions[0], done: !!root || below.length <= count };
}
