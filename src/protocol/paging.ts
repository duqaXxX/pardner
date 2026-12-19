/**
 * Which messages the app asks of the relay, chosen from the headers of the stubs (paged-history design 4.3 point 4, 5.2, 5.3),
 * the same code for any driver. Pure: it reads headers and answers positions.
 */

import { bytesEqual } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { FieldSlot } from "./fields.ts";
import {
  KIND_CHANNEL_NAME,
  KIND_PROFILE,
  KIND_STATE,
  KIND_USAGE,
  type Reference,
} from "./messages.ts";
import type { Stub } from "./reading.ts";

// The conversation kinds of 6.4's table the rules below read.
const KIND_PROMPT = 2;
const KIND_PART = 4;
const KIND_ANSWER = 5;
const KIND_CUT = 6;
const KIND_UNREAD = 7;
const KIND_REQUEST = 9;
const KIND_EDIT = 11;

/** The newest messages a page asks: its size is a proposal for the first measurements (design 5.2). */
export const PAGE = 100;
/** The newest messages of a thread's digest (thread state design 5), to be confirmed by a measurement. */
export const DIGEST = 10;

const rootKey = (s: Stub): string => refKey({ device: s.h.sender, name: s.h.name });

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

/**
 * Every root of a channel (a header with a `to` and no `thread`) by its `refKey`, with the messages of its thread as `membersOf` has them,
 * found in one pass over `heads`.
 */
export function threadsOf(heads: readonly Stub[]): Map<string, Stub[]> {
  const roots = new Map<string, Stub[]>();
  for (const s of heads) if (s.h.to && !s.h.thread) roots.set(rootKey(s), []);
  for (const s of heads) {
    const { thread, re } = s.h;
    for (const key of new Set([rootKey(s), thread && refKey(thread), re && refKey(re)]))
      if (key) roots.get(key)?.push(s);
  }
  return roots;
}

/**
 * The threads of a channel that are open by their headers, by the root's `refKey` (4.3 point 4): the root has a `to` (the thread's bot)
 * and the thread holds a prompt no answer, cut or not-read notice of that bot names, or a request of that bot no edit of that bot names.
 * Wider than the fold on purpose: a reply closes nothing, and the fold alone decides a thread's state over the messages it is given.
 */
export function openThreads(heads: readonly Stub[]): Map<string, Stub[]> {
  const roots = threadsOf(heads);
  const [ended, edited] = [new Set<string>(), new Set<string>()];
  for (const { h } of heads) {
    if (h.re && [KIND_ANSWER, KIND_CUT, KIND_UNREAD].includes(h.kind))
      ended.add(idKey(h.sender) + refKey(h.re));
    if (h.re && h.kind === KIND_EDIT) edited.add(idKey(h.sender) + refKey(h.re));
  }
  const open = new Map<string, Stub[]>();
  for (const [key, members] of roots) {
    const bot = (members.find((s) => rootKey(s) === key) as Stub).h.to as Uint8Array;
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

/** The newest stub of each sender among those of `kinds`, and the one before it: what the start set takes of a bot's state, profile and usage. */
function newest(heads: readonly Stub[], kinds: readonly number[]): Map<string, Stub[]> {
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

/**
 * The roots a page asks or keeps under it (thread fields design 6 point 1), as `refKey`s: each message at `positions`, and each root `held`
 * holds that one of them names by its `thread`.
 */
export function pageRoots(
  heads: readonly Stub[],
  positions: readonly number[],
  held: (position: number) => boolean,
): Set<string> {
  const asked = new Set(positions);
  const at = new Map(heads.map((s) => [rootKey(s), s]));
  const roots = new Set<string>();
  for (const s of heads) {
    if (!asked.has(s.position)) continue;
    roots.add(rootKey(s));
    const top = s.h.thread && at.get(refKey(s.h.thread));
    if (top && held(top.position)) roots.add(rootKey(top));
  }
  return roots;
}

/** What a page asks (5.2, 5.3), the lowest position of its newest messages (the new floor) and whether nothing older is left to ask. */
export interface Page {
  positions: number[];
  lowest: number | undefined;
  done: boolean;
}

/**
 * `seeds` and what they name, and so on down, among the messages below `floor` that `asks` takes (5.2's closure): what a message's `re`
 * names (directly, or the prompt whose answer a part names) and, when `threads` is set, the root it names by its `thread`, unless `isField`
 * says it is a field message (thread fields design 6 point 6). A page walks it from its newest messages and a drop from the messages it
 * keeps (5.4). Positions, the seeds' included.
 */
export function closureOf(
  heads: readonly Stub[],
  floor: number,
  seeds: readonly Stub[],
  asks: (s: Stub) => boolean,
  answerOf: (prompt: Stub) => string,
  isField: (s: Stub) => boolean,
  threads = true,
): Set<number> {
  const positions = new Set(seeds.map((s) => s.position));
  const byRef = new Map(heads.filter((s) => s.position < floor).map((s) => [rootKey(s), s]));
  const answers = new Map<string, Stub>();
  let filled = false; // the prompts' answer names are made once, at the first part
  const named = (s: Stub): (Stub | undefined)[] => {
    const { re, thread, kind } = s.h;
    if (kind === KIND_PART && !filled) {
      filled = true;
      for (const p of heads)
        if (p.h.kind === KIND_PROMPT && p.position < floor) answers.set(answerOf(p), p);
    }
    const at = (r: Reference | undefined) => (r ? byRef.get(refKey(r)) : undefined);
    // A field's root comes with the root's own page (thread fields design 6 point 6): a field held today keeps no old root, and a page never brings one.
    const root = threads && !isField(s) ? at(thread) : undefined;
    return [at(re), re ? answers.get(idKey(re.name)) : undefined, root];
  };
  const queue = [...seeds];
  for (let s = queue.shift(); s; s = queue.shift())
    for (const n of named(s))
      if (n && asks(n) && !positions.has(n.position)) {
        positions.add(n.position);
        queue.push(n);
      }
  return positions;
}

/**
 * The page of a channel, or of the thread rooted at `root`: the newest `count` messages below `floor` that `held` does not hold, with
 * the messages their `re` names (directly, or the prompt whose answer a part names) and, in a channel, the root each names by its
 * `thread`, and so on down, below the floor. A thread's page keeps to the thread's members and always asks its root. Ascending, so that a named message is
 * taken before what names it and a deletion's closure through `re` is fed in order (A2). `answerOf` gives the name a prompt's answer has.
 * A field message (`isField`) takes none of the `count` places and leaves nothing older to ask: it comes with its root (thread fields design 6 point 6).
 */
export function pageOf(
  heads: readonly Stub[],
  floor: number,
  held: (position: number) => boolean,
  answerOf: (prompt: Stub) => string,
  isField: (s: Stub) => boolean,
  root?: Reference,
  count = PAGE,
): Page {
  const members = root && new Set(membersOf(heads, root).map((s) => s.position));
  const asks = (s: Stub) => !held(s.position) && (!members || members.has(s.position));
  const below = heads.filter((s) => s.position < floor && asks(s) && !isField(s));
  const newer = below.slice(-count);
  const lowest = newer[0]?.position;
  const positions = closureOf(heads, floor, newer, asks, answerOf, isField, !members);
  const top = root && members && heads.find((s) => rootKey(s) === refKey(root));
  if (top && asks(top)) positions.add(top.position);
  return {
    positions: [...positions].sort((a, b) => a - b),
    lowest,
    done: below.length <= count,
  };
}

/**
 * The digest of the thread rooted at `root` (thread state design 5), what a board row reads of it: its opening message, the newest field
 * message of each slot and sender, and its newest `DIGEST` other messages with what their `re` name, chosen as a thread's page chooses its
 * own. `members` are the thread's (`threadsOf`); only those `among` takes are chosen. Positions, ascending.
 */
export function digestOf(
  members: readonly Stub[],
  root: Reference,
  among: (s: Stub) => boolean,
  answerOf: (prompt: Stub) => string,
  slotOf: (s: Stub) => FieldSlot | undefined,
): number[] {
  const taken = members.filter(among);
  const isField = (s: Stub) => slotOf(s) !== undefined;
  const page = pageOf(taken, Infinity, () => false, answerOf, isField, root, DIGEST);
  const fields = newestFields(taken, new Set([refKey(root)]), slotOf).map((s) => s.position);
  return [...new Set([...page.positions, ...fields])].sort((a, b) => a - b);
}
