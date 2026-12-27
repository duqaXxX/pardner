/**
 * The bot's answer to `/github` and what a row says of it:
 * plain values, no DOM. Titles, names, labels, branches and addresses are GitHub's text, as another device gives it.
 */

import { shown } from "../../../../src/notification/marks.ts";
import { type ReplyHost, readReplyHost } from "../../../../src/protocol/reply-host.ts";
import type { GitItem, GitRepository } from "../../../../src/protocol/work-git.ts";
import { isRecord } from "../../../../src/values.ts";
import { MAX_MENU, type MenuItem } from "../../../host-interface.ts";
import { flag, int, list as listOf, maybe, type Of, type Shape, text } from "../../../shape.ts";
import { isKept } from "../../shared/markdown/links.ts";
import { cutLabel } from "../../shared/menu-label.ts";
import { dateTime, type Region } from "../../shared/reading/naming.ts";
import { cutSha } from "../../shared/text.ts";
import { ageWords } from "../column/words.ts";

export const words = text(Number.MAX_SAFE_INTEGER);
export const whole = int(-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
/** A string that may also be `null` or absent. */
export const optional: Shape<string | null | undefined> = {
  is: (value): value is string | null | undefined =>
    value === undefined || value === null || words.is(value),
};

type Fields = Readonly<Record<string, Shape<unknown>>>;

/** What an object of these fields reads as: a field that may be absent is optional. */
type Held<F extends Fields> = {
  [K in keyof F as undefined extends Of<F[K]> ? never : K]: Of<F[K]>;
} & { [K in keyof F as undefined extends Of<F[K]> ? K : never]?: Of<F[K]> };

/** An object that holds these fields, and may hold others: a later bot's. */
export const holding = <F extends Fields>(fields: F): Shape<Held<F>> => ({
  is: (value): value is Held<F> =>
    isRecord(value) && Object.entries(fields).every(([name, field]) => field.is(value[name])),
});

const pull = holding({
  number: whole,
  title: words,
  author: words,
  updatedAt: words,
  isDraft: flag,
  headRefName: words,
  baseRefName: words,
  reviewDecision: words,
  checks: words,
  url: words,
});

const issue = holding({
  number: whole,
  title: words,
  state: words,
  labels: listOf(holding({ name: words, color: words }), Number.MAX_SAFE_INTEGER),
  author: words,
  comments: whole,
  updatedAt: words,
  body: words,
  url: words,
  // Sent only for a body the bot cut.
  bodyCut: maybe(flag),
  // A bot of before the cards sends neither date; one with no planning status sends none.
  createdAt: optional,
  closedAt: optional,
  status: optional,
});

const commit = holding({ sha: words, author: words, date: words, subject: words });

const answer = holding({
  repository: optional,
  defaultBranch: optional,
  readAt: {
    is: (value): value is number => typeof value === "number" && Number.isFinite(value),
  } satisfies Shape<number>,
  prs: listOf(pull, Number.MAX_SAFE_INTEGER),
  issues: listOf(issue, Number.MAX_SAFE_INTEGER),
  commits: listOf(commit, Number.MAX_SAFE_INTEGER),
  errors: listOf(holding({ source: words, message: words }), Number.MAX_SAFE_INTEGER),
  openIssues: maybe(whole),
  // A bot of before the closed issues sends neither this nor an error of them.
  closedIssues: maybe(listOf(issue, Number.MAX_SAFE_INTEGER)),
  // Sent only for a folder that holds its repositories in subfolders.
  selected: optional,
  repositories: maybe(listOf(words, Number.MAX_SAFE_INTEGER)),
  // Sent by a bot with code host modules: null for a repository none of them knows.
  host: {
    is: (value): value is ReplyHost | null | undefined => readReplyHost(value).ok,
  } satisfies Shape<ReplyHost | null | undefined>,
});

export type GithubPull = Of<typeof pull>;
export type GithubIssue = Of<typeof issue>;
export type GithubCommit = Of<typeof commit>;
export type ListHost = ReplyHost;
export type GithubList = Omit<
  Of<typeof answer>,
  "repository" | "defaultBranch" | "selected" | "repositories" | "host"
> & {
  /** The repository's code host; null for one no module knows, absent from a bot of before it. */
  readonly host?: ReplyHost | null;
  /** `owner/name` of the `origin` remote. */
  readonly repository?: string;
  readonly defaultBranch?: string;
  /** The subfolder whose repository the lists are of; none when the folder is itself a repository. */
  readonly selected?: string;
  /** Every subfolder whose repository the bot can show; only with `selected`. */
  readonly repositories?: readonly string[];
};

/** An issue or a pull request, as a card is asked to open it. */
export interface GithubItem {
  readonly is: "issue" | "pull";
  readonly number: number;
}

/** `item` of a thread's `git` as a card is asked to open it. */
export const panelItem = ({ kind, number }: GitItem): GithubItem => ({
  is: kind === "change" ? "pull" : "issue",
  number,
});

/** What names an item among its repository's: `pull/18`, `issue/7`; `is` is any word in an answer a bot sent. */
export const cardKey = ({ is, number }: { readonly is: string; readonly number: number }): string =>
  `${is}/${number}`;

/** A repository's name as a key: GitHub reads names in any case. */
export const repositoryKey = (name: string): string => name.toLowerCase();

/** Whether two names are one repository's. */
export const sameRepository = (one: string, other: string): boolean =>
  repositoryKey(one) === repositoryKey(other);

/** The three lists, as the tabs name them. */
export type GithubTab = "pulls" | "issues" | "commits";

/** Which issues the Issues tab lists. */
export type IssueFilter = "open" | "progress" | "closed";

/** The value of a blob of JSON; none for bytes that are no JSON in UTF-8. */
export function parsed(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

/** A subfolder's name a request and the settings can carry back. */
const isName = (name: string | null | undefined): name is string =>
  typeof name === "string" && name.length >= 1 && name.length <= 255;

/** The lists from the blob's bytes; none for bytes that are no list. A name the bot could not tell is left out. */
export function readGithub(bytes: Uint8Array): GithubList | undefined {
  const value = parsed(bytes);
  if (!answer.is(value)) return undefined;
  const { repository, defaultBranch, selected, repositories, host, ...rest } = value;
  return {
    ...rest,
    ...(host !== undefined && { host: host && shownHost(host) }),
    ...(typeof repository === "string" && { repository }),
    ...(typeof defaultBranch === "string" && { defaultBranch }),
    ...(isName(selected) && {
      selected,
      ...(repositories && { repositories: repositories.filter(isName) }),
    }),
  };
}

export const GITHUB: ListHost = { name: "GitHub", change: "pull request", sign: "#", issues: true };

/** Whether a host is GitHub, whose words the app holds. */
export const isGithub = (host: Pick<ListHost, "name"> | null | undefined): boolean =>
  host?.name === GITHUB.name;

/** The host's name before an answer: GitHub where the bot's state flags its folder (`flagsGithub`), else none. */
export const hostBeforeAnswer = (flagged: boolean): string | null => (flagged ? GITHUB.name : null);

/** A repository of no code host in words: what the thread's Git view and a card of one call it and its change requests. */
export const NO_HOST_WORDS = { name: "The code host", change: "change request", sign: "#" };

/** A host's words are another device's text, which the app draws as its own words. */
export const shownWords = ({ name, change, sign }: Omit<ReplyHost, "issues">) => ({
  name: shown(name),
  change: shown(change),
  sign: shown(sign),
});
const shownHost = (host: ReplyHost): ReplyHost => ({ ...shownWords(host), issues: host.issues });

/** The host of the lists in its words: GitHub for a bot of before `host`, null for a repository no module knows. */
export const hostOf = ({ host }: Pick<GithubList, "host">): ListHost | null =>
  host === undefined ? GITHUB : host;

/** What a card reads of a list besides its items: the repository's name and its host. */
export type ListRepository = Pick<GithubList, "host" | "repository">;

/** Whether a repository of a thread's `git` is one of github.com. */
export const onGithub = ({ domain }: Pick<GitRepository, "domain">): boolean =>
  domain === "github.com";

/**
 * A repository of a thread's `git` as a card reads a list's: one that is not github.com's never reads as GitHub, so that no address on
 * github.com is built for it.
 */
export function gitListRepository(repository: GitRepository): ListRepository {
  const { name, host } = repository;
  if (onGithub(repository)) return { repository: name };
  const words = host && !isGithub(host) ? host : undefined;
  return { repository: name, host: words ? shownHost({ ...words, issues: true }) : null };
}

/** The repository where a page on github.com may be built from its name: none for one of another host, or of none. */
export const webRepository = (list: ListRepository): string | undefined =>
  isGithub(hostOf(list)) ? list.repository : undefined;

/** The menu of the header's repository name: the subfolders listed, each by its index, `selected` checked. None with fewer than two. */
export function repositoryMenu({
  selected,
  repositories,
}: Pick<GithubList, "selected" | "repositories">): MenuItem[] | undefined {
  if (!repositories || repositories.length < 2) return undefined;
  return repositories.slice(0, MAX_MENU).map((name, at) => ({
    is: "item",
    id: String(at),
    label: cutLabel(shown(name)),
    checked: name === selected,
  }));
}

/**
 * What the items ticked on `list` are of, as their source's folder: the repository, and with it the subfolder where the bot named one,
 * since two subfolders may hold one repository.
 */
export const sourceFolder = ({ selected, repository }: GithubList): string | undefined =>
  selected === undefined ? repository : JSON.stringify([selected, repository ?? ""]);

/** The open issues of `issues`: a bot of before the open list also sent closed ones there. */
export const openIssues = (list: GithubList): GithubIssue[] =>
  list.issues.filter((one) => one.state.toUpperCase() === "OPEN");

/** The sentence of the run that failed for a list, which the panel shows over it. */
export const failureOf = (list: GithubList, source: "prs" | "issues" | "closed" | "commits") =>
  list.errors.find((one) => one.source === source)?.message;

/** The open issues a list counts: GitHub's number where the bot sent it, else those it holds. */
export const issueCount = (list: GithubList): number => list.openIssues ?? openIssues(list).length;

/** The filters lists offer: `closed` only where a bot sent the closed issues, or the error of reading them. */
export const issueFilters = (...lists: readonly GithubList[]): readonly IssueFilter[] =>
  lists.some((list) => list.closedIssues !== undefined || failureOf(list, "closed") !== undefined)
    ? ["open", "progress", "closed"]
    : ["open", "progress"];

/** `chosen` where it is offered, else the first offered: a list read again may offer fewer. */
export const offeredOr = <T>(offered: readonly T[], chosen: T): T =>
  offered.includes(chosen) ? chosen : (offered[0] as T);

/** The issues of one filter, in the order the bot sent them. */
export function filteredIssues(list: GithubList, filter: IssueFilter): readonly GithubIssue[] {
  if (filter === "closed") return list.closedIssues ?? [];
  const open = openIssues(list);
  return filter === "open" ? open : open.filter((one) => one.status === "In progress");
}

/**
 * The address a click may open: an `https` one that a link may offer, whatever the bot sent, in the parsed form the browser is given,
 * so that the question before it shows the host and path that open.
 */
export const address = (url: string): string | undefined =>
  /^https:\/\//i.test(url) && isKept(url) ? new URL(url).href : undefined;

/** The repository's page, built for an `owner/name` of the characters GitHub allows whose name is not dots alone. */
export function repositoryPage(repository: string | undefined): string | undefined {
  if (repository === undefined) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*\/[A-Za-z0-9._][A-Za-z0-9._-]*$/.test(repository))
    return undefined;
  return /\/\.+$/.test(repository) ? undefined : `https://github.com/${repository}`;
}

const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

/** A time of gh's (`Z`) or of git's (an offset), in milliseconds; none for any other text. */
export function githubDate(iso: string): number | undefined {
  const ms = TIME.test(iso) ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(ms) ? undefined : ms;
}

/** A state of a pull request or an issue, drawn as a pill; `spoken` is what a screen reader says when the text alone would be misread. */
export interface GithubPill {
  readonly text: string;
  readonly tone: "good" | "bad" | "pending" | "neutral" | "merged";
  readonly spoken?: string;
  /** A label's colour on GitHub, six hex digits without `#`. */
  readonly color?: string;
}

/** `1 file`, `2 files`: a count with its noun. */
export const counted = (count: number, one: string): string =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** A commit's hash as it is shown, cut to its first seven characters. */
export const shortSha = (sha: string): string => shown(cutSha(sha));

const DIGITS = /^[0-9]+$/;

/** `<done>/<total>`: two numbers around one slash, a total of at least 1 and no more done than the total. */
function counts(written: string): { done: number; total: number } | undefined {
  const parts = written.split("/");
  if (parts.length !== 2 || !parts.every((part) => DIGITS.test(part))) return undefined;
  const [done = 0, total = 0] = parts.map(Number);
  return Number.isSafeInteger(total) && total >= 1 && done <= total ? { done, total } : undefined;
}

function checksPill(checks: string): GithubPill | undefined {
  if (checks === "passed") return { text: "Checks passed", tone: "good" };
  if (checks.startsWith("pending ")) {
    const found = counts(checks.slice("pending ".length));
    if (!found) return { text: "Checks pending", tone: "pending" };
    const { done, total } = found;
    return {
      text: `Checks pending ${done}/${total}`,
      tone: "pending",
      spoken: `Checks pending, ${done} of ${total} done`,
    };
  }
  const failing = /^failing ([0-9]+)$/.exec(checks);
  const count = Number(failing?.[1] ?? 0);
  if (count === 0) return undefined;
  return { text: count === 1 ? "1 check failing" : `${count} checks failing`, tone: "bad" };
}

const REVIEWS: Readonly<Record<string, GithubPill>> = {
  REVIEW_REQUIRED: { text: "Review required", tone: "pending" },
  CHANGES_REQUESTED: { text: "Changes requested", tone: "bad" },
  APPROVED: { text: "Approved", tone: "good" },
};

/** The pills of a pull request: the checks, the review and the draft. A state the bot or gh adds later has none. */
export function pullPills({
  checks,
  reviewDecision,
  isDraft,
}: Pick<GithubPull, "checks" | "reviewDecision" | "isDraft">): GithubPill[] {
  const pills: GithubPill[] = [];
  const checked = checksPill(checks);
  if (checked) pills.push(checked);
  const review = Object.hasOwn(REVIEWS, reviewDecision) ? REVIEWS[reviewDecision] : undefined;
  if (review) pills.push(review);
  if (isDraft) pills.push({ text: "Draft", tone: "neutral" });
  return pills;
}

const HEX_COLOUR = /^[0-9a-fA-F]{6}$/;

/** A label's pill. Its colour is another device's text and reaches a style: anything but six hex digits leaves the pill neutral. */
export const labelPill = ({ name, color }: { name: string; color: string }): GithubPill => ({
  text: shown(name),
  tone: "neutral",
  ...(HEX_COLOUR.test(color) && { color }),
});

/** The pills of an issue: the `In progress` status of an open one, then the labels. */
export const issuePills = ({ state, status, labels }: GithubIssue): GithubPill[] => [
  ...(status === "In progress" && state.toUpperCase() === "OPEN"
    ? [{ text: "In progress", tone: "pending" } as const]
    : []),
  ...labels.map(labelPill),
];

const joined = (parts: readonly (string | false | undefined)[]) =>
  parts.filter(Boolean).join(" · ");

const opened = (author: string) => author !== "" && `opened by ${shown(author)}`;

function aged(verb: string, iso: string | null | undefined, now: number, region: Region) {
  const ms = githubDate(iso ?? "");
  return ms !== undefined && `${verb} ${ageWords(ms, now, region)}`;
}

/** `#n · opened by <login> · updated <age> · <head> into <base>`, `#` being the host's `sign`; a part the bot left empty is left out. */
export const pullLine = (one: GithubPull, now: number, region: Region = {}, sign = "#"): string =>
  joined([
    `${sign}${one.number}`,
    opened(one.author),
    aged("updated", one.updatedAt, now, region),
    one.headRefName !== "" &&
      one.baseRefName !== "" &&
      `${shown(one.headRefName)} into ${shown(one.baseRefName)}`,
  ]);

/** `#n · opened by <login> · updated <age>` (`closed <age>` for a closed issue), then the comments when there are any. */
export const issueLine = (one: GithubIssue, now: number, region: Region = {}): string =>
  joined([
    `#${one.number}`,
    opened(one.author),
    one.state.toUpperCase() === "CLOSED"
      ? aged("closed", one.closedAt, now, region)
      : aged("updated", one.updatedAt, now, region),
    one.comments !== 0 && (one.comments === 1 ? "1 comment" : `${one.comments} comments`),
  ]);

/** `<author> · <date>`: the commit's own day and time. */
export function commitLine(
  { author, date }: Pick<GithubCommit, "author" | "date">,
  region: Region = {},
): string {
  const ms = githubDate(date);
  return joined([author !== "" && shown(author), ms !== undefined && dateTime(ms, region)]);
}
