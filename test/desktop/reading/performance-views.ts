/**
 * What the reading performance cases build (`performance.test.ts` checks what they leave, `performance.bench.ts` times them): synthetic views typed
 * as `MessageView` (those of `performance-corpus.ts`, and the ones Node alone builds) and the fold as the store runs it, in batches of the link's `GET_MAX`.
 */
import { toHex } from "../../../app/pages/shared/reading/ids.ts";
import {
  emptyReading,
  type ReadingState,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { ALICE, BOT, type Reference, refOf, threadViews, view } from "./performance-corpus.ts";

export * from "./performance-corpus.ts";

export const hexRef = (r: Reference) => toHex(r.device) + toHex(r.name);

/** The state after the views, folded in batches of `size` (the link's `GET_MAX`), as the store folds them. */
export function fold(
  views: MessageView[],
  size = 256,
  from: ReadingState = emptyReading(),
): ReadingState {
  let state = from;
  for (let i = 0; i < views.length; i += size) {
    const batch = views.slice(i, i + size);
    state = takeViews(state, batch);
  }
  return state;
}

/** 1,000 channels of 10 messages each: the start set. */
export const startSet = (): MessageView[] =>
  Array.from({ length: 1000 }, (_, c) =>
    Array.from({ length: 10 }, (_, i) => {
      const v = view({ channel: 0, position: 1 + i });
      const id = new Uint8Array(32);
      new DataView(id.buffer).setUint32(0, c + 1);
      return { ...v, channel: id };
    }),
  ).flat();

/** A channel of 10,000 messages: a session thread of 5,000 lines (its root named `root`) and 100 other threads of 50. */
export function sessionChannel(): { base: ReadingState; root: Reference } {
  const root = refOf(1, ALICE, 1);
  const session = [
    view({ channel: 1, position: 1, row: "prompt", to: BOT, text: { text: "go" } }),
    view({
      channel: 1,
      position: 2,
      row: "started",
      sender: BOT,
      re: root,
      thread: root,
      text: {},
    }),
    ...Array.from({ length: 4998 }, (_, i) =>
      view({ channel: 1, position: 3 + i, thread: root, text: { markdown: `line ${i}` } }),
    ),
  ];
  const others = Array.from({ length: 100 }, (_, i) => threadViews(1, 5001 + i * 50, 50)).flat();
  return { base: fold([...session, ...others]), root };
}

/** The part `i` of a streamed answer, to the session thread `root`. */
export const streamedPart = (root: Reference, i: number): MessageView =>
  view({
    channel: 1,
    position: 10_001 + i,
    row: "piece",
    sender: BOT,
    // The turn's start, at position 2 of `sessionChannel`.
    re: refOf(1, BOT, 2),
    thread: root,
    text: { at: 0, markdown: `part ${i} ` },
  });
