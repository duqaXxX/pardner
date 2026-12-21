/**
 * `ChatInbound.panelGithubItem`: one issue or pull request of the channel's repository read with gh
 * (a fake script on `PATH`, no network, no token): the runs and their arguments, the fields, the
 * references, the comments and their caps, the kind of the answer and the refusals.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";
import type {
  GithubIssueDetail,
  GithubItemDetail,
  GithubPullDetail,
} from "../../../src/chat/seam.ts";
import { BODY_BYTES, COMMENTS_BYTES } from "../../../src/core/flows/github-item.ts";
import { GH_MAX_OUTPUT } from "../../../src/core/github/gh.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill } from "../../../src/core/texts.ts";
import { setWriter } from "../../../src/log.ts";
import { type Behavior, fakeGh, withoutGh } from "../../support/fake-gh.ts";
import { githubWorld, REPO, refused, trustedRepo } from "./github-world.ts";

const SECOND = 1000;
const ISSUE_FIELDS =
  "number,title,state,stateReason,author,assignees,labels,milestone,createdAt,updatedAt,closedAt,closedByPullRequestsReferences,body,comments,url";
const PULL_FIELDS =
  "number,title,state,isDraft,author,assignees,labels,milestone,headRefName,baseRefName,createdAt,updatedAt,mergedAt,closedAt,additions,deletions,changedFiles,reviewDecision,statusCheckRollup,closingIssuesReferences,body,comments,reviews,files,url";

// What `gh issue view --json` and `gh pr view --json` print (gh 2.92.0, read on 2026-12-05 against
// a public repository): a comment holds `id`, `author{login}`, `authorAssociation`, `body`,
// `createdAt`, `includesCreatedEdit`, `isMinimized`, `minimizedReason`, `reactionGroups`, `url` and
// `viewerDidAuthor`; a review `id`, `author{login}`, `authorAssociation`, `submittedAt`, `body`,
// `state`, `commit{oid}`; a file `path`, `additions`, `deletions`, `changeType`; a reference
// `id`, `number`, `url` and `repository{id, name, owner{id, login}}` (cli/cli `api/query_builder.go`).
// The values are synthetic.
const comment = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `IC_${n}`,
  author: { login: n % 2 === 0 ? "alice" : "bob" },
  authorAssociation: "MEMBER",
  body: `Comment ${n}`,
  createdAt: `2026-12-01T10:${String(n).padStart(2, "0")}:00Z`,
  includesCreatedEdit: false,
  isMinimized: false,
  minimizedReason: "",
  reactionGroups: [],
  url: `https://github.com/alice/demo/issues/7#issuecomment-${n}`,
  viewerDidAuthor: false,
  ...extra,
});
const reference = (number: number, owner = "alice", name = "demo", kind = "pull") => ({
  id: `PR_${number}`,
  number,
  url: `https://github.com/${owner}/${name}/${kind}/${number}`,
  repository: { id: "R_1", name, owner: { id: "U_1", login: owner } },
});
const issueView = (extra: Record<string, unknown> = {}) => ({
  number: 7,
  title: "Crash on start",
  state: "OPEN",
  stateReason: "",
  author: { is_bot: false, login: "bob" },
  assignees: [{ id: "U_2", login: "carol", name: "Carol Example" }],
  labels: [{ id: "L_1", name: "bug", description: "Something is wrong", color: "d73a4a" }],
  milestone: { number: 3, title: "v2", description: "", dueOn: "" },
  createdAt: "2026-11-30T08:30:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  closedAt: null,
  closedByPullRequestsReferences: [reference(9), reference(4, "other", "tools")],
  body: "It crashes.\n\nSteps: run it.",
  comments: [comment(1), comment(2)],
  url: "https://github.com/alice/demo/issues/7",
  ...extra,
});
const pullView = (extra: Record<string, unknown> = {}) => ({
  number: 9,
  title: "Fix the crash",
  state: "OPEN",
  isDraft: true,
  author: { id: "U_3", is_bot: false, login: "alice", name: "Alice Example" },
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
  changedFiles: 2,
  reviewDecision: "REVIEW_REQUIRED",
  statusCheckRollup: [],
  closingIssuesReferences: [
    reference(7, "alice", "demo", "issues"),
    reference(5, "other", "tools", "issues"),
  ],
  body: "Fixes it.",
  comments: [comment(2)],
  reviews: [],
  files: [
    { path: "src/a.ts", additions: 10, deletions: 3, changeType: "MODIFIED" },
    { path: "src/b.ts", additions: 2, deletions: 0, changeType: "ADDED" },
  ],
  url: "https://github.com/alice/demo/pull/9",
  ...extra,
});
const review = (n: number, state: string, extra: Record<string, unknown> = {}) => ({
  id: `PRR_${n}`,
  author: { login: "carol" },
  authorAssociation: "MEMBER",
  submittedAt: `2026-12-01T10:${String(n).padStart(2, "0")}:30Z`,
  body: `Review ${n}`,
  state,
  commit: { oid: "ab".repeat(20) },
  ...extra,
});
const restIssue = (status: unknown) => JSON.stringify({ number: 7, status });
const IN_PROGRESS = { id: 4, name: "In progress", category: "in_progress" };

const behaviors = (view: unknown, status: Behavior = { stdout: restIssue(IN_PROGRESS) }) => ({
  "issue view": { stdout: JSON.stringify(view) },
  "pr view": { stdout: JSON.stringify(view) },
  "api repos/alice/demo/issues/7": status,
});

/** The text of a `--jq` filter is tested by what it does. */
const unfiltered = (args: readonly string[]) =>
  args.map((arg, at) => (args[at - 1] === "--jq" ? "<filter>" : arg));

async function world(t: Parameters<typeof githubWorld>[0], behave: Record<string, Behavior>) {
  const gh = fakeGh(t, behave);
  const w = await githubWorld(t);
  trustedRepo(w.agent, w.work);
  const ask = (item: "issue" | "pull", number: number) =>
    w.inbound.panelGithubItem?.(w.about, item, number) as Promise<GithubItemDetail>;
  const issue = async (number = 7) => {
    const answer = await ask("issue", number);
    assert.equal(refused(answer), null);
    return answer as GithubIssueDetail;
  };
  const pull = async (number = 9) => {
    const answer = await ask("pull", number);
    assert.equal(refused(answer), null);
    return answer as GithubPullDetail;
  };
  return { ...w, gh, ask, issue, pull };
}

test("an issue is read with gh issue view for the origin's repository and a REST GET for its status, both on github.com", async (t) => {
  const { gh, issue, work } = await world(t, behaviors(issueView()));
  const detail = await issue();
  const calls = gh.calls().map((call) => unfiltered(call.args));
  assert.deepEqual(calls.sort(), [
    ["api", "repos/alice/demo/issues/7", "--hostname", "github.com"],
    ["issue", "view", "7", "--repo", REPO, "--json", ISSUE_FIELDS, "--jq", "<filter>"],
  ]);
  assert.ok(gh.calls().every((call) => call.cwd.startsWith(work) || existsSync(call.cwd)));
  assert.deepEqual(detail, {
    item: "issue",
    number: 7,
    title: "Crash on start",
    state: "OPEN",
    stateReason: "",
    status: "In progress",
    author: "bob",
    assignees: ["carol"],
    labels: [{ name: "bug", color: "d73a4a" }],
    milestone: "v2",
    createdAt: "2026-11-30T08:30:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    closedAt: "",
    url: "https://github.com/alice/demo/issues/7",
    body: "It crashes.\n\nSteps: run it.",
    bodyCut: false,
    comments: [
      {
        author: "bob",
        body: "Comment 1",
        createdAt: "2026-12-01T10:01:00Z",
        minimized: false,
        cut: false,
        url: "https://github.com/alice/demo/issues/7#issuecomment-1",
      },
      {
        author: "alice",
        body: "Comment 2",
        createdAt: "2026-12-01T10:02:00Z",
        minimized: false,
        cut: false,
        url: "https://github.com/alice/demo/issues/7#issuecomment-2",
      },
    ],
    earlier: 0,
    closedBy: [
      { number: 9, repository: "alice/demo", url: "https://github.com/alice/demo/pull/9" },
      { number: 4, repository: "other/tools", url: "https://github.com/other/tools/pull/4" },
    ],
  });
});

test("a pull request is read with gh pr view and no REST status run", async (t) => {
  const { gh, pull } = await world(t, behaviors(pullView()));
  const detail = await pull();
  assert.deepEqual(
    gh.calls().map((call) => unfiltered(call.args)),
    [["pr", "view", "9", "--repo", REPO, "--json", PULL_FIELDS, "--jq", "<filter>"]],
  );
  assert.equal(detail.item, "pull");
  assert.deepEqual(
    [detail.isDraft, detail.headRefName, detail.baseRefName, detail.state, detail.milestone],
    [true, "fix", "main", "OPEN", ""],
  );
  assert.deepEqual(
    [detail.additions, detail.deletions, detail.changedFiles, detail.reviewDecision, detail.checks],
    [12, 3, 2, "REVIEW_REQUIRED", "none"],
  );
  assert.deepEqual(detail.files, [
    { path: "src/a.ts", added: 10, removed: 3 },
    { path: "src/b.ts", added: 2, removed: 0 },
  ]);
  assert.deepEqual(detail.closes, [
    { number: 7, repository: "alice/demo", url: "https://github.com/alice/demo/issues/7" },
    { number: 5, repository: "other/tools", url: "https://github.com/other/tools/issues/5" },
  ]);
  assert.deepEqual([detail.mergedAt, detail.closedAt, "status" in detail], ["", "", false]);
});

test("a merged pull request keeps its dates and the checks are reduced as the list reduces them", async (t) => {
  const run = (name: string, conclusion: string) => ({
    __typename: "CheckRun",
    name,
    workflowName: "CI",
    status: "COMPLETED",
    conclusion,
    startedAt: "2026-12-01T09:50:00Z",
  });
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        state: "MERGED",
        isDraft: false,
        mergedAt: "2026-12-03T10:00:00Z",
        closedAt: "2026-12-03T10:00:00Z",
        statusCheckRollup: [run("build", "SUCCESS"), run("lint", "FAILURE")],
      }),
    ),
  );
  const detail = await pull();
  assert.deepEqual(
    [detail.state, detail.mergedAt, detail.closedAt, detail.checks],
    ["MERGED", "2026-12-03T10:00:00Z", "2026-12-03T10:00:00Z", "failing 1"],
  );
});

test("gh's zero time for a date that is not set reads as no date", async (t) => {
  const { pull } = await world(
    t,
    behaviors(pullView({ mergedAt: "0001-01-01T00:00:00Z", closedAt: "0001-01-01T00:00:00Z" })),
  );
  const detail = await pull();
  assert.deepEqual([detail.mergedAt, detail.closedAt], ["", ""]);
});

// A check run and a status context as `statusCheckRollup` holds them (gh 2.92.0, read on #392):
// `name`, `workflowName`, `status`, `conclusion`, `startedAt`, `completedAt`, `detailsUrl`; and
// `context`, `state`, `targetUrl`, `startedAt`. The values are synthetic.
const checkRun = (name: string, conclusion: string, extra: Record<string, unknown> = {}) => ({
  __typename: "CheckRun",
  name,
  workflowName: "CI",
  status: conclusion === "" ? "IN_PROGRESS" : "COMPLETED",
  conclusion,
  startedAt: "2026-12-01T09:50:00Z",
  completedAt: conclusion === "" ? "0001-01-01T00:00:00Z" : "2026-12-01T09:52:05Z",
  detailsUrl: `https://github.com/alice/demo/actions/runs/${name}`,
  ...extra,
});
const statusContext = (context: string, state: string, extra: Record<string, unknown> = {}) => ({
  __typename: "StatusContext",
  context,
  state,
  targetUrl: `https://ci.example.com/${context}`,
  startedAt: "2026-12-01T09:51:00Z",
  ...extra,
});

test("a pull request's checks are listed failing first, then pending, then the rest, each by name", async (t) => {
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        statusCheckRollup: [
          checkRun("zeta", "SUCCESS"),
          checkRun("alpha", "SUCCESS"),
          checkRun("queued", ""),
          checkRun("build", "CANCELLED"),
          checkRun("skipme", "SKIPPED"),
          checkRun("meh", "NEUTRAL"),
          checkRun("stale", "STALE"),
          statusContext("ci/legacy", "PENDING"),
          statusContext("ci/broken", "ERROR"),
          checkRun("lint", "TIMED_OUT"),
        ],
      }),
    ),
  );
  const detail = await pull();
  assert.deepEqual(
    (detail.checkList ?? []).map((check) => [check.name, check.state]),
    [
      ["build", "fail"],
      ["ci/broken", "fail"],
      ["lint", "fail"],
      ["ci/legacy", "pending"],
      ["queued", "pending"],
      ["stale", "pending"],
      ["alpha", "pass"],
      ["meh", "neutral"],
      ["skipme", "skipped"],
      ["zeta", "pass"],
    ],
  );
  // The summary counts the same three failing.
  assert.equal(detail.checks, "failing 3");
});

test("a check's workflow, times and url come from the run or from the status context", async (t) => {
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        statusCheckRollup: [checkRun("build", "SUCCESS"), statusContext("ci/legacy", "SUCCESS")],
      }),
    ),
  );
  const detail = await pull();
  assert.deepEqual(detail.checkList, [
    {
      name: "build",
      workflow: "CI",
      state: "pass",
      startedAt: "2026-12-01T09:50:00Z",
      completedAt: "2026-12-01T09:52:05Z",
      url: "https://github.com/alice/demo/actions/runs/build",
    },
    {
      name: "ci/legacy",
      workflow: "",
      state: "pass",
      startedAt: "2026-12-01T09:51:00Z",
      completedAt: "",
      url: "https://ci.example.com/ci/legacy",
    },
  ]);
});

test("gh's zero time of a check that has not ended reads as no time", async (t) => {
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        statusCheckRollup: [checkRun("build", "", { startedAt: "0001-01-01T00:00:00Z" })],
      }),
    ),
  );
  const [check] = (await pull()).checkList ?? [];
  assert.deepEqual([check?.state, check?.startedAt, check?.completedAt], ["pending", "", ""]);
});

test("a check's url is kept only when it is an https address", async (t) => {
  const urls = [
    "http://ci.example.com/a",
    "javascript:alert(1)",
    "https://",
    "not a url",
    "",
    "HTTPS://ci.example.com/b",
    "https://other.example.org/c",
  ];
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        statusCheckRollup: urls.map((url, index) =>
          checkRun(`c${index}`, "SUCCESS", { detailsUrl: url }),
        ),
      }),
    ),
  );
  assert.deepEqual(
    ((await pull()).checkList ?? []).map((check) => check.url),
    ["", "", "", "", "", "HTTPS://ci.example.com/b", "https://other.example.org/c"],
  );
});

test("a check missing its url or its name reads as empty text", async (t) => {
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" }],
      }),
    ),
  );
  assert.deepEqual((await pull()).checkList, [
    { name: "", workflow: "", state: "pass", startedAt: "", completedAt: "", url: "" },
  ]);
});

test("only the newest run of a check is listed, as the summary counts it", async (t) => {
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        statusCheckRollup: [
          checkRun("build", "FAILURE", { startedAt: "2026-12-01T09:00:00Z" }),
          checkRun("build", "SUCCESS", { startedAt: "2026-12-01T10:00:00Z" }),
        ],
      }),
    ),
  );
  const detail = await pull();
  assert.deepEqual(
    (detail.checkList ?? []).map((check) => [check.name, check.state]),
    [["build", "pass"]],
  );
  assert.equal(detail.checks, "passed");
});

test("the list stops at 100 checks in its order, and the summary still counts all", async (t) => {
  const failing = Array.from({ length: 5 }, (_, n) => checkRun(`z-fail-${n}`, "FAILURE"));
  const passing = Array.from({ length: 115 }, (_, n) =>
    checkRun(`a-pass-${String(n).padStart(3, "0")}`, "SUCCESS"),
  );
  const { pull } = await world(
    t,
    behaviors(pullView({ statusCheckRollup: [...passing, ...failing] })),
  );
  const detail = await pull();
  const names = (detail.checkList ?? []).map((check) => check.name);
  assert.equal(names.length, 100);
  assert.deepEqual(
    names.slice(0, 5),
    failing.map((check) => check.name),
  );
  assert.equal(names[99], "a-pass-094");
  assert.equal(detail.checks, "failing 5");
});

test("a pull request with no checks, or an older shape with no rollup, has no list", async (t) => {
  const none = await world(t, behaviors(pullView({ statusCheckRollup: [] })));
  assert.equal("checkList" in (await none.pull()), false);
  const { statusCheckRollup: _, ...older } = pullView();
  const gone = await world(t, behaviors(older));
  assert.equal("checkList" in (await gone.pull()), false);
});

test("an issue has no list of checks", async (t) => {
  const { issue } = await world(
    t,
    behaviors(issueView({ statusCheckRollup: [checkRun("a", "SUCCESS")] })),
  );
  assert.equal("checkList" in (await issue()), false);
});

test("a status that is not named, or a status run that fails, leaves status out and the card answers", async (t) => {
  for (const status of [
    { stdout: restIssue(null) },
    { stdout: restIssue("In progress") },
    { stdout: restIssue({ id: 1 }) },
    { stdout: "[not json" },
    { stdout: "", code: 1, stderr: "HTTP 500" },
    { stdout: "", code: 1, stderr: "gh auth login" },
  ]) {
    const { issue } = await world(t, behaviors(issueView(), status));
    const detail = await issue();
    assert.equal("status" in detail, false, JSON.stringify(status));
    assert.equal(detail.title, "Crash on start");
  }
});

test("a status run that hangs is cut at the 20 seconds and leaves status out, while the issue answers", async (t) => {
  // The issue view answers 300 ms after it is called, so the status run's limit is the one left when the clock moves.
  const {
    world: w,
    ask,
    gh,
  } = await world(t, {
    ...behaviors(issueView(), { hang: true }),
    "issue view": { stdout: JSON.stringify(issueView()), delay: 300 },
  });
  const idle = w.clock.sleeping;
  const pending = ask("issue", 7);
  const deadline = Date.now() + 10 * SECOND;
  while (gh.pids().length < 1) {
    assert.ok(Date.now() < deadline, "the status run started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  // Each run has its own limit on the clock, and the issue view's ends when it has answered: moving
  // the clock before that would time the view out too, and the card would be refused.
  while (w.clock.sleeping > idle + 1) {
    assert.ok(Date.now() < deadline, "the issue view ended before the clock moved");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(w.clock.sleeping, idle + 1, "only the status run's limit is left to run out");
  await w.clock.advance(20);
  const detail = (await pending) as GithubIssueDetail;
  assert.equal(refused(detail), null);
  assert.equal("status" in detail, false);
});

test("an issue run that hangs is refused with the sentence for the time", async (t) => {
  const {
    world: w,
    ask,
    gh,
  } = await world(t, {
    ...behaviors(issueView()),
    "issue view": { hang: true },
  });
  const pending = ask("issue", 7);
  const deadline = Date.now() + 10 * SECOND;
  while (gh.pids().length < 1) {
    assert.ok(Date.now() < deadline, "the run started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await w.clock.advance(20);
  assert.equal(refused(await pending), fill(texts.GITHUB_RUN_TIMED_OUT, { seconds: 20 }));
});

test("a failed, a signed-out, an unreadable and a wrong-numbered view are refusals; nothing of gh's output is the sentence but its first line", async (t) => {
  const cases: [Behavior, RegExp | string][] = [
    [
      { code: 1, stderr: "GraphQL: Could not resolve to an issue\nmore" },
      /Could not resolve to an issue/,
    ],
    [{ code: 4, stderr: "gh auth login" }, /gh auth login/],
    [{ stdout: "[not json" }, texts.GITHUB_RUN_UNREADABLE],
    [{ stdout: "[]" }, texts.GITHUB_RUN_UNREADABLE],
    [{ stdout: JSON.stringify(issueView({ number: 8 })) }, texts.GITHUB_RUN_UNREADABLE],
    [{ stdout: JSON.stringify(issueView({ number: "7" })) }, texts.GITHUB_RUN_UNREADABLE],
  ];
  for (const [view, expected] of cases) {
    const { ask } = await world(t, { ...behaviors(issueView()), "issue view": view });
    const sentence = refused(await ask("issue", 7));
    assert.ok(sentence !== null, JSON.stringify(view));
    if (typeof expected === "string") assert.equal(sentence, expected);
    else assert.match(sentence, expected);
    assert.doesNotMatch(sentence, /more/);
  }
});

test("gh missing is the refusal of the whole panel's sentence", async (t) => {
  const w = await githubWorld(t);
  trustedRepo(w.agent, w.work);
  withoutGh(t);
  assert.equal(refused(await w.inbound.panelGithubItem?.(w.about, "issue", 7)), texts.GITHUB_NO_GH);
});

test("the issue's answer for a number that is a pull request is refused as the other kind", async (t) => {
  const { ask } = await world(
    t,
    behaviors(issueView({ url: "https://github.com/alice/demo/pull/7" })),
  );
  assert.equal(refused(await ask("issue", 7)), texts.GITHUB_ITEM_OTHER_KIND);
});

test("a pull request request for an issue's number is gh's own refusal", async (t) => {
  const { ask } = await world(t, {
    "pr view": {
      code: 1,
      stderr: "GraphQL: Could not resolve to a PullRequest with the number of 7.",
    },
  });
  assert.match(refused(await ask("pull", 7)) ?? "", /Could not resolve to a PullRequest/);
});

test("a kind or number that is no issue or pull request runs no gh", async (t) => {
  const { ask, gh } = await world(t, behaviors(issueView()));
  for (const [item, number] of [
    ["issue", 0],
    ["issue", -3],
    ["pull", 1.5],
    ["pull", Number.NaN],
    ["pull", Number.POSITIVE_INFINITY],
    ["issue", Number.MAX_SAFE_INTEGER + 1],
    ["commit", 7],
    ["", 7],
  ] as const) {
    assert.equal(
      refused(await ask(item as "issue", number)),
      texts.GITHUB_ITEM_NOT_AN_ITEM,
      `${item} ${number}`,
    );
  }
  assert.deepEqual(gh.calls(), []);
});

test("a number past nine digits is passed to gh whole, as digits", async (t) => {
  const { gh, ask } = await world(t, {
    "issue view": { stdout: JSON.stringify(issueView({ number: Number.MAX_SAFE_INTEGER })) },
    "api repos/alice/demo/issues/9007199254740991": { stdout: restIssue(null) },
  });
  assert.equal(refused(await ask("issue", Number.MAX_SAFE_INTEGER)), null);
  assert.equal(gh.calls().find((call) => call.args[0] === "issue")?.args[2], "9007199254740991");
});

test("a repository the agent has not trusted is refused before gh runs", async (t) => {
  const gh = fakeGh(t, behaviors(issueView()));
  const w = await githubWorld(t);
  const answer = await w.inbound.panelGithubItem?.(w.about, "issue", 7);
  assert.ok(refused(answer));
  assert.deepEqual(gh.calls(), []);
});

test("the references keep their repository: the same in any case, another by its owner and name; one with no number is dropped", async (t) => {
  const { issue } = await world(
    t,
    behaviors(
      issueView({
        closedByPullRequestsReferences: [
          reference(9, "Alice", "Demo"),
          reference(0),
          { number: 11, url: "https://github.com/x/y/pull/11" },
          reference(12, "kube", "kube"),
        ],
      }),
    ),
  );
  const detail = await issue();
  assert.deepEqual(
    detail.closedBy.map((ref) => [ref.number, ref.repository]),
    [
      [9, "Alice/Demo"],
      [11, ""],
      [12, "kube/kube"],
    ],
  );
});

test("the comments keep gh's order, a minimized one keeps its author and date and no body", async (t) => {
  const { issue } = await world(
    t,
    behaviors(
      issueView({
        comments: [
          comment(1),
          comment(2, { isMinimized: true, minimizedReason: "SPAM", body: "x".repeat(1000) }),
          comment(3, { author: null }),
        ],
      }),
    ),
  );
  const { comments, earlier } = await issue();
  assert.deepEqual(
    comments.map((c) => [c.author, c.body, c.minimized]),
    [
      ["bob", "Comment 1", false],
      ["alice", "", true],
      ["", "Comment 3", false],
    ],
  );
  assert.equal(earlier, 0);
});

test("a body past 64 KiB is cut at a UTF-8 boundary with its flag, the comment's too; at the cap it is whole", async (t) => {
  const euro = "€"; // 3 bytes
  const long = euro.repeat(30_000); // 90,000 bytes
  const exact = "a".repeat(BODY_BYTES);
  const { issue } = await world(
    t,
    behaviors(
      issueView({
        body: long,
        comments: [
          comment(1, { body: long }),
          comment(2, { body: exact }),
          comment(3, { body: `${exact}b` }),
        ],
      }),
    ),
  );
  const detail = await issue();
  assert.equal(detail.bodyCut, true);
  assert.equal(Buffer.byteLength(detail.body), 65_535);
  assert.equal(detail.body, euro.repeat(21_845));
  assert.deepEqual(
    detail.comments.map((c) => [Buffer.byteLength(c.body), c.cut]),
    [
      [65_535, true],
      [BODY_BYTES, false],
      [BODY_BYTES, true],
    ],
  );
  assert.equal(detail.comments[2]?.body.endsWith("b"), false);
});

test("a cut inside a four-byte character, and a body of astral characters, never leave half a character", async (t) => {
  const { issue } = await world(t, behaviors(issueView({ body: `a${"😀".repeat(20_000)}` })));
  const detail = await issue();
  assert.equal(detail.bodyCut, true);
  assert.ok(Buffer.byteLength(detail.body) <= BODY_BYTES);
  assert.equal(detail.body.includes("�"), false);
  assert.equal(Buffer.byteLength(detail.body), 1 + 4 * 16_383);
});

test("the comments past 256 KiB keep the newest and count the earlier ones", async (t) => {
  const each = "z".repeat(60 * 1024);
  const many = Array.from({ length: 10 }, (_, at) => comment(at + 1, { body: each }));
  const { issue } = await world(t, behaviors(issueView({ comments: many })));
  const detail = await issue();
  const fit = Math.floor(COMMENTS_BYTES / (60 * 1024));
  assert.equal(fit, 4);
  assert.deepEqual(
    detail.comments.map((c) => c.createdAt),
    many.slice(-fit).map((c) => c.createdAt),
  );
  assert.equal(detail.earlier, 10 - fit);
});

test("comments exactly at the cap are all kept, one byte more drops the oldest", async (t) => {
  const sized = (last: number) =>
    [BODY_BYTES, BODY_BYTES, BODY_BYTES, BODY_BYTES - 1, last].map((size, at) =>
      comment(at + 1, { body: "y".repeat(size) }),
    );
  const same = await (await world(t, behaviors(issueView({ comments: sized(1) })))).issue();
  assert.deepEqual([same.comments.length, same.earlier], [5, 0]);
  const more = await (await world(t, behaviors(issueView({ comments: sized(2) })))).issue();
  assert.deepEqual([more.comments.length, more.earlier], [4, 1]);
});

test("a minimized comment costs nothing against the cap", async (t) => {
  const big = "q".repeat(BODY_BYTES);
  const comments = [
    comment(1, { body: big }),
    comment(2, { body: big }),
    comment(3, { body: big }),
    comment(4, { body: big }),
    comment(5, { body: big, isMinimized: true }),
    comment(6, { body: big }),
  ];
  const { issue } = await world(t, behaviors(issueView({ comments })));
  const detail = await issue();
  // Newest first: 6 (64 KiB), 5 (minimized, 0), 4, 3, 2 are 256 KiB; 1 would be the fifth.
  assert.deepEqual(
    detail.comments.map((c) => c.createdAt),
    comments.slice(1).map((c) => c.createdAt),
  );
  assert.equal(detail.earlier, 1);
});

test("no comments is an empty list and an issue with no fields still answers", async (t) => {
  const { issue } = await world(
    t,
    behaviors({ number: 7, url: "https://github.com/alice/demo/issues/7" }),
  );
  const detail = await issue();
  assert.deepEqual(
    [
      detail.comments,
      detail.earlier,
      detail.title,
      detail.assignees,
      detail.labels,
      detail.milestone,
    ],
    [[], 0, "", [], [], ""],
  );
});

test("a pull request's comments and reviews are one list by time, pending ones left out, a review carrying its state", async (t) => {
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        comments: [comment(1), comment(5)],
        reviews: [
          review(3, "APPROVED"),
          review(4, "PENDING"),
          review(6, "COMMENTED", { submittedAt: null }),
          review(7, "CHANGES_REQUESTED", { body: "" }),
        ],
      }),
    ),
  );
  const detail = await pull();
  assert.deepEqual(
    detail.comments.map((c) => [c.createdAt.slice(11, 16), c.state ?? null, c.body]),
    [
      ["10:01", null, "Comment 1"],
      ["10:03", "APPROVED", "Review 3"],
      ["10:05", null, "Comment 5"],
      ["10:07", "CHANGES_REQUESTED", ""],
    ],
  );
  assert.equal(detail.comments[1]?.url, "");
});

test("a review that only comments, with no body, is dropped: an inline-comment batch, and not a review with a body or another state", async (t) => {
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        reviews: [
          review(1, "COMMENTED", { body: "" }),
          review(2, "COMMENTED", { body: " \n " }),
          review(3, "COMMENTED", { body: "Looks fine" }),
          review(4, "APPROVED", { body: "" }),
          review(5, "CHANGES_REQUESTED", { body: "" }),
          review(6, "COMMENTED", { body: "hidden", isMinimized: true }),
        ],
      }),
    ),
  );
  const detail = await pull();
  assert.deepEqual(
    detail.comments.map((c) => [c.createdAt.slice(11, 16), c.state ?? null, c.body]),
    [
      ["10:02", null, "Comment 2"],
      ["10:03", "COMMENTED", "Looks fine"],
      ["10:04", "APPROVED", ""],
      ["10:05", "CHANGES_REQUESTED", ""],
      ["10:06", "COMMENTED", ""], // minimized: its author and date stay, its text does not
    ],
  );
});

test("a pull request with 100 files and more changed has its files and its changed count, no more", async (t) => {
  const files = Array.from({ length: 100 }, (_, at) => ({
    path: `f${at}.ts`,
    additions: at,
    deletions: 1,
    changeType: "MODIFIED",
  }));
  const { pull } = await world(t, behaviors(pullView({ files, changedFiles: 252 })));
  const detail = await pull();
  assert.deepEqual([detail.files.length, detail.changedFiles], [100, 252]);
  assert.deepEqual(detail.files[99], { path: "f99.ts", added: 99, removed: 1 });
});

test("a pull request's file with no path is dropped and a number that is no count reads as 0", async (t) => {
  const { pull } = await world(
    t,
    behaviors(
      pullView({
        files: [
          { path: "", additions: 1, deletions: 1 },
          { path: "ok.ts", additions: "x", deletions: -2 },
        ],
        additions: null,
        deletions: 1.5,
        changedFiles: "2",
      }),
    ),
  );
  const detail = await pull();
  assert.deepEqual(detail.files, [{ path: "ok.ts", added: 0, removed: 0 }]);
  assert.deepEqual([detail.additions, detail.deletions, detail.changedFiles], [0, 0, 0]);
});

test("nothing of a card's text is logged, a refused one included", async (t) => {
  const lines: string[] = [];
  const earlier = setWriter((line) => lines.push(line));
  t.after(() => setWriter(earlier));
  const { issue, ask } = await world(t, behaviors(issueView({ body: "secret-body-text" })));
  await issue();
  await ask("pull", 7);
  assert.equal(lines.join("\n").includes("secret-body-text"), false);
});

const JQ = spawnSync("jq", ["--version"]).status === 0;
/** The filter the bot hands `gh --jq` for an item's view. */
async function filterOf(t: Parameters<typeof githubWorld>[0]): Promise<string> {
  const w = await world(t, behaviors(issueView()));
  await w.issue();
  const args = w.gh.calls().find((call) => call.args[0] === "issue")?.args ?? [];
  const at = args.indexOf("--jq");
  return at < 0 ? "" : (args[at + 1] ?? "");
}
/** What gh prints for `view` once it applied that filter; gh runs gojq, which slices a string by code points as jq does. */
const reduced = (filter: string, view: unknown): string =>
  execFileSync("jq", ["-c", filter], {
    input: JSON.stringify(view),
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });

/** The card of a view gh printed whole, and of the same view through the filter. */
async function bothWays(t: Parameters<typeof githubWorld>[0], view: Record<string, unknown>) {
  const item = "reviews" in view ? "pull" : "issue";
  const printed = reduced(await filterOf(t), view);
  const w = await world(t, behaviors(view));
  const whole = await w.ask(item, view.number as number);
  w.gh.behave({
    ...behaviors(view),
    "issue view": { stdout: printed },
    "pr view": { stdout: printed },
  });
  return { whole, filtered: await w.ask(item, view.number as number), printed };
}

test("a pending review is left out before the budget counts", { skip: !JQ }, async (t) => {
  const reviews = [
    ...Array.from({ length: 8 }, (_, at) =>
      review(at, "COMMENTED", { body: "r".repeat(60 * 1024) }),
    ),
    review(20, "PENDING", { body: "p".repeat(BODY_BYTES), submittedAt: null }),
  ];
  const printed = JSON.parse(reduced(await filterOf(t), pullView({ reviews })));
  assert.equal(printed.reviews.length, 8);
  assert.equal(
    printed.reviews.some((one: { left?: true }) => one.left === true),
    false,
  );
});

test("the filter gh runs changes nothing the card shows", { skip: !JQ }, async (t) => {
  const big = "€".repeat(30_000);
  const views = [
    issueView(),
    issueView({
      comments: [
        comment(1, { body: "" }),
        comment(2, { isMinimized: true, minimizedReason: "SPAM", body: "x".repeat(1000) }),
        comment(3, { author: null, body: null }),
        comment(4, { body: big }),
        comment(5, { body: `${"a".repeat(BODY_BYTES)}b` }),
        comment(6, { body: "a".repeat(BODY_BYTES) }),
        comment(7, { body: "a".repeat(BODY_BYTES + 1) }),
        comment(8, { body: "\u{1F600}".repeat(65_536) }),
      ],
    }),
    issueView({
      comments: Array.from({ length: 30 }, (_, at) =>
        comment(at + 1, { body: "z".repeat(60 * 1024) }),
      ),
    }),
    pullView({
      comments: Array.from({ length: 12 }, (_, at) =>
        comment(at * 2 + 1, { body: "z".repeat(60 * 1024) }),
      ),
      reviews: [
        review(0, "COMMENTED", { body: "  \n" }),
        review(2, "APPROVED", { body: "" }),
        review(4, "COMMENTED", { body: "An old remark." }),
        review(6, "PENDING", { body: "draft", submittedAt: null }),
        review(8, "COMMENTED", { isMinimized: true, body: "spam" }),
        review(14, "CHANGES_REQUESTED", { body: "w".repeat(70_000) }),
        review(16, "COMMENTED", { body: "" }),
      ],
    }),
    pullView({ comments: [], reviews: [] }),
  ];
  for (const view of views) {
    const { whole, filtered } = await bothWays(t, view);
    assert.equal(refused(whole), null);
    assert.deepEqual(filtered, whole);
  }
});

test("a thread too long to print whole fits once the filter cut it", { skip: !JQ }, async (t) => {
  // 90 comments of the longest body, in characters of four bytes: 22 MiB as gh would print them.
  const body = "\u{1F600}".repeat(65_536);
  const comments = Array.from({ length: 90 }, (_, at) => comment(at % 59, { body }));
  const view = issueView({ comments });
  assert.ok(Buffer.byteLength(JSON.stringify(view)) > GH_MAX_OUTPUT);
  const printed = reduced(await filterOf(t), view);
  assert.ok(Buffer.byteLength(printed) < GH_MAX_OUTPUT / 4, String(Buffer.byteLength(printed)));
});

test("a body the filter left out as too old is never shown, only counted", async (t) => {
  const comments = [comment(1, { body: "-", left: true }), comment(2)];
  const { issue } = await world(t, behaviors(issueView({ comments })));
  const detail = await issue();
  assert.deepEqual(
    detail.comments.map((c) => c.body),
    ["Comment 2"],
  );
  assert.equal(detail.earlier, 1);
});

test("an item still too large to print shows without its comments and reviews, and says so", async (t) => {
  const huge: Behavior = { flood: "stdout", floodWith: "comments" };
  const { comments: _c, reviews: _r, ...bare } = pullView();
  const { comments: _i, ...bareIssue } = issueView();
  const { gh, issue, pull } = await world(t, {
    "issue view": { ...huge, stdout: JSON.stringify(bareIssue) },
    "pr view": { ...huge, stdout: JSON.stringify(bare) },
    "api repos/alice/demo/issues/7": { stdout: restIssue(IN_PROGRESS) },
  });
  const ofIssue = await issue();
  assert.deepEqual(
    [ofIssue.title, ofIssue.body, ofIssue.status, ofIssue.closedBy.length],
    ["Crash on start", "It crashes.\n\nSteps: run it.", "In progress", 2],
  );
  assert.deepEqual([ofIssue.comments, ofIssue.earlier, ofIssue.commentsLeftOut], [[], 0, true]);
  const ofPull = await pull();
  assert.deepEqual([ofPull.files.length, ofPull.comments, ofPull.commentsLeftOut], [2, [], true]);
  const views = gh.calls().filter((call) => call.args[0] !== "api");
  assert.deepEqual(
    views.filter((call) => call.args[0] === "pr").map((call) => unfiltered(call.args).slice(5)),
    [
      ["--json", PULL_FIELDS, "--jq", "<filter>"],
      ["--json", PULL_FIELDS.replace(",body,comments,reviews,", ",body,")],
    ],
  );
  assert.equal(views.length, 4);
});

test("an item that cannot be printed even bare is refused, and a run that failed otherwise is not run again", async (t) => {
  const { gh, ask } = await world(t, {
    "issue view": { flood: "stdout" },
    "pr view": { code: 1, stderr: "HTTP 502: bad gateway\n" },
    "api repos/alice/demo/issues/7": { stdout: restIssue(null) },
  });
  assert.equal(refused(await ask("issue", 7)), fill(texts.GITHUB_RUN_TOO_LARGE, { size: 16 }));
  assert.equal(gh.calls().filter((call) => call.args[0] === "issue").length, 2);
  assert.equal(
    refused(await ask("pull", 9)),
    fill(texts.GITHUB_RUN_FAILED, { code: 1, line: "HTTP 502: bad gateway" }),
  );
  assert.equal(gh.calls().filter((call) => call.args[0] === "pr").length, 1);
});
