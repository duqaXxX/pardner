/**
 * The channel view of a repository no code host serves (code host design of 2026-12-24, 4.3 and
 * 4.4): one whose `origin` no module knows, or with none. Its commits are git's, its lists are
 * empty, and a reply names the code host, or says there is none (`host`). Real git, and a fake
 * `gh` that no such repository ever runs.
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { GithubPanel, PanelAbout } from "../../../src/chat/seam.ts";
import { named } from "../../../src/core/texts.ts";
import { fakeGh } from "../../support/fake-gh.ts";
import { commitAt, git, gitInit } from "../../support/git-layouts.ts";
import * as texts from "../../support/github-host.ts";
import { PLAIN_NAMES } from "../../support/names.ts";
import { PLAIN_REMOTE, PlainHost } from "../../support/plain-host.ts";
import {
  githubWorld,
  locatingUp,
  refused,
  START,
  subfolderWorld,
  trustedRepo,
} from "./github-world.ts";
import { MessagesWorld, WithFolderTrust } from "./messages-world.ts";

const ELSEWHERE = "https://gitlab.com/group/sub/project.git";

/** A world whose folder is a trusted repository with two commits, its `origin` being `origin`. */
async function world(t: TestContext, origin: string | null = ELSEWHERE) {
  const gh = fakeGh(t, { "*": { stdout: "[]" } });
  const made = await githubWorld(t);
  const commits = trustedRepo(made.agent, made.work, origin ?? ELSEWHERE);
  if (origin === null) git(made.work, "remote", "remove", "origin");
  return { ...made, gh, commits };
}

const commitsOf = (answer: GithubPanel) => answer.commits.map(({ sha }) => sha);

test("a repository of a host no module knows: its commits, empty lists and a host of null", async (t) => {
  const { gh, listed, commits, world: rig } = await world(t);
  const answer = await listed();
  const { commits: rows, readAt, ...rest } = answer;
  assert.deepEqual(rest, {
    repository: "gitlab.com/group/sub/project",
    defaultBranch: "main",
    prs: [],
    issues: [],
    errors: [],
    host: null,
  });
  assert.equal(readAt, Math.floor(rig.deps.now() * 1000));
  assert.deepEqual(
    rows.map(({ sha }) => sha),
    [commits.second, commits.first],
  );
  assert.deepEqual(gh.calls(), []);
});

// What the released app 0.23.0 takes for an `owner/name` of github.com and links there (`repositoryPage`), whatever `host` says.
const LINKED_AS_GITHUB = /^[A-Za-z0-9][A-Za-z0-9_-]*\/[A-Za-z0-9._][A-Za-z0-9._-]*$/;

test("a repository of no host is named by its origin's host and whole path, in a form no released app links to github.com", async (t) => {
  const { work, listed } = await world(t);
  for (const [origin, name] of [
    ["git@example.com:Gr\u00fcp/sub/My Project.git", "example.com/Gr\u00fcp/sub/My Project"],
    ["git@git.example.com:demo.git", "git.example.com/demo"],
    ["https://localhost/alice/demo.git", "localhost/alice/demo"],
    ["myalias:alice/demo", "myalias/alice/demo"],
    // A host with no dot and a path of one part would read as `owner/name`: written as git writes it.
    ["myalias:demo.git", "myalias:demo"],
    ["ssh://git@my_alias:2222/demo", "my_alias:demo"],
    ["https://github.com/group/sub/demo.git", "github.com/group/sub/demo"],
  ] as const) {
    git(work, "remote", "set-url", "origin", origin);
    const { repository, host } = await listed();
    assert.deepEqual([repository, host], [name, null], origin);
    assert.doesNotMatch(name, LINKED_AS_GITHUB, origin);
  }
});

test("a repository with no origin, or one that names no host, has its commits and no name", async (t) => {
  for (const origin of [null, "/srv/git/demo.git", "file:///srv/git/demo.git"]) {
    const { gh, listed, commits } = await world(t, origin);
    const answer = await listed();
    assert.deepEqual(
      [answer.repository, answer.defaultBranch, answer.host, answer.errors],
      [null, "main", null, []],
      String(origin),
    );
    assert.deepEqual(commitsOf(answer), [commits.second, commits.first], String(origin));
    assert.deepEqual(gh.calls(), []);
  }
});

test("a repository with no commit, or with no main or master branch, says why it lists none", async (t) => {
  const gh = fakeGh(t);
  const { agent, work, listed } = await githubWorld(t);
  gitInit(work);
  agent.trusted.add(work);
  const none = [{ source: "commits", message: texts.GITHUB_NO_BRANCH }];
  assert.deepEqual((await listed()).errors, none, "no commit");
  commitAt(work, "a.txt", START);
  git(work, "branch", "-m", "trunk");
  assert.deepEqual((await listed()).errors, none, "a branch of another name");
  assert.deepEqual(gh.calls(), []);
});

test("an origin that is there and cannot be read is refused, never taken for no host", async (t) => {
  const { gh, work, panel } = await world(t, null);
  // git refuses to read a URL written with no value, while the key is still in the config.
  appendFileSync(join(work, ".git", "config"), '[remote "origin"]\n\turl\n');
  assert.equal(refused(await panel()), texts.GITHUB_ORIGIN_UNREAD);
  assert.deepEqual(gh.calls(), []);
});

test("an untrusted repository of no host is refused as any other", async (t) => {
  const { agent, work, panel } = await world(t);
  agent.trusted.delete(work);
  assert.equal(refused(await panel()), named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES));
});

test("a commit of a repository no code host serves is read with git alone", async (t) => {
  const { gh, inbound, about, commits } = await world(t, null);
  const commit = await inbound.panelCommit?.(about, commits.second);
  assert.ok(commit && !("refusal" in commit), String(refused(commit)));
  assert.equal(commit.sha, commits.second);
  assert.deepEqual(gh.calls(), []);
});

test("an item, the templates and a new issue are refused where no code host serves", async (t) => {
  for (const origin of [ELSEWHERE, null]) {
    const { gh, inbound, about, issue } = await world(t, origin);
    assert.equal(
      refused(await inbound.panelGithubItem?.(about, "issue", 7)),
      texts.GITHUB_NO_REMOTE,
    );
    assert.equal(
      refused(await inbound.panelGithubItem?.(about, "pull", 7)),
      texts.GITHUB_NO_REMOTE,
    );
    assert.equal(refused(await inbound.panelIssueTemplates?.(about)), texts.GITHUB_NO_REMOTE);
    assert.equal(refused(await issue("A title")), texts.GITHUB_NO_REMOTE);
    assert.deepEqual(gh.calls(), []);
  }
});

test("a reply of a repository a module serves names its code host and whether it has issues", async (t) => {
  const { work, listed } = await world(t);
  git(work, "remote", "set-url", "origin", "https://github.com/alice/demo.git");
  assert.deepEqual((await listed()).host, {
    name: "GitHub",
    change: "pull request",
    sign: "#",
    issues: true,
  });
});

test("the host of a reply has the module's own words, and no issues only where the repository says so", async (t) => {
  const agent = new WithFolderTrust();
  locatingUp(agent);
  const host = new PlainHost();
  const rig = await MessagesWorld.make(t, {
    agent,
    hosts: [host],
    files: true,
    fileLimit: 10_000_000,
  });
  const work = join(rig.folder, "work");
  mkdirSync(work);
  rig.state.bind(rig.channel, work);
  trustedRepo(agent, work, PLAIN_REMOTE);
  const about: PanelAbout = { channel: rig.channel };
  const inbound = rig.inboundWith(rig.clock);
  const said = async () => {
    const answer = await inbound.panelGithub?.(about);
    assert.ok(answer && !("refusal" in answer));
    return answer.host;
  };
  const plain = { name: "Plain", change: "change request", sign: "!" };
  assert.deepEqual(await said(), { ...plain, issues: false });
  host.offers = { ok: { issues: true } };
  assert.deepEqual(await said(), { ...plain, issues: true });
  // What it offers could not be read: the app keeps the Issues tab, where the error stands.
  host.offers = { failed: "refused", sentence: "plain-cli said no" };
  assert.deepEqual(await said(), { ...plain, issues: true });
});

/** A channel whose folder holds repositories in subfolders, each with a commit and the `origin` given. */
async function subfolders(t: TestContext, origins: Readonly<Record<string, string | null>>) {
  const made = await subfolderWorld(t);
  const heads: Record<string, string> = {};
  for (const [name, origin] of Object.entries(origins)) {
    heads[name] = commitAt(made.repo(join(made.work, name), origin), "a.txt", START);
  }
  return { ...made, heads };
}

const GITHUB = "https://github.com/alice/demo.git";

test("in subfolders a repository of no host is one the view can choose; the first with a host is shown", async (t) => {
  const { gh, heads, listed, inbound, naming } = await subfolders(t, {
    aside: null,
    demo: GITHUB,
    lab: ELSEWHERE,
  });
  const first = await listed();
  assert.deepEqual(
    [first.selected, first.repositories, first.host?.name],
    ["demo", ["aside", "demo", "lab"], "GitHub"],
  );
  assert.ok(gh.calls().length > 0);
  const calls = gh.calls().length;
  const lab = await listed("lab");
  assert.deepEqual(
    [lab.selected, lab.repositories, lab.repository, lab.host, commitsOf(lab)],
    ["lab", ["aside", "demo", "lab"], "gitlab.com/group/sub/project", null, [heads.lab]],
  );
  const aside = await listed("aside");
  assert.deepEqual([aside.selected, aside.repository, aside.host], ["aside", null, null]);
  const commit = await inbound.panelCommit?.(naming("aside"), heads.aside ?? "");
  assert.ok(commit && !("refusal" in commit), String(refused(commit)));
  assert.equal(
    refused(await inbound.panelGithubItem?.(naming("lab"), "issue", 7)),
    texts.GITHUB_NO_REMOTE,
  );
  assert.equal(gh.calls().length, calls, "gh ran for a repository of no host");
});

test("a folder that is no repository says so to every request, and never names a code host", async (t) => {
  const { inbound, about, panel, issue } = await githubWorld(t);
  assert.deepEqual(
    [
      refused(await panel()),
      refused(await inbound.panelCommit?.(about, "a".repeat(40))),
      refused(await inbound.panelGithubItem?.(about, "issue", 7)),
      refused(await inbound.panelIssueTemplates?.(about)),
      refused(await issue("A title")),
    ],
    Array(5).fill(texts.NOT_A_REPOSITORY),
  );
});

test("in subfolders a `.git` that is no repository says nothing beside a repository with no host", async (t) => {
  const { agent, inbound, naming, panel } = await subfolders(t, { broken: null, lab: ELSEWHERE });
  const lookup = agent.trustedRepository;
  let none = ["broken"];
  agent.trustedRepository = async (folder) =>
    none.some((name) => folder.endsWith(`/${name}`)) ? null : lookup(folder);
  assert.equal(refused(await inbound.panelIssueTemplates?.(naming())), texts.GITHUB_NO_REMOTE);
  none = ["broken", "lab"];
  assert.equal(refused(await panel()), texts.NOT_A_REPOSITORY);
});

test("in subfolders none of which has a host, the first by name is shown", async (t) => {
  const { gh, listed, inbound, naming, heads } = await subfolders(t, {
    lab: ELSEWHERE,
    aside: null,
  });
  const answer = await listed();
  assert.deepEqual(
    [answer.selected, answer.repositories, answer.host],
    ["aside", ["aside", "lab"], null],
  );
  // A request that names none where repositories count is told to name one.
  assert.equal(
    refused(await inbound.panelCommit?.(naming(), heads.lab ?? "")),
    texts.GITHUB_NO_REPOSITORY_NAMED,
  );
  assert.deepEqual(gh.calls(), []);
});
