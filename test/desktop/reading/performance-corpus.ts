/**
 * The messages of the reading performance cases that a page of the app builds too (`performance-window.bench.ts`), so that Node and the page
 * time the same corpus: synthetic views typed as `MessageView`. No Node import.
 */
import type { MessageView } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";

const filled = (value: number, length: number): Uint8Array => new Uint8Array(length).fill(value);

export const ALICE = 2;
export const BOT = 3;
const BASE_TIME = 1_700_000_000_000;

export interface Reference {
  device: Uint8Array;
  name: Uint8Array;
}

/** The name of the message at `position` of channel `channel`: unique for the 4 billion positions of a channel. */
const nameOf = (channel: number, position: number): Uint8Array => {
  const name = filled(channel, 16);
  new DataView(name.buffer).setUint32(0, position);
  return name;
};

export const refOf = (channel: number, sender: number, position: number): Reference => ({
  device: filled(sender, 32),
  name: nameOf(channel, position),
});

interface Made {
  channel: number;
  position: number;
  /** The field table's row: a text when none is named. */
  row?: RowName;
  sender?: number;
  to?: number;
  re?: Reference;
  thread?: Reference;
  text?: unknown;
}

/** The view of one message of channel `m.channel`. */
export function view(m: Made): MessageView {
  const sender = m.sender ?? ALICE;
  return {
    do: "message",
    position: m.position,
    channel: filled(m.channel, 32),
    sender: filled(sender, 32),
    name: nameOf(m.channel, m.position),
    epoch: filled(9, 32),
    time: BASE_TIME + m.position * 1000,
    ...head(m.row ?? "text"),
    blobs: [],
    again: false,
    ...(m.to !== undefined && { to: filled(m.to, 32) }),
    ...(m.re && { re: m.re }),
    ...(m.thread && { thread: m.thread }),
    files: [],
    text: JSON.stringify(m.text ?? { markdown: "m" }),
  };
}

/** A thread of `size` messages: its root, a text of the person's own with no thread, then lines that name it. */
export function threadViews(channel: number, first: number, size: number): MessageView[] {
  const root = refOf(channel, ALICE, first);
  return Array.from({ length: size }, (_, i) =>
    view({ channel, position: first + i, ...(i > 0 && { thread: root }) }),
  );
}

/** 10,000 messages in one channel: 200 threads of 50, a thread within one page of 250. */
export const BIG = 10_000;
export const bigViews = (): MessageView[] =>
  Array.from({ length: BIG / 50 }, (_, i) => threadViews(1, 1 + i * 50, 50)).flat();

/** The pages of `bigViews`, newest first: 40 of 250. */
export const olderPages = (): MessageView[][] => {
  const views = bigViews();
  return Array.from({ length: 40 }, (_, p) => views.slice(p * 250, (p + 1) * 250)).reverse();
};
