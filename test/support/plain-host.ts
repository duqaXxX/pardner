/**
 * A code host that is not GitHub, to prove the core knows none: the path of a repository is three
 * levels deep, an issue's title is shorter, it has no issues unless a test says so, and no
 * reviews. It runs no program: a test sets what each request answers and reads what was asked.
 */
import type {
  BranchChange,
  ChangeCommits,
  ChangeRow,
  CodeHost,
  CommitsAnswer,
  CreatedItem,
  HostCapabilities,
  HostLists,
  HostRun,
  HostWords,
  IssueDraft,
  IssueTemplates,
  ItemDetail,
  ItemRef,
  ItemState,
  ItemWrite,
  Outcome,
  Place,
} from "../../src/code-host/seam.ts";
import type { ModuleWords } from "../../src/module-setup.ts";
import { remoteOf } from "../../src/remote-url.ts";

export const PLAIN_REMOTE = "https://plain.example/group/sub/project.git";
export const PLAIN_PATH = "group/sub/project";

export const PLAIN_ROW: ChangeRow = {
  number: 5,
  title: "Add the thing",
  author: "alice",
  updatedAt: "2026-09-21T10:00:00Z",
  isDraft: false,
  headRefName: "thing",
  baseRefName: "main",
  checks: { failing: 1, pending: 0, passed: 2, all: 3 },
  url: "https://plain.example/group/sub/project/-/changes/5",
};

/** The one change request `item` answers with, unless a test sets `detail`. */
const PLAIN_CHANGE: ItemDetail = {
  kind: "change",
  number: 5,
  title: "Add the thing",
  state: "OPEN",
  author: "alice",
  assignees: [],
  labels: [],
  milestone: "",
  createdAt: "2026-09-20T10:00:00Z",
  updatedAt: "2026-09-21T10:00:00Z",
  closedAt: "",
  url: PLAIN_ROW.url,
  body: "Text",
  bodyCut: false,
  comments: [],
  earlier: 0,
  isDraft: false,
  headRefName: "thing",
  baseRefName: "main",
  mergedAt: "",
  additions: 3,
  deletions: 1,
  changedFiles: 1,
  checks: { failing: 0, pending: 1, passed: 1, all: 2 },
  closes: [],
  files: [{ path: "a.txt", added: 3, removed: 1 }],
};

export class PlainHost implements CodeHost {
  readonly id = "plain";
  readonly titleLimit = 40;
  readonly words: HostWords = {
    name: "Plain",
    change: "change request",
    sign: "!",
    program: "plain-cli",
    unconfirmed: "plain-cli did not confirm the issue. Look before creating it again.",
  };
  readonly moduleWords: ModuleWords = { names: [], literals: [], patterns: [] };
  /** Change requests and issues have a series each; a test of a host with one series sets it. */
  sharedNumbers = false;

  offers: Outcome<HostCapabilities> = { ok: { issues: false } };
  answers: HostLists = {
    changes: { ok: [PLAIN_ROW] },
    issues: { ok: { rows: [] } },
    closed: { ok: [] },
  };
  detail: Outcome<ItemDetail> = { ok: PLAIN_CHANGE };
  templates: Outcome<IssueTemplates> = {
    ok: {
      blank: { allowed: true, maintainersOnly: false },
      contacts: [],
      templates: [],
      repository: PLAIN_PATH,
    },
  };
  creation: Outcome<CreatedItem> | { readonly unconfirmed: true } = {
    ok: {
      place: { host: "plain.example", path: PLAIN_PATH },
      kind: "issue",
      number: 9,
      url: "https://plain.example/group/sub/project/-/issues/9",
    },
  };

  found: Outcome<readonly ItemState[]> = { ok: [] };
  branchChanges: Outcome<readonly BranchChange[]> = { ok: [] };
  written: readonly ItemWrite[] = [];
  /** While set, a read of states answers what it was when asked, once this resolves. */
  holding: Promise<void> | null = null;

  /** What it lists of each change request, by number; one it has no list of is left out. */
  commitsOf: (number: number) => readonly string[] | null = () => null;
  /** What each question of `commitsHeld` answers in place of that, while a test sets it. */
  listing: CommitsAnswer | null = null;
  /** More than any test asks for, unless one sets it. */
  statesAtOnce = 100;

  /** Every read of the items' states, every lookup by branch and every line of a command. */
  readonly reads: { readonly refs: readonly ItemRef[]; readonly run: HostRun }[] = [];
  readonly listings: {
    readonly place: Place;
    readonly sought: readonly ChangeCommits[];
    readonly run: HostRun;
  }[] = [];
  readonly lookups: {
    readonly place: Place;
    readonly branches: readonly string[];
    readonly run: HostRun;
  }[] = [];
  readonly lines: {
    readonly command: string;
    readonly output: string;
    readonly failed: boolean;
    readonly place: Place | null;
  }[] = [];

  /** Every request made of it, `capabilities` left out: what was asked, of what and where. */
  readonly asked: {
    readonly method: "lists" | "item" | "issueTemplates" | "createIssue";
    readonly of: Place | ItemRef;
    readonly run: HostRun;
    readonly draft?: IssueDraft;
  }[] = [];

  recognise(remoteUrl: string): Place | null {
    const remote = remoteOf(remoteUrl);
    if (remote === null || remote.host !== "plain.example" || remote.parts.length !== 3)
      return null;
    return { host: remote.host, path: remote.parts.join("/") };
  }

  samePlace(one: Place, other: Place): boolean {
    return this.placeKey(one) === this.placeKey(other);
  }

  placeKey(place: Place): string {
    return `${place.host}/${place.path}`;
  }

  async capabilities(): Promise<Outcome<HostCapabilities>> {
    return this.offers;
  }

  async lists(place: Place, run: HostRun): Promise<HostLists> {
    this.asked.push({ method: "lists", of: place, run });
    return this.answers;
  }

  async item(ref: ItemRef, run: HostRun): Promise<Outcome<ItemDetail>> {
    this.asked.push({ method: "item", of: ref, run });
    return this.detail;
  }

  async states(refs: readonly ItemRef[], run: HostRun): Promise<Outcome<readonly ItemState[]>> {
    this.reads.push({ refs, run });
    const answer = this.found;
    await this.holding;
    return answer;
  }

  async changesOf(
    place: Place,
    branches: readonly string[],
    run: HostRun,
  ): Promise<Outcome<readonly BranchChange[]>> {
    this.lookups.push({ place, branches, run });
    return this.branchChanges;
  }

  async commitsHeld(
    place: Place,
    sought: readonly ChangeCommits[],
    run: HostRun,
  ): Promise<CommitsAnswer> {
    this.listings.push({ place, sought, run });
    if (this.listing !== null) return this.listing;
    return {
      ok: sought.flatMap(({ number, commits }) => {
        const own = this.commitsOf(number);
        return own === null
          ? []
          : [{ number, commits: commits.filter((commit) => own.includes(commit)) }];
      }),
    };
  }

  writesIn(
    command: string,
    output: string,
    failed: boolean,
    place: Place | null,
  ): readonly ItemWrite[] {
    this.lines.push({ command, output, failed, place });
    return this.written;
  }

  async issueTemplates(place: Place, run: HostRun): Promise<Outcome<IssueTemplates>> {
    this.asked.push({ method: "issueTemplates", of: place, run });
    return this.templates;
  }

  async createIssue(
    place: Place,
    draft: IssueDraft,
    run: HostRun,
  ): Promise<Outcome<CreatedItem> | { readonly unconfirmed: true }> {
    this.asked.push({ method: "createIssue", of: place, run, draft });
    return this.creation;
  }
}
