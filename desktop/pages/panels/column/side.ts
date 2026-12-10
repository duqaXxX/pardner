/**
 * What the main window's right column shows (`SidePanel` of the Swift app; P8 plan 4, "The side column"): the open thread's panel, the
 * Files panel or the GitHub panel, with the moves between them as plain functions. Which one was asked for is a flag of the window, never
 * saved (`shell/state.ts` holds it).
 */
import type { Hex } from "../../shared/reading/ids.ts";
import { senderName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";

/** A panel of a channel's own, beside the open thread's. */
export type Panel = "files" | "github";

export type Side = "thread" | Panel;

/** The panel the person asked for, with the channel it was asked in: a panel belongs to its channel. */
export interface OpenPanel {
  readonly is: Panel;
  readonly channel: Hex;
}

/** Which panels the column's channel offers now. */
export type Offered = Readonly<Record<Panel, boolean>>;

/** The selector's entries: the thread's only while one is open, a panel's only while it is offered; none with no panel to switch to. */
export function sideOptions(hasThread: boolean, offered: Offered): Side[] {
  const panels = (["files", "github"] as const).filter((panel) => offered[panel]);
  if (panels.length === 0) return [];
  return hasThread ? ["thread", ...panels] : panels;
}

/** What the column draws, none for a closed one: the thread's panel needs its thread, another panel its offer. */
export function drawnSide(side: Side, hasThread: boolean, offered: Offered): Side | undefined {
  if (side === "thread") return hasThread ? side : undefined;
  return offered[side] ? side : undefined;
}

/** A header button: its panel, or back to the thread (the column is closed with none) when it was showing. */
export const afterButton = (panel: Panel, shown: Side | undefined): Side =>
  shown === panel ? "thread" : panel;

/** Whether the thread's panel is on screen, and so read: the column shows it and no card covers the window (Swift's `drawnThread`). */
export const drawsThread = (shown: Side | undefined, covered: boolean): boolean =>
  shown === "thread" && !covered;

/** Whether a panel asked in `opened` closes now that the column is in `at`: it stays only for the chosen thread's own channel. */
export const closesOnChange = (opened: Hex, at: Hex, thread: Hex | undefined): boolean =>
  opened !== at && thread !== at;

/**
 * The bot a panel asks: the open thread's, else the first of the channel's set-up bots by name and then id, the order of Swift's channel
 * cards. None in a channel with no bot set up.
 */
export function panelBot(
  reading: ReadingState,
  channel: Hex,
  thread: string | undefined,
): Hex | undefined {
  const held = reading.channels.get(channel);
  if (!held) return undefined;
  const own = thread === undefined ? undefined : held.threads.get(thread)?.bot;
  if (own !== undefined) return own;
  const named = [...held.bound.keys()].map(
    (id) => [senderName(id, reading).toLowerCase(), id] as const,
  );
  named.sort(([a, one], [b, other]) => (a === b ? (one < other ? -1 : 1) : a < b ? -1 : 1));
  return named[0]?.[1];
}

/** Whether the GitHub panel is offered: its setting is on and the bot it would ask says its folder has a GitHub remote. */
export function githubOffered(
  reading: ReadingState,
  setting: boolean,
  channel: Hex | undefined,
  thread: string | undefined,
): boolean {
  if (!setting || channel === undefined) return false;
  const bot = panelBot(reading, channel, thread);
  return bot !== undefined && reading.channels.get(channel)?.github.get(bot) === true;
}
