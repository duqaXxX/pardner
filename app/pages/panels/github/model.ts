/**
 * What the GitHub panel keeps while it is not drawn: its one handle on the exchange, which holds the
 * lists, the two cards opened from them, one at a time, and the tab, the issues' filter and the pick of `Send to`. One for a pairing, outside the React tree. The lists are the channel's: the open thread is no
 * part of their place, only where the pick starts.
 */
import type { DoneCommit } from "../../../../src/protocol/work-done.ts";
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
  type IssueFilter,
  readGithub,
} from "./list.ts";
import { GITHUB_WORDS } from "./words.ts";

/**
 * The place of what is opened from `list`, a card or a New issue: the list's channel and bot, and the subfolder the bot answered for.
 * The list's own place is what was asked, which may name no subfolder, or one the bot no longer lists.
 */
export const openedPlace = ({ channel, bot }: PanelPlace, list: GithubList): PanelPlace => ({
  channel,
  bot,
  ...(list.selected !== undefined && { repository: list.selected }),
});

/** The subfolders' repositories a bot listed, and the one it answered for. */
export type Repositories = Required<Pick<GithubList, "selected" | "repositories">>;

export interface GithubKept {
  /** The channel and the bot the lists are of: no thread. */
  readonly place?: PanelPlace | undefined;
  /** The thread open when the panel last followed. */
  readonly thread?: string | undefined;
  readonly tab: GithubTab;
  /** Which issues the Issues tab lists; `open` again each time the panel appears. */
  readonly filter: IssueFilter;
  /** The thread picked in `Send to`; none for a new thread. */
  readonly target?: string | undefined;
}

/** What is kept of `place` with `thread` open: another place starts on the first tab, and another thread moves the pick to it. */
export function keptAt(
  kept: GithubKept,
  place: PanelPlace | undefined,
  thread: string | undefined,
): GithubKept {
  if (!samePlace(kept.place, place))
    return { place, thread, tab: "pulls", filter: "open", target: thread };
  return kept.thread === thread ? kept : { ...kept, thread, target: thread };
}

export interface GithubModel {
  /** The request and its answer. */
  readonly list: Panel<GithubList>;
  /** The commit card opened from the lists, which outlives the panel. */
  readonly commit: CommitCard;
  /** The issue or pull request card, which outlives the panel too. */
  readonly item: ItemCard;
  /** A title of the lists opens its card; the other card, if open, goes. An issue's title gives the filter it is listed under. */
  openCommit(commit: GithubCommit, list: GithubList, place: PanelPlace): void;
  openItem(item: GithubItem, list: GithubList, place: PanelPlace, filter?: IssueFilter): void;
  /** The same for a commit and an item a thread's Git view names, which opens alone: no list stands around it. */
  openLoneCommit(commit: DoneCommit, repository: string, place: PanelPlace): void;
  openLoneItem(item: GithubItem, repository: string, place: PanelPlace): void;
  /** `Refresh`: the lists are asked again, and the items held besides the one shown may be old. */
  refresh(): void;
  get(): GithubKept;
  subscribe(listener: () => void): () => void;
  /** The panel is about `place`, a channel's, with `thread` open. With `reload` (the panel appears) a list or a sentence held is asked again. */
  follow(
    place: PanelPlace | undefined,
    thread: string | undefined,
    options?: { reload?: boolean },
  ): void;
  setTab(tab: GithubTab): void;
  setFilter(filter: IssueFilter): void;
  pick(thread: string | undefined): void;
  /** What the last answer for `place`'s channel and bot listed, whatever repository it was of: the header's menu outlives a pick. */
  repositories(place: PanelPlace): Repositories | undefined;
  /** Asks again after an issue was created in `place`, or may exist: only while the lists are still of it, else the next visit asks. */
  refreshed(place: PanelPlace): void;
}

/** The model of one pairing, over its exchange: it holds the lists, the tab and the pick while the panel is hidden. */
export function createGithubModel(exchange: Pick<Exchange, "panel">): GithubModel {
  const list = exchange.panel<GithubList>({
    word: "github",
    words: GITHUB_WORDS,
    read: readGithub,
  });
  const commit = createCommitCard(exchange);
  const item = createItemCard(exchange, () => list.snapshot().value);
  const listed = new Map<string, Repositories>();
  const listedKey = ({ channel, bot }: PanelPlace): string => `${channel}/${bot}`;
  // Read off the answer held, before another place drops it: a subscription would count as a view that waits.
  const note = (): void => {
    const { place, value } = list.snapshot();
    if (!place || !value) return;
    const { selected, repositories } = value;
    if (selected !== undefined && repositories)
      listed.set(listedKey(place), { selected, repositories });
    else listed.delete(listedKey(place));
  };
  const kept = heldValue(keptAt({ tab: "pulls", filter: "open" }, undefined, undefined));
  const put = (next: GithubKept): void => {
    if (next !== kept.get()) kept.put(next);
  };

  return {
    list,
    commit,
    item,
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
      commit.openAlone({ sha, author: "", date, subject: subject ?? "" }, repository, place);
    },
    openLoneItem(entry, repository, place) {
      commit.close();
      item.openAlone(entry, repository, place);
    },
    refresh() {
      item.panelRefreshed();
      list.refresh();
    },
    get: kept.get,
    subscribe: kept.subscribe,
    follow(place, thread, options) {
      // A card is of the lists it was opened from: another channel or bot closes it.
      if (!samePlace(list.snapshot().place, place)) {
        commit.close();
        item.close();
      }
      const next = keptAt(kept.get(), place, thread);
      put(options?.reload && next.filter !== "open" ? { ...next, filter: "open" } : next);
      note();
      list.follow(place, options);
    },
    setTab(tab) {
      put({ ...kept.get(), tab });
    },
    setFilter(filter) {
      put({ ...kept.get(), filter });
    },
    pick(target) {
      put({ ...kept.get(), target });
    },
    repositories(place) {
      note();
      return listed.get(listedKey(place));
    },
    refreshed({ channel, bot, repository }) {
      const { place, value } = list.snapshot();
      if (place?.channel !== channel || place.bot !== bot) return;
      // The repository shown is the one the bot answered for; until it has, the one asked for, and with none asked for any may be.
      if (
        value
          ? value.selected !== repository
          : place.repository !== undefined && place.repository !== repository
      )
        return;
      // The new issue is an open one: under another filter it would look as if it was not created.
      if (kept.get().filter !== "open") put({ ...kept.get(), filter: "open" });
      list.refresh();
    },
  };
}
