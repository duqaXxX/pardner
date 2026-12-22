/**
 * Which messages a search opens (message search design 3.1), chosen from the headers of the stubs, the same code for any driver. Pure: it reads
 * headers and answers positions.
 */

import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { MessageHeader, Reference } from "./messages.ts";
import { membersOf, type Thread, threadsOf } from "./paging.ts";
import type { Stub } from "./reading.ts";

// The kinds a search reads (S7): a text, a prompt, the whole answer and a request. A part (4) joins them while no answer closes it.
const KIND_TEXT = 1;
const KIND_PROMPT = 2;
const KIND_PART = 4;
const KIND_ANSWER = 5;
const KIND_REQUEST = 9;
const KINDS = new Set([KIND_TEXT, KIND_PROMPT, KIND_ANSWER, KIND_REQUEST]);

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
   * The position of `thread`'s root: the oldest kind 2 stub with no thread whose key is the thread's, among the stubs held; absent when none is. A position and never
   * the stub's `to`, which is the relay's word until the root is fetched and checked: the root's signed `to` reaches the page only with the root's `found`.
   */
  root?: number;
  sender: MessageHeader["sender"];
  time: number;
  kind: number;
  name: MessageHeader["name"];
}

/**
 * The candidates among the stubs of one conversation channel, or of the thread rooted at `root` (`membersOf`, as a page counts them), ascending: the kinds
 * of S7, a kind 4 part only while no kind 5 stub is the answer its `re` names (a stopped turn leaves its parts and no answer), and the filters. A candidate
 * of a thread carries the position of the thread's root among all of `heads`, whatever the filters keep, so that a reader can open the root beside it.
 */
export function candidatesOf(
  heads: readonly Stub[],
  filters: SearchFilters,
  root?: Reference,
): SearchCandidate[] {
  const closed = new Set(
    heads
      .filter((s) => s.h.kind === KIND_ANSWER)
      .map((s) => refKey({ device: s.h.sender, name: s.h.name })),
  );
  const from = new Set((filters.from ?? []).map(idKey));
  // Built on the first candidate that has a thread: a channel of loose messages never pays for it.
  let threads: Map<string, Thread> | undefined;
  const roots = new Map<string, number | undefined>();
  /** The oldest stub that is the kind 2 root of the key `thread` names: `threadsOf` lists by `heads` order, and a kind 1 or 11 stub with a `to` opens a thread there too. */
  const rootOf = (thread: Reference): number | undefined => {
    const key = refKey(thread);
    if (!roots.has(key)) {
      threads ??= threadsOf(heads);
      roots.set(
        key,
        threads
          .get(key)
          ?.members.find(
            ({ h }) =>
              h.kind === KIND_PROMPT &&
              !h.thread &&
              refKey({ device: h.sender, name: h.name }) === key,
          )?.position,
      );
    }
    return roots.get(key);
  };
  return (root ? membersOf(heads, root) : heads)
    .filter(
      ({ h }) =>
        (KINDS.has(h.kind) || (h.kind === KIND_PART && !(h.re && closed.has(refKey(h.re))))) &&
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
        kind: h.kind,
        name: h.name,
      };
    });
}
