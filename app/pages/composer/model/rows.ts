/**
 * The rows of the messages on their way (plan 5.4): one for each message not yet read back,
 * a pure function of the entries the store tells the page, the channel's outbox and refused items, and the names the reading holds.
 * The join of a call with its outbox item is by name and by content, so that the same inputs always
 * give the same rows and a restart rebuilds them from the outbox alone. What a panel's composer queued is drawn by that composer alone.
 */
import { rowOf } from "../../../../src/protocol/items.ts";
import type { Entry } from "../../../composer-rules.ts";
import type { Device, OutboxItem } from "../../../host-interface.ts";
import { parseObject, refKey } from "../../shared/reading/ids.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { refusalReason } from "../../shared/sentences.ts";
import { commandLine } from "./control.ts";
import type { Place } from "./place.ts";

export type RowStatus =
  /** `percent` is the share of its files sent, while the outbox item carries files. */
  | { readonly is: "sending"; readonly percent?: number }
  /** The relay holds it and this device has not read it back: nothing more to say. */
  | { readonly is: "sent" }
  /** The call did not queue it; the line says why. */
  | { readonly is: "not-sent"; readonly line: string }
  /** The relay refused it, and why where it said. A refused setting is one that was not saved. */
  | { readonly is: "not-delivered" | "not-saved"; readonly reason?: string };

export interface Row {
  readonly id: string;
  readonly text: string;
  /** The bot a prompt goes to; none for a text. */
  readonly to?: string;
  readonly files: readonly { name: string; type: string }[];
  readonly status: RowStatus;
  /** When this window's Mac sent it; none for an item the outbox alone holds, as after a restart. */
  readonly at?: number;
  /** What `Dismiss` of a failed or refused row asks: the store forgets the entry, the link forgets the refused item. */
  readonly dismiss?: { readonly entry?: string; readonly acknowledge?: string };
}

/** What the panel places of a channel queued, which no other composer of it draws. */
export interface Claims {
  /** The names of what they queued, kept after their entries went. */
  readonly names: ReadonlySet<string>;
  /** Their calls in flight, which the outbox may list before the answer names them: each opens a thread. */
  readonly calling: readonly Entry[];
}

export interface RowsWorld {
  readonly place: Place;
  /** The place's entries, in the order they were made. */
  readonly entries: readonly Entry[];
  /** `ChannelsState.outboxes` of the place's channel. */
  readonly outbox: readonly OutboxItem[];
  /** `ChannelsState.undelivered` of the place's channel: the refused items, which the link keeps until they are acknowledged. */
  readonly undelivered: readonly OutboxItem[];
  /** The names of the messages the reading holds in the channel. */
  readonly held: ReadonlySet<string>;
  /** The names an outbox listing has held (`noteSeen`): one of them that is listed no more was read back. */
  readonly seen: ReadonlySet<string>;
  /** The names of refused items the owner closed. */
  readonly dismissed: ReadonlySet<string>;
  /** What the channel's panels queued, for a place that is no panel's. */
  readonly claims?: Claims;
  /** The device a refusal's reason names; the Mac where none. */
  readonly device?: Device | undefined;
}

/** The names of the messages the reading holds in `channel`. */
export const heldNames = (reading: ReadingState, channel: string): Set<string> =>
  new Set(reading.channels.get(channel)?.messages.map((m) => m.name));

/** `seen` with the names of the items the outbox lists now (a refused one is told by the other list); the same set when none is new. */
export function noteSeen(
  seen: ReadonlySet<string>,
  outbox: readonly OutboxItem[],
): ReadonlySet<string> {
  const added = outbox.filter((item) => item.state !== "refused" && !seen.has(item.name));
  return added.length === 0 ? seen : new Set([...seen, ...added.map((item) => item.name)]);
}

/** The words of a row's status: nothing for a message that is sent and waits to be read back. */
export function statusWords(status: RowStatus): string | undefined {
  switch (status.is) {
    case "sending":
      return status.percent === undefined ? "Sending…" : `Sending… ${status.percent}%`;
    case "sent":
      return undefined;
    case "not-sent":
      return "Not sent.";
    case "not-delivered":
    case "not-saved": {
      const said = status.is === "not-saved" ? "Not saved." : "Not delivered.";
      return status.reason === undefined ? said : `${said} ${status.reason}`;
    }
  }
}

const shownText = (fields: Record<string, unknown> | undefined) =>
  typeof fields?.text === "string"
    ? fields.text
    : typeof fields?.markdown === "string"
      ? fields.markdown
      : "";

/** The row of the field table of the message an entry sent: a prompt to its bot, or a text. */
const rowOfEntry = (entry: Entry) => (entry.label === undefined ? "text" : "prompt");

/**
 * Whether an outbox item is this place's to draw: a text or a prompt with its thread's key, or a `set` or a `stop` of the thread's
 * the relay refused; never a reply, a panel's request, a click on a path or another place's.
 */
function drawn(place: Place, item: OutboxItem, text: string, refused: boolean) {
  if (place.panel) return false; // the panel's composer draws only what its own calls queued
  const row = rowOf(item);
  if (row === "control") {
    if (!refused || text === "") return false;
  } else if (item.re !== undefined || (row !== "text" && row !== "prompt")) return false;
  return (item.thread && refKey(item.thread)) === place.thread;
}

const percentOf = (item: OutboxItem): number | undefined => {
  if (item.state !== "waiting" || item.sent === undefined || !item.size || item.size < 0)
    return undefined;
  // The nudge keeps an exact share (29 of 100 is 28.999999999999996) from losing a point.
  return Math.floor(Math.min(1, Math.max(0, item.sent / item.size)) * 100 + 1e-9);
};

const waiting = (item: OutboxItem): RowStatus => {
  if (item.state === "sent") return { is: "sent" };
  const percent = percentOf(item);
  return percent === undefined ? { is: "sending" } : { is: "sending", percent };
};

/** The rows to draw above the composer: the items that no entry holds first (a restart's, in the order the link told them), then the entries in the order they were sent. */
export function pendingRows(world: RowsWorld): Row[] {
  const { place, entries, held } = world;
  const items = [
    ...new Map([...world.undelivered, ...world.outbox].map((i) => [i.name, i])).values(),
  ];
  const refused = new Set(world.undelivered.map((item) => item.name));
  const isRefused = (item: OutboxItem) => item.state === "refused" || refused.has(item.name);
  const byName = new Map(items.map((item) => [item.name, item]));
  const claimed = new Set(entries.flatMap((entry) => (entry.name ? [entry.name] : [])));
  const calling = entries.filter((entry) => entry.phase === "calling");
  const rows: Row[] = [];
  const notDeliveredAs = (item: OutboxItem | undefined): RowStatus => {
    const reason = refusalReason(item?.code, world.device);
    const set = item && rowOf(item) === "control" && parseObject(item.content)?.do === "set";
    return { is: set ? "not-saved" : "not-delivered", ...(reason !== undefined && { reason }) };
  };
  for (const item of items) {
    if (claimed.has(item.name) || world.dismissed.has(item.name)) continue;
    const fields = parseObject(item.content);
    const text = rowOf(item) === "control" ? commandLine(fields ?? {}) : shownText(fields);
    if (!drawn(place, item, text, isRefused(item))) continue;
    // Whether a call still to answer made this item.
    const same = (entry: Entry) =>
      rowOfEntry(entry) === rowOf(item) && entry.label === item.to && entry.text === text;
    const thread = item.thread && refKey(item.thread);
    if (
      world.claims?.names.has(item.name) ||
      (thread === undefined && world.claims?.calling.some(same))
    )
      continue;
    const row = {
      id: `item-${item.name}`,
      text,
      files: item.files,
      ...(item.to && { to: item.to }),
    };
    if (isRefused(item)) {
      // A refusal told inside the call that queues it comes before the answer names it: it waits for the answer.
      if (calling.length === 0)
        rows.push({ ...row, status: notDeliveredAs(item), dismiss: { acknowledge: item.name } });
      continue;
    }
    if (held.has(item.name)) continue;
    // The call that queued it is still to answer: its row stands for it.
    if (calling.some(same)) continue;
    rows.push({ ...row, status: waiting(item) });
  }
  for (const entry of entries) {
    if (entry.elsewhere && entry.phase !== "failed") continue;
    const item = entry.name === undefined ? undefined : byName.get(entry.name);
    const base = {
      id: entry.id,
      text: entry.text,
      files: entry.files ?? item?.files ?? [],
      ...(entry.label && { to: entry.label }),
      ...(entry.at !== undefined && { at: entry.at }),
    };
    const notDelivered = (): Row => ({
      ...base,
      status: notDeliveredAs(item),
      dismiss: { entry: entry.id, ...(entry.name && { acknowledge: entry.name }) },
    });
    if (entry.phase === "failed") {
      rows.push({
        ...base,
        status: { is: "not-sent", line: entry.line ?? "" },
        dismiss: { entry: entry.id },
      });
    } else if (entry.phase === "refused" || (item && isRefused(item))) {
      rows.push(notDelivered());
    } else if (!entry.control) {
      // A word of the daemon's is drawn only when it failed or was refused.
      if (entry.phase === "calling" || entry.name === undefined)
        rows.push({ ...base, status: { is: "sending" } });
      else if (held.has(entry.name)) continue;
      else if (item) rows.push({ ...base, status: waiting(item) });
      // Listed once and listed no more: read back, which the outbox drops an item for, or refused, which it tells.
      else if (!world.seen.has(entry.name)) rows.push({ ...base, status: { is: "sending" } });
    }
  }
  return rows;
}
