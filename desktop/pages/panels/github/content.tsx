/**
 * What the GitHub panel draws over a list it holds (`GithubContent` of the Swift app): the tabs, the hint, the New issue row of the issues,
 * the list of the tab and the read-only note. One template for the three lists, so that the tabs never move.
 */

import { Button } from "../../shared/components/button.tsx";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { Sentence } from "../column/sentence.tsx";
import type { PanelPlace } from "../exchange/exchange.ts";
import {
  commitLine,
  failureOf,
  type GithubCommit,
  type GithubItem,
  type GithubList,
  type GithubTab,
  issueLine,
  issuePills,
  openIssues,
  pullLine,
  pullPills,
} from "./list.ts";
import { Hashed, Numbered, Row, type Ticks } from "./rows.tsx";
import { Tabs } from "./tabs.tsx";
import { HINT, NO_COMMITS, NO_ISSUES, NO_PULLS, named, READ_ONLY, showingWords } from "./words.ts";

/** What a title of the lists opens. Each is given by the part that draws its card; with none, those titles are text. */
export interface GithubOpeners {
  /** A commit's card. */
  openCommit?(commit: GithubCommit, list: GithubList, place: PanelPlace): void;
  /** An issue's or a pull request's card. A bot of before the cards is never asked for a pull request's. */
  openItem?(item: GithubItem, list: GithubList, place: PanelPlace): void;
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

/** The tabs and the rows of the one chosen, with what stands above and under them. */
export function Listed({
  list,
  place,
  tab,
  onTab,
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
  const issues = openIssues(list);
  const failure = failureOf(list, SOURCES[tab]);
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
          issues: total ?? issues.length,
          commits: list.commits.length,
        }}
      />
      <p className="pd-github-hint">{HINT}</p>
      {tab === "issues" && (
        <div className="pd-github-new">
          <Button disabled={onNewIssue === undefined} onClick={onNewIssue}>
            New issue
          </Button>
        </div>
      )}
      <div className="pd-github-list scroll" data-list={tab}>
        {status !== undefined && <p className="pd-github-status">{status}</p>}
        {failure !== undefined && <Alert words={failure} bot={bot} />}
        {shownRows === 0 && empty({ pulls: NO_PULLS, issues: NO_ISSUES, commits: NO_COMMITS }[tab])}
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
                  openItem && (() => openItem({ is: "issue", number: one.number }, list, place))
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
                item={{ is: "commit", sha: one.sha, subject: one.subject }}
                title={one.subject}
                spoken={`${shown(one.sha.slice(0, 7))} ${shownInProse(one.subject)}`}
                ticks={ticks}
                open={openCommit && (() => openCommit(one, list, place))}
              >
                <Hashed commit={one} line={commitLine(one)} />
              </Row>
            ))}
        </ul>
        {tab === "issues" && total !== undefined && issues.length > 0 && total > issues.length && (
          <p className="pd-github-end">{showingWords(issues.length, total)}</p>
        )}
      </div>
      {tab !== "issues" && shownRows > 0 && <p className="pd-github-foot">{READ_ONLY}</p>}
    </>
  );
}
