/** The words of the search field and its dropdown, which the design fixes (2.2 to 2.4), in English. `channel` names a channel by its id. */
import type { Hex } from "../../shared/reading/ids.ts";
import { orderedBots } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { Scope, SearchState } from "./model.ts";
import { type DateChoice, sameSenders } from "./results.ts";

type Name = (channel: Hex) => string;

/** Where a search looks, as the rows and the labels say it. */
const scopeWords = (scope: Scope, channel: Name): string =>
  scope.is === "everywhere"
    ? "everywhere"
    : scope.is === "channel"
      ? `in ${channel(scope.channel)}`
      : "in this thread";

export const chipWords = (scope: Scope, channel: Name): string =>
  scope.is === "channel" ? `in: ${channel(scope.channel)}` : scopeWords(scope, channel);

export const scopeRowWords = (scope: Scope, query: string, channel: Name): string =>
  `Search ${scopeWords(scope, channel)} for: ${query}`;

export const topMatchesWords = (scope: Scope, channel: Name): string =>
  `Top matches ${scopeWords(scope, channel)}, newest first`;

export const showAllWords = (count: number, scope: Scope, channel: Name): string =>
  `Show all ${count} ${count === 1 ? "result" : "results"} ${scopeWords(scope, channel)}`;

export const emptyWords = (query: string, scope: Scope, channel: Name): string =>
  `No message says “${query}” ${scopeWords(scope, channel)}.`;

export const SEARCHING = "Searching…";
export const STOPPED = "The search stopped because the history changed. Search again.";

/** What the dropdown says while no match is shown: nothing for a search that is not open (`idle`). */
export const statusWords = (
  run: { state: SearchState; query: string; scope: Scope },
  channel: Name,
): string | undefined =>
  run.state === "idle"
    ? undefined
    : run.state === "stopped"
      ? STOPPED
      : run.state === "done"
        ? emptyWords(run.query, run.scope, channel)
        : SEARCHING;

/** Where a result stands: its channel, and `Thread in` before it when it is in a thread. */
export const placeWords = (result: { thread?: string | undefined }, channel: string): string =>
  result.thread === undefined ? channel : `Thread in ${channel}`;

// the thread's own search (design 2.6)

/** The thread panel's magnifier and its field's name. */
export const THREAD_LABEL = "Search in this thread";

export const inThreadWords = (count: number): string =>
  `${count} ${count === 1 ? "result" : "results"} in this thread`;

// the full list (design 2.3, 2.4)

export const resultsForWords = (query: string): string => `Results for: ${query}`;
export const RESULTS_BACK = "← Results";
export const CLOSE_SEARCH = "Close the search";
export const SEARCHING_OLDER = "Searching older messages…";

export const searchedWords = (count: number): string =>
  `Searched all messages · ${count} ${count === 1 ? "result" : "results"}`;

export const unsearchedWords = (count: number): string =>
  `${count} ${count === 1 ? "message" : "messages"} could not be searched`;

export const unreadableChannelsWords = (count: number): string =>
  `${count} ${count === 1 ? "channel" : "channels"} could not be searched`;

const DATE_TITLES: Record<DateChoice, string> = {
  any: "Any",
  week: "Last 7 days",
  month: "Last 30 days",
};
export const dateTitle = (choice: DateChoice): string => DATE_TITLES[choice];

/** An entry of the From menu: `ids` are the senders it keeps, none for anyone. The key is theirs, not the label, which two bots may share with each other and with `Anyone` and `You`. */
export interface SenderChoice {
  readonly key: string;
  readonly label: string;
  readonly ids: readonly Hex[];
}

/** The person's bots as the From menu lists them, by name, each named as drawn. */
export const senderBots = (reading: ReadingState): { id: Hex; name: string }[] =>
  orderedBots(reading.ownBots, reading).map(({ id, shown }) => ({ id, name: shown }));

/** `Anyone`, `You` for the person's own devices (when there are any), then each bot by name. */
export function senderChoices(
  own: ReadonlySet<Hex>,
  bots: readonly { id: Hex; name: string }[],
): SenderChoice[] {
  const entry = (label: string, ids: readonly Hex[]): SenderChoice => ({
    key: ids.length === 0 ? "anyone" : ids.join(","),
    label,
    ids,
  });
  return [
    entry("Anyone", []),
    ...(own.size > 0 ? [entry("You", [...own])] : []),
    ...bots.map((bot) => entry(bot.name, [bot.id])),
  ];
}

/** What the From chip says of the run's senders: the label of the menu entry that keeps exactly them (by their ids), `Anyone` for any other set. */
export const fromWords = (
  from: readonly Hex[],
  own: ReadonlySet<Hex>,
  bots: readonly { id: Hex; name: string }[],
): string =>
  senderChoices(own, bots).find((choice) => sameSenders(choice.ids, from))?.label ?? "Anyone";

export const fromChipWords = (from: string): string => `From: ${from}`;
export const dateChipWords = (choice: DateChoice): string => `Date: ${dateTitle(choice)}`;
