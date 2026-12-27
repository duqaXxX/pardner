/**
 * The rules of a thread's Git view (code host design 6.1): what the thread's `work` field says it did, as the dot of the head's icon, the
 * account in words and the view's groups of rows, with what a press on a row opens. No DOM. Titles, subjects, branches and names are
 * git's and the code host's text, as another device gives it.
 */
import type {
  DoneCommit,
  DoneItem,
  DoneRepository,
  WorkDone,
} from "../../../../src/protocol/work-done.ts";
import { unhostedName } from "../../../../src/remote-url.ts";
import { checksWords } from "../../../../src/values.ts";
import { numberMark } from "../../../composer-rules.ts";
import { showHidden, shown, shownInProse } from "../../shared/markdown/marks.ts";
import { endedWords, type Region } from "../../shared/reading/naming.ts";
import { itemAddress } from "../github/item.ts";
import {
  address,
  counted,
  type GithubPill,
  NO_HOST_WORDS,
  onGithub,
  panelItem,
  pullPills,
  shortSha,
  shownWords,
} from "../github/list.ts";
import { changesTitle } from "../github/words.ts";

export type ChecksDot = "bad" | "running" | "ok";

/** The dot's state in words, after the request it is of or after the count of them. */
const DOT_WORDS: Readonly<Record<ChecksDot, string>> = {
  bad: "checks failed",
  running: "checks running",
  ok: "checks passed",
};

const itemsOf = (done: WorkDone | undefined): DoneItem[] =>
  done?.repositories.flatMap((repository) => repository.items) ?? [];

/** A change request of the thread's own: opened by it, or holding its commits. */
export const isOwnChange = ({ kind, own }: DoneItem): boolean => kind === "change" && own === true;

/** The checks the thread waits for: those of its own open change requests. */
const watched = (item: DoneItem) =>
  isOwnChange(item) && item.state === "open" ? item.checks : undefined;

/** Whether checks came to a failure. */
export const checksFailed = ({ failing }: { readonly failing: number }): boolean => failing > 0;

/** The dot of the icon: a failed check, else a pending one, else passed ones; none with no checks of the thread's own open requests. */
export function checksDot(done: WorkDone | undefined): ChecksDot | undefined {
  const checks = itemsOf(done).flatMap((item) => watched(item) ?? []);
  if (checks.some(checksFailed)) return "bad";
  if (checks.some((each) => each.pending > 0)) return "running";
  return checks.length > 0 ? "ok" : undefined;
}

/** What ended checks came to, after the number of their change request: here and in the notice of their end. */
export const checksOutcome = (checks: { readonly failing: number }): string =>
  checksFailed(checks) ? `, ${counted(checks.failing, "check")} failed` : ` ${DOT_WORDS.ok}`;

/**
 * A host's words as the app draws them, and those of no host: an item always has one unless its host left the bot.
 */
export const hostWords = (repository: DoneRepository | undefined) =>
  shownWords(repository?.host ?? NO_HOST_WORDS);

/** Where one change request stands, after its number. */
function standing(item: DoneItem): string {
  if (item.state === "merged" || item.state === "closed") return ` ${item.state}`;
  const checks = watched(item);
  if (!checks) return "";
  return checks.failing === 0 && checks.pending > 0
    ? ` ${DOT_WORDS.running}`
    : checksOutcome(checks);
}

/** The most change requests the account names one by one. */
const NAMED = 3;

function changeParts(done: WorkDone): string[] {
  const total = done.items - done.issues;
  if (total <= 0) return [];
  const listed = done.repositories.flatMap((repository) =>
    repository.items
      .filter((item) => item.kind === "change")
      .map((item) => ({ item, host: hostWords(repository) })),
  );
  if (total <= NAMED && listed.length === total) {
    return listed.map(
      ({ item, host }) => `${host.change} ${host.sign}${item.number}${standing(item)}`,
    );
  }
  const dot = checksDot(done);
  const many = counted(total, hostWords(done.repositories.find((one) => one.host)).change);
  return [dot ? `${many}, ${DOT_WORDS[dot]}` : many];
}

/** The whole account in words, which the icon's tooltip and accessible name say: a colour alone says it to nobody who cannot see it. */
export function gitAccount(done: WorkDone | undefined): string {
  const parts: string[] = [];
  if (done) {
    const commits = done.repositories.flatMap((repository) => repository.commits);
    if (done.commits > 0) {
      // Of commits the field does not list, nothing is known.
      const local = commits.length === done.commits && commits.every((one) => !one.pushed);
      parts.push(`${counted(done.commits, "commit")}${local ? ", not pushed" : ""}`);
    }
    parts.push(...changeParts(done));
    if (done.issues > 0) parts.push(counted(done.issues, "issue"));
  }
  return `Git: ${parts.length > 0 ? parts.join(" · ") : "nothing recorded"}`;
}

/** What a press on a row does: opens its card, or asks to open its page in the browser. None: the row is text. */
export type RowOpens =
  { readonly is: "card" } | { readonly is: "page"; readonly url: string } | undefined;

export interface ItemRow {
  readonly key: string;
  /** The number with its sign, `#42`. */
  readonly label: string;
  readonly title: string | undefined;
  /** A change request's checks, review and merge. */
  readonly pills: readonly GithubPill[];
  /** What the thread did to an issue. */
  readonly words: string;
  readonly item: DoneItem;
  readonly opens: RowOpens;
}

export interface CommitRow {
  readonly key: string;
  readonly sha: string;
  readonly subject: string | undefined;
  readonly time: string;
  readonly commit: DoneCommit;
  readonly opens: Extract<RowOpens, { is: "card" }> | undefined;
}

export interface Group<Row> {
  readonly heading: string;
  readonly rows: readonly Row[];
}

/** What the view draws of one repository. */
export interface Section {
  readonly repository: DoneRepository;
  /** Its name, where the thread touched more than one. */
  readonly name: string | undefined;
  /** That its host is not read. */
  readonly stale: string | undefined;
  readonly changes: Group<ItemRow> | undefined;
  readonly issues: Group<ItemRow> | undefined;
  readonly commits: readonly Group<CommitRow>[];
}

export interface GitView {
  /** None for a thread with nothing recorded. */
  readonly sections: readonly Section[];
  /** What the field counts and does not list. */
  readonly left: readonly string[];
}

const pill = (text: string, tone: GithubPill["tone"]): GithubPill => ({ text, tone });

function changePills({ state, checks, review, approvals }: DoneItem): readonly GithubPill[] {
  if (state === "merged") return [pill("Merged", "merged")];
  if (state === "closed") return [pill("Closed", "neutral")];
  // As the lists of the channel's GitHub view write their checks.
  const written = checks ? checksWords(checks) : "";
  const pills = pullPills({ checks: written, reviewDecision: review ?? "", isDraft: false });
  if (approvals && review !== "APPROVED") pills.push(pill(counted(approvals, "approval"), "good"));
  return pills;
}

/** What the thread did, with where the issue stands when that says otherwise. */
function deeds({ did, state }: DoneItem): string {
  const said = did.map(shownInProse);
  if (said.length > 0 && !did.includes("deleted") && !did.includes("transferred")) {
    if (state === "closed" && !did.includes("closed")) said.push("now closed");
    if (state === "open" && did.includes("closed") && !did.includes("reopened"))
      said.push("now open");
  }
  return said.join(", ");
}

/** What a press on an item opens; `cards` is whether cards can be shown here: the main window's column alone does. */
function itemOpens(repository: DoneRepository, item: DoneItem, cards: boolean): RowOpens {
  if (cards && repository.panel) return { is: "card" };
  // With no address of the host's, the page follows from the repository and the number, on github.com alone.
  const page =
    address(item.url ?? "") ??
    (onGithub(repository)
      ? itemAddress({ item: panelItem(item), web: repository.name }, undefined)
      : undefined);
  return page === undefined ? undefined : { is: "page", url: page };
}

function itemRows(repository: DoneRepository, kind: string, cards: boolean): readonly ItemRow[] {
  const { sign } = hostWords(repository);
  return repository.items
    .filter((item) => item.kind === kind)
    .map((item) => ({
      key: `${item.kind}/${item.number}`,
      label: `${numberMark(panelItem(item).is, sign)}${item.number}`,
      title: item.title === undefined ? undefined : showHidden(item.title),
      pills: kind === "change" ? changePills(item) : [],
      words: kind === "change" ? "" : deeds(item),
      item,
      opens: itemOpens(repository, item, cards),
    }));
}

/** The commits by branch, pushed or not, each group where its newest commit stands. */
function commitGroups(
  repository: DoneRepository,
  cards: boolean,
  now: number,
  region: Region | undefined,
): readonly Group<CommitRow>[] {
  const groups = new Map<string, CommitRow[]>();
  for (const commit of repository.commits.toSorted((a, b) => b.time - a.time)) {
    const on = commit.branch === undefined ? "" : ` on ${shown(commit.branch)}`;
    const heading = `Commits${on}, ${commit.pushed ? "pushed" : "not pushed"}`;
    const rows = groups.get(heading) ?? [];
    groups.set(heading, rows);
    rows.push({
      key: commit.sha,
      sha: shortSha(commit.sha),
      subject: commit.subject === undefined ? undefined : showHidden(commit.subject),
      time: endedWords(commit.time, now, region),
      commit,
      opens: cards && repository.panel ? { is: "card" } : undefined,
    });
  }
  return [...groups].map(([heading, rows]) => ({ heading, rows }));
}

function staleWords(
  repository: DoneRepository,
  now: number,
  region: Region | undefined,
): string | undefined {
  if (!repository.stale) return undefined;
  const { at } = repository.stale;
  const read =
    at === undefined ? "the last ones read" : `as last read, ${endedWords(at, now, region)}`;
  return `${hostWords(repository).name} cannot be read: the states below are ${read}.`;
}

function leftWords(done: WorkDone): string[] {
  const commits = done.repositories.reduce((sum, one) => sum + one.commits.length, 0);
  const items = itemsOf(done).length;
  const host = hostWords(done.repositories.find((one) => one.host));
  const left: string[] = [];
  if (done.commits > commits)
    left.push(`The newest ${commits} of ${done.commits} commits are listed.`);
  if (done.items > items)
    left.push(`The newest ${items} of ${done.items} ${host.change}s and issues are listed.`);
  return left;
}

const group = <Row>(heading: string, rows: readonly Row[]): Group<Row> | undefined =>
  rows.length > 0 ? { heading, rows } : undefined;

/** The view's content; `cards` is whether a row may open a card here, `now` the clock a commit's time is read against. */
export function gitView(
  done: WorkDone | undefined,
  cards: boolean,
  now: number,
  region?: Region,
): GitView {
  if (!done) return { sections: [], left: [] };
  const touched = done.repositories.filter(
    ({ commits, items }) => commits.length > 0 || items.length > 0,
  );
  // Its host too, for one of two repositories of a name.
  const named = ({ name, domain }: DoneRepository): string =>
    shown(
      domain !== undefined &&
        touched.some((other) => other.name === name && other.domain !== domain)
        ? unhostedName(domain, name)
        : name,
    );
  const sections = touched.map((repository) => {
    const host = hostWords(repository);
    return {
      repository,
      name: touched.length > 1 ? named(repository) : undefined,
      stale: staleWords(repository, now, region),
      changes: group(changesTitle(host), itemRows(repository, "change", cards)),
      issues: group("Issues", itemRows(repository, "issue", cards)),
      commits: commitGroups(repository, cards, now, region),
    };
  });
  return { sections, left: sections.length > 0 ? leftWords(done) : [] };
}
