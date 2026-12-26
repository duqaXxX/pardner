/**
 * The contract of a code host (design of 2026-12-24, 4): the change requests (GitHub's pull
 * requests, GitLab's merge requests) and issues of a repository, behind one interface the core
 * asks. A module (`src/code-host/<name>/`) serves the repositories whose `origin` it recognises,
 * and `src/registry.ts` lists the modules. Git itself (commits, branches) is the core's. This file
 * and the modules know nothing of the core or of a chat: `test/imports.test.ts` refuses it, and
 * `test/support/plain-host.ts` proves the core knows no host.
 */
import type { Clock } from "../clock.ts";
import type { ModuleWords } from "../module-setup.ts";

/** A repository on a host: the path has any depth, since a GitLab group can hold groups. */
export interface Place {
  readonly host: string;
  readonly path: string;
}

/** `change` is a pull request or a merge request; the two number series are never mixed. */
export interface ItemRef {
  readonly place: Place;
  readonly kind: "change" | "issue";
  readonly number: number;
}

/**
 * Why a request gave nothing. `missing` (the host's program, or a repository it can use) and
 * `signed-out` stop every request of the repository; the others are of this one alone.
 */
export type Failure = "missing" | "signed-out" | "timed-out" | "too-large" | "refused";

/** Whether a failure stops every request of the repository alike, so that the whole panel says it. */
export const stopsEveryRequest = (failure: Failure): boolean =>
  failure === "missing" || failure === "signed-out";

/** A request that failed, with the sentence the owner reads, in the host's own words. */
export interface Failed {
  readonly failed: Failure;
  readonly sentence: string;
}

/** What a request came to. A method never rejects for what a host or its program does. */
export type Outcome<T> = { readonly ok: T } | Failed;

/** Where a request runs: every process of the host's program ends within `seconds` of `clock`. */
export interface HostRun {
  readonly folder: string;
  readonly seconds: number;
  readonly clock: Clock;
}

/** What the sentences the core writes, and the app, take of a host. */
export interface HostWords {
  /** The host's name, as the owner reads it. */
  readonly name: string;
  /** What the host calls a change request. */
  readonly change: string;
  /** The host's program on the bot's machine. */
  readonly program: string;
  /** The sentence of an issue whose creation no answer confirmed. */
  readonly unconfirmed: string;
}

/** What a repository offers, asked for each repository: one can have its issues off. */
export interface HostCapabilities {
  readonly issues: boolean;
}

/** A change request's checks, counted over the newest run of each: `all` is 0 for none. */
export interface Checks {
  readonly failing: number;
  readonly pending: number;
  readonly passed: number;
  readonly all: number;
}

export interface Label {
  readonly name: string;
  /** Six hex digits with no `#`; empty when the host gives none. */
  readonly color: string;
}

/** A change request of the lists. */
export interface ChangeRow {
  readonly number: number;
  readonly title: string;
  /** The author's login; empty when the host names none. */
  readonly author: string;
  readonly updatedAt: string;
  readonly isDraft: boolean;
  readonly headRefName: string;
  readonly baseRefName: string;
  /** `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED` or empty; absent for a host with no reviews. */
  readonly reviewDecision?: string;
  readonly checks: Checks;
  readonly url: string;
}

/** An issue of the lists; its comments reduced to their count. */
export interface IssueRow {
  readonly number: number;
  readonly title: string;
  /** `OPEN` or `CLOSED`, as the host says it. */
  readonly state: string;
  readonly labels: readonly Label[];
  readonly author: string;
  readonly comments: number;
  /** ISO 8601; empty when the host gives none. */
  readonly createdAt: string;
  readonly updatedAt: string;
  /** ISO 8601; empty for an open issue. */
  readonly closedAt: string;
  /** The first of the body's text: the item's own read has all of it. */
  readonly body: string;
  /** Present when `body` was cut. */
  readonly bodyCut?: boolean;
  readonly url: string;
  /** The issue's planning status (`In progress`, `Backlog`); absent when the host gives none. */
  readonly status?: string;
}

/** The open issues of the lists. */
export interface OpenIssues {
  readonly rows: readonly IssueRow[];
  /** The sentence of a part of the list that could not be read: `rows` then lacks it. */
  readonly failed?: string;
  /** How many are open, from the host's own count; absent when it could not be read. */
  readonly total?: number;
}

/** The lists of a repository, each with an outcome of its own: one that fails leaves the others. */
export interface HostLists {
  readonly changes: Outcome<readonly ChangeRow[]>;
  readonly issues: Outcome<OpenIssues>;
  /** The closed issues, the last closed first. */
  readonly closed: Outcome<readonly IssueRow[]>;
}

/** One comment of an issue or a change request, or a change request's review (`state` set). */
export interface Comment {
  readonly author: string;
  /** Empty for a minimized comment. */
  readonly body: string;
  /** ISO 8601. */
  readonly createdAt: string;
  readonly minimized: boolean;
  /** The body ends where the 64 KiB cap did. */
  readonly cut: boolean;
  /** Empty when the host gives no address, as for a review. */
  readonly url: string;
  /** A review's state (`APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`, `DISMISSED`); absent for a comment. */
  readonly state?: string;
}

/** An issue or change request that another names, with the repository it is in (its `path`). */
export interface Reference {
  readonly number: number;
  readonly repository: string;
  readonly url: string;
}

/** One check of a change request, as its card lists it. */
export interface Check {
  readonly name: string;
  /** The workflow of a check run; empty when there is none. */
  readonly workflow: string;
  /** `fail` for every state `Checks` counts as failing, `pending` for the ones it counts as pending. */
  readonly state: "fail" | "pending" | "pass" | "skipped" | "neutral";
  /** ISO times; empty when not known. */
  readonly startedAt: string;
  readonly completedAt: string;
  /** An `https` address of the check's page; empty otherwise. */
  readonly url: string;
}

/** One file of a change request: its path and the lines it adds and removes. */
export interface ChangedFile {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
}

/** What an issue and a change request share in `ItemDetail`. */
interface ItemBase {
  readonly number: number;
  readonly title: string;
  /** `OPEN`, `CLOSED` or `MERGED`, as the host says it. */
  readonly state: string;
  readonly author: string;
  readonly assignees: readonly string[];
  readonly labels: readonly Label[];
  /** The milestone's title; empty for none. */
  readonly milestone: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Empty while open. */
  readonly closedAt: string;
  readonly url: string;
  readonly body: string;
  /** The body ends where the 64 KiB cap did. */
  readonly bodyCut: boolean;
  /** Oldest first; the newest that fit 256 KiB of text. */
  readonly comments: readonly Comment[];
  /** How many comments, older than the first of `comments`, the cap left out. */
  readonly earlier: number;
  /** Present when the thread was too large to read at all: `comments` is then empty. */
  readonly commentsLeftOut?: true;
}

export interface IssueDetail extends ItemBase {
  readonly kind: "issue";
  readonly stateReason: string;
  /** The planning status (`In progress`); absent when the host gives none or the read failed. */
  readonly status?: string;
  /** The change requests that close it. */
  readonly closedBy: readonly Reference[];
}

export interface ChangeDetail extends ItemBase {
  readonly kind: "change";
  readonly isDraft: boolean;
  readonly headRefName: string;
  readonly baseRefName: string;
  /** Empty unless merged. */
  readonly mergedAt: string;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  /** As `ChangeRow.reviewDecision`. */
  readonly reviewDecision?: string;
  readonly checks: Checks;
  /** The newest run of each check, failing first, at most 100; absent when there are none. */
  readonly checkList?: readonly Check[];
  /** The issues it closes. */
  readonly closes: readonly Reference[];
  /** `changedFiles` says how many there are when the host gives fewer. */
  readonly files: readonly ChangedFile[];
}

export type ItemDetail = IssueDetail | ChangeDetail;

/** One element of an issue form, as the New issue window draws it; `index` is its place in the template's `body`. */
export interface IssueTemplateField {
  readonly index: number;
  /** `markdown` (a note), `input`, `textarea`, `dropdown` or `checkboxes`. */
  readonly type: string;
  readonly id?: string;
  /** "" for a `markdown` element, which has none. */
  readonly label: string;
  readonly description: string;
  readonly placeholder?: string;
  /** The text a field starts with; for `markdown`, the note. */
  readonly value?: string;
  readonly render?: string;
  /** The values of a dropdown, or the options of checkboxes. */
  readonly options?:
    | readonly string[]
    | readonly { readonly label: string; readonly required: boolean }[];
  readonly multiple?: boolean;
  /** The index of the option a dropdown starts on. */
  readonly default?: number;
  readonly required: boolean;
}

/** One issue template of the repository's default branch. */
export interface IssueTemplate {
  /** The template's file name. */
  readonly file: string;
  /** The file's git object id: a request to create from the template names it. */
  readonly oid: string;
  readonly kind: "markdown" | "form";
  readonly name: string;
  readonly description: string;
  readonly title?: string;
  /** A Markdown template's text. */
  readonly body?: string;
  /** Why the window cannot fill it (`upload`, the type of a required field it has no control for; `size`). */
  readonly locked?: string;
  readonly fields?: readonly IssueTemplateField[];
  /** A form's optional fields the window has no control for, which the issue's body says are left empty; absent when there is none. */
  readonly unfilled?: readonly { readonly index: number; readonly label: string }[];
}

/** What the New issue window offers. */
export interface IssueTemplates {
  readonly blank: { readonly allowed: boolean; readonly maintainersOnly: boolean };
  readonly contacts: readonly {
    readonly name: string;
    readonly url: string;
    readonly about: string;
  }[];
  readonly templates: readonly IssueTemplate[];
  /** The repository's `path`; null when the host names none. */
  readonly repository: string | null;
}

/** The answers of an issue form by the `index` of its elements: text, the chosen values, or a tick for each option. */
export type IssueAnswers = Readonly<
  Record<string, string | readonly string[] | readonly boolean[]>
>;

/** An issue to make, its title already checked. */
export interface IssueDraft {
  readonly title: string;
  readonly body: string;
  /** The last line of the issue's text, after the body. */
  readonly footer: string;
  /** The template it is made from, as `issueTemplates` listed it. */
  readonly template?: { readonly file: string; readonly oid: string };
  /** The answers of an issue form; `body` is then ignored. */
  readonly answers?: IssueAnswers;
}

export interface CreatedItem extends ItemRef {
  readonly url: string;
}

export interface CodeHost {
  readonly id: string;
  readonly words: HostWords;
  /** The most characters (code points) the host takes as an issue's title. */
  readonly titleLimit: number;
  /** The host's own terms, which `test/vocabulary.test.ts` refuses outside its module. */
  readonly moduleWords: ModuleWords;
  /** The place a remote's URL names, or null when it is not this host's. No network, no process. */
  recognise(remoteUrl: string): Place | null;
  capabilities(place: Place, run: HostRun): Promise<Outcome<HostCapabilities>>;
  lists(place: Place, run: HostRun): Promise<HostLists>;
  item(ref: ItemRef, run: HostRun): Promise<Outcome<ItemDetail>>;
  issueTemplates(place: Place, run: HostRun): Promise<Outcome<IssueTemplates>>;
  /** `unconfirmed`: the request left and no answer came, so the issue may exist. */
  createIssue(
    place: Place,
    draft: IssueDraft,
    run: HostRun,
  ): Promise<Outcome<CreatedItem> | { readonly unconfirmed: true }>;
}

/** `words` of the modules a bot has, for a sentence that is of no one repository: each once, joined with `or`. */
export const eitherOf = (words: readonly string[]): string => [...new Set(words)].join(" or ");

/** The names of `hosts`, for a sentence that is of no one repository. */
export const hostNames = (hosts: readonly CodeHost[]): string =>
  eitherOf(hosts.map(({ words }) => words.name));

// The sentences the core and a module both give, here since neither imports the other. The core's
// `texts.ts` lists them with every sentence the owner reads.
export const NO_REMOTE = "This folder has no {host} remote.";
export const ISSUE_ANSWERS_MISMATCH = "The answers do not match the template.";

/** Whether `answers` holds any answer: an app that sends none for a Markdown template may send `{}`. */
export const answered = (answers: IssueAnswers | undefined): boolean =>
  answers !== undefined && Object.keys(answers).length > 0;
