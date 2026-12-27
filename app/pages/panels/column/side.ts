/**
 * What the main window's right column shows (P8 plan 4, "The side column"): the open thread's panel or the
 * Files panel, with the moves between them as plain functions. Which one was asked for is a flag of the window, never
 * saved (`shell/state.ts` holds it). And the bot each view of a channel asks: a panel here, the repository view in the centre.
 */
import type { Hex } from "../../shared/reading/ids.ts";
import { orderedBots } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { panelServed } from "../exchange/exchange.ts";

/** A panel of a channel's own, beside the open thread's. */
export type Panel = "files";

export type Side = "thread" | Panel;

/** The panel the person asked for, with the channel it was asked in: a panel belongs to its channel. */
export interface OpenPanel {
  readonly is: Panel;
  readonly channel: Hex;
}

/** Which panels the column's channel offers now. */
export type Offered = Readonly<Record<Panel, boolean>>;

/** What the column draws, none for a closed one: the thread's panel needs its thread, another panel its offer. */
export function drawnSide(side: Side, hasThread: boolean, offered: Offered): Side | undefined {
  if (side === "thread") return hasThread ? side : undefined;
  return offered[side] ? side : undefined;
}

/** A view's button, of the channel's header or of the column's head: its panel, or back to the thread (the column is closed with none) when it was showing. */
export const afterButton = (panel: Panel, shown: Side | undefined): Side =>
  shown === panel ? "thread" : panel;

/** Whether the thread's panel is on screen, and so read: the column shows it and no card covers the window. */
export const drawsThread = (shown: Side | undefined, covered: boolean): boolean =>
  shown === "thread" && !covered;

/** Whether a panel asked in `opened` closes now that the column is in `at`: it stays only for the chosen thread's own channel. */
export const closesOnChange = (opened: Hex, at: Hex, thread: Hex | undefined): boolean =>
  opened !== at && thread !== at;

/**
 * The bot a panel asks: the open thread's, else the first of the channel's set-up bots by name and then id, the order of the channel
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
  return orderedBots(held.bound.keys(), reading)[0]?.id;
}

/** Whether `bot`'s state flags the channel's folder `github`: its repository has a code host. */
export const flagsGithub = (reading: ReadingState, channel: Hex, bot: Hex): boolean =>
  reading.channels.get(channel)?.github.get(bot) === true;

/** Whether `bot` reads a card's content: one of before the cards lists no `github-item`, one whose profile is not read yet may. */
export const opensItems = (reading: ReadingState, bot: Hex): boolean =>
  panelServed(reading.profiles, bot, "github-item") !== false;

/**
 * The bot the channel's repository view asks: the first by name whose state says its folder has a repository, with a code host
 * (`github`) or without (`repository`). Not `panelBot`, whose first bot may have none while another has, and never a removed bot,
 * whose state stays as it last told it. None: the channel has no view.
 */
export function repositoryBot(reading: ReadingState, channel: Hex): Hex | undefined {
  const held = reading.channels.get(channel);
  if (!held) return undefined;
  return orderedBots(held.bound.keys(), reading).find(
    ({ id }) =>
      !reading.goneBots.has(id) &&
      (flagsGithub(reading, channel, id) || held.repository.get(id) === true),
  )?.id;
}
