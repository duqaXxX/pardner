/**
 * What the GitHub panel draws over a list it holds: the tabs, the hint, the row of the issues' filter and New issue,
 * the list of the tab and the read-only note. One template for the three lists, so that the tabs never move.
 */

import { Button } from "../../shared/components/button.tsx";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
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
  type IssueFilter,
  issueFilters,
  issueLine,
  issuePills,
  openIssues,
  pullLine,
  pullPills,
} from "./list.ts";
import { Hashed, Numbered, Row, type Ticks } from "./rows.tsx";
import { Tabs } from "./tabs.tsx";
import {
  HINT,
  NO_COMMITS,
  NO_FILTERED,
  NO_PULLS,
  named,
  READ_ONLY,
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
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <path d="M8 2 1.5 13.5h13ZM8 6.5v3.2M8 11.6v.2" />
      </svg>
      <p>
        <Sentence words={named(words, bot)} />
      </p>
    </div>
  );
}

const SOURCES = { pulls: "prs", issues: "issues", commits: "commits" } as const;

const FILTERS: Readonly<Record<IssueFilter, string>> = {
  open: "Open",
  progress: "In progress",
  closed: "Closed",
};

/** The tabs and the rows of the one chosen, with what stands above and under them. */
export function Listed({
  list,
  place,
  tab,
  onTab,
  filter: chosen,
  onFilter,
  status,
  bot,
  ticks,
  openCommit,
  openItem,
  itemsServed,
  onNewIssue,
}: GithubOpeners & {
  list: GithubList;
  place: PanelPlace;
  tab: GithubTab;
  onTab(tab: GithubTab): void;
  filter: IssueFilter;
  onFilter(filter: IssueFilter): void;
  /** The line over the rows: the wait for the bot, the update line or what the last request came to. */
  status: string | undefined;
  /** The bot's name, marked. */
  bot: string;
  ticks: Ticks;
  /** Whether the bot reads a card's content: a pull request's title opens nothing otherwise. */
  itemsServed: boolean;
  /** `New issue`; none, and the button is disabled. */
  onNewIssue: (() => void) | undefined;
}) {
  const now = Date.now();
  const filters = issueFilters(list);
  // A list read again may offer fewer: a bot that is older now.
  const filter = filters.includes(chosen) ? chosen : "open";
  const issues = filteredIssues(list, filter);
  const failure = failureOf(
    list,
    tab === "issues" && filter === "closed" ? "closed" : SOURCES[tab],
  );
  const shownRows = { pulls: list.prs, issues, commits: list.commits }[tab].length;
  const empty = (words: string) =>
    failure === undefined && <p className="pd-github-empty">{words}</p>;
  const total = list.openIssues;
  return (
    <>
      <Tabs
        tab={tab}
        onChange={onTab}
        counts={{
          pulls: list.prs.length,
          issues: total ?? openIssues(list).length,
          commits: list.commits.length,
        }}
      />
      <p className="pd-github-hint">{HINT}</p>
      {tab === "issues" && (
        <div className="pd-github-new">
          {/* biome-ignore lint/a11y/useSemanticElements: a group of buttons, not a form's fields */}
          <div className="pd-selector" role="group" aria-label="Issues listed">
            {filters.map((is) => (
              <button
                type="button"
                key={is}
                aria-pressed={is === filter}
                onClick={() => onFilter(is)}
              >
                {FILTERS[is]}
              </button>
            ))}
          </div>
          <Button disabled={onNewIssue === undefined} onClick={onNewIssue}>
            New issue
          </Button>
        </div>
      )}
      <div className="pd-github-list scroll" data-list={tab}>
        {status !== undefined && <p className="pd-github-status">{status}</p>}
        {failure !== undefined && <Alert words={failure} bot={bot} />}
        {shownRows === 0 &&
          empty({ pulls: NO_PULLS, issues: NO_FILTERED[filter], commits: NO_COMMITS }[tab])}
        <ul className="pd-github-rows">
          {tab === "pulls" &&
            list.prs.map((one, at) => (
              <Row
                // biome-ignore lint/suspicious/noArrayIndexKey: a row has no state of its own, and a bot may repeat a number
                key={at}
                item={{ is: "pull", number: one.number, title: one.title, url: one.url }}
                title={one.title}
                ticks={ticks}
                pills={pullPills(one)}
                open={
                  openItem && itemsServed
                    ? () => openItem({ is: "pull", number: one.number }, list, place)
                    : undefined
                }
              >
                <Numbered number={one.number} line={pullLine(one, now)} url={one.url} />
              </Row>
            ))}
          {tab === "issues" &&
            issues.map((one, at) => (
              <Row
                // biome-ignore lint/suspicious/noArrayIndexKey: as the pull requests
                key={at}
                item={{ is: "issue", number: one.number, title: one.title, url: one.url }}
                title={one.title}
                ticks={ticks}
                pills={issuePills(one)}
                open={
                  openItem &&
                  (() => openItem({ is: "issue", number: one.number }, list, place, filter))
                }
              >
                <Numbered number={one.number} line={issueLine(one, now)} url={one.url} />
              </Row>
            ))}
          {tab === "commits" &&
            list.commits.map((one, at) => (
              <Row
                // biome-ignore lint/suspicious/noArrayIndexKey: as the pull requests
                key={at}
                item={{
                  is: "commit",
                  sha: one.sha,
                  subject: one.subject,
                  ...(list.selected !== undefined && { in: list.selected }),
                }}
                title={one.subject}
                spoken={`${shown(one.sha.slice(0, 7))} ${shownInProse(one.subject)}`}
                ticks={ticks}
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
      </div>
      {tab !== "issues" && shownRows > 0 && <p className="pd-github-foot">{READ_ONLY}</p>}
    </>
  );
}
