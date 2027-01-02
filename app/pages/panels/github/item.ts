/**
 * The issue and pull request card's rules: the bot's
 * answer to a `github-item` request, the lines of the header, the checks, where a reference opens, and what the card keeps while it is
 * open: the copy of the list it was opened from, the place in it, the items read and the wait before a pending check is asked again.
 * No DOM. Titles, names, labels, bodies and addresses are GitHub's text, as another device gives it.
 */

import { shown, shownInProse } from "../../../../src/notification/marks.ts";
import {
  flag,
  list as listOf,
  maybe,
  type Of,
  type Shape,
} from "../../../../src/protocol/shape.ts";
import { elapsed } from "../../../../src/text.ts";
import { MOST_CHARACTERS } from "../../shared/markdown/tree.ts";
import { dateTime, type Region } from "../../shared/reading/naming.ts";
import { TEXT_CUT } from "../../shared/sentences.ts";
import { listenerSet } from "../../shared/store.ts";
import type { Exchange, PanelPlace } from "../exchange/exchange.ts";
import { type CardNote, createCardReader, requestWords } from "./card-reader.ts";
import {
  address,
  cardKey,
  counted,
  filteredIssues,
  type GithubIssue,
  type GithubItem,
  type GithubList,
  type GithubPill,
  type GithubPull,
  githubDate,
  holding,
  hostOf,
  type IssueFilter,
  type ListHost,
  type ListRepository,
  labelPill,
  optional,
  parsed,
  pullPills,
  repositoryPage,
  sameRepository,
  webRepository,
  whole,
  words,
} from "./list.ts";

/** A field of one kind alone, which may also be `null`. */
const absent = <T>(inner: Shape<T>): Shape<T | null | undefined> => ({
  is: (value): value is T | null | undefined =>
    value === undefined || value === null || inner.is(value),
});
const every = <T>(item: Shape<T>) => listOf(item, Number.MAX_SAFE_INTEGER);

const comment = holding({
  author: words,
  /** Empty for a minimized comment. */
  body: words,
  createdAt: words,
  minimized: flag,
  /** The bot cut the body at its bound. */
  cut: flag,
  url: words,
  /** A review's state; none for a comment. */
  state: optional,
});

const reference = holding({ number: whole, repository: words, url: words });

const changed = holding({ path: words, added: whole, removed: whole });

// A later bot may send fewer fields of a check: a missing one reads empty, so the card still shows.
const check = holding({
  name: optional,
  workflow: optional,
  state: optional,
  startedAt: optional,
  completedAt: optional,
  url: optional,
});

const answer = holding({
  item: words,
  number: whole,
  title: words,
  state: words,
  author: words,
  assignees: every(words),
  labels: every(holding({ name: words, color: words })),
  milestone: words,
  createdAt: words,
  updatedAt: words,
  closedAt: words,
  url: words,
  body: words,
  bodyCut: flag,
  comments: every(comment),
  /** How many comments older than the first of `comments` the bot left out. */
  earlier: whole,
  // Sent only for a thread too large to read at all.
  commentsLeftOut: maybe(flag),
  // An issue's.
  stateReason: optional,
  status: optional,
  closedBy: absent(every(reference)),
  // A pull request's.
  isDraft: absent(flag),
  headRefName: optional,
  baseRefName: optional,
  mergedAt: optional,
  additions: absent(whole),
  deletions: absent(whole),
  changedFiles: absent(whole),
  reviewDecision: optional,
  checks: optional,
  checkList: absent(every(check)),
  closes: absent(every(reference)),
  files: absent(every(changed)),
});

export type ItemComment = Of<typeof comment>;
export type ItemReference = Of<typeof reference>;
export type ItemCheck = Readonly<
  Record<"name" | "workflow" | "state" | "startedAt" | "completedAt" | "url", string>
>;
export type ItemDetail = Omit<Of<typeof answer>, "checkList"> & {
  /** The checks one by one; none from a bot that sends none, which leaves the summary line alone. */
  readonly checkList?: readonly ItemCheck[];
};

/** The card's content from the blob's bytes; none for bytes of another shape. */
export function readItem(bytes: Uint8Array): ItemDetail | undefined {
  const value = parsed(bytes);
  if (!answer.is(value)) return undefined;
  const { checkList, ...rest } = value;
  return {
    ...rest,
    ...(checkList && {
      checkList: checkList.map((one) => ({
        name: one.name ?? "",
        workflow: one.workflow ?? "",
        state: one.state ?? "",
        startedAt: one.startedAt ?? "",
        completedAt: one.completedAt ?? "",
        url: one.url ?? "",
      })),
    }),
  };
}

// MARK: the header's lines

/** One line of a card's header: pills, then words. */
export interface ItemLine {
  readonly pills: readonly GithubPill[];
  readonly text: string;
}

const joined = (parts: readonly (string | undefined)[]) => parts.filter(Boolean).join(" · ");

function when(iso: string | null | undefined, region: Region): string | undefined {
  const ms = githubDate(iso ?? "");
  return ms === undefined ? undefined : dateTime(ms, region);
}

const prefixed = (prefix: string, words: string | undefined) =>
  words === undefined ? undefined : `${prefix} ${words}`;

/** `opened by <author> on <date>`; a part the bot left empty or that does not read is left out. */
function opened(author: string, created: string | null | undefined, region: Region) {
  const day = when(created, region);
  if (author === "") return prefixed("opened on", day);
  return day === undefined ? `opened by ${shown(author)}` : `opened by ${shown(author)} on ${day}`;
}

const updated = (iso: string, region: Region) => prefixed("updated", when(iso, region));

const isOpen = (state: string) => state.toUpperCase() === "OPEN";

/** The state, the `In progress` status, then who opened it, when it closed (a closed issue only) and when it was updated. */
function issueLine(
  one: {
    state: string;
    author: string;
    updatedAt: string;
    status?: string | null | undefined;
    createdAt?: string | null | undefined;
    closedAt?: string | null | undefined;
    stateReason?: string | null | undefined;
  },
  region: Region,
): ItemLine {
  const open = isOpen(one.state);
  const closed =
    one.stateReason === "NOT_PLANNED"
      ? "Closed as not planned"
      : one.stateReason === "DUPLICATE"
        ? "Closed as duplicate"
        : "Closed";
  const pills: GithubPill[] = [{ text: open ? "Open" : closed, tone: open ? "good" : "neutral" }];
  if (open && one.status === "In progress") pills.push({ text: "In progress", tone: "pending" });
  return {
    pills,
    text: joined([
      opened(one.author, one.createdAt, region),
      open ? undefined : prefixed("closed", when(one.closedAt, region)),
      updated(one.updatedAt, region),
    ]),
  };
}

const REVIEWS: Readonly<Record<string, string>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes requested",
  REVIEW_REQUIRED: "required",
};

/** The labels as the list's pills on a line of their own, then `Assignees: x · Milestone: v2`, which no label cuts, with a dash for what is empty. */
function fieldsLines({ labels, assignees, milestone }: ItemDetail): ItemLine[] {
  const field = (name: string, values: readonly string[]) =>
    `${name}: ${values.length > 0 ? values.map(shown).join(", ") : "—"}`;
  const text = joined([
    field("Assignees", assignees),
    field("Milestone", milestone === "" ? [] : [milestone]),
  ]);
  const fields = { pills: [], text };
  return labels.length > 0 ? [{ pills: labels.map(labelPill), text: "" }, fields] : [fields];
}

/** The header's lines after the title, from the bot's answer: an issue's two, a pull request's four, one more with labels. */
function detailLines(detail: ItemDetail, region: Region): ItemLine[] {
  if (detail.item !== "pull") return [issueLine(detail, region), ...fieldsLines(detail)];
  const open = isOpen(detail.state);
  const merged = detail.mergedAt || undefined;
  const pills: GithubPill[] = [
    {
      text: merged ? "Merged" : open ? "Open" : "Closed",
      tone: merged ? "merged" : open ? "good" : "neutral",
    },
  ];
  if (detail.isDraft) pills.push({ text: "Draft", tone: "neutral" });
  const head = detail.headRefName ?? "";
  const base = detail.baseRefName ?? "";
  const ended = merged
    ? prefixed("Merged on", when(merged, region))
    : open
      ? undefined
      : prefixed("Closed on", when(detail.closedAt, region));
  const decision = detail.reviewDecision ?? "";
  const review = Object.hasOwn(REVIEWS, decision)
    ? REVIEWS[decision]
    : shownInProse(decision.toLowerCase().replaceAll("_", " "));
  return [
    { pills, text: head && base ? `${shown(head)} → ${shown(base)}` : "" },
    {
      pills: [],
      text: joined([
        opened(detail.author, detail.createdAt, region),
        ended ?? updated(detail.updatedAt, region),
      ]),
    },
    {
      pills: [],
      text: joined([
        `Checks: ${shownInProse(detail.checks || "none")}`,
        review ? `Review: ${review}` : undefined,
        `+${detail.additions ?? 0} −${detail.deletions ?? 0} in ${counted(detail.changedFiles ?? 0, "file")}`,
      ]),
    },
    ...fieldsLines(detail),
  ];
}

/** The header's lines: the answer's, else the list's copy's; a lone card has none until the answer comes. */
export function headerLines(
  detail: ItemDetail | undefined,
  { issue, pull }: { issue?: GithubIssue | undefined; pull?: GithubPull | undefined },
  region: Region = {},
): ItemLine[] {
  if (detail) return detailLines(detail, region);
  if (issue) {
    const { pills, text } = issueLine(issue, region);
    const comments = issue.comments === 0 ? undefined : counted(issue.comments, "comment");
    return [{ pills: [...pills, ...issue.labels.map(labelPill)], text: joined([text, comments]) }];
  }
  if (!pull) return [];
  const { author, headRefName: head, baseRefName: base } = pull;
  return [
    {
      pills: pullPills(pull),
      text: joined([
        opened(author, undefined, region),
        updated(pull.updatedAt, region),
        head && base ? `${shown(head)} → ${shown(base)}` : undefined,
      ]),
    },
  ];
}

const REVIEWED: Readonly<Record<string, string>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "commented",
  DISMISSED: "dismissed",
};

/** `<author> · <a review's state> · <date>` over a comment. */
export function commentHeading(
  { author, state, createdAt }: Pick<ItemComment, "author" | "state" | "createdAt">,
  region: Region = {},
): string {
  const said =
    typeof state !== "string"
      ? undefined
      : Object.hasOwn(REVIEWED, state)
        ? REVIEWED[state]
        : shownInProse(state.toLowerCase());
  return joined([shown(author), said, when(createdAt, region)]);
}

// MARK: the body's blocks

/** Whether a body or a comment is past what is read as Markdown, counted in UTF-8 bytes, and is drawn as plain text. */
export const drawsAsText = (body: string): boolean =>
  new TextEncoder().encode(body).length > MOST_CHARACTERS;

/** How many files of a pull request changed that `files` does not list: gh gives at most 100. */
export const filesNotListed = ({ changedFiles, files }: ItemDetail): number =>
  Math.max(0, (changedFiles ?? 0) - (files?.length ?? 0));

/** The line of the files of a pull request the card does not list. */
export const moreFilesWords = (count: number): string => counted(count, "more file");
/** The line of the comments before the ones the card holds. */
export const earlierWords = (count: number): string =>
  `${counted(count, "earlier comment")} not shown`;

const isHere = (one: ItemReference, repository: string | undefined): boolean =>
  !!repository && sameRepository(one.repository, repository);

/** What a click on a reference of a card does. */
export type ReferenceOpens =
  | { readonly is: "card"; readonly item: GithubItem }
  | { readonly is: "page"; readonly url: string }
  | { readonly is: "nothing" };

/**
 * A reference of the repository the view is of (compared in any case) opens its card, of the other kind than this one's; any other opens
 * its page on GitHub, an `https` one only: its number means nothing in this repository.
 */
export function referenceOpens(
  detail: ItemDetail,
  one: ItemReference,
  repository: string | undefined,
): ReferenceOpens {
  if (isHere(one, repository))
    return {
      is: "card",
      item: { is: detail.item === "issue" ? "pull" : "issue", number: one.number },
    };
  const url = address(one.url);
  return url === undefined ? { is: "nothing" } : { is: "page", url };
}

/** `#4` for an item of this repository, `owner/name#4` for another's; `mark` is what stands before the number (`numberMark`). */
export const referenceLabel = (
  one: ItemReference,
  repository: string | undefined,
  mark = "#",
): string =>
  isHere(one, repository) || one.repository === ""
    ? `${mark}${one.number}`
    : `${shown(one.repository)}${mark}${one.number}`;

export interface CheckRow {
  readonly name: string;
  readonly workflow: string;
  /** The token the mark is drawn in. */
  readonly tone: "ok" | "fail" | "pending" | "muted";
  readonly mark: string;
  /** `running` or `queued` for a pending check, else how long it took when both its times read, else nothing. */
  readonly time: string;
  /** The row in words, in place of the mark: `build, failed, 2m 05s`. A state this app does not know has no state word. */
  readonly spoken: string;
  readonly url: string | undefined;
}

const TONES = {
  pass: ["ok", "✓", "passed"],
  fail: ["fail", "✕", "failed"],
  pending: ["pending", "●", undefined],
  skipped: ["muted", "–", "skipped"],
  neutral: ["muted", "–", "neutral"],
} as const;

/** The mark, tone, time and spoken words of a check's row. */
export function checkRow(check: ItemCheck): CheckRow {
  const { state, startedAt, completedAt } = check;
  const [tone, mark, said] = Object.hasOwn(TONES, state)
    ? TONES[state as keyof typeof TONES]
    : (["muted", "–", undefined] as const);
  const start = githubDate(startedAt);
  const end = githubDate(completedAt);
  const time =
    state === "pending"
      ? startedAt === ""
        ? "queued"
        : "running"
      : start === undefined || end === undefined
        ? ""
        : elapsed(end - start);
  const name = shown(check.name);
  const spoken = [name, state === "pending" ? time : said, state === "pending" ? "" : time];
  return {
    name,
    workflow: shown(check.workflow),
    tone,
    mark,
    time,
    spoken: spoken.filter(Boolean).join(", "),
    url: address(check.url),
  };
}

/** Whether a pull request's check is still running, which keeps the card asking; an issue has none, whatever its answer carries. */
export const hasPendingCheck = (detail: ItemDetail | undefined): boolean =>
  detail?.item === "pull" && detail.checkList?.some((one) => one.state === "pending") === true;

/** The item's page: the answer's, else the list's copy's, else built from a well formed repository of GitHub. */
export function itemAddress(
  { item, web, issue, pull }: Pick<ItemShot, "item" | "web" | "issue" | "pull">,
  detail: ItemDetail | undefined,
): string | undefined {
  const page = repositoryPage(web);
  return (
    address(detail?.url ?? "") ??
    address(issue?.url ?? pull?.url ?? "") ??
    (page && `${page}/${item.is === "issue" ? "issues" : "pull"}/${item.number}`)
  );
}

// MARK: the card

export const ITEM_WORDS = {
  cut: TEXT_CUT,
  noBody: "No description.",
  /** Of the list's copy, before the answer. */
  noCopyBody: "This issue has no description.",
  noFiles: "No files changed.",
  commentsLeftOut: "The comments are too large to show",
};

/** The wait before the card asks again for a pull request with a pending check. */
export const CHECKS_MS = 15_000;

/** What the card draws before the bot answers: the item, the list's copy of it and its place there. */
export interface ItemShot {
  readonly place: PanelPlace;
  readonly item: GithubItem;
  /** The list's copy; neither for a lone item, one the list does not hold, which has no place nor read time either. */
  readonly issue?: GithubIssue;
  readonly pull?: GithubPull;
  readonly position?: { readonly index: number; readonly count: number };
  /** When the bot read the list. */
  readonly readAt?: number;
  readonly repository?: string;
  /** `repository` where a page on github.com may be built from it (`webRepository`). */
  readonly web?: string;
  /** The repository's code host, whose words the card says; null for one no module knows. */
  readonly host: ListHost | null;
  /** Opened with no list around it, as a thread's Git view opens one. */
  readonly alone?: true;
}

export interface ItemCard {
  /** What is open, the same object until something changes; none while the card is closed. */
  get(): ItemShot | undefined;
  subscribe(listener: () => void): () => void;
  /**
   * Opens `item` among the items of its kind of `list`, which a later list never reorders; one it does not hold opens alone. An issue is
   * opened among those of `filter`; with none, among the open ones, or the closed ones when only they hold it.
   */
  open(item: GithubItem, list: GithubList, place: PanelPlace, filter?: IssueFilter): void;
  /** Opens `item` of the repository `of` alone, with no list around it: a thread's Git view names one. */
  openAlone(item: GithubItem, of: ListRepository, place: PanelPlace): void;
  /** Opens a reference of the card shown, among the view's list; one of a card opened alone, alone too. */
  openReference(item: GithubItem): void;
  /** To the previous (-1) or the next (1) item; the ends stay where they are. */
  move(step: -1 | 1): void;
  readAgain(): void;
  /** The item shown, once the bot answered for it. */
  detail(): ItemDetail | undefined;
  note(): CardNote | undefined;
  /** The view's lists are read again: the items held besides the one shown may be old now. */
  panelRefreshed(): void;
  close(): void;
}

interface Opened {
  readonly place: PanelPlace;
  readonly list: GithubList;
  readonly item: GithubItem;
  /** Opened with no list of the panel's: a reference of the card is looked for in none. */
  readonly alone?: true;
  /** The items of the list's tab and the place among them; none for a lone item. */
  readonly entries?: readonly (GithubIssue | GithubPull)[] | undefined;
  readonly index: number;
}

/** The card of one pairing, over its exchange; `latest` is the newest list held for a card's place, where a reference is looked for. */
export function createItemCard(
  exchange: Pick<Exchange, "panel">,
  latest: (place: PanelPlace) => GithubList | undefined,
): ItemCard {
  const { subscribe, tell: round } = listenerSet();
  let opened: Opened | undefined;
  let shot: ItemShot | undefined;
  /** The wait before the recheck: set only while the item shown has a pending check. */
  let timer: ReturnType<typeof setTimeout> | undefined;

  function disarm(): void {
    clearTimeout(timer);
    timer = undefined;
  }

  function tend(): void {
    if (!opened || !hasPendingCheck(reader.detail())) {
      disarm();
      return;
    }
    // A recheck that cannot go (a request waits) is tried again after the same wait.
    timer ??= setTimeout(() => {
      timer = undefined;
      reader.recheck();
      tend();
    }, CHECKS_MS);
  }

  function drawn({ place, list, item, entries, index, alone }: Opened): ItemShot {
    const copy = entries?.[index];
    const { repository, readAt } = list;
    const web = webRepository(list);
    return {
      place,
      item,
      ...(repository !== undefined && { repository }),
      ...(web !== undefined && { web }),
      host: hostOf(list),
      ...(alone && { alone }),
      ...(copy && {
        ...(item.is === "issue" ? { issue: copy as GithubIssue } : { pull: copy as GithubPull }),
        position: { index, count: entries.length },
        readAt,
      }),
    };
  }

  function publish(): void {
    shot = opened && drawn(opened);
    tend();
    round();
  }

  const reader = createCardReader<ItemDetail>(exchange, {
    word: "github-item",
    words: requestWords("The card could not be read."),
    read: readItem,
    waitsForProfile: true,
    fields: (key) => {
      const [item, number] = key.split("/") as [GithubItem["is"], string];
      return { item, number: Number(number) };
    },
    // The item asked for alone: a card never shows another's, nor a pull request's under an issue's number.
    keyOf: ({ item, number }, asked) =>
      cardKey({ is: item, number }) === asked ? asked : undefined,
    changed: publish,
  });

  function show(next: Opened): void {
    // The wait counts from the showing.
    disarm();
    opened = next;
    reader.show(next.place, cardKey(next.item));
  }

  function entriesFor(item: GithubItem, list: GithubList, filter: IssueFilter | undefined) {
    if (item.is === "pull") return list.prs;
    if (filter) return filteredIssues(list, filter);
    const closed = filteredIssues(list, "closed");
    const holds = (entries: readonly GithubIssue[]) =>
      entries.some((one) => one.number === item.number);
    const open = filteredIssues(list, "open");
    return !holds(open) && holds(closed) ? closed : open;
  }

  function open(item: GithubItem, list: GithubList, place: PanelPlace, filter?: IssueFilter): void {
    const entries = entriesFor(item, list, filter);
    const index = entries.findIndex((one) => one.number === item.number);
    show({ place, list, item, index, ...(index >= 0 && { entries }) });
  }

  function openAlone(item: GithubItem, of: ListRepository, place: PanelPlace): void {
    const list = { ...of, readAt: 0, prs: [], issues: [], commits: [], errors: [] };
    show({ place, list, item, index: -1, alone: true });
  }

  return {
    get: () => shot,
    subscribe,
    open,
    openAlone,
    openReference(item) {
      if (!opened) return;
      if (opened.alone) return openAlone(item, opened.list, opened.place);
      // A list held may be of another subfolder's repository by now, whose numbers are other items.
      const held = latest(opened.place);
      const list = held && held.selected === opened.place.repository ? held : opened.list;
      open(item, list, opened.place);
    },
    move(step) {
      const next = opened?.entries?.[opened.index + step];
      if (!opened || !next) return;
      show({
        ...opened,
        index: opened.index + step,
        item: { is: opened.item.is, number: next.number },
      });
    },
    readAgain: reader.readAgain,
    detail: reader.detail,
    note: reader.note,
    panelRefreshed: reader.dropOthers,
    close() {
      if (!opened) return;
      opened = undefined;
      reader.leave();
      publish();
    },
  };
}
