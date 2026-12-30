/**
 * The panel's flows over a code host that is not GitHub (`test/support/plain-host.ts`): the core
 * takes every word and every answer from the contract, and a repository is served by the first
 * host that recognises its `origin`.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { GithubPanel, PanelAbout } from "../../../src/chat/seam.ts";
import { githubHost } from "../../../src/code-host/github/module.ts";
import type { CodeHost } from "../../../src/code-host/seam.ts";
import { repositoryKinds } from "../../../src/core/flows/host-panel.ts";
import * as texts from "../../../src/core/texts.ts";
import { getLogger } from "../../../src/log.ts";
import { PLAIN_PATH, PLAIN_REMOTE, PLAIN_ROW, PlainHost } from "../../support/plain-host.ts";
import { locatingUp, refused, trustedRepo } from "./github-world.ts";
import { MessagesWorld, WithFolderTrust } from "./messages-world.ts";

const log = getLogger("pardner.test.plain-host");

async function plainWorld(t: TestContext, remote = PLAIN_REMOTE, others: CodeHost[] = []) {
  const agent = new WithFolderTrust();
  locatingUp(agent);
  const host = new PlainHost();
  const hosts = [...others, host];
  const world = await MessagesWorld.make(t, { agent, hosts, files: true, fileLimit: 10_000_000 });
  const work = join(world.folder, "work");
  mkdirSync(work);
  world.state.bind(world.channel, work);
  const commits = trustedRepo(agent, work, remote);
  const about: PanelAbout = { channel: world.channel };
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
  const issue = () => inbound.panelIssue?.(about, { title: "Broken", body: "It is.", by: "alice" });
  return { world, agent, host, hosts, work, about, inbound, commits, panel, listed, issue };
}

test("the lists of a host with no issues and no reviews: its change requests and git's commits", async (t) => {
  const { host, work, listed, commits } = await plainWorld(t);
  // A repository with no issues is asked nothing of them, and what a host says of them is not shown.
  host.answers = {
    changes: { ok: [PLAIN_ROW] },
    issues: { failed: "refused", sentence: "no issues here" },
    closed: { failed: "refused", sentence: "no issues here" },
  };
  const answer = await listed();
  assert.equal(answer.repository, PLAIN_PATH);
  assert.equal(answer.defaultBranch, "main");
  assert.deepEqual(answer.prs, [{ ...PLAIN_ROW, reviewDecision: "", checks: "failing 1" }]);
  assert.deepEqual(answer.issues, []);
  assert.equal("openIssues" in answer, false);
  assert.equal("closedIssues" in answer, false);
  assert.deepEqual(answer.errors, []);
  assert.deepEqual(
    answer.commits.map(({ sha }) => sha),
    [commits.second, commits.first],
  );
  assert.deepEqual(
    host.asked.map(({ method, of, run }) => ({ method, of, folder: run.folder, s: run.seconds })),
    [{ method: "lists", of: { host: "plain.example", path: PLAIN_PATH }, folder: work, s: 20 }],
  );
});

test("the lists' numbers go to the register's reads, a list that is not there as none", async (t) => {
  const { world, host, listed } = await plainWorld(t);
  const told: unknown[] = [];
  world.sessions.recorder.listed = (place, held) => {
    told.push([place.path, held]);
  };
  host.answers = { ...host.answers, changes: { ok: [PLAIN_ROW] } };
  await listed();
  host.offers = { ok: { issues: true } };
  host.answers = {
    changes: { failed: "refused", sentence: "plain-cli said no" },
    issues: { ok: { rows: [] } },
    closed: { ok: [] },
  };
  await listed();
  assert.deepEqual(told, [
    [PLAIN_PATH, { changes: [PLAIN_ROW.number], issues: null }],
    [PLAIN_PATH, { changes: null, issues: [] }],
  ]);
});

test("a list that failed is its own error, and a host that cannot serve the repository is the panel's refusal", async (t) => {
  const { host, listed, panel } = await plainWorld(t);
  host.answers = { ...host.answers, changes: { failed: "refused", sentence: "plain-cli said no" } };
  const answer = await listed();
  assert.deepEqual(answer.prs, []);
  assert.deepEqual(answer.errors, [{ source: "prs", message: "plain-cli said no" }]);

  for (const failed of ["missing", "signed-out"] as const) {
    host.answers = { ...host.answers, changes: { failed, sentence: `plain-cli is ${failed}` } };
    assert.equal(refused(await panel()), `plain-cli is ${failed}`);
  }
});

test("a host that cannot say what a repository offers: the change requests, the commits, and why as the issues' error", async (t) => {
  const { host, listed, panel, commits } = await plainWorld(t);
  for (const failed of ["timed-out", "too-large", "refused"] as const) {
    host.offers = { failed, sentence: `plain-cli: ${failed}` };
    const answer = await listed();
    assert.deepEqual(
      answer.prs.map(({ number }) => number),
      [PLAIN_ROW.number],
    );
    assert.deepEqual(
      answer.commits.map(({ sha }) => sha),
      [commits.second, commits.first],
    );
    assert.deepEqual(answer.issues, []);
    assert.equal("closedIssues" in answer, false);
    assert.deepEqual(answer.errors, [
      { source: "issues", message: `plain-cli: ${failed}` },
      { source: "closed", message: `plain-cli: ${failed}` },
    ]);
  }
  // A cause that stops every request is the panel's refusal, whichever request met it.
  for (const failed of ["missing", "signed-out"] as const) {
    host.offers = { failed, sentence: `plain-cli is ${failed}` };
    assert.equal(refused(await panel()), `plain-cli is ${failed}`);
  }
});

test("a new issue's title is as long as the host takes", async (t) => {
  const { host, inbound, about } = await plainWorld(t);
  host.offers = { ok: { issues: true } };
  const made = (title: string) => inbound.panelIssue?.(about, { title, body: "" });
  const sentence = texts.fill(texts.ISSUE_BAD_TITLE, { limit: host.titleLimit });
  assert.equal(refused(await made("a".repeat(host.titleLimit + 1))), sentence);
  assert.equal(refused(await made(" ")), sentence);
  assert.deepEqual(host.asked, []);
  assert.equal(refused(await made("a".repeat(host.titleLimit))), null);
  assert.equal(host.asked.length, 1);
});

test("a change request's card says it as the chat seam does, its checks counted into words", async (t) => {
  const { host, inbound, about } = await plainWorld(t);
  const card = await inbound.panelGithubItem?.(about, "pull", 5);
  assert.ok(card && !("refusal" in card));
  assert.equal(card.item, "pull");
  assert.equal("kind" in card, false);
  if (card.item === "pull") {
    assert.equal(card.reviewDecision, "");
    assert.equal(card.checks, "pending 1/2");
  }
  assert.deepEqual(host.asked[0]?.of, {
    place: { host: "plain.example", path: PLAIN_PATH },
    kind: "change",
    number: 5,
  });
  assert.equal(
    refused(await inbound.panelGithubItem?.(about, "pull", 0)),
    "That is not an issue or a change request.",
  );
});

test("a repository with no issues refuses an issue's card, the templates and a new issue, and asks the host for none", async (t) => {
  const { host, inbound, about, issue } = await plainWorld(t);
  assert.equal(refused(await inbound.panelGithubItem?.(about, "issue", 3)), texts.PANEL_NO_ISSUES);
  assert.equal(refused(await inbound.panelIssueTemplates?.(about)), texts.PANEL_NO_ISSUES);
  assert.equal(refused(await issue()), texts.PANEL_NO_ISSUES);
  assert.deepEqual(host.asked, []);

  // What the host could not say of the repository is said, and nothing is made.
  host.offers = { failed: "signed-out", sentence: "plain-cli is signed out" };
  assert.equal(refused(await issue()), "plain-cli is signed out");
  assert.deepEqual(host.asked, []);
});

test("with issues on, a new issue's draft and each of its outcomes go through the contract", async (t) => {
  const { host, inbound, about, issue } = await plainWorld(t);
  host.offers = { ok: { issues: true } };
  assert.deepEqual(await issue(), {
    number: 9,
    url: "https://plain.example/group/sub/project/-/issues/9",
  });
  assert.deepEqual(host.asked[0]?.draft, {
    title: "Broken",
    body: "It is.",
    footer: "Opened from Pardner by alice",
  });
  host.creation = { unconfirmed: true };
  assert.equal(refused(await issue()), host.words.unconfirmed);
  host.creation = { failed: "refused", sentence: "plain-cli refused it" };
  assert.equal(refused(await issue()), "plain-cli refused it");

  assert.deepEqual(await inbound.panelIssueTemplates?.(about), {
    blank: { allowed: true, maintainersOnly: false },
    contacts: [],
    templates: [],
    repository: PLAIN_PATH,
  });
  host.templates = { failed: "too-large", sentence: "too much" };
  assert.equal(refused(await inbound.panelIssueTemplates?.(about)), "too much");
});

test("a commit of a plain host's repository is read with git alone", async (t) => {
  const { host, inbound, about, commits } = await plainWorld(t);
  const commit = await inbound.panelCommit?.(about, commits.second);
  assert.ok(commit && !("refusal" in commit));
  assert.equal(commit.sha, commits.second);
  assert.deepEqual(host.asked, []);
});

test("the panel's own sentences name the host and its program", async (t) => {
  const { world, agent, hosts, work, panel, listed, issue } = await plainWorld(
    t,
    "https://elsewhere.example/a/b.git",
  );
  assert.equal((await listed()).host, null);
  assert.equal(refused(await issue()), "This folder has no Plain remote.");
  assert.deepEqual(await repositoryKinds({ agent, hosts }, work, log), {
    hosted: false,
    unhosted: true,
  });
  agent.trusted.delete(work);
  assert.match(refused(await panel()) ?? "", /so pardner runs no git or plain-cli in it/);
  assert.equal(world.deps.hosts, hosts);
});

test("each repository is served by the first host that recognises its origin, and none by no host", async (t) => {
  const both = [githubHost()];
  const served = await plainWorld(t, PLAIN_REMOTE, both);
  assert.equal((await repositoryKinds(served, served.work, log)).hosted, true);
  assert.equal((await served.listed()).repository, PLAIN_PATH);

  const unknown = await plainWorld(t, "https://elsewhere.example/a/b.git", both);
  assert.equal((await unknown.listed()).host, null);
  assert.equal(refused(await unknown.issue()), "This folder has no GitHub or Plain remote.");

  // The first of the list that answers: a later host of the same URL is never asked.
  const first = new PlainHost();
  const twice = await plainWorld(t, PLAIN_REMOTE, [first]);
  await twice.listed();
  assert.deepEqual([first.asked.length, twice.host.asked.length], [1, 0]);
});
