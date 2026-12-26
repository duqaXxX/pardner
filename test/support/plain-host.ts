/**
 * A code host that is not GitHub, to prove the core knows none: the path of a repository is three
 * levels deep, an issue's title is shorter, it has no issues unless a test says so, and no
 * reviews. It runs no program: a test sets what each request answers and reads what was asked.
 */
import type {
  ChangeRow,
  CodeHost,
  CreatedItem,
  HostCapabilities,
  HostLists,
  HostRun,
  HostWords,
  IssueDraft,
  IssueTemplates,
  ItemDetail,
  ItemRef,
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
    program: "plain-cli",
    unconfirmed: "plain-cli did not confirm the issue. Look before creating it again.",
  };
  readonly moduleWords: ModuleWords = { names: [], literals: [], patterns: [] };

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
