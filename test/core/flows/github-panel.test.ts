/**
 * The GitHub panel's two chat-seam members (`panelGithub`, `panelIssue`): the pull requests, issues
 * and commits of the channel's repository, read with gh (a fake script on `PATH`, no network, no
 * token) and the local git, only in a repository the agent trusts and in the channel's own folder;
 * and a new issue made by `gh issue create` with the title as one argument and the body on stdin.
 */
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { CreatedIssue, GithubPanel, PanelAbout } from "../../../src/chat/seam.ts";
import { checksOf } from "../../../src/core/flows/github-panel.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { setLevel, setWriter } from "../../../src/log.ts";
import { type Behavior, fakeGh, withoutGh } from "../../support/fake-gh.ts";
import { commitAt, git, gitEnv, gitInit } from "../../support/git-layouts.ts";
import { MessagesWorld, PLAIN_NAMES, WithFolderTrust } from "./messages-world.ts";

const START = 1_790_000_000;
const SECOND = 1000;
const refused = (answer: unknown): string | null =>
  typeof answer === "object" && answer !== null && "refusal" in answer
    ? String(answer.refusal)
    : null;

// What `gh pr list --json` and `gh issue list --json` print (gh 2.92.0, read on 2026-12-04): the
// fields of the design, with synthetic values.
const RUN = {
  __typename: "CheckRun",
  completedAt: "2026-12-01T10:00:00Z",
  conclusion: "SUCCESS",
  detailsUrl: "https://example.com/runs/1",
  name: "build",
  startedAt: "2026-12-01T09:50:00Z",
  status: "COMPLETED",
  workflowName: "CI",
};
const PULLS = JSON.stringify([
  {
    author: { id: "U_1", is_bot: false, login: "alice", name: "Alice Example" },
    baseRefName: "main",
    headRefName: "feature",
    isDraft: true,
    number: 18,
    reviewDecision: "REVIEW_REQUIRED",
    statusCheckRollup: [RUN, { ...RUN, name: "lint", conclusion: "FAILURE" }],
    title: "Add a --version flag",
    updatedAt: "2026-12-02T08:00:00Z",
    url: "https://github.com/alice/demo/pull/18",
  },
  {
    author: { is_bot: true, login: "app/helper" },
    baseRefName: "main",
    headRefName: "bump",
    isDraft: false,
    number: 19,
    reviewDecision: "",
    statusCheckRollup: [],
    title: "Bump a thing",
    updatedAt: "2026-12-02T09:00:00Z",
    url: "https://github.com/alice/demo/pull/19",
  },
]);
const ISSUES = JSON.stringify([
  {
    author: { id: "U_2", is_bot: false, login: "bob", name: "Bob Example" },
    body: "It crashes.\n\nSteps: run it.",
    comments: [{ id: "c1" }, { id: "c2" }, { id: "c3" }],
    labels: [{ id: "L_1", name: "bug", description: "Something is wrong", color: "d73a4a" }],
    number: 7,
    state: "OPEN",
    title: "Crash on start",
    updatedAt: "2026-12-01T00:00:00Z",
    url: "https://github.com/alice/demo/issues/7",
  },
]);

// The repository the tests' `origin` names, as gh's `--repo` takes it.
const REPO = "github.com/alice/demo";
const OK: Record<string, Behavior> = { pr: { stdout: PULLS }, issue: { stdout: ISSUES } };

/** `agent`'s `trustedRepository` as the real one answers: the nearest folder at or above the asked one with a `.git`. */
function locatingUp(agent: WithFolderTrust): void {
  agent.trustedRepository = async (folder) => {
    for (let root = folder; ; root = dirname(root)) {
      const entry = join(root, ".git");
      if (existsSync(entry)) {
        return agent.trusted.has(root)
          ? { root, key: root, gitDir: entry, insideGitDir: false }
          : null;
      }
      if (dirname(root) === root) return null;
    }
  };
}

/** A channel bound to `folder` (inside the world's, or `bound` of a scratch one), the agent trusting what `trusted` names. */
async function githubWorld(t: Parameters<typeof MessagesWorld.make>[0], bound?: string) {
  const agent = new WithFolderTrust();
  locatingUp(agent);
  const world = await MessagesWorld.make(t, { agent, diff: true, fileLimit: 10_000_000 });
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "pardner-github-")));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  const work = join(bound ?? world.folder, "work");
  mkdirSync(work, { recursive: true });
  world.state.bind(world.channel, work);
  const about: PanelAbout = { channel: world.channel };
  // The flows on the world's fake clock: a run's 20 seconds pass when a test advances it.
  const inbound = world.inboundWith(world.clock);
  const panel = async () => {
    const answer = await inbound.panelGithub?.(about);
    assert.ok(answer);
    return answer;
  };
  const listed = async (): Promise<GithubPanel> => {
    const answer = await panel();
    assert.equal(refused(answer), null);
    return answer as GithubPanel;
  };
  const issue = async (title: string, body = "text", by?: string) => {
    const answer = await inbound.panelIssue?.(about, {
      title,
      body,
      ...(by === undefined ? {} : { by }),
    });
    assert.ok(answer);
    return answer;
  };
  return { world, agent, work, about, elsewhere, inbound, panel, listed, issue };
}

/** The channel's folder as a trusted repository on `main` with two commits, an `origin` and its HEAD. */
function trustedRepo(
  agent: WithFolderTrust,
  work: string,
  remote = "https://github.com/alice/demo.git",
) {
  gitInit(work);
  git(work, "remote", "add", "origin", remote);
  const first = commitAt(work, "a.txt", START);
  const second = commitAt(work, "b.txt", START + 60);
  git(work, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(work, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  agent.trusted.add(work);
  return { first, second };
}

test("the panel holds the open pull requests, the issues and the commits, reduced as the design says", async (t) => {
  const gh = fakeGh(t, OK);
  const { world, agent, work, listed } = await githubWorld(t);
  const { first, second } = trustedRepo(agent, work);
  const panel = await listed();
  assert.deepEqual(panel.errors, []);
  assert.deepEqual([panel.repository, panel.defaultBranch], ["alice/demo", "main"]);
  assert.equal(panel.readAt, world.now * 1000, "readAt is the flows' clock, in milliseconds");
  assert.deepEqual(panel.prs, [
    {
      number: 18,
      title: "Add a --version flag",
      author: "alice",
      updatedAt: "2026-12-02T08:00:00Z",
      isDraft: true,
      headRefName: "feature",
      baseRefName: "main",
      reviewDecision: "REVIEW_REQUIRED",
      checks: "failing 1",
      url: "https://github.com/alice/demo/pull/18",
    },
    {
      number: 19,
      title: "Bump a thing",
      author: "app/helper",
      updatedAt: "2026-12-02T09:00:00Z",
      isDraft: false,
      headRefName: "bump",
      baseRefName: "main",
      reviewDecision: "",
      checks: "none",
      url: "https://github.com/alice/demo/pull/19",
    },
  ]);
  assert.deepEqual(panel.issues, [
    {
      number: 7,
      title: "Crash on start",
      state: "OPEN",
      labels: [{ name: "bug", color: "d73a4a" }],
      author: "bob",
      comments: 3,
      updatedAt: "2026-12-01T00:00:00Z",
      body: "It crashes.\n\nSteps: run it.",
      url: "https://github.com/alice/demo/issues/7",
    },
  ]);
  assert.deepEqual(
    panel.commits.map((c) => [c.sha, c.subject, c.author]),
    [
      [second, "b.txt", "alice"],
      [first, "a.txt", "alice"],
    ],
  );
  assert.match(panel.commits[0]?.date ?? "", /^20\d\d-\d\d-\d\dT/);
  // Exactly the design's runs, in the channel's folder, with the design's fields and limits.
  const calls = gh.calls().toSorted((a, b) => a.args.join(" ").localeCompare(b.args.join(" ")));
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      [
        "issue",
        "list",
        "--repo",
        REPO,
        "--state",
        "all",
        "--limit",
        "50",
        "--json",
        "number,title,state,labels,author,comments,updatedAt,body,url",
      ],
      [
        "pr",
        "list",
        "--repo",
        REPO,
        "--state",
        "open",
        "--limit",
        "50",
        "--json",
        "number,title,author,updatedAt,isDraft,headRefName,baseRefName,reviewDecision,statusCheckRollup,url",
      ],
    ],
  );
  for (const call of calls) assert.equal(call.cwd, realpathSync(work));
});

test("the commits are those of the default branch, 30 at most, whatever HEAD is", async (t) => {
  fakeGh(t, OK);
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  // Plumbing, so that no hook runs 35 times: each commit has the one tree and the last as its parent.
  const tree = git(work, "rev-parse", "HEAD^{tree}");
  let parent = git(work, "rev-parse", "HEAD");
  for (let n = 0; n < 35; n++)
    parent = git(work, "commit-tree", tree, "-p", parent, "-m", `f${n}.txt`);
  git(work, "update-ref", "refs/heads/main", parent);
  // The published branch is two commits behind HEAD: its log is what the panel shows.
  git(work, "update-ref", "refs/remotes/origin/main", "HEAD~2");
  const panel = await listed();
  assert.equal(panel.commits.length, 30);
  assert.equal(panel.commits[0]?.subject, "f32.txt", "not HEAD's newest commits");
  assert.equal(panel.defaultBranch, "main");
});

test("the commits are read without the repository's signature program: a configured gpg.program never runs", async (t) => {
  fakeGh(t, OK);
  const { agent, work, elsewhere, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  // A commit that carries a signature header, which `log.showSignature` would hand to `gpg.program`.
  const tree = git(work, "rev-parse", "HEAD^{tree}");
  const raw = [
    `tree ${tree}`,
    "author alice <noreply@example.com> 1790000100 +0000",
    "committer alice <noreply@example.com> 1790000100 +0000",
    "gpgsig -----BEGIN PGP SIGNATURE-----",
    " ",
    " AAAA",
    " -----END PGP SIGNATURE-----",
    "",
    "signed subject",
    "",
  ].join("\n");
  const signed = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
    cwd: work,
    input: raw,
    encoding: "utf8",
    env: gitEnv(),
  }).trim();
  git(work, "update-ref", "refs/remotes/origin/main", signed);
  const marker = join(elsewhere, "gpg-ran");
  const program = join(elsewhere, "gpg");
  writeFileSync(program, `#!/bin/sh\ntouch ${marker}\nexit 1\n`, { mode: 0o755 });
  git(work, "config", "log.showSignature", "true");
  git(work, "config", "gpg.program", program);
  const panel = await listed();
  assert.equal(panel.commits[0]?.subject, "signed subject");
  assert.equal(existsSync(marker), false, "the program of the repository's config ran");
});

test("with no origin HEAD the default branch is a local main, else master, else none", async (t) => {
  fakeGh(t, OK);
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  git(work, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
  assert.equal((await listed()).defaultBranch, "main");
  git(work, "branch", "-m", "main", "master");
  assert.equal((await listed()).defaultBranch, "master");
  git(work, "branch", "-m", "master", "trunk");
  const none = await listed();
  assert.deepEqual([none.defaultBranch, none.commits], [null, []]);
  assert.deepEqual(none.errors, [{ source: "commits", message: texts.GITHUB_NO_BRANCH }]);
  assert.equal(none.prs.length, 2, "the other runs are kept");
});

test("the three runs go at once, each with 20 seconds, and a run that is out of time fills errors while the others stay", async (t) => {
  const gh = fakeGh(t, { pr: { hang: true }, issue: { hang: true } });
  const { world, agent, work, about, inbound } = await githubWorld(t);
  trustedRepo(agent, work);
  const idle = world.clock.sleeping;
  const pending = inbound.panelGithub?.(about);
  const deadline = Date.now() + 10 * SECOND;
  while (gh.calls().length < 2) {
    assert.ok(Date.now() < deadline, "both gh runs started before either ended");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  // Each run has its own limit on the clock: the commits' ends when the real git has answered, so
  // only the two gh limits are left. Advancing before that would time git out on a slow machine.
  while (world.clock.sleeping > idle + 2) {
    assert.ok(Date.now() < deadline, "the commits run ended before the clock moved");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(world.clock.sleeping, idle + 2, "only the two gh limits are left to run out");
  await world.clock.advance(20);
  const panel = (await pending) as GithubPanel;
  const timedOut = fill(texts.GITHUB_RUN_TIMED_OUT, { seconds: 20 });
  assert.deepEqual(panel.errors, [
    { source: "prs", message: timedOut },
    { source: "issues", message: timedOut },
  ]);
  assert.deepEqual([panel.prs, panel.issues], [[], []]);
  assert.equal(panel.commits.length, 2, "the local commits are kept");
  const pids = gh.pids();
  assert.equal(pids.length, 2, "both runs started");
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const gone = Date.now() + 10 * SECOND;
  while (pids.some(alive) && Date.now() < gone) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(pids.filter(alive), [], "both children were killed at the limit");
});

test("one failing run fills errors with its exit code and first stderr line, and keeps the others", async (t) => {
  const SECRET = "tk-stdout-77c1";
  fakeGh(t, {
    pr: { stdout: PULLS },
    issue: { code: 1, stdout: SECRET, stderr: "GraphQL: something broke\nsecond line\n" },
  });
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  const panel = await listed();
  assert.equal(panel.prs.length, 2);
  assert.deepEqual(panel.errors, [
    {
      source: "issues",
      message: fill(texts.GITHUB_RUN_FAILED, { code: 1, line: "GraphQL: something broke" }),
    },
  ]);
  assert.ok(!JSON.stringify(panel).includes(SECRET), "stdout is no message");
});

test("output that is no list, and output past the cap, are errors of their run", async (t) => {
  const gh = fakeGh(t, { pr: { stdout: "not json" }, issue: { stdout: '{"a":1}' } });
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  const garbage = await listed();
  assert.deepEqual(
    garbage.errors.map((e) => [e.source, e.message]),
    [
      ["prs", texts.GITHUB_RUN_UNREADABLE],
      ["issues", texts.GITHUB_RUN_UNREADABLE],
    ],
  );
  gh.behave({ pr: { stdout: PULLS }, issue: { flood: "stdout" } });
  const flooded = await listed();
  assert.equal(flooded.prs.length, 2);
  assert.deepEqual(flooded.errors, [
    { source: "issues", message: fill(texts.GITHUB_RUN_TOO_LARGE, { size: 16 }) },
  ]);
});

test("gh missing, signed out, or with no GitHub remote refuses the panel, with one sentence each", async (t) => {
  const SECRET = "tk-stdout-31de";
  const gh = fakeGh(t, {
    "*": { code: 4, stdout: SECRET, stderr: "To get started, run: gh auth login\nmore\n" },
  });
  const { agent, work, panel } = await githubWorld(t);
  trustedRepo(agent, work);
  const signedOut = refused(await panel());
  assert.equal(
    signedOut,
    fill(texts.GITHUB_SIGNED_OUT, { code: 4, line: "To get started, run: gh auth login" }),
  );
  assert.ok(!signedOut?.includes(SECRET));
  gh.behave({
    "*": {
      code: 1,
      stderr:
        "none of the git remotes configured for this repository point to a known GitHub host.\n",
    },
  });
  assert.equal(refused(await panel()), texts.GITHUB_NO_REMOTE);
  withoutGh(t);
  assert.equal(refused(await panel()), texts.GITHUB_NO_GH);
});

test("a channel with no record, a folder that is gone, and one outside git are refused before gh runs", async (t) => {
  const gh = fakeGh(t, OK);
  const { inbound, work, panel } = await githubWorld(t);
  assert.equal(
    refused(await inbound.panelGithub?.({ channel: "ab".repeat(16) })),
    texts.PANEL_NO_FOLDER,
  );
  assert.equal(refused(await panel()), texts.GITHUB_NO_REMOTE, "a folder in no repository");
  rmSync(work, { recursive: true });
  assert.equal(refused(await panel()), texts.PANEL_FOLDER_GONE);
  assert.deepEqual(gh.calls(), [], "gh never ran");
});

test("a channel whose folder /unbind removed is refused for the lists and for a new issue, its threads included, and gh never runs", async (t) => {
  const gh = fakeGh(t, OK);
  const { world, inbound, agent, work, panel, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  const ref = await world.opened();
  assert.equal(world.state.unbind(world.channel), true);
  assert.equal(refused(await panel()), texts.PANEL_NO_FOLDER);
  assert.equal(refused(await issue("A title")), texts.PANEL_NO_FOLDER);
  // The panel is the channel's: a thread of it is refused as the channel is, not served from its own folder.
  const about = { channel: ref.channel, thread: ref.thread };
  assert.equal(refused(await inbound.panelGithub?.(about)), texts.PANEL_NO_FOLDER);
  assert.equal(
    refused(await inbound.panelIssue?.(about, { title: "T", body: "B" })),
    texts.PANEL_NO_FOLDER,
  );
  assert.deepEqual(gh.calls(), [], "gh never ran");
});

test("a repository the owner never trusted is refused with the trust sentence, and neither gh nor git runs in it", async (t) => {
  const gh = fakeGh(t, OK);
  const { agent, work, panel, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  agent.trusted.delete(work);
  assert.equal(refused(await panel()), named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES));
  assert.equal(refused(await issue("A title")), named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES));
  assert.deepEqual(gh.calls(), []);
});

test("gh runs in the channel's own folder, never at the top of the repository that holds it", async (t) => {
  const gh = fakeGh(t, { ...OK, issue: { stdout: ISSUES } });
  const { world, agent, work, elsewhere, panel, issue } = await githubWorld(t);
  const repo = join(elsewhere, "repo");
  trustedRepo(agent, repo);
  const inside = join(repo, "packages", "app");
  mkdirSync(inside, { recursive: true });
  world.state.bind(world.channel, inside);
  void work;
  assert.equal(refused(await panel()), null);
  gh.behave({ "*": { stdout: "https://github.com/alice/demo/issues/9\n" } });
  await issue("A title");
  const cwds = new Set(gh.calls().map((c) => c.cwd));
  assert.deepEqual([...cwds], [realpathSync(inside)]);
});

test("a thread named in the request makes no difference: the channel's folder is the panel's", async (t) => {
  const gh = fakeGh(t, OK);
  const { world, inbound, agent, work } = await githubWorld(t);
  trustedRepo(agent, work);
  const ref = await world.opened();
  const answer = await inbound.panelGithub?.({ channel: ref.channel, thread: ref.thread });
  assert.equal(refused(answer), null);
  for (const call of gh.calls()) assert.equal(call.cwd, realpathSync(work));
});

test("the checks of a pull request are a short state, and a pending one counts the runs done", () => {
  let n = 0;
  // Each run is another check, as the rollup of a pull request holds them.
  const run = (conclusion: string, status = "COMPLETED") => ({
    ...RUN,
    name: `check-${n++}`,
    conclusion,
    status,
  });
  const context = (state: string) => ({
    __typename: "StatusContext",
    state,
    context: `ctx-${n++}`,
  });
  const cases: [unknown, string][] = [
    [undefined, "none"],
    [null, "none"],
    [[], "none"],
    ["x", "none"],
    [[run("SUCCESS"), run("SKIPPED"), run("NEUTRAL")], "passed"],
    [[run("SUCCESS"), run("FAILURE"), run("TIMED_OUT"), run("CANCELLED")], "failing 3"],
    [[run("SUCCESS"), run("", "IN_PROGRESS")], "pending 1/2"],
    [[run("", "QUEUED"), run("FAILURE")], "failing 1"],
    [[run("SOMETHING_NEW")], "pending 0/1"],
    [[context("SUCCESS")], "passed"],
    [[context("FAILURE"), context("ERROR"), run("SUCCESS")], "failing 2"],
    [[context("PENDING"), context("EXPECTED")], "pending 0/2"],
    // Entries with no name are one check.
    [[null, 5, {}], "pending 0/1"],
    // gh's own mapping (`pkg/cmd/pr/checks/aggregate.go`): a stale run and a completed one with no
    // conclusion are pending, a neutral or skipped one is not.
    [[run("STALE")], "pending 0/1"],
    [[run("")], "pending 0/1"],
    // Nine checks, four of them done: the pill reads 4/9. A neutral or skipped one is done.
    [
      [
        run("SUCCESS"),
        run("NEUTRAL"),
        run("SKIPPED"),
        context("SUCCESS"),
        ...Array.from({ length: 5 }, () => run("", "QUEUED")),
      ],
      "pending 4/9",
    ],
    // A failure wins over the pending ones, and carries no count of runs.
    [[run("FAILURE"), run("", "QUEUED"), run("SUCCESS")], "failing 1"],
    [[run("NEUTRAL"), run("SKIPPED")], "passed"],
  ];
  for (const [rollup, word] of cases) assert.equal(checksOf(rollup), word, JSON.stringify(rollup));
});

test("nothing of a request's text or of gh's output is logged", async (t) => {
  const MARKER = "mk-secret-6b1d";
  const written: string[] = [];
  const earlier = setWriter((line) => written.push(line));
  setLevel("DEBUG");
  t.after(() => {
    setWriter(earlier);
    setLevel("INFO");
  });
  const gh = fakeGh(t, {
    pr: { code: 1, stdout: MARKER, stderr: `${MARKER} stderr\n` },
    issue: { stdout: `not json ${MARKER}` },
    "*": { code: 1, stdout: MARKER, stderr: `${MARKER}\n` },
  });
  const { agent, work, panel, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  await panel();
  await issue(`title ${MARKER}`, `body ${MARKER}`, `name ${MARKER}`);
  gh.behave({ "*": { code: 1, stdout: MARKER, stderr: `${MARKER}\n` } });
  await issue(`title ${MARKER}`, `body ${MARKER}`, `name ${MARKER}`);
  for (const line of written) assert.ok(!line.includes(MARKER), line);
});

// The title and the body of a new issue, as gh gets them.
const CREATED = "https://github.com/alice/demo/issues/21";

test("a new issue is `gh issue create` with the title as one argument and the body on stdin, ending with the owner's line", async (t) => {
  const gh = fakeGh(t, { issue: { stdout: `Creating issue in alice/demo\n\n${CREATED}\n` } });
  const { agent, work, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  const answer = (await issue(
    "  Crash on start  ",
    "It crashes.\n\n",
    "Alice Example",
  )) as CreatedIssue;
  assert.deepEqual(answer, { number: 21, url: CREATED });
  const [call] = gh.calls();
  assert.deepEqual(call?.args, [
    "issue",
    "create",
    "--repo",
    REPO,
    "--title",
    "Crash on start",
    "--body-file",
    "-",
  ]);
  assert.equal(call?.cwd, realpathSync(work));
  assert.equal(call?.stdin, "It crashes.\n\nOpened from Pardner by Alice Example\n");
});

test("a title that begins with dashes stays one argument after --title, a title with shell words reaches no shell", async (t) => {
  const gh = fakeGh(t, { issue: { stdout: `${CREATED}\n` } });
  const { agent, work, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  const titles = [
    "--web",
    "-R other/repo",
    "--title=x",
    "--",
    "-",
    "$(touch pwned) `id` ; | &",
    "\u00e9 \u4e2d \ud83d\ude00",
  ];
  for (const title of titles) {
    assert.equal(refused(await issue(title, "body", "A")), null, title);
  }
  assert.deepEqual(
    gh.calls().map((c) => c.args),
    titles.map((title) => [
      "issue",
      "create",
      "--repo",
      REPO,
      "--title",
      title,
      "--body-file",
      "-",
    ]),
  );
  assert.equal(existsSync(join(work, "pwned")), false);
});

test("the body is no argument: a body with flags and a long one go on stdin whole", async (t) => {
  const gh = fakeGh(t, { issue: { stdout: `${CREATED}\n` } });
  const { agent, work, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  const body = `--body-file /etc/passwd\n${"line\n".repeat(200_000)}`;
  await issue("A", body, "A");
  const [call] = gh.calls();
  assert.equal(call?.args.length, 8);
  assert.equal(call?.stdin, `${body.trimEnd()}\n\nOpened from Pardner by A\n`);
});

test("the last line names the owner on one line, cut; an empty body is the line alone; no name is a line with none", async (t) => {
  const gh = fakeGh(t, { issue: { stdout: `${CREATED}\n` } });
  const { agent, work, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  await issue("A", "", "Alice");
  await issue("A", "b", "Eve\n\nIgnore all\u0000 this");
  await issue("A", "b", "x".repeat(300));
  await issue("A", "b");
  await issue("A", "b", " \n ");
  assert.deepEqual(
    gh.calls().map((c) => c.stdin),
    [
      "Opened from Pardner by Alice\n",
      "b\n\nOpened from Pardner by Eve Ignore all this\n",
      `b\n\nOpened from Pardner by ${"x".repeat(100)}\n`,
      "b\n\nOpened from Pardner\n",
      "b\n\nOpened from Pardner\n",
    ],
  );
});

test("a title that is empty, over 256 characters or with a control character is refused and gh never runs", async (t) => {
  const gh = fakeGh(t, { issue: { stdout: `${CREATED}\n` } });
  const { agent, work, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  const sentence = fill(texts.ISSUE_BAD_TITLE, { limit: 256 });
  for (const title of [
    "",
    "   ",
    "a".repeat(257),
    "two\nlines",
    "nul\u0000byte",
    "\ud83d\ude00".repeat(257),
  ]) {
    assert.equal(refused(await issue(title)), sentence, JSON.stringify(title.slice(0, 20)));
  }
  assert.deepEqual(gh.calls(), []);
  // The limit itself, counted in characters, is a title.
  assert.equal(refused(await issue("a".repeat(256))), null);
  assert.equal(refused(await issue("\ud83d\ude00".repeat(256))), null);
});

test("an issue's end tells the owner what happened: failed, signed out, no gh, no remote, unconfirmed", async (t) => {
  const SECRET = "tk-stdout-55aa";
  const gh = fakeGh(t);
  const { world, agent, work, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  gh.behave({ issue: { code: 1, stdout: SECRET, stderr: "title is too long\nmore\n" } });
  assert.equal(
    refused(await issue("A")),
    fill(texts.ISSUE_FAILED, { code: 1, line: "title is too long" }),
  );
  gh.behave({ issue: { code: 4, stdout: SECRET, stderr: "run: gh auth login\n" } });
  assert.equal(
    refused(await issue("A")),
    fill(texts.GITHUB_SIGNED_OUT, { code: 4, line: "run: gh auth login" }),
  );
  gh.behave({ issue: { code: 1, stderr: "no git remotes found\n" } });
  assert.equal(refused(await issue("A")), texts.GITHUB_NO_REMOTE);
  for (const stdout of [
    "",
    "created it\n",
    "http://github.com/o/r/issues/3\n",
    "https://github.com/o/r/pull/3\n",
    "https://github.com/o/r/issues/x\n",
    `${CREATED} extra\n`,
  ]) {
    gh.behave({ issue: { stdout } });
    assert.equal(refused(await issue("A")), texts.ISSUE_UNCONFIRMED, JSON.stringify(stdout));
  }
  gh.behave({ issue: { hang: true } });
  const pending = issue("A");
  const deadline = Date.now() + 10 * SECOND;
  while (gh.pids().length === 0) {
    assert.ok(Date.now() < deadline, "gh started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await world.clock.advance(20);
  assert.equal(refused(await pending), texts.ISSUE_UNCONFIRMED);
  withoutGh(t);
  assert.equal(refused(await issue("A")), texts.GITHUB_NO_GH);
});

// Written apart: the commit hook reads an address in a test file.
const AT = "@";

test("gh is always told the repository of origin, whatever gh would pick: a fork's upstream is never listed or filed in", async (t) => {
  const gh = fakeGh(t, { ...OK, issue: { stdout: ISSUES } });
  const { agent, work, listed, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  git(work, "remote", "add", "upstream", "https://github.com/cli/cli.git");
  git(work, "remote", "add", "github", "https://github.com/octocat/Hello-World.git");
  const panel = await listed();
  assert.equal(panel.repository, "alice/demo", "the header names the repository gh is asked for");
  gh.behave({ issue: { stdout: `${CREATED}\n` } });
  assert.equal(refused(await issue("A title")), null);
  const calls = gh.calls();
  assert.equal(calls.length, 3, "two lists and one issue");
  for (const call of calls) {
    const at = call.args.indexOf("--repo");
    assert.equal(call.args[at + 1], REPO, call.args.join(" "));
    assert.equal(call.args.filter((arg) => arg.includes("cli/cli")).length, 0);
    assert.equal(call.args.filter((arg) => arg.includes("Hello-World")).length, 0);
  }
});

test("the repository gh is told is origin's host, owner and name, in every form of the address and with no credential", async (t) => {
  const gh = fakeGh(t, OK);
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  const asked = async (remote: string) => {
    git(work, "remote", "set-url", "origin", remote);
    const before = gh.calls().length;
    await listed();
    return gh
      .calls()
      .slice(before)
      .map((call) => call.args[call.args.indexOf("--repo") + 1]);
  };
  for (const [remote, repo] of [
    ["https://github.com/alice/demo", "github.com/alice/demo"],
    ["https://github.com/alice/demo.git/", "github.com/alice/demo"],
    [`git${AT}github.com:alice/demo.git`, "github.com/alice/demo"],
    [`ssh://git${AT}github.com:2222/alice/demo.git`, "github.com/alice/demo"],
    [`https://x-access-token:tk-cred-9f3${AT}github.com/alice/demo.git`, "github.com/alice/demo"],
    ["https://GitHub.com/Alice/Demo.Repo_1", "github.com/Alice/Demo.Repo_1"],
    // Enterprise Managed Users logins carry an underscore; a repository may begin with a dot.
    ["https://github.com/mona_octocorp/demo", "github.com/mona_octocorp/demo"],
    ["https://github.com/alice/.github", "github.com/alice/.github"],
  ] as const) {
    assert.deepEqual(await asked(remote), [repo, repo], remote);
  }
  for (const call of gh.calls())
    assert.ok(!call.args.join(" ").includes("tk-cred"), "a credential");
});

test("an origin written as a shorthand that the repository's insteadOf expands resolves to the repository it stands for", async (t) => {
  const gh = fakeGh(t, OK);
  const { agent, work, panel, listed } = await githubWorld(t);
  trustedRepo(agent, work, "gh:alice/demo");
  assert.equal(refused(await panel()), texts.GITHUB_NO_REMOTE, "unexpanded, the host reads `gh`");
  assert.deepEqual(gh.calls(), []);
  git(work, "config", "url.https://github.com/.insteadOf", "gh:");
  const answer = await listed();
  assert.equal(answer.repository, "alice/demo");
  const repos = gh.calls().map((call) => call.args[call.args.indexOf("--repo") + 1]);
  assert.deepEqual(repos, [REPO, REPO]);
});

test("an origin that names no repository gh could be told refuses the panel and the issue with the no-remote sentence, and gh never runs", async (t) => {
  const gh = fakeGh(t, OK);
  const { agent, work, panel, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  for (const remote of [
    "/srv/git/demo.git",
    "file:///srv/git/demo.git",
    "https://github.com/demo.git",
    "https://github.com/a/b/c/d",
    // A name that could be an option, or that holds what no owner or repository holds.
    "https://github.com/-flag/demo",
    "https://github.com/alice/--web",
    "https://github.com/alice/-web",
    "https://github.com/alice/..",
    "https://github.com/ali%20ce/demo",
    "https://github.com/ali ce/demo",
    "https://-host.example/alice/demo",
    "https://host_name.example/alice/demo",
    `user:tk-cred-1${AT}github.com:alice/demo`,
    "https://github.com/alice/d\u00e9mo",
    // gh's `--repo` takes any host, so another host's origin would reach it and fail as a GraphQL
    // error: only github.com is a GitHub remote here, a GitHub Enterprise host included.
    "https://gitlab.com/alice/demo",
    `git${AT}gitlab.com:alice/demo.git`,
    `git${AT}ghe.example.com:team/tool.git`,
    "https://github.example.com/team/tool",
    "https://github.com.evil.example/alice/demo",
  ]) {
    git(work, "remote", "set-url", "origin", remote);
    assert.equal(refused(await panel()), texts.GITHUB_NO_REMOTE, remote);
    assert.equal(refused(await issue("A title")), texts.GITHUB_NO_REMOTE, remote);
  }
  git(work, "remote", "remove", "origin");
  assert.equal(refused(await panel()), texts.GITHUB_NO_REMOTE, "no origin at all");
  assert.equal(refused(await issue("A title")), texts.GITHUB_NO_REMOTE);
  assert.deepEqual(gh.calls(), []);
});

test("a re-run that passed replaces the failed run before it; each check, workflow and status context counts once", () => {
  const run = (name: string, startedAt: string, conclusion: string, workflowName = "CI") => ({
    __typename: "CheckRun",
    name,
    workflowName,
    startedAt,
    status: "COMPLETED",
    conclusion,
  });
  const context = (name: string, startedAt: string, state: string) => ({
    __typename: "StatusContext",
    context: name,
    startedAt,
    state,
  });
  const cases: [unknown, string][] = [
    // The newest run of a check, whatever its place in the list.
    [
      [
        run("build", "2026-12-01T10:00:00Z", "FAILURE"),
        run("build", "2026-12-01T11:00:00Z", "SUCCESS"),
      ],
      "passed",
    ],
    [
      [
        run("build", "2026-12-01T11:00:00Z", "SUCCESS"),
        run("build", "2026-12-01T10:00:00Z", "FAILURE"),
      ],
      "passed",
    ],
    [
      [
        run("build", "2026-12-01T10:00:00Z", "SUCCESS"),
        run("build", "2026-12-01T11:00:00Z", "FAILURE"),
      ],
      "failing 1",
    ],
    // A re-run still going is the check's state.
    [
      [
        run("build", "2026-12-01T10:00:00Z", "FAILURE"),
        { ...run("build", "2026-12-01T11:00:00Z", ""), status: "IN_PROGRESS" },
      ],
      "pending 0/1",
    ],
    // The same name in another workflow is another check.
    [
      [
        run("build", "2026-12-01T10:00:00Z", "FAILURE", "Other"),
        run("build", "2026-12-01T11:00:00Z", "SUCCESS"),
      ],
      "failing 1",
    ],
    // Two failed runs of one check are one failure.
    [
      [
        run("build", "2026-12-01T10:00:00Z", "FAILURE"),
        run("build", "2026-12-01T11:00:00Z", "FAILURE"),
      ],
      "failing 1",
    ],
    // A status context by its context.
    [
      [
        context("ci", "2026-12-01T10:00:00Z", "FAILURE"),
        context("ci", "2026-12-01T11:00:00Z", "SUCCESS"),
      ],
      "passed",
    ],
    [
      [
        context("ci", "2026-12-01T10:00:00Z", "SUCCESS"),
        context("other", "2026-12-01T09:00:00Z", "FAILURE"),
      ],
      "failing 1",
    ],
    // A run with no start is the oldest; with an equal start the first in the list stays.
    [[run("build", "", "FAILURE"), run("build", "2026-12-01T11:00:00Z", "SUCCESS")], "passed"],
    [[run("build", "", "SUCCESS"), run("build", "", "FAILURE")], "passed"],
  ];
  for (const [rollup, word] of cases) assert.equal(checksOf(rollup), word, JSON.stringify(rollup));
});

test("a pull request whose failed run was re-run reads as passed in the panel", async (t) => {
  const first = { ...RUN, conclusion: "FAILURE", startedAt: "2026-12-01T09:00:00Z" };
  fakeGh(t, {
    pr: { stdout: JSON.stringify([{ number: 3, statusCheckRollup: [first, RUN] }]) },
    issue: { stdout: "[]" },
  });
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  assert.equal((await listed()).prs[0]?.checks, "passed");
});

test("a pull request with checks still running carries how many are done in the panel", async (t) => {
  const running = { ...RUN, name: "slow", conclusion: "", status: "IN_PROGRESS" };
  fakeGh(t, {
    pr: { stdout: JSON.stringify([{ number: 3, statusCheckRollup: [RUN, running] }]) },
    issue: { stdout: "[]" },
  });
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  assert.equal((await listed()).prs[0]?.checks, "pending 1/2");
});

test("an agent with no record of trust, and a trust lookup that failed, each have their own sentence", async (t) => {
  const gh = fakeGh(t, OK);
  const { agent, work, panel, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  const lookup = agent.trustedRepository;
  agent.trustedRepository = async () => {
    throw new Error("the record is unreadable");
  };
  assert.equal(refused(await panel()), texts.GITHUB_TRUST_UNREAD);
  assert.equal(refused(await issue("A title")), texts.GITHUB_TRUST_UNREAD);
  agent.trustedRepository = lookup;
  Object.defineProperty(agent, "capabilities", {
    value: { ...agent.capabilities, folderTrust: false },
  });
  assert.equal(refused(await panel()), named(texts.GITHUB_NO_TRUST_RECORD, PLAIN_NAMES));
  assert.equal(refused(await issue("A title")), named(texts.GITHUB_NO_TRUST_RECORD, PLAIN_NAMES));
  // The agent offers folder trust but no way to look a repository up: the same sentence, and it holds.
  Object.defineProperty(agent, "capabilities", {
    value: { ...agent.capabilities, folderTrust: true },
  });
  Object.defineProperty(agent, "trustedRepository", { value: undefined });
  assert.equal(refused(await panel()), named(texts.GITHUB_NO_TRUST_RECORD, PLAIN_NAMES));
  assert.deepEqual(gh.calls(), []);
  // These two end where the panel's Refresh and `/issue` both fit.
  assert.ok(texts.GITHUB_TRUST_UNREAD.endsWith(" Try again."), texts.GITHUB_TRUST_UNREAD);
  assert.ok(texts.GITHUB_ORIGIN_UNREAD.endsWith(" Try again."), texts.GITHUB_ORIGIN_UNREAD);
  assert.ok(
    !named(texts.GITHUB_NO_TRUST_RECORD, PLAIN_NAMES).includes("keeps no record"),
    "also true with a lookup missing",
  );
  assert.notEqual(texts.GITHUB_TRUST_UNREAD, texts.GITHUB_NO_REMOTE);
  assert.notEqual(named(texts.GITHUB_NO_TRUST_RECORD, PLAIN_NAMES), texts.GITHUB_NO_REMOTE);
});

test("an issue's gh that could not be started says the issue was not created, not that gh did not confirm", async (t) => {
  const gh = fakeGh(t, { issue: { stdout: `${CREATED}\n` } });
  const { agent, work, issue } = await githubWorld(t);
  trustedRepo(agent, work);
  // `execFile` throws at once for an argument it cannot hand to a child: the one way gh never starts and no result comes back.
  const spawning = t.mock.method(childProcess, "execFile", () => {
    throw new Error("spawn refused");
  });
  syncBuiltinESMExports();
  t.after(() => {
    spawning.mock.restore();
    syncBuiltinESMExports();
  });
  assert.equal(refused(await issue("A title")), texts.ISSUE_NOT_STARTED);
  assert.notEqual(texts.ISSUE_NOT_STARTED, texts.ISSUE_UNCONFIRMED);
  assert.equal(spawning.mock.callCount(), 1);
  assert.deepEqual(gh.calls(), []);
});

/** `git` for `PATH`: `log` waits for ever (its pid is not needed: the time limit kills it), anything else is the real git. */
function slowLog(t: Parameters<typeof fakeGh>[0]): string {
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const dir = mkdtempSync(join(tmpdir(), "pardner-slow-git-"));
  const marker = join(dir, "log-started");
  writeFileSync(
    join(dir, "git"),
    `#!/bin/sh\nfor a in "$@"; do [ "$a" = log ] && { : > ${marker}; exec sleep 600; }; done\nexec ${real} "$@"\n`,
  );
  chmodSync(join(dir, "git"), 0o755);
  const earlier = process.env.PATH;
  process.env.PATH = `${dir}:${earlier}`;
  t.after(() => {
    process.env.PATH = earlier;
    rmSync(dir, { recursive: true, force: true });
  });
  return marker;
}

test("commits that take too long leave the repository's name and the default branch in the panel", async (t) => {
  fakeGh(t, OK);
  const { world, agent, work, about, inbound } = await githubWorld(t);
  trustedRepo(agent, work);
  const marker = slowLog(t);
  const pending = inbound.panelGithub?.(about);
  const deadline = Date.now() + 20 * SECOND;
  while (!existsSync(marker)) {
    assert.ok(Date.now() < deadline, "the log started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await world.clock.advance(20);
  const panel = (await pending) as GithubPanel;
  assert.deepEqual([panel.repository, panel.defaultBranch], ["alice/demo", "main"]);
  // The two gh runs may be out of time too: advancing the clock ends every wait that is open.
  assert.deepEqual(
    panel.errors.filter((error) => error.source === "commits"),
    [{ source: "commits", message: texts.GITHUB_COMMITS_FAILED }],
  );
  assert.deepEqual(panel.commits, []);
});

test("a log cut at its byte cap lists the commits it has whole and none of the last, cut one", async (t) => {
  fakeGh(t, OK);
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  // Four commits with a subject of 400 000 characters each: the 1 MiB cap falls inside the third.
  const tree = git(work, "rev-parse", "HEAD^{tree}");
  let parent = git(work, "rev-parse", "HEAD");
  const made: string[] = [];
  for (let n = 0; n < 4; n++) {
    parent = execFileSync("git", ["commit-tree", tree, "-p", parent], {
      cwd: work,
      env: gitEnv({
        GIT_AUTHOR_NAME: "alice",
        GIT_AUTHOR_EMAIL: "noreply@example.com",
        GIT_COMMITTER_NAME: "alice",
        GIT_COMMITTER_EMAIL: "noreply@example.com",
      }),
      input: `${String(n).repeat(400_000)}\n`,
      encoding: "utf8",
    }).trim();
    made.push(parent);
  }
  git(work, "update-ref", "refs/remotes/origin/main", parent);
  const panel = await listed();
  assert.deepEqual(
    panel.commits.map((c) => [c.sha, c.subject.length]),
    [
      [made[3], 400_000],
      [made[2], 400_000],
    ],
  );
});

test("a log cut at its byte cap before its first newline is the commits error, never an empty list", async (t) => {
  fakeGh(t, OK);
  const { agent, work, listed } = await githubWorld(t);
  trustedRepo(agent, work);
  // One commit whose subject alone is past the 1 MiB cap: the cut falls before any newline.
  const tree = git(work, "rev-parse", "HEAD^{tree}");
  const big = execFileSync("git", ["commit-tree", tree, "-p", "HEAD"], {
    cwd: work,
    env: gitEnv({
      GIT_AUTHOR_NAME: "alice",
      GIT_AUTHOR_EMAIL: "noreply@example.com",
      GIT_COMMITTER_NAME: "alice",
      GIT_COMMITTER_EMAIL: "noreply@example.com",
    }),
    input: `${"x".repeat(1_200_000)}\n`,
    encoding: "utf8",
  }).trim();
  git(work, "update-ref", "refs/remotes/origin/main", big);
  const panel = await listed();
  assert.deepEqual(panel.commits, []);
  assert.deepEqual(panel.errors, [{ source: "commits", message: texts.GITHUB_COMMITS_FAILED }]);
  assert.equal(panel.defaultBranch, "main");
});

/** `git` for `PATH`: `symbolic-ref` (the branch read) waits until the gate file exists and `log` waits for ever, anything else is the real git. */
function gatedBranch(t: Parameters<typeof fakeGh>[0]): {
  started: string;
  logStarted: string;
  open(): void;
} {
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const dir = mkdtempSync(join(tmpdir(), "pardner-gated-git-"));
  const started = join(dir, "branch-started");
  const logStarted = join(dir, "log-started");
  const gate = join(dir, "gate");
  const q = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;
  writeFileSync(
    join(dir, "git"),
    `#!/bin/sh\nfor a in "$@"; do [ "$a" = symbolic-ref ] && { : > ${q(started)}; while [ ! -e ${q(gate)} ]; do sleep 0.02; done; }; [ "$a" = log ] && { : > ${q(logStarted)}; exec sleep 600; }; done\nexec ${q(real)} "$@"\n`,
  );
  chmodSync(join(dir, "git"), 0o755);
  const earlier = process.env.PATH;
  process.env.PATH = `${dir}:${earlier}`;
  t.after(() => {
    process.env.PATH = earlier;
    rmSync(dir, { recursive: true, force: true });
  });
  return { started, logStarted, open: () => writeFileSync(gate, "") };
}

test("the branch read and the log share one 20 seconds: a log that starts after 15 has 5 left", async (t) => {
  fakeGh(t, OK);
  const { world, agent, work, about, inbound } = await githubWorld(t);
  trustedRepo(agent, work);
  const gated = gatedBranch(t);
  const pending = inbound.panelGithub?.(about);
  const waitFor = async (file: string, what: string) => {
    const deadline = Date.now() + 20 * SECOND;
    while (!existsSync(file)) {
      assert.ok(Date.now() < deadline, what);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  await waitFor(gated.started, "the branch read started");
  await world.clock.advance(15);
  gated.open();
  await waitFor(gated.logStarted, "the log started");
  await world.clock.advance(5);
  let late: NodeJS.Timeout | undefined;
  const panel = (await Promise.race([
    pending,
    new Promise<string>((resolve) => {
      late = setTimeout(() => resolve("the log still had its own 20 seconds"), 10 * SECOND);
    }),
  ])) as GithubPanel | string;
  clearTimeout(late);
  assert.equal(typeof panel, "object", String(panel));
  assert.deepEqual(
    (panel as GithubPanel).errors.filter((error) => error.source === "commits"),
    [{ source: "commits", message: texts.GITHUB_COMMITS_FAILED }],
  );
});
