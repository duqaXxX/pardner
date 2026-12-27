/**
 * Every channel's lists (code host design 6.3): one request for each, kept while it is not drawn, which the channel's view and the
 * `Repositories` page both read; and the page's own: the groups the channels make by their repository, its tab and issues' filter. No DOM.
 */
import type { Hex } from "../../shared/reading/ids.ts";
import { heldValue, type Subscribe } from "../../shared/store.ts";
import {
  isWaiting,
  type Panel,
  type PanelPlace,
  type PanelState,
  panelStatus,
  waitingWords,
} from "../exchange/exchange.ts";
import {
  type GithubList,
  hostOf,
  type IssueFilter,
  type ListHost,
  NO_HOST_WORDS,
  repositoryKey,
} from "./list.ts";
import { changesTitle, noAnswer, UPDATE_THE_BOT } from "./words.ts";

export interface AllKept {
  /** The lists the page has: no commits. */
  readonly tab: "pulls" | "issues";
  /** `open` again each time the page appears. */
  readonly filter: IssueFilter;
}

export interface AllLists {
  /**
   * The one request and answer of `channel`, which its view and the page both read and write: made at its first use and kept for the
   * pairing, so that its last answer stays.
   */
  of(channel: Hex): Panel<GithubList>;
  /** What is held of `channel`, none where it was never asked: asking this makes nothing. */
  held(channel: Hex): PanelState<GithubList> | undefined;
  /** The page appears over `places`: each bot is asked, but one whose request still waits, and the issues' filter is `open`. */
  appear(places: readonly PanelPlace[]): void;
  /** The page's places, or what a bot serves, changed: a place with nothing read is asked. */
  follow(places: readonly PanelPlace[]): void;
  /** `Refresh`: each bot of the places last followed is asked, in place of a request that still waits. */
  refresh(): void;
  get(): AllKept;
  subscribe: Subscribe;
  setTab(tab: AllKept["tab"]): void;
  setFilter(filter: IssueFilter): void;
}

/** The lists of one pairing: `panel` makes a list's request, and `refreshing` is told of each `Refresh` of the page. */
export function createAllLists(panel: () => Panel<GithubList>, refreshing: () => void): AllLists {
  const panels = new Map<Hex, Panel<GithubList>>();
  const kept = heldValue<AllKept>({ tab: "pulls", filter: "open" });
  let followed: readonly PanelPlace[] = [];
  const of = (channel: Hex): Panel<GithubList> => {
    const made = panels.get(channel) ?? panel();
    panels.set(channel, made);
    return made;
  };
  const follow = (places: readonly PanelPlace[], reload = false): void => {
    followed = places;
    for (const place of places) of(place.channel).follow(place, { reload });
  };
  return {
    of,
    held: (channel) => panels.get(channel)?.snapshot(),
    appear(places) {
      if (kept.get().filter !== "open") kept.put({ ...kept.get(), filter: "open" });
      follow(places, true);
    },
    follow,
    refresh() {
      refreshing();
      for (const { channel } of followed) of(channel).refresh();
    },
    get: kept.get,
    subscribe: kept.subscribe,
    setTab: (tab) => kept.put({ ...kept.get(), tab }),
    setFilter: (filter) => kept.put({ ...kept.get(), filter }),
  };
}

/** What a channel holds for the page: its view's bot, and what that bot's request came to. */
export interface Listing {
  readonly channel: Hex;
  readonly bot: Hex;
  readonly state: PanelState<GithubList>;
}

export interface RepositoryGroup<L extends Listing> {
  /** The channels of one repository, in the order given. */
  readonly members: readonly [L, ...L[]];
  /** The one whose answer the group draws: the newest, one its bot has not refused since first. */
  readonly source: L;
}

/** Whether `one`'s answer is drawn over `other`'s. */
const better = ({ state: one }: Listing, { state: other }: Listing): boolean =>
  one.refused === other.refused
    ? (one.value?.readAt ?? 0) > (other.value?.readAt ?? 0)
    : other.refused;

/**
 * The page's groups, in the order of each one's first channel: channels whose answers name one repository of one host make one, a
 * channel with no such answer is a group of its own, and one whose repository has no code host makes none.
 */
export function repositoryGroups<L extends Listing>(listings: readonly L[]): RepositoryGroup<L>[] {
  const groups = new Map<string, L[]>();
  for (const one of listings) {
    const { value } = one.state;
    const host = value && hostOf(value);
    if (host === null) continue;
    // A channel's id holds no space, so that it is never a repository's key.
    const key =
      host && value?.repository !== undefined
        ? `${host.name} ${repositoryKey(value.repository)}`
        : one.channel;
    const members = groups.get(key);
    if (members) members.push(one);
    else groups.set(key, [one]);
  }
  return [...groups.values()].map((members) => ({
    members: members as [L, ...L[]],
    source: members.reduce((best, one) => (better(one, best) ? one : best)),
  }));
}

/**
 * What a group says over its rows: the line of the channel's view, but with a bot that is `away` the word that it does not answer,
 * where an answer of it is waited for or none is held. A refusal is no line: it is drawn as an alert.
 */
export function groupStatus(
  state: PanelState<GithubList>,
  bot: string,
  away: boolean,
): string | undefined {
  const said = panelStatus(state, bot, UPDATE_THE_BOT);
  if (said?.refused) return undefined;
  // A file being fetched comes from the relay: the bot has answered.
  const unanswered = isWaiting(state)
    ? state.step !== "fetching"
    : said === undefined && state.value === undefined;
  if (away && unanswered && state.served !== false) return noAnswer(bot);
  if (said) return said.words;
  return state.value === undefined ? waitingWords(bot) : undefined;
}

/** The title of the change requests' tab over `hosts`: their word where all say one, else the app's own. */
export function changesTab(hosts: readonly ListHost[]): string {
  const words = new Set(hosts.map(({ change }) => change));
  const [change] = words;
  return changesTitle({
    change: words.size === 1 && change !== undefined ? change : NO_HOST_WORDS.change,
  });
}
