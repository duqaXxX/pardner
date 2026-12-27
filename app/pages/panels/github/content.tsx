/**
 * What the repository view draws over a list it holds: the tabs, the hint, the row of the issues' filter and New issue,
 * the list of the tab and the read-only note. One template for the three lists, so that the tabs never move.
 */

import { showHidden } from "../../../../src/notification/marks.ts";
import type { TickedItem } from "../../../host-interface.ts";
import { type PanelPick, useTicks } from "../../composer/view/panel-composer.tsx";
import { Button } from "../../shared/components/button.tsx";
import { Alert as AlertMark } from "../../shared/icons.tsx";
import { Selector } from "../column/selector.tsx";
import { Sentence } from "../column/sentence.tsx";
import type { PanelPlace } from "../exchange/exchange.ts";
import {
  commitLine,
  failureOf,
  filteredIssues,
  type GithubCommit,
  type GithubItem,
  type GithubList,
  type GithubTab,
  hostOf,
  type IssueFilter,
  isGithub,
  issueCount,
  issueFilters,
  issueLine,
  issuePills,
  type ListHost,
  offeredOr,
  pullLine,
  pullPills,
  shortSha,
} from "./list.ts";
import { type Owners, ownerKey } from "./owners.ts";
import { Hashed, Numbered, type OpenOwner, Row, type Ticks } from "./rows.tsx";
import { Tabs } from "./tabs.tsx";
import {
  changesTitle,
  HINT,
  HINT_FILES_OPEN,
  NO_COMMITS,
  NO_FILTERED,
  NO_HOST,
  named,
  noChanges,
  readOnly,
  showingWords,
} from "./words.ts";

/** What a title of the lists opens. Each is given by the part that draws its card; with none, those titles are text. */
export interface GithubOpeners {
  /** A commit's card. */
  openCommit?(commit: GithubCommit, list: GithubList, place: PanelPlace): void;
  /** An issue's or a pull request's card, an issue's with the filter it is listed under. A bot of before the cards is never asked for a pull request's. */
  openItem?(item: GithubItem, list: GithubList, place: PanelPlace, filter?: IssueFilter): void;
}

/** The bot's refusal, or a run that failed, as an alert row: in place of the lists, or above the list it concerns. */
export function Alert({ words, bot }: { words: string; bot: string }) {
  return (
    <div className="pd-github-alert">
      <AlertMark size={13} />
      <p>
        <Sentence words={named(words, bot)} />
      </p>
    </div>
  );
}

const SOURCES = { pulls: "prs", issues: "issues", commits: "commits" } as const;

/** The lists a repository of `host` offers. */
export const offeredBy = (host: ListHost | null): readonly GithubTab[] => {
  if (host === null) return ["commits"];
  return host.issues ? ["pulls", "issues", "commits"] : ["pulls", "commits"];
};

const FILTERS: Readonly<Record<IssueFilter, string>> = {
  open: "Open",
  progress: "In progress",
  closed: "Closed",
};

/** The choice of which issues are listed, among `filters`. */
export function IssueFilters({
  filters,
  value,
  onChange,
}: {
  filters: readonly IssueFilter[];
  value: IssueFilter;
  onChange(filter: IssueFilter): void;
}) {
  return (
    <Selector
      label="Issues listed"
      options={filters.map((value) => ({ value, title: FILTERS[value] }))}
      value={value}
      onChange={onChange}
    />
  );
}

/** A list's ticks (`useTicks`), whose boxes are `off` where the view says so and which tell `onTicked` of a tick. */
export function useRowTicks(
  pick: PanelPick & { folder: string | undefined },
  off: boolean,
  onTicked: (() => void) | undefined,
): Ticks {
  const ticks = useTicks(pick);
  return {
    ...ticks,
    off,
    tick(item, on) {
      ticks.tick(item, on);
      if (on) onTicked?.();
    },
  };
}

/** How many rows the tab of `list` has. */
const rowsOf = (list: GithubList, tab: GithubTab, filter: IssueFilter): number =>
  ({ pulls: list.prs, issues: filteredIssues(list, filter), commits: list.commits })[tab].length;

/** What the rows of one tab are drawn from. */
type TabRowsProps = GithubOpeners & {
  list: GithubList;
  place: PanelPlace;
  tab: GithubTab;
  /** One `list` offers (`issueFilters`). */
  filter: IssueFilter;
  /** The line over the rows: the wait for the bot, the update line or what the last request came to. */
  status: string | undefined;
  /** The bot's name, marked. */
  bot: string;
  ticks: Ticks;
  /** Whether the bot reads a card's content: a pull request's title opens nothing otherwise. */
  itemsServed: boolean;
  /** The threads that worked on the items, which `onThread` opens. */
  owners: Owners;
  onThread: OpenOwner | undefined;
};

/** The rows of one tab of a list, under the words of its state: the channel's view and each group of the `Repositories` page. */
export function TabRows({
  list,
  place,
  tab,
  filter,
  status,
  bot,
  ticks,
  openCommit,
  openItem,
  itemsServed,
  owners,
  onThread,
}: TabRowsProps) {
  const now = Date.now();
  const host = hostOf(list);
  const issues = filteredIssues(list, filter);
  const failure = failureOf(
    list,
    tab === "issues" && filter === "closed" ? "closed" : SOURCES[tab],
  );
  const shownRows = rowsOf(list, tab, filter);
  const empty = (words: string) =>
    failure === undefined && <p className="pd-github-empty">{words}</p>;
  const total = list.openIssues;
  /** What a row takes of its item: what its box ticks and the labels of its threads. */
  const of = <Item extends Exclude<TickedItem, { is: "path" }>>(item: Item) => ({
    item,
    ticks,
    owners: owners[ownerKey(item)],
    onThread,
  });
  return (
    <>
      {status !== undefined && <p className="pd-github-status">{status}</p>}
      {failure !== undefined && <Alert words={failure} bot={bot} />}
      {shownRows === 0 &&
        empty(
          {
            pulls: host ? noChanges(host) : "",
            issues: NO_FILTERED[filter],
            commits: NO_COMMITS,
          }[tab],
        )}
      <ul className="pd-github-rows">
        {tab === "pulls" &&
          host &&
          list.prs.map((one, at) => (
            <Row
              // biome-ignore lint/suspicious/noArrayIndexKey: a row has no state of its own, and a bot may repeat a number
              key={at}
              {...of({
                is: "pull",
                number: one.number,
                title: one.title,
                url: one.url,
                // The words a message names it with, where they are not GitHub's.
                ...(!isGithub(host) && { sign: host.sign, change: host.change }),
              })}
              title={one.title}
              pills={pullPills(one)}
              open={
                openItem && itemsServed
                  ? () => openItem({ is: "pull", number: one.number }, list, place)
                  : undefined
              }
            >
              <Numbered
                is="pull"
                number={one.number}
                line={pullLine(one, now, undefined, host.sign)}
                url={one.url}
                host={host}
              />
            </Row>
          ))}
        {tab === "issues" &&
          host &&
          issues.map((one, at) => (
            <Row
              // biome-ignore lint/suspicious/noArrayIndexKey: as the pull requests
              key={at}
              {...of({ is: "issue", number: one.number, title: one.title, url: one.url })}
              title={one.title}
              pills={issuePills(one)}
              open={
                openItem &&
                (() => openItem({ is: "issue", number: one.number }, list, place, filter))
              }
            >
              <Numbered
                is="issue"
                number={one.number}
                line={issueLine(one, now)}
                url={one.url}
                host={host}
              />
            </Row>
          ))}
        {tab === "commits" &&
          list.commits.map((one, at) => (
            <Row
              // biome-ignore lint/suspicious/noArrayIndexKey: as the pull requests
              key={at}
              {...of({
                is: "commit",
                sha: one.sha,
                subject: one.subject,
                ...(list.selected !== undefined && { in: list.selected }),
              })}
              title={one.subject}
              spoken={`${shortSha(one.sha)} ${showHidden(one.subject)}`}
              open={openCommit && (() => openCommit(one, list, place))}
            >
              <Hashed commit={one} line={commitLine(one)} />
            </Row>
          ))}
      </ul>
      {tab === "issues" &&
        filter === "open" &&
        total !== undefined &&
        issues.length > 0 &&
        total > issues.length && (
          <p className="pd-github-end">{showingWords(issues.length, total)}</p>
        )}
    </>
  );
}

/** The tabs and the rows of the one chosen, with what stands above and under them. */
export function Listed({
  tab: chosenTab,
  onTab,
  filter: chosen,
  onFilter,
  onNewIssue,
  ...rows
}: Omit<TabRowsProps, "tab" | "filter"> & {
  tab: GithubTab;
  onTab(tab: GithubTab): void;
  filter: IssueFilter;
  onFilter(filter: IssueFilter): void;
  /** `New issue`; none, and the button is disabled. */
  onNewIssue: (() => void) | undefined;
}) {
  const { list, ticks } = rows;
  const host = hostOf(list);
  const offered = offeredBy(host);
  // The tab held may be one this repository does not offer: another one of the folder was picked, or the bot is another now.
  const tab = offeredOr(offered, chosenTab);
  const filters = issueFilters(list);
  // A bot that is older now offers no `closed`.
  const filter = offeredOr(filters, chosen);
  return (
    <>
      <Tabs
        tab={tab}
        offered={offered}
        changes={host ? changesTitle(host) : ""}
        onChange={onTab}
        counts={{
          pulls: list.prs.length,
          issues: issueCount(list),
          commits: list.commits.length,
        }}
      />
      <p className="pd-github-hint">{ticks.off ? HINT_FILES_OPEN : HINT}</p>
      {tab === "issues" && (
        <div className="pd-github-new">
          <IssueFilters filters={filters} value={filter} onChange={onFilter} />
          <Button disabled={onNewIssue === undefined} onClick={onNewIssue}>
            New issue
          </Button>
        </div>
      )}
      <div className="pd-github-list scroll" data-list={tab}>
        <TabRows {...rows} tab={tab} filter={filter} />
      </div>
      {host === null ? (
        <p className="pd-github-foot">{NO_HOST}</p>
      ) : (
        tab !== "issues" &&
        rowsOf(list, tab, filter) > 0 && <p className="pd-github-foot">{readOnly(host)}</p>
      )}
    </>
  );
}
