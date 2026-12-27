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
import { remotePlace } from "../remote-url.ts";

/** A repository on a host: the path has any depth, since a GitLab group can hold groups. */
export interface Place {
  readonly host: string;
  readonly path: string;
}

/** A place as it is written: `github.com/owner/name`. */
export const placeText = ({ host, path }: Place): string => `${host}/${path}`;

/**
 * `change` is a pull request or a merge request. Whether the two kinds have a number series each,
 * or share one, is the host's (`CodeHost.sharedNumbers`).
 */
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
  /** Aborted when nobody waits for the answer any more: the process is then ended. */
  readonly signal?: AbortSignal;
}

/** What the sentences the core writes, and the app, take of a host. */
export interface HostWords {
  /** The host's name, as the owner reads it. */
  readonly name: string;
  /** What the host calls a change request. */
  readonly change: string;
  /** What the host writes before a change request's number, as `#` in `#42`. */
  readonly sign: string;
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
  /**
   * When the newest of them ended, in milliseconds: present only when none is pending and every
   * finished check says its time. `states` alone says it.
   */
  readonly endedAt?: number;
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

/**
 * One item as the host has it now. What a host does not say is left out: an issue has no head,
 * checks or review.
 */
export interface ItemState extends ItemRef {
  readonly title: string;
  readonly url: string;
  readonly state: "open" | "merged" | "closed";
  /** A change request's head commit. */
  readonly head?: string;
  /** The branch a change request asks to change: with its head, it decides which commits it holds. */
  readonly base?: string;
  /** Left out too when the host gave only a part of them, or refused them: counts would mislead. */
  readonly checks?: Checks;
  /** As `ChangeRow.reviewDecision`. */
  readonly reviewDecision?: string;
  /** How many of the latest reviews, one a person, approve; left out as `checks` is. */
  readonly approvals?: number;
}

/** A change request found by its source branch. */
export interface BranchChange {
  readonly number: number;
  readonly branch: string;
  /** Its head commit. */
  readonly head: string;
  /** Its source branch is in another repository than the one it asks to change. */
  readonly fork: boolean;
}

/** Some commits of a repository and one of its change requests, by number. */
export interface ChangeCommits {
  readonly number: number;
  readonly commits: readonly string[];
  /**
   * In an answer alone: the host lists a part of the request's commits, so whether it holds one that
   * `commits` leaves out is not known.
   */
  readonly cut?: true;
}

/** What `commitsHeld` answers: `unread` when a part of the question failed and the rest did not. */
export type CommitsAnswer =
  { readonly ok: readonly ChangeCommits[]; readonly unread?: Failure } | Failed;

/** What a command did to an item, in the words the thread's view shows. */
export type Deed =
  | "opened"
  | "edited"
  | "commented"
  | "reviewed"
  | "made ready"
  | "closed"
  | "reopened"
  | "merged"
  | "transferred"
  | "deleted";

/** One write a command made on an item. */
export interface ItemWrite extends ItemRef {
  readonly did: Deed;
}

export interface CodeHost {
  readonly id: string;
  readonly words: HostWords;
  /** The most characters (code points) the host takes as an issue's title. */
  readonly titleLimit: number;
  /** The host's own terms, which `test/vocabulary.test.ts` refuses outside its module. */
  readonly moduleWords: ModuleWords;
  /**
   * Whether issues and change requests share one series of numbers: a number then names one item,
   * whichever of the two a command was of.
   */
  readonly sharedNumbers: boolean;
  /** Whether both name one repository, as the host compares names. */
  samePlace(one: Place, other: Place): boolean;
  /** One string for a repository, the same for two places that `samePlace` takes as one. */
  placeKey(place: Place): string;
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
  /** How many items one call of `states` may ask for: more take the host longer than it waits. */
  readonly statesAtOnce: number;
  /**
   * The state of several items of this host, in one request. One the host does not know, or refuses
   * to show, is left out and never fails the others: an item left out is not known to be gone. Where
   * issues and change requests share one series of numbers, a ref of one kind may be answered with
   * the other: the caller takes the kind of the answer. An item is answered once, however many refs
   * ask for it. No more than `statesAtOnce` items are asked for in one call.
   */
  states(refs: readonly ItemRef[], run: HostRun): Promise<Outcome<readonly ItemState[]>>;
  /** The change requests whose source branch is one of `branches`. */
  changesOf(
    place: Place,
    branches: readonly string[],
    run: HostRun,
  ): Promise<Outcome<readonly BranchChange[]>>;
  /**
   * For each change request of `sought`, which of the commits looked for the host lists as its own:
   * those its source branch has and the branch it asks to change has not, and once merged those it
   * was merged with. One the host does not tell of, or whose list could not be read to its end, is
   * left out; one whose list the host itself cuts short is answered with `cut`.
   */
  commitsHeld(place: Place, sought: readonly ChangeCommits[], run: HostRun): Promise<CommitsAnswer>;
  /**
   * The writes a shell command made on this host, from its text and its output; `place` is the
   * repository it ran in, null when that is none of this host's. `failed` when the command did,
   * or when `output` is not all it printed: only what stands there then counts. A write it cannot
   * tell was made, or on which item, is not among them. No network, no process. Only a line that
   * runs `words.program` is asked about.
   */
  writesIn(
    command: string,
    output: string,
    failed: boolean,
    place: Place | null,
  ): readonly ItemWrite[];
}

/** The first of `hosts` that recognises `remoteUrl`, with the place it names; null when none does. */
export function recognisedBy(
  hosts: readonly CodeHost[],
  remoteUrl: string,
): { readonly host: CodeHost; readonly place: Place } | null {
  for (const host of hosts) {
    const place = host.recognise(remoteUrl);
    if (place !== null) return { host, place };
  }
  return null;
}

/**
 * What an `origin` is: the host that recognises it and the place it names there, or no host and the place it names all the same,
 * null for one that names no host and for a repository with no `origin`.
 */
export type HostOrigin =
  | { readonly host: CodeHost; readonly place: Place }
  | { readonly host: null; readonly place: Place | null };

/** What the `origin` at `remoteUrl` (null with none) is among `hosts`. */
export function originOn(hosts: readonly CodeHost[], remoteUrl: string | null): HostOrigin {
  if (remoteUrl === null) return { host: null, place: null };
  return recognisedBy(hosts, remoteUrl) ?? { host: null, place: remotePlace(remoteUrl) };
}

/** The words of a host that the app is told, beside the panel's lists and a thread's work. */
export const toldWords = ({ name, change, sign }: HostWords) => ({ name, change, sign });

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
