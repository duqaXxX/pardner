/**
 * `panel-answers.json`: each panel request the Electron app writes and the bot's answer to it, made
 * by the code of both: the app's writer (`app/link/writers.ts`), the relay's inbound path and
 * the core's flows, over a scratch repository and a fake `gh`. The app's decoders are tested on the
 * file, so a shape the bot does not write cannot pass them. The test fails when what is written
 * differs from the file: `PARDNER_WRITE_PANEL_ANSWERS=1 node --test
 * test/chat/relay/panel-answers.test.ts` writes it again, and its diff is every change the app sees.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ArgOf } from "../../../app/host-interface.ts";
import { writeDraft } from "../../../app/link/writers.ts";
import type { ChatInbound, PanelAbout } from "../../../src/chat/seam.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import { githubWorld } from "../../core/flows/github-world.ts";
import { type Behavior, fakeGh } from "../../support/fake-gh.ts";
import { commitAt, git, gitInit } from "../../support/git-layouts.ts";
import { BUG_FORM, CONFIG, graphqlOf, oidOf, QUESTION_MD } from "../../support/issue-templates.ts";
import { settledTurn } from "../../support/settle.ts";
import { rig } from "./inbound-rig.ts";

const RECORDED = join(import.meta.dirname, "panel-answers.json");
const START = 1_790_000_000;
const ID = "ab".repeat(32);

type Message = Extract<ArgOf<"channels:send">["message"], { is: "control" }>;
/** A panel's request by its word, or one file of the tree by its path. */
type Fields = Partial<Message> & ({ panel: string } | { do: "open"; path: string });

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

/** The content of the request, as the app writes it: a control of a panel's word, or `open` and a path, about the channel. */
function requested(fields: Fields, about: { channel: string }): string {
  const made = writeDraft(platform, {
    is: "control",
    channel: ID,
    bot: ID,
    files: [],
    about,
    ...fields,
  });
  assert.equal(made.is, "draft");
  return made.is === "draft" ? made.draft.content : "";
}

// What `gh` prints, of the shapes the tests of the core's flows record (`test/core/flows/`), with synthetic content.
const PULLS = [
  {
    author: { login: "alice" },
    baseRefName: "main",
    headRefName: "feature",
    isDraft: true,
    number: 18,
    reviewDecision: "REVIEW_REQUIRED",
    statusCheckRollup: [
      {
        __typename: "CheckRun",
        conclusion: "FAILURE",
        name: "lint",
        status: "COMPLETED",
        workflowName: "CI",
      },
    ],
    title: "Add a --version flag",
    updatedAt: "2026-12-02T08:00:00Z",
    url: "https://github.com/alice/demo/pull/18",
  },
];
const ISSUES = [
  {
    number: 7,
    title: "Crash on start",
    state: "open",
    user: { login: "bob" },
    labels: [{ name: "bug", color: "d73a4a" }],
    comments: 1,
    created_at: "2026-11-30T08:30:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    body: "It crashes.",
    html_url: "https://github.com/alice/demo/issues/7",
    status: { id: 4, name: "In progress", category: "in_progress" },
  },
];
const CLOSED_ISSUES = [
  {
    number: 5,
    title: "Typo in the help",
    state: "closed",
    user: { login: "carol" },
    labels: [],
    comments: 0,
    created_at: "2026-11-20T08:30:00Z",
    updated_at: "2026-11-29T10:00:00Z",
    closed_at: "2026-11-29T10:00:00Z",
    body: "",
    html_url: "https://github.com/alice/demo/issues/5",
  },
];
const COMMENT = {
  author: { login: "carol" },
  authorAssociation: "MEMBER",
  body: "Seen too.",
  createdAt: "2026-12-01T10:00:00Z",
  isMinimized: false,
  url: "https://github.com/alice/demo/issues/7#issuecomment-1",
};
const ISSUE_VIEW = {
  number: 7,
  title: "Crash on start",
  state: "OPEN",
  stateReason: "",
  author: { login: "bob" },
  assignees: [{ login: "carol" }],
  labels: [{ name: "bug" }],
  milestone: { title: "v2" },
  createdAt: "2026-11-30T08:30:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  closedAt: null,
  closedByPullRequestsReferences: [
    {
      number: 9,
      url: "https://github.com/alice/demo/pull/9",
      repository: { name: "demo", owner: { login: "alice" } },
    },
  ],
  body: "It crashes.\n\nSteps: run it.",
  comments: [COMMENT],
  url: "https://github.com/alice/demo/issues/7",
};
const PULL_VIEW = {
  number: 9,
  title: "Fix the crash",
  state: "OPEN",
  isDraft: false,
  author: { login: "alice" },
  assignees: [],
  labels: [],
  milestone: null,
  headRefName: "fix",
  baseRefName: "main",
  createdAt: "2026-12-01T09:00:00Z",
  updatedAt: "2026-12-02T09:00:00Z",
  mergedAt: null,
  closedAt: null,
  additions: 12,
  deletions: 3,
  changedFiles: 1,
  reviewDecision: "APPROVED",
  statusCheckRollup: [
    {
      __typename: "CheckRun",
      completedAt: "2026-12-01T09:52:05Z",
      conclusion: "SUCCESS",
      detailsUrl: "https://example.com/runs/1",
      name: "build",
      startedAt: "2026-12-01T09:50:00Z",
      status: "COMPLETED",
      workflowName: "CI",
    },
  ],
  closingIssuesReferences: [
    {
      number: 7,
      url: "https://github.com/alice/demo/issues/7",
      repository: { name: "demo", owner: { login: "alice" } },
    },
  ],
  body: "Fixes it.",
  comments: [],
  reviews: [
    {
      author: { login: "carol" },
      submittedAt: "2026-12-01T10:30:00Z",
      body: "Fine.",
      state: "APPROVED",
    },
  ],
  files: [{ path: "src/a.ts", additions: 12, deletions: 3 }],
  url: "https://github.com/alice/demo/pull/9",
};
const TEMPLATES = [
  { name: "bug.yml", text: BUG_FORM },
  { name: "config.yml", text: CONFIG },
  { name: "question.md", text: QUESTION_MD },
];
const UPLOAD_FORM = `name: With an upload
description: Has a field this window has no control for.
body:
  - type: input
    attributes:
      label: Version
  - type: upload
    attributes:
      label: "Screens\\rand logs"
  - type: textarea
    attributes:
      label: Notes
`;
const json = (value: unknown): Behavior => ({ stdout: JSON.stringify(value) });
const LISTS: Record<string, Behavior> = {
  pr: json(PULLS),
  api: json(ISSUES),
  "api graphql": json({ data: { repository: { issues: { totalCount: 1 } } } }),
  "api search/issues?q=repo:alice/demo+is:issue+is:closed&sort=updated&order=desc&per_page=50":
    json(CLOSED_ISSUES),
};
const page = (number: number) =>
  `api repos/alice/demo/issues?state=open&per_page=100&page=${number}`;
// What gh prints after the bot's filter cut a body, and one page it could not read.
const PARTIAL_LISTS: Record<string, Behavior> = {
  ...LISTS,
  [page(1)]: json(ISSUES.map((issue) => ({ ...issue, body_cut: true }))),
  [page(2)]: { code: 1, stderr: "HTTP 502: bad gateway\n" },
  [page(3)]: json([]),
};
const CARDS: Record<string, Behavior> = {
  "issue view": json(ISSUE_VIEW),
  "pr view": json(PULL_VIEW),
  "api repos/alice/demo/issues/7": json({
    number: 7,
    status: { id: 4, name: "In progress", category: "in_progress" },
  }),
};
// The view that names the comments floods; the one without them answers.
const { comments: _, ...BARE_ISSUE } = ISSUE_VIEW;
const HUGE_CARD: Record<string, Behavior> = {
  ...CARDS,
  "issue view": { ...json(BARE_ISSUE), flood: "stdout", floodWith: "comments" },
};
const NEW_ISSUE: Record<string, Behavior> = {
  api: { stdout: graphqlOf(TEMPLATES) },
  label: json([{ name: "bug" }]),
  issue: { stdout: "https://github.com/alice/demo/issues/21\n" },
};

/** The bot's side of a request: what it queued, with the core's flows answering what the relay's inbound path read of the content. */
async function answered(
  content: string,
  core: ChatInbound,
  about: PanelAbout,
  refuses?: "too-large",
) {
  const r = rig();
  if (refuses) r.files.says = refuses;
  r.panels.run = async (...given: unknown[]) => {
    const [, ...rest] = given;
    const [kind] = r.panels.asked.at(-1) ?? [];
    const call = {
      files: () => core.panelFiles?.(about),
      open: () => core.panelOpen?.(about, rest[0] as string),
      github: () => core.panelGithub?.(about),
      commit: () => core.panelCommit?.(about, rest[0] as string),
      "github-item": () =>
        core.panelGithubItem?.(about, rest[0] as "issue" | "pull", rest[1] as number),
      "issue-templates": () => core.panelIssueTemplates?.(about),
      issue: () => core.panelIssue?.(about, rest[0] as never),
    }[kind as string];
    return await call?.();
  };
  r.control(JSON.parse(content));
  await r.feed();
  await r.echo();
  const answer = () => r.queued.find((q) => rowOf(q.draft) === "control-answer");
  // The core runs git and gh: the answer comes in the system's time.
  for (const end = Date.now() + 60_000; !answer() && Date.now() < end; ) await settledTurn();
  const draft = answer()?.draft;
  assert.ok(draft, `no answer to ${content}`);
  return draft;
}

test("what the bot answers to each panel request the app writes is what panel-answers.json holds", async (t) => {
  const gh = fakeGh(t, LISTS);
  const { world, agent, work, about, inbound } = await githubWorld(t);
  // Nothing of the machine's own git settings changes a hash or a patch, the core's git included.
  const had = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  t.after(() => {
    for (const name of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"])
      if (had[name] === undefined) delete process.env[name];
      else process.env[name] = had[name];
  });
  gitInit(work);
  git(work, "remote", "add", "origin", "https://github.com/alice/demo.git");
  commitAt(work, "a.txt", START);
  const second = commitAt(work, "b.txt", START + 60);
  git(work, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(work, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  agent.trusted.add(work);
  // A file changed and one that is new, with a change time of their own.
  writeFileSync(join(work, "a.txt"), "x\ny\n");
  mkdirSync(join(work, "src"));
  writeFileSync(join(work, "src", "notes.md"), "# Notes\n");
  for (const file of ["a.txt", "b.txt", "src/notes.md"])
    utimesSync(join(work, file), START + 120, START + 120);

  const place = { channel: ID };
  // A channel the core holds no folder for.
  const nowhere = { channel: `${world.channel}-gone` };
  const requests: [
    name: string,
    fields: Fields,
    behaviors?: Record<string, Behavior>,
    asked?: PanelAbout,
    refuses?: "too-large",
  ][] = [
    ["files", { panel: "files" }],
    ["open", { do: "open", path: join(work, "src", "notes.md") }],
    ["a refusal of the core", { panel: "files" }, undefined, nowhere],
    ["a list the relay does not take", { panel: "files" }, undefined, undefined, "too-large"],
    ["github", { panel: "github" }, LISTS],
    ["github with a cut body and a page that failed", { panel: "github" }, PARTIAL_LISTS],
    ["commit", { panel: "commit", sha: second }],
    ["github-item issue", { panel: "github-item", item: "issue", number: 7 }, CARDS],
    ["github-item pull", { panel: "github-item", item: "pull", number: 9 }, CARDS],
    [
      "github-item with a thread too large to show",
      { panel: "github-item", item: "issue", number: 7 },
      HUGE_CARD,
    ],
    ["issue-templates", { panel: "issue-templates" }, NEW_ISSUE],
    [
      "issue-templates with a field the window cannot draw",
      { panel: "issue-templates" },
      { ...NEW_ISSUE, api: { stdout: graphqlOf([{ name: "upload.yml", text: UPLOAD_FORM }]) } },
    ],
    [
      "issue from a form",
      {
        panel: "issue",
        title: "Crash on start",
        body: "",
        by: "Ana",
        template: { file: "bug.yml", oid: oidOf(BUG_FORM) },
        answers: { "1": "1.2.3", "3": "It broke.", "6": [true] },
      },
      NEW_ISSUE,
    ],
    ["a blank issue", { panel: "issue", title: "Idea", body: "Text." }, NEW_ISSUE],
  ];

  const cases = [];
  for (const [name, fields, behaviors, asked = about, refuses] of requests) {
    gh.behave(behaviors ?? LISTS);
    const request = requested(fields, place);
    const draft = await answered(request, inbound, asked, refuses);
    const answer = JSON.parse(draft.content) as { markdown: string; panel?: string };
    const blob = draft.files?.[0];
    const text = blob && Buffer.from(blob.bytes).toString();
    cases.push({
      name,
      request,
      answer,
      ...(blob && { file: { name: blob.name, type: blob.type } }),
      // A list or a card is JSON in its blob; an opened file is the file.
      ...(text !== undefined &&
        (answer.panel === "open" ? { text } : { blob: JSON.parse(text) as unknown })),
    });
  }
  // The scratch folder's name is this run's own: the file says `/work`.
  const made = JSON.parse(JSON.stringify({ cases }).replaceAll(work, "/work")) as unknown;
  if (process.env.PARDNER_WRITE_PANEL_ANSWERS === "1")
    writeFileSync(RECORDED, `${JSON.stringify(made, null, 2)}\n`);
  assert.ok(existsSync(RECORDED), "panel-answers.json is not written yet");
  assert.deepEqual(made, JSON.parse(readFileSync(RECORDED, "utf8")));
});
