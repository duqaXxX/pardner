/**
 * Which messages a search opens (message search design 3.1), chosen from the headers of the stubs, the same code for any driver. Pure: it reads
 * headers and answers positions.
 */

import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { MessageHeader, Reference } from "./messages.ts";
import { membersOf } from "./paging.ts";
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
  sender: MessageHeader["sender"];
  time: number;
  kind: number;
  name: MessageHeader["name"];
}

/**
 * The candidates among the stubs of one conversation channel, or of the thread rooted at `root` (`membersOf`, as a page counts them), ascending: the kinds
 * of S7, a kind 4 part only while no kind 5 stub is the answer its `re` names (a stopped turn leaves its parts and no answer), and the filters.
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
  return (root ? membersOf(heads, root) : heads)
    .filter(
      ({ h }) =>
        (KINDS.has(h.kind) || (h.kind === KIND_PART && !(h.re && closed.has(refKey(h.re))))) &&
        (!from.size || from.has(idKey(h.sender))) &&
        h.time >= (filters.since ?? 0),
    )
    .map(({ position, h }) => ({
      position,
      channel: h.channel,
      ...(h.thread && { thread: h.thread }),
      sender: h.sender,
      time: h.time,
      kind: h.kind,
      name: h.name,
    }));
}
