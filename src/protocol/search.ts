/**
 * Which messages a search opens (message search design 3.1), chosen from the headers of the stubs, the same code for any driver. Pure: it reads
 * headers and answers positions.
 */

import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { beginsThread, rowOf, searched } from "./items.ts";
import type { MessageHeader, Reference } from "./messages.ts";
import { membersOf, rootKey, type Thread, threadsOf } from "./paging.ts";
import type { Stub } from "./reading.ts";
import { type RowName, TABLE } from "./table.ts";

/** The filters of a run: `from` the sender devices that pass (none named, no filter) and `since` the lowest `time` of a header. */
export interface SearchFilters {
  from?: readonly Uint8Array[];
  since?: number;
}

/** What a search needs of a candidate before it opens it: where it is and what its clear header says. */
export interface SearchCandidate {
  position: number;
  channel: MessageHeader["channel"];
  thread?: Reference;
  /**
   * The position of `thread`'s root: the oldest prompt's stub with no thread whose key is the thread's, among the stubs held; absent when none is. A position and never
   * the stub's `to`, which is the relay's word until the root is fetched and checked: the root's signed `to` reaches the page only with the root's `found`.
   */
  root?: number;
  sender: MessageHeader["sender"];
  time: number;
  row: RowName;
  name: MessageHeader["name"];
}

/**
 * The candidates among the stubs of one conversation channel, or of the thread rooted at `root` (`membersOf`, as a page counts them), ascending: the rows
 * the table has a search open (`searched`) that pass the filters. A candidate
 * of a thread carries the position of the thread's root among all of `heads`, whatever the filters keep, so that a reader can open the root beside it.
 */
export function candidatesOf(
  heads: readonly Stub[],
  filters: SearchFilters,
  root?: Reference,
  rows: typeof TABLE = TABLE,
): SearchCandidate[] {
  const opened = new Set<RowName | undefined>(
    (Object.keys(rows) as RowName[]).filter((name) => searched(name, rows)),
  );
  const from = new Set((filters.from ?? []).map(idKey));
  // Built on the first candidate that has a thread: a channel of loose messages never pays for it.
  let threads: ReadonlyMap<string, Thread> | undefined;
  const roots = new Map<string, number | undefined>();
  /** The oldest stub that is the prompt's root of the key `thread` names: `threadsOf` lists by `heads` order, and another stub with a `to` opens a thread there too. */
  const rootOf = (thread: Reference): number | undefined => {
    const key = refKey(thread);
    if (!roots.has(key)) {
      threads ??= threadsOf(heads);
      roots.set(
        key,
        threads.get(key)?.members.find((s) => beginsThread(s.h) && rootKey(s) === key)?.position,
      );
    }
    return roots.get(key);
  };
  return (root ? membersOf(heads, root) : heads)
    .filter(
      ({ h }) =>
        opened.has(rowOf(h, rows)) &&
        (!from.size || from.has(idKey(h.sender))) &&
        h.time >= (filters.since ?? 0),
    )
    .map(({ position, h }) => {
      const root = h.thread && rootOf(h.thread);
      return {
        position,
        channel: h.channel,
        ...(h.thread && { thread: h.thread }),
        ...(root !== undefined && { root }),
        sender: h.sender,
        time: h.time,
        row: rowOf(h, rows) as RowName,
        name: h.name,
      };
    });
}
