/**
 * Which messages the app asks of the relay, chosen from the headers of the stubs (paged-history design 4.3 point 4, 5.2, 5.3),
 * the same code for any driver. It reads headers and answers positions, and `threadsOf` keeps what it found for a list.
 */

import { bytesEqual } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { FieldSlot } from "./fields.ts";
import {
  KIND_ANSWER,
  KIND_CHANNEL_NAME,
  KIND_CUT,
  KIND_EDIT,
  KIND_PROFILE,
  KIND_PROMPT,
  KIND_REQUEST,
  KIND_STATE,
  KIND_UNREAD,
  KIND_USAGE,
} from "./kinds.ts";
import type { Reference } from "./messages.ts";
import type { Stub } from "./reading.ts";

/** The newest messages a page asks: its size is a proposal for the first measurements (design 5.2). */
export const PAGE = 100;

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
 * found in one pass over `heads`. Of several roots of one key the first is the root; every caller takes it from here but the search, which wants the oldest kind 2 root of the key among the members.
 * Kept for this list while it holds as many headers: a list of headers only grows, and a rewind gives another (`Reading.headers`).
 */
export function threadsOf(heads: readonly Stub[]): ReadonlyMap<string, Thread> {
  const found = kept.get(heads);
  if (found?.read === heads.length) return found.threads;
  const threads = new Map<string, { root: Stub; members: Stub[] }>();
  for (const s of heads) {
    const key = rootKey(s);
    if (isRoot(s) && !threads.has(key)) threads.set(key, { root: s, members: [] });
  }
  for (const s of heads) {
    const { thread, re } = s.h;
    for (const key of new Set([rootKey(s), thread && refKey(thread), re && refKey(re)]))
      if (key) threads.get(key)?.members.push(s);
  }
  kept.set(heads, { read: heads.length, threads });
  return threads;
}

/**
 * The threads of a channel that are open by their headers, by the root's `refKey` (4.3 point 4): the root has a `to` (the thread's bot)
 * and the thread holds a prompt no answer, cut or not-read notice of that bot names, or a request of that bot no edit of that bot names.
 * Wider than the fold on purpose: a reply closes nothing, and the fold alone decides a thread's state over the messages it is given.
 */
export function openThreads(heads: readonly Stub[]): Map<string, readonly Stub[]> {
  const threads = threadsOf(heads);
  const [ended, edited] = [new Set<string>(), new Set<string>()];
  for (const { h } of heads) {
    if (h.re && [KIND_ANSWER, KIND_CUT, KIND_UNREAD].includes(h.kind))
      ended.add(idKey(h.sender) + refKey(h.re));
    if (h.re && h.kind === KIND_EDIT) edited.add(idKey(h.sender) + refKey(h.re));
  }
  const open = new Map<string, readonly Stub[]>();
  for (const [key, { root, members }] of threads) {
    const bot = root.h.to as Uint8Array;
    const waits = members.some(
      ({ h }) =>
        (h.kind === KIND_PROMPT &&
          !ended.has(idKey(bot) + refKey({ device: h.sender, name: h.name }))) ||
        (h.kind === KIND_REQUEST &&
          bytesEqual(h.sender, bot) &&
          !edited.has(idKey(bot) + refKey({ device: bot, name: h.name }))),
    );
    if (waits) open.set(key, members);
  }
  return open;
}

/** The stubs of each sender and kind among `kinds`, oldest first, by kind and sender. */
export function newest(heads: readonly Stub[], kinds: readonly number[]): Map<string, Stub[]> {
  const by = new Map<string, Stub[]>();
  for (const s of heads) {
    if (!kinds.includes(s.h.kind)) continue;
    const key = `${s.h.kind} ${idKey(s.h.sender)}`;
    const list = by.get(key);
    if (list) list.push(s);
    else by.set(key, [s]);
  }
  return by;
}

/**
 * What the start set asks of a channel at its first rest (4.3 point 4): of the person's space every message but a bot's profile or usage
 * a later one of the same bot and kind replaces; of a conversation channel its newest name and each bot's newest state. The open
 * threads join through `openThreads`, each whole.
 */
export function startSet(heads: readonly Stub[], space: boolean): number[] {
  if (space) {
    const old = new Set<number>();
    for (const list of newest(heads, [KIND_PROFILE, KIND_USAGE]).values())
      for (const s of list.slice(0, -1)) old.add(s.position);
    return heads.filter((s) => !old.has(s.position)).map((s) => s.position);
  }
  const names = heads.filter((s) => s.h.kind === KIND_CHANNEL_NAME).at(-1);
  const states = [...newest(heads, [KIND_STATE]).values()].map((l) => l.at(-1) as Stub);
  return [...(names ? [names] : []), ...states].map((s) => s.position);
}

/** The message before the newest of each sender and kind among `kinds` that `reads` does not take: asked once the newest are answered (4.3 point 4), for a newest item that does not read. */
export function fallbacks(
  heads: readonly Stub[],
  kinds: readonly number[],
  reads: (sender: Uint8Array, kind: number) => boolean,
): number[] {
  return [...newest(heads, kinds).values()]
    .filter((l) => l.length > 1 && !reads(l[0]?.h.sender as Uint8Array, l[0]?.h.kind as number))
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
  !isField(s) && s.h.kind !== KIND_STATE;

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
