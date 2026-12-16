/**
 * What the GitHub panel keeps while it is not drawn: its one handle on the exchange, which holds the
 * lists, the two cards opened from them, one at a time, and the tab, the issues' filter and the pick of `Send to`. One for a pairing, outside the React tree. The lists are the channel's: the open thread is no
 * part of their place, only where the pick starts.
 */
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
  const listeners = new Set<() => void>();
  let kept = keptAt({ tab: "pulls", filter: "open" }, undefined, undefined);
  const put = (next: GithubKept): void => {
    if (next === kept) return;
    kept = next;
    for (const listener of [...listeners]) listener();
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
    refresh() {
      item.panelRefreshed();
      list.refresh();
    },
    get: () => kept,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    follow(place, thread, options) {
      // A card is of the lists it was opened from: another channel or bot closes it.
      if (!samePlace(list.snapshot().place, place)) {
        commit.close();
        item.close();
      }
      const next = keptAt(kept, place, thread);
      put(options?.reload && next.filter !== "open" ? { ...next, filter: "open" } : next);
      list.follow(place, options);
    },
    setTab(tab) {
      put({ ...kept, tab });
    },
    setFilter(filter) {
      put({ ...kept, filter });
    },
    pick(target) {
      put({ ...kept, target });
    },
    refreshed({ channel, bot }) {
      if (!samePlace(list.snapshot().place, { channel, bot })) return;
      // The new issue is an open one: under another filter it would look as if it was not created.
      if (kept.filter !== "open") put({ ...kept, filter: "open" });
      list.refresh();
    },
  };
}
