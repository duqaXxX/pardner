/**
 * What the repository view and the `Repositories` page keep while they are not drawn: each channel's lists (`repositories.ts`), which
 * both read, the two cards opened from them, one at a time, and the view's tab and issues' filter. One for a pairing, outside the React
 * tree. The lists are the channel's: the open thread is no part of their place.
 */
import type { GitCommit, GitRepository } from "../../../../src/protocol/work-git.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { dated } from "../../shared/reading/naming.ts";
import { heldValue } from "../../shared/store.ts";
import { type Exchange, type Panel, type PanelPlace, samePlace } from "../exchange/exchange.ts";
import { type CommitCard, createCommitCard } from "./commit.ts";
import { createItemCard, type ItemCard } from "./item.ts";
import {
  type GithubCommit,
  type GithubItem,
  type GithubList,
  type GithubTab,
  gitListRepository,
  hostBeforeAnswer,
  hostOf,
  type IssueFilter,
  readGithub,
} from "./list.ts";
import { type AllLists, createAllLists } from "./repositories.ts";
import { listWords } from "./words.ts";

/** What a channel's lists are asked for: its bot, and the repository picked in a folder of several. */
export const listPlace = (channel: Hex, bot: Hex, repository: string | undefined): PanelPlace => ({
  channel,
  bot,
  ...(repository !== undefined && { repository }),
});

/**
 * The place of what is opened from `list`, a card or a New issue: the list's channel and bot, and the subfolder the bot answered for.
 * The list's own place is what was asked, which may name no subfolder, or one the bot no longer lists.
 */
export const openedPlace = ({ channel, bot }: PanelPlace, list: GithubList): PanelPlace =>
  listPlace(channel, bot, list.selected);

/** The subfolders' repositories a bot listed, and the one it answered for. */
export type Repositories = Required<Pick<GithubList, "selected" | "repositories">>;

export interface GithubKept {
  /** The channel and the bot the lists are of: no thread. */
  readonly place?: PanelPlace | undefined;
  readonly tab: GithubTab;
  /** Which issues the Issues tab lists; `open` again each time the view appears. */
  readonly filter: IssueFilter;
}

/** What is kept of `place`: another place starts on the first tab. */
export const keptAt = (kept: GithubKept, place: PanelPlace | undefined): GithubKept =>
  samePlace(kept.place, place) ? kept : { place, tab: "pulls", filter: "open" };

export interface GithubModel {
  /** The commit card opened from the lists, which outlives the view. */
  readonly commit: CommitCard;
  /** The issue or pull request card, which outlives the view too. */
  readonly item: ItemCard;
  /** Every channel's lists, and what the `Repositories` page keeps; its rows open the cards above. */
  readonly all: AllLists;
  /** A title of the lists opens its card; the other card, if open, goes. An issue's title gives the filter it is listed under. */
  openCommit(commit: GithubCommit, list: GithubList, place: PanelPlace): void;
  openItem(item: GithubItem, list: GithubList, place: PanelPlace, filter?: IssueFilter): void;
  /** The same for a commit and an item a thread's Git view names, which opens alone: no list stands around it. */
  openLoneCommit(commit: GitCommit, repository: GitRepository, place: PanelPlace): void;
  openLoneItem(item: GithubItem, repository: GitRepository, place: PanelPlace): void;
  /** The view's `Refresh`: its channel's lists are asked again, and the items held besides the one shown may be old. */
  refresh(): void;
  /**
   * The `Repositories` page has `channels`, whose views' bots are `places`: a card of a list of another channel or bot closes. A lone
   * card is a thread's, of whatever bot, and goes with its channel.
   */
  keepCards(channels: readonly Hex[], places: readonly Pick<PanelPlace, "channel" | "bot">[]): void;
  get(): GithubKept;
  subscribe(listener: () => void): () => void;
  /** The view is about `place`, a channel's. With `reload` (the view appears) a list or a sentence held is asked again. */
  follow(place: PanelPlace | undefined, options?: { reload?: boolean }): void;
  setTab(tab: GithubTab): void;
  setFilter(filter: IssueFilter): void;
  /** What the last answer for `place`'s channel and bot listed, whatever repository it was of: the header's menu outlives a pick. */
  repositories(place: PanelPlace): Repositories | undefined;
  /** The name of the code host in the last answer for `place`'s channel and bot: null for a repository with no host, none before one. */
  hostName(place: PanelPlace): string | null | undefined;
  /** Says `sentence`, with no request behind it, over the lists of `place`'s channel, wherever the view is by then. */
  say(place: PanelPlace, sentence: string): void;
  /** Asks again after an issue was created in `place`, or may exist: only while its channel's list is still of it, else the next visit asks. */
  refreshed(place: PanelPlace): void;
}

/**
 * The model of one pairing, over its exchange: it holds the lists and the tab while the view is away. `hosted` says whether the state of
 * a place's bot names a repository on GitHub, which is all there is to go by before an answer.
 */
export function createGithubModel(
  exchange: Pick<Exchange, "panel">,
  hosted: (place: PanelPlace) => boolean = () => true,
): GithubModel {
  /** One channel's request for lists. */
  const listPanel = (): Panel<GithubList> => {
    /** The host the sentences of the request name: that of the lists it holds. */
    const listedHost = (): string | null => {
      const { place, value } = panel.snapshot();
      if (value) return hostOf(value)?.name ?? null;
      return hostBeforeAnswer(!place || hosted(place));
    };
    const panel: Panel<GithubList> = exchange.panel<GithubList>({
      word: "github",
      words: listWords(listedHost),
      read: readGithub,
    });
    return panel;
  };
  const all = createAllLists(listPanel, () => item.panelRefreshed());
  /** Where a reference of a card is looked for: the list held for its channel, where that is of its bot. */
  const latest = ({ channel, bot }: PanelPlace): GithubList | undefined => {
    const held = all.held(channel);
    return held?.place?.bot === bot ? held.value : undefined;
  };
  const commit = createCommitCard(exchange);
  const item = createItemCard(exchange, latest);
  const listed = new Map<string, Repositories>();
  const hosts = new Map<string, string | null>();
  const listedKey = ({ channel, bot }: PanelPlace): string => `${channel}/${bot}`;
  // Read off the answer held, before another place drops it: a subscription would count as a view that waits.
  const note = (channel: Hex): void => {
    const held = all.held(channel);
    if (!held?.place || !held.value) return;
    const { place, value } = held;
    const { selected, repositories } = value;
    if (selected !== undefined && repositories)
      listed.set(listedKey(place), { selected, repositories });
    else listed.delete(listedKey(place));
    hosts.set(listedKey(place), hostOf(value)?.name ?? null);
  };
  const kept = heldValue(keptAt({ tab: "pulls", filter: "open" }, undefined));
  const put = (next: GithubKept): void => {
    if (next !== kept.get()) kept.put(next);
  };
  /** The lists of the channel the view is on; none while it is on no channel. */
  const viewed = (): Panel<GithubList> | undefined => {
    const { place } = kept.get();
    return place && all.of(place.channel);
  };

  return {
    commit,
    item,
    all,
    openCommit(entry, shownIn, place) {
      item.close();
      commit.open(entry, shownIn, place);
    },
    openItem(entry, shownIn, place, filter) {
      commit.close();
      item.open(entry, shownIn, place, filter);
    },
    openLoneCommit({ sha, subject, time }, repository, place) {
      item.close();
      // The thread's field names no author.
      const date = new Date(dated(time)).toISOString();
      const entry = { sha, author: "", date, subject: subject ?? "" };
      commit.openAlone(entry, gitListRepository(repository), place);
    },
    openLoneItem(entry, repository, place) {
      commit.close();
      item.openAlone(entry, gitListRepository(repository), place);
    },
    refresh() {
      item.panelRefreshed();
      viewed()?.refresh();
    },
    keepCards(channels, places) {
      for (const card of [commit, item]) {
        const shot = card.get();
        if (!shot) continue;
        const { channel, bot } = shot.place;
        const kept = shot.alone
          ? channels.includes(channel)
          : places.some((one) => one.channel === channel && one.bot === bot);
        if (!kept) card.close();
      }
    },
    get: kept.get,
    subscribe: kept.subscribe,
    follow(place, options) {
      // A card is of the lists it was opened from: another channel or bot closes it.
      if (!samePlace(viewed()?.snapshot().place, place)) {
        commit.close();
        item.close();
      }
      const next = keptAt(kept.get(), place);
      put(options?.reload && next.filter !== "open" ? { ...next, filter: "open" } : next);
      if (!place) return;
      note(place.channel);
      all.of(place.channel).follow(place, options);
    },
    setTab(tab) {
      put({ ...kept.get(), tab });
    },
    setFilter(filter) {
      put({ ...kept.get(), filter });
    },
    repositories(place) {
      note(place.channel);
      return listed.get(listedKey(place));
    },
    hostName(place) {
      note(place.channel);
      return hosts.get(listedKey(place));
    },
    say({ channel }, sentence) {
      all.of(channel).say(sentence);
    },
    refreshed({ channel, bot, repository }) {
      const held = all.held(channel);
      if (held?.place?.bot !== bot) return;
      const { place, value } = held;
      // The repository shown is the one the bot answered for; until it has, the one asked for, and with none asked for any may be.
      if (
        value
          ? value.selected !== repository
          : place.repository !== undefined && place.repository !== repository
      )
        return;
      // The new issue is an open one: under another filter it would look as if it was not created. The filter is the view's, so another
      // channel's stays.
      const { place: onView, filter } = kept.get();
      if (onView?.channel === channel && filter !== "open") put({ ...kept.get(), filter: "open" });
      all.of(channel).refresh();
    },
  };
}
