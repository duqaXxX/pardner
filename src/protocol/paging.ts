/**
 * What the headers of the stubs say: the threads of a channel, what holds one open, and what the start set asks by position
 * (paged-history design 4.3 point 4), the same code for any driver.
 */

import { bytesEqual } from "./bytes.ts";
import type { Held } from "./deletion.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { fieldSlot } from "./fields.ts";
import { rowOf, unprompted } from "./items.ts";
import type { Reference } from "./messages.ts";
import type { Bytes } from "./platform.ts";
import { Names } from "./profile.ts";
import type { Stub } from "./reading.ts";
import type { RowName } from "./table.ts";

/** Whether a header's writer may send its row, into a channel of its class and naming what it names (`rowRule`); a row the table does not hold, any may. A header of one that may not is not read (messages design 8). */
export type Written = (s: Stub) => boolean;

/** The key a stub has as the root of a thread, and by which any item is named. */
export const rootKey = (s: Stub): string => refKey({ device: s.h.sender, name: s.h.name });

// Nothing makes a name unique among one sender's messages, so a key can name a stub that is no root beside the one that is.
/** Whether a stub is addressed and outside any thread, as the prompt that roots one is. */
const isRoot = (s: Stub): boolean => !!s.h.to && !s.h.thread;

// A start of a turn no prompt opened, outside any thread: it roots one, whose bot is its writer.
const rootsTurn = (s: Stub): boolean => unprompted(s.h) && !s.h.thread;

/** The bot of the thread `s` roots by its header: the one it is addressed to, or the writer of a turn no prompt opened; `undefined` when it roots none. */
export const rootBot = (s: Stub): Bytes | undefined =>
  isRoot(s) || rootsTurn(s) ? (s.h.to ?? s.h.sender) : undefined;

/** The item `s` ends, by `refKey`: `undefined` unless it has `closes` and its writer may send it. */
export const ends = (s: Stub, written: Written): string | undefined =>
  s.h.closes && s.h.re && written(s) ? refKey(s.h.re) : undefined;

/** What `s` ends, as its sender and the item its `re` names: `undefined` where `ends` is. */
export const endedBy = (s: Stub, written: Written): string | undefined => {
  const of = ends(s, written);
  return of === undefined ? undefined : idKey(s.h.sender) + of;
};

/** Whether an item of the thread's bot with this header holds its thread open until it is ended: a request, a line or a start of a turn no prompt opened. */
export const holdsUntilEnded = (h: Stub["h"]): boolean => {
  const row = rowOf(h);
  return row === "request" || row === "line" || unprompted(h);
};

/**
 * Whether `s` says the state, `Done` or not, of the thread it names: a `state` field that its writer may send (thread state
 * design 5). Of a thread's, the newest by position counts.
 */
export const saysState = (s: Stub, written: Written): boolean =>
  fieldSlot(s.h) === "state" && written(s);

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
 * Whether a message holds its thread, of `bot`, open (messages design 6): a prompt, a request, a line or a start of a turn
 * no prompt opened that the bot has not ended. An item is ended by one with `closes` of the bot that names it; a prompt also
 * by the end of the start that names it, and, with no start known, by an item of `erased` of the bot that names it,
 * which says started and over. What ends an item must be in `heads`, and wherever it is placed it ends every copy of the
 * name. What its writer may not send holds no thread open and ends nothing. `begun` is the starts known beside `heads`, by
 * the sender and the prompt (`idKey`, `refKey`). `over` says whether the item `name` of `bot` is ended, or a turn of it.
 */
export function holding(
  heads: readonly Stub[],
  written: Written,
  erased: readonly Held[] = [],
  begun: readonly [prompt: string, starts: readonly string[]][] = [],
): ((s: Stub, bot: Bytes) => boolean) & { over: (name: string, bot: Bytes) => boolean } {
  const ended = new Set<string>();
  // By the sender and what a start names, the starts.
  const starts = new Map(begun.filter(([, of]) => of.length > 0));
  for (const s of heads) {
    const { h } = s;
    const end = endedBy(s, written);
    if (end) ended.add(end);
    if (rowOf(h) !== "started" || !h.re || !written(s)) continue;
    const named = idKey(h.sender) + refKey(h.re);
    starts.set(named, [...(starts.get(named) ?? []), rootKey(s)]);
  }
  const told = new Set(erased.map((e) => e.re && idKey(e.sender) + refKey(e.re)));
  const over = (name: string, bot: Bytes): boolean => {
    const by = idKey(bot);
    return ended.has(by + name) || !!starts.get(by + name)?.some((of) => ended.has(by + of));
  };
  const holds = (s: Stub, bot: Bytes): boolean => {
    if (!written(s)) return false;
    const { h } = s;
    const at = rootKey(s);
    if (rowOf(h) === "prompt") {
      const named = idKey(bot) + at;
      return !over(at, bot) && (starts.has(named) || !told.has(named));
    }
    // A request and a line are the thread's bot's; so is a start of a turn that names no prompt.
    return holdsUntilEnded(h) && bytesEqual(h.sender, bot) && !ended.has(idKey(bot) + at);
  };
  return Object.assign(holds, { over });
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
 * newest state. The open threads join by their records, each whole.
 */
export function startSet(heads: readonly Stub[], space: boolean, written: Written): number[] {
  if (space) {
    const old = new Set<number>();
    for (const list of newest(heads, ["profile", "usage"]).values())
      for (const s of list.slice(0, -1)) old.add(s.position);
    return heads.filter((s) => !old.has(s.position)).map((s) => s.position);
  }
  const name = channelNames(heads, written).at(-1);
  const states = [...newest(heads, ["channel"]).values()].map((l) => l.at(-1) as Stub);
  return [...(name ? [name] : []), ...states].map((s) => s.position);
}

// The names of a conversation channel that their writer may send, oldest first, each where `Names` counts it.
function channelNames(heads: readonly Stub[], written: Written): Stub[] {
  const names = new Names();
  const sent = heads.filter((s) => rowOf(s.h) === "channel-name" && written(s));
  for (const s of sent) names.see(s.position, s.h);
  const places = names.places();
  return sent.filter((s) => places.has(s.position));
}

/**
 * The message before the newest of what `startSet` takes the newest of, where `reads` does not take that one: asked once the newest are
 * answered (4.3 point 4). Of the space a bot's profile and usage; of a conversation channel its name and each bot's state.
 */
export function fallbacks(
  heads: readonly Stub[],
  space: boolean,
  written: Written,
  reads: (sender: Uint8Array, row: RowName) => boolean,
): number[] {
  const lists = space
    ? [...newest(heads, ["profile", "usage"]).values()]
    : [channelNames(heads, written), ...newest(heads, ["channel"]).values()];
  return lists
    .filter((l) => {
      const first = l[0] as Stub;
      return l.length > 1 && !reads(first.h.sender, rowOf(first.h) as RowName);
    })
    .map((l) => (l.at(-2) as Stub).position);
}
