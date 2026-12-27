/**
 * The GitHub panel of a folder that is in no repository: the repositories in its direct subfolders,
 * which one a request is about (`about.repository`) and what the answer says it is of. Real git
 * repositories in a temporary folder, gh a fake script on `PATH`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import type { Repository } from "../../../src/agent/seam.ts";
import type { GithubPanel } from "../../../src/chat/seam.ts";
import { repositoryKinds } from "../../../src/core/flows/host-panel.ts";
import { named } from "../../../src/core/texts.ts";
import { getLogger } from "../../../src/log.ts";
import { type Behavior } from "../../support/fake-gh.ts";
import { commitAt, git, gitInit } from "../../support/git-layouts.ts";
import * as texts from "../../support/github-host.ts";
import { hasGithubRemote } from "../../support/github-host.ts";
import { graphqlOf } from "../../support/issue-templates.ts";
import { stuck } from "../../support/stuck-fs.ts";
import { refused, START, subfolderWorld, trustedRepo } from "./github-world.ts";
import { PLAIN_NAMES, type WithFolderTrust } from "./messages-world.ts";

const LISTS: Record<string, Behavior> = { "*": { stdout: "[]" } };

/**
 * The agent's lookup as the real one answers it: the folder is resolved first, so a symlink leads to
 * the repository it names and a repository's root is a resolved path. `asked` is told each folder.
 */
function locatingReal(agent: WithFolderTrust, asked: string[] = []): string[] {
  agent.trustedRepository = async (folder): Promise<Repository | null> => {
    asked.push(folder);
    for (let root = realpathSync(folder); ; root = dirname(root)) {
      const entry = join(root, ".git");
      if (existsSync(entry)) {
        // `trustedRepo` records the path as it was given, which may go through `/var`.
        const trusted = [...agent.trusted].some(
          (one) => existsSync(one) && realpathSync(one) === root,
        );
        return trusted ? { root, key: root, gitDir: entry, insideGitDir: false } : null;
      }
      if (dirname(root) === root) return null;
    }
  };
  return asked;
}

async function world(t: TestContext) {
  const made = await subfolderWorld(t, LISTS);
  const { agent, work } = made;
  const asked = locatingReal(agent);
  /** A repository on disk whose `origin` names `alice/<slug>`, trusted unless told otherwise. */
  const repo = (path: string, slug: string | null, trusted = true): string =>
    made.repo(path, slug === null ? null : `https://github.com/alice/${slug}.git`, trusted);
  const sub = (name: string, slug: string | null = name, trusted = true) =>
    repo(join(work, name), slug, trusted);
  const has = () => hasGithubRemote({ agent }, work, getLogger("pardner.test.caller"));
  return { ...made, asked, repo, sub, has };
}

/** Puts a `git` in `dir` (already first on `PATH`) that records its arguments and runs the real one; answers what it recorded. */
function loggingGit(t: TestContext, dir: string): () => string {
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const log = join(dir, "git-runs");
  writeFileSync(log, "");
  writeFileSync(join(dir, "git"), `#!/bin/sh\necho "$@" >> '${log}'\nexec '${real}' "$@"\n`);
  chmodSync(join(dir, "git"), 0o755);
  t.after(() => writeFileSync(join(dir, "git"), `#!/bin/sh\nexec '${real}' "$@"\n`));
  return () => readFileSync(log, "utf8");
}

test("a folder with no repository in it or in its subfolders is refused as none, and has no GitHub remote", async (t) => {
  const { work, gh, panel, has } = await world(t);
  mkdirSync(join(work, "notes"));
  assert.equal(refused(await panel()), texts.NOT_A_REPOSITORY);
  assert.equal(refused(await panel("notes")), texts.NOT_A_REPOSITORY);
  assert.equal(await has(), false);
  assert.deepEqual(gh.calls(), []);
});

test("one trusted subfolder on GitHub is the panel's repository: its origin, its commits, gh in it, named in the answer", async (t) => {
  const { agent, work, gh, listed, has } = await world(t);
  const { first, second } = trustedRepo(agent, join(work, "demo"));
  agent.trusted.add(realpathSync(join(work, "demo")));
  const panel = await listed();
  assert.equal(panel.selected, "demo");
  assert.deepEqual(panel.repositories, ["demo"]);
  assert.deepEqual([panel.repository, panel.defaultBranch], ["alice/demo", "main"]);
  assert.deepEqual(
    panel.commits.map((commit) => commit.sha),
    [second, first],
  );
  const pulls = gh.calls().find((call) => call.args[0] === "pr");
  assert.ok(pulls?.args.includes("github.com/alice/demo"));
  for (const call of gh.calls()) assert.equal(call.cwd, realpathSync(join(work, "demo")));
  assert.equal(await has(), true);
});

test("several are listed in the folders' alphabetical order; a listed name is answered for, and no name or an unlisted one by the first", async (t) => {
  const { sub, listed } = await world(t);
  sub("Zeta", "zeta");
  sub("beta");
  sub("alpha");
  const all = ["alpha", "beta", "Zeta"];
  for (const [asked, selected, repository] of [
    [undefined, "alpha", "alice/alpha"],
    ["alpha", "alpha", "alice/alpha"],
    ["beta", "beta", "alice/beta"],
    ["Zeta", "Zeta", "alice/zeta"],
    ["gone", "alpha", "alice/alpha"],
    ["zeta", "alpha", "alice/alpha"],
    ["..", "alpha", "alice/alpha"],
  ] as const) {
    const panel = await listed(asked);
    assert.deepEqual(
      [panel.selected, panel.repositories, panel.repository],
      [selected, all, repository],
      String(asked),
    );
  }
});

test("a subfolder with no origin and one outside github.com are listed beside the one on GitHub, one not trusted is not and no git reads it", async (t) => {
  const { work, sub, repo, listed, gh, inbound, naming } = await world(t);
  sub("bare-of-origin", null);
  const lab = repo(join(work, "lab"), null);
  git(lab, "remote", "add", "origin", "https://gitlab.com/alice/lab.git");
  sub("private", "private", false);
  sub("shown");
  const runs = loggingGit(t, gh.dir);
  const panel = await listed();
  assert.ok(runs().includes("/shown/.git"), "the shim sees the runs");
  assert.ok(!runs().includes("/work/private/"), runs());
  assert.deepEqual(panel.repositories, ["bare-of-origin", "lab", "shown"]);
  assert.equal(panel.selected, "shown");
  for (const call of gh.calls())
    assert.ok(call.args.join(" ").includes("alice"), call.args.join(" "));
  assert.ok(!gh.calls().some((call) => call.args.join(" ").includes("private")));
  // Named outright by a card's request, it is refused with the trust sentence.
  const before = gh.calls().length;
  assert.equal(
    refused(await inbound.panelGithubItem?.(naming("private"), "issue", 1)),
    named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES),
  );
  assert.equal(gh.calls().length, before);
});

test("subfolders that are all untrusted give the trust sentence and no GitHub remote", async (t) => {
  const { sub, panel, has, gh } = await world(t);
  sub("private", "private", false);
  assert.equal(refused(await panel()), named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES));
  assert.equal(await has(), false);
  assert.deepEqual(gh.calls(), []);
});

test("a symlink to a trusted repository, a hidden folder and a repository two levels down are not listed", async (t) => {
  const { work, elsewhere, sub, repo, listed, asked } = await world(t);
  const away = repo(join(elsewhere, "away"), "away");
  symlinkSync(away, join(work, "linked"));
  sub(".hidden", "hidden");
  repo(join(work, "group", "deep"), "deep");
  sub("shown");
  assert.deepEqual((await listed()).repositories, ["shown"]);
  assert.deepEqual(asked, [join(work, "shown")], "no other folder was looked at");
});

test("a bound folder reached through a symlink lists its subfolders", async (t) => {
  const { world: rig, work, elsewhere, sub, listed, agent } = await world(t);
  sub("alpha");
  const link = join(elsewhere, "link");
  symlinkSync(work, link);
  rig.state.bind(rig.channel, link);
  assert.deepEqual((await listed()).repositories, ["alpha"]);
  assert.equal(await hasGithubRemote({ agent }, link, getLogger("pardner.test.caller")), true);
});

/** Swaps the subfolder for a symlink to another trusted repository as the trust lookup of it begins: after the walk, before the origin is read. */
function swappedUnder(
  agent: WithFolderTrust,
  entry: string,
  target: string,
): { swapped: () => boolean } {
  const lookup = agent.trustedRepository;
  let done = false;
  agent.trustedRepository = async (folder) => {
    if (!done && folder === entry) {
      done = true;
      renameSync(entry, `${target}-was`);
      symlinkSync(target, entry);
    }
    return lookup(folder);
  };
  return { swapped: () => done };
}

test("a subfolder swapped for a symlink to another trusted repository after the walk is not listed", async (t) => {
  const { agent, elsewhere, sub, repo, panel, gh } = await world(t);
  const alpha = sub("alpha");
  const away = repo(join(elsewhere, "away"), "away");
  const swap = swappedUnder(agent, alpha, away);
  assert.equal(refused(await panel()), texts.GITHUB_REPOSITORY_GONE);
  assert.ok(swap.swapped());
  assert.deepEqual(gh.calls(), []);
});

test("a subfolder swapped for a symlink to another trusted repository after the walk takes no new issue", async (t) => {
  const { agent, elsewhere, sub, repo, inbound, naming, gh } = await world(t);
  const alpha = sub("alpha");
  const away = repo(join(elsewhere, "away"), "away");
  const swap = swappedUnder(agent, alpha, away);
  assert.equal(
    refused(await inbound.panelIssue?.(naming("alpha"), { title: "T", body: "B" })),
    texts.GITHUB_REPOSITORY_GONE,
  );
  assert.ok(swap.swapped());
  assert.deepEqual(gh.calls(), []);
});

test("a subfolder that is a worktree of a trusted checkout elsewhere is listed", async (t) => {
  const { agent, work, elsewhere, listed } = await world(t);
  const main = join(elsewhere, "main");
  trustedRepo(agent, main);
  const tree = join(work, "tree");
  git(main, "worktree", "add", "-q", "-b", "side", tree);
  agent.trustedRepository = async (folder) =>
    realpathSync(folder) === realpathSync(tree)
      ? { root: realpathSync(tree), key: main, gitDir: join(tree, ".git"), insideGitDir: false }
      : null;
  assert.deepEqual((await listed()).repositories, ["tree"]);
});

test("two subfolders with the same origin are both listed, and a name with spaces, a dot and an accent is a name", async (t) => {
  const { sub, listed } = await world(t);
  sub("copy", "demo");
  sub("caffè e tè.old", "demo");
  const panel = await listed("copy");
  assert.deepEqual(panel.repositories, ["caffè e tè.old", "copy"]);
  assert.equal(panel.selected, "copy");
  assert.equal((await listed("caffè e tè.old")).selected, "caffè e tè.old");
});

test("the first 20 candidates by name are the only ones: the 21st is not listed and cannot be named", async (t) => {
  const { sub, listed, inbound, naming, gh } = await world(t);
  const names = Array.from({ length: 21 }, (_, at) => `r${String(at).padStart(2, "0")}`);
  for (const name of names) sub(name);
  assert.deepEqual((await listed()).repositories, names.slice(0, 20));
  const before = gh.calls().length;
  assert.equal(
    refused(await inbound.panelGithubItem?.(naming("r20"), "issue", 1)),
    texts.GITHUB_REPOSITORY_GONE,
  );
  assert.equal(gh.calls().length, before);
});

test("the list follows a repository cloned in or removed while the bot runs", async (t) => {
  const { work, elsewhere, sub, listed } = await world(t);
  sub("beta");
  assert.deepEqual((await listed()).repositories, ["beta"]);
  sub("alpha");
  const cloned = await listed();
  assert.deepEqual([cloned.repositories, cloned.selected], [["alpha", "beta"], "alpha"]);
  renameSync(join(work, "alpha"), join(elsewhere, "alpha"));
  assert.deepEqual((await listed("alpha")).selected, "beta");
});

test("at most four subfolders are asked for their origin at once", async (t) => {
  const { agent, sub, listed } = await world(t);
  const names = ["a", "b", "c", "d", "e", "f", "g"];
  for (const name of names) sub(name);
  const lookup = agent.trustedRepository;
  const held: (() => void)[] = [];
  let holding = true;
  agent.trustedRepository = async (folder) => {
    if (holding) await new Promise<void>((resolve) => held.push(resolve));
    return lookup(folder);
  };
  const pending = listed();
  const deadline = Date.now() + 10_000;
  while (held.length < 4) {
    assert.ok(Date.now() < deadline, "four lookups began");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // Time for a fifth to begin, if nothing held it back: the walk is over, so it would be immediate.
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(held.length, 4);
  holding = false;
  for (const release of held) release();
  assert.deepEqual((await pending).repositories, names);
});

for (const [what, prepare] of [
  [
    "a trusted repository on GitHub",
    (agent: WithFolderTrust, work: string) => void trustedRepo(agent, work),
  ],
  [
    "a trusted repository with no origin",
    (agent: WithFolderTrust, work: string) => {
      gitInit(work);
      agent.trusted.add(work);
    },
  ],
  [
    "a repository that is not trusted",
    (_agent: WithFolderTrust, work: string) => void gitInit(work),
  ],
  [
    "a folder inside a repository",
    (_agent: WithFolderTrust, work: string) => void gitInit(dirname(work)),
  ],
] as const) {
  test(`${what} is answered as before, and none of its subfolders is read`, async (t) => {
    const { agent, work, sub, panel, asked, has } = await world(t);
    prepare(agent, work);
    sub("nested");
    const answer = await panel();
    const trusted = what === "a trusted repository on GitHub";
    if (trusted || what === "a trusted repository with no origin") {
      assert.equal(refused(answer), null);
      assert.equal("selected" in answer || "repositories" in answer, false);
      assert.equal((answer as GithubPanel).repository, trusted ? "alice/demo" : null);
    } else {
      assert.notEqual(refused(answer), null);
    }
    assert.deepEqual(await panel("nested"), await panel(), "a pick kept from before does nothing");
    assert.equal(await has(), trusted);
    assert.ok(
      asked.every((folder) => !folder.includes("nested")),
      asked.join("\n"),
    );
  });
}

test("in a folder that is itself a repository the other four requests refuse a repository and are as before without one", async (t) => {
  const { agent, work, sub, inbound, naming, gh } = await world(t);
  const { second } = trustedRepo(agent, work);
  sub("nested");
  const gone = texts.GITHUB_REPOSITORY_GONE;
  const about = naming("nested");
  assert.equal(refused(await inbound.panelCommit?.(about, second)), gone);
  assert.equal(refused(await inbound.panelGithubItem?.(about, "issue", 7)), gone);
  assert.equal(refused(await inbound.panelIssueTemplates?.(about)), gone);
  assert.equal(refused(await inbound.panelIssue?.(about, { title: "T", body: "B" })), gone);
  assert.deepEqual(gh.calls(), []);
  assert.equal(refused(await inbound.panelCommit?.(naming(), second)), null);
  gh.behave({ "*": { stdout: "https://github.com/alice/demo/issues/9\n" } });
  assert.deepEqual(await inbound.panelIssue?.(naming(), { title: "T", body: "B" }), {
    number: 9,
    url: "https://github.com/alice/demo/issues/9",
  });
  assert.deepEqual(
    gh.calls().map((call) => call.cwd),
    [realpathSync(work)],
  );
});

/** Two repositories under the bound folder, `beta` with commits and second in the list, so that a request answered by the first entry shows. */
async function two(t: TestContext) {
  const made = await world(t);
  made.sub("alpha");
  const beta = join(made.work, "beta");
  trustedRepo(made.agent, beta, "https://github.com/alice/beta.git");
  made.agent.trusted.add(realpathSync(beta));
  return { ...made, beta: realpathSync(beta) };
}

test("a commit is read in the named subfolder, and refused with none named", async (t) => {
  const { inbound, naming, beta } = await two(t);
  const sha = commitAt(beta, "c.txt", START + 120);
  const detail = await inbound.panelCommit?.(naming("beta"), sha);
  assert.ok(detail);
  assert.equal(refused(detail), null);
  assert.equal(
    refused(await inbound.panelCommit?.(naming("alpha"), sha)),
    texts.COMMIT_NOT_FOUND,
    "the other repository does not hold it",
  );
  assert.equal(
    refused(await inbound.panelCommit?.(naming(), sha)),
    texts.GITHUB_NO_REPOSITORY_NAMED,
  );
});

test("an issue or a pull request is read in the named subfolder for its origin, and refused with none named", async (t) => {
  const { inbound, naming, beta, gh } = await two(t);
  await inbound.panelGithubItem?.(naming("beta"), "pull", 3);
  assert.deepEqual(
    gh.calls().map((call) => [call.args.slice(0, 5), call.cwd]),
    [[["pr", "view", "3", "--repo", "github.com/alice/beta"], beta]],
  );
  assert.equal(
    refused(await inbound.panelGithubItem?.(naming(), "pull", 3)),
    texts.GITHUB_NO_REPOSITORY_NAMED,
  );
  assert.equal(gh.calls().length, 1);
});

test("the issue templates are the named subfolder's, and refused with none named", async (t) => {
  const { inbound, naming, beta, gh } = await two(t);
  gh.behave({ "*": { stdout: graphqlOf(null) } });
  assert.equal(refused(await inbound.panelIssueTemplates?.(naming("beta"))), null);
  assert.deepEqual(
    gh.calls().map((call) => [call.args.includes("name=beta"), call.cwd]),
    [[true, beta]],
  );
  assert.equal(
    refused(await inbound.panelIssueTemplates?.(naming())),
    texts.GITHUB_NO_REPOSITORY_NAMED,
  );
  assert.equal(gh.calls().length, 1);
});

test("a new issue is made in the named subfolder's repository, and refused with none named", async (t) => {
  const { inbound, naming, beta, gh } = await two(t);
  gh.behave({ "*": { stdout: "https://github.com/alice/beta/issues/4\n" } });
  assert.deepEqual(await inbound.panelIssue?.(naming("beta"), { title: "T", body: "B" }), {
    number: 4,
    url: "https://github.com/alice/beta/issues/4",
  });
  assert.deepEqual(
    gh.calls().map((call) => [call.args.slice(0, 4), call.cwd]),
    [[["issue", "create", "--repo", "github.com/alice/beta"], beta]],
  );
  assert.equal(
    refused(await inbound.panelIssue?.(naming(), { title: "T", body: "B" })),
    texts.GITHUB_NO_REPOSITORY_NAMED,
  );
  assert.equal(gh.calls().length, 1);
});

test("a name the walk does not hold is refused by the four requests, whatever it spells, and no repository is asked", async (t) => {
  const { work, elsewhere, repo, inbound, naming, asked, gh } = await two(t);
  // Real trusted repositories the strings would reach if a path were built from them.
  repo(join(elsewhere, "away"), "away");
  repo(join(work, "beta", "inner"), "inner");
  const sha = "ab".repeat(20);
  const gone = texts.GITHUB_REPOSITORY_GONE;
  for (const name of [
    "gone",
    "..",
    ".",
    "../work/beta",
    "./beta",
    "beta/",
    "beta/inner",
    "Beta",
    join(work, "beta"),
    join(elsewhere, "away"),
    "beta\0",
  ]) {
    const about = naming(name);
    assert.equal(refused(await inbound.panelCommit?.(about, sha)), gone, name);
    assert.equal(refused(await inbound.panelGithubItem?.(about, "issue", 7)), gone, name);
    assert.equal(refused(await inbound.panelIssueTemplates?.(about)), gone, name);
    assert.equal(refused(await inbound.panelIssue?.(about, { title: "T", body: "B" })), gone, name);
  }
  assert.deepEqual(asked, []);
  assert.deepEqual(gh.calls(), []);
});

test("a request that names a subfolder asks that one alone, so a sibling that hangs costs nothing", async (t) => {
  const { agent, inbound, naming, beta, work } = await two(t);
  const lookup = agent.trustedRepository;
  const seen: string[] = [];
  agent.trustedRepository = async (folder) => {
    seen.push(folder);
    if (folder !== join(work, "beta")) throw new Error("a sibling was asked");
    return lookup(folder);
  };
  await inbound.panelGithubItem?.(naming("beta"), "pull", 3);
  assert.deepEqual(seen, [join(work, "beta")]);
  assert.ok(beta);
});

/** What `work` answers, or a failure that says `what` when it has not answered in 10 seconds. */
async function settled<T>(work: Promise<T>, what: string): Promise<T> {
  const done = new AbortController();
  const late = pause(10_000, undefined, { signal: done.signal }).then(() => assert.fail(what));
  try {
    return await Promise.race([work, late]);
  } finally {
    done.abort();
  }
}

/** Waits until `done`, or fails saying `what` after 10 seconds. */
async function until(done: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, what);
    await pause(10);
  }
}

/**
 * Holds the trust lookup of each subfolder of `work` that `held` names, until the test ends or
 * `release` is called, after which it answers as for a folder in no trusted repository. `seen` is
 * the name of every subfolder looked up.
 */
function holding(
  t: TestContext,
  agent: WithFolderTrust,
  work: string,
  held: (name: string) => boolean,
) {
  const lookup = agent.trustedRepository;
  const seen: string[] = [];
  const waiting: (() => void)[] = [];
  const release = () => {
    for (const wake of waiting.splice(0)) wake();
  };
  t.after(release);
  agent.trustedRepository = async (folder) => {
    if (folder === work) return lookup(folder);
    seen.push(basename(folder));
    if (!held(basename(folder))) return lookup(folder);
    await new Promise<void>((resolve) => waiting.push(resolve));
    return null;
  };
  return { seen, release };
}

test("the check ends once a GitHub repository and one of no host are found, while others never answer, and one still waiting for its turn is not asked", async (t) => {
  const { agent, work, sub } = await world(t);
  sub("a");
  sub("b", null);
  for (const name of ["c", "d", "e", "f", "g"]) sub(name);
  const { seen } = holding(t, agent, work, (name) => name > "b");
  const kinds = repositoryKinds(
    { agent, hosts: texts.HOSTS },
    work,
    getLogger("pardner.test.caller"),
  );
  assert.deepEqual(await settled(kinds, "it waited for the subfolders that never answer"), {
    hosted: true,
    unhosted: true,
  });
  // `e` and `f` get the turns `a` and `b` leave: time for `g` to be asked, if nothing held it back.
  for (let turn = 0; turn < 20; turn += 1) await pause(5);
  assert.deepEqual(seen.toSorted(), ["a", "b", "c", "d", "e"]);
});

test("a GitHub repository found before the other subfolders answer stays found when the check's 20 seconds pass", async (t) => {
  const { world: rig, agent, work, sub } = await world(t);
  for (const name of ["a", "b", "c", "d", "e"]) sub(name);
  const { seen } = holding(t, agent, work, (name) => name !== "a");
  let answer: boolean | undefined;
  const asked = hasGithubRemote(
    { agent, clock: rig.clock },
    work,
    getLogger("pardner.test.caller"),
  ).then((found) => {
    answer = found;
    return found;
  });
  // `e` gets its turn only once `a` has been read, four being asked at once.
  await until(() => seen.includes("e"), "a was never read");
  await rig.clock.advance(19);
  assert.equal(answer, undefined, "one of no host may still be there");
  await rig.clock.advance(1);
  assert.equal(await settled(asked, "it waited past the 20 seconds"), true);
});

test("the whole check of the subfolders has 20 seconds: with none answering by then the folder has no GitHub remote, and no further one is asked", async (t) => {
  const { world: rig, agent, work, sub } = await world(t);
  for (const name of ["a", "b", "c", "d", "e"]) sub(name);
  const { seen, release } = holding(t, agent, work, () => true);
  let answer: boolean | undefined;
  const asked = hasGithubRemote(
    { agent, clock: rig.clock },
    work,
    getLogger("pardner.test.caller"),
  ).then((found) => {
    answer = found;
    return found;
  });
  await until(() => seen.length === 4, "four subfolders were asked");
  await rig.clock.advance(19);
  assert.equal(answer, undefined, "not before the 20 seconds");
  await rig.clock.advance(1);
  assert.equal(await settled(asked, "it waited past the 20 seconds"), false);
  release();
  for (let turn = 0; turn < 20; turn += 1) await pause(5);
  assert.deepEqual(seen.toSorted(), ["a", "b", "c", "d"]);
});

test("a walk of the subfolders that blocks is cut at 20 seconds: every request is told to try again, and nothing runs", async (t) => {
  const { world: rig, sub, inbound, naming, gh } = await world(t);
  sub("alpha");
  sub("stuck");
  const looks = stuck(t, "lstat", (path) => path.endsWith("/stuck/.git"));
  const sha = "ab".repeat(20);
  const requests: [string, () => Promise<unknown> | undefined][] = [
    ["github", () => inbound.panelGithub?.(naming())],
    ["github, named", () => inbound.panelGithub?.(naming("alpha"))],
    ["commit", () => inbound.panelCommit?.(naming(), sha)],
    ["commit, named", () => inbound.panelCommit?.(naming("alpha"), sha)],
    ["item", () => inbound.panelGithubItem?.(naming("alpha"), "issue", 7)],
    ["templates", () => inbound.panelIssueTemplates?.(naming("alpha"))],
    ["issue", () => inbound.panelIssue?.(naming("alpha"), { title: "T", body: "B" })],
  ];
  for (const [what, ask] of requests) {
    const before = looks();
    const pending = Promise.resolve(ask());
    await until(() => looks() > before, `${what}: the walk began`);
    await rig.clock.advance(20);
    assert.equal(
      refused(await settled(pending, `${what}: it waited for the walk`)),
      texts.GITHUB_FOLDER_UNREAD,
      what,
    );
  }
  assert.match(texts.GITHUB_FOLDER_UNREAD, /Try again\.$/);
  assert.deepEqual(gh.calls(), []);
});

test("a walk of the subfolders that blocks leaves the folder with no GitHub remote after 20 seconds", async (t) => {
  const { world: rig, agent, work, sub } = await world(t);
  sub("alpha");
  sub("stuck");
  const looks = stuck(t, "lstat", (path) => path.endsWith("/stuck/.git"));
  const asked = hasGithubRemote(
    { agent, clock: rig.clock },
    work,
    getLogger("pardner.test.caller"),
  );
  await until(() => looks() > 0, "the walk began");
  await rig.clock.advance(20);
  assert.equal(await settled(asked, "it waited for the walk"), false);
});

type World = Awaited<ReturnType<typeof world>>;

/** That the five requests of the panel, none naming a subfolder, are refused with `sentence` and run no gh. */
async function allRefuse({ inbound, naming, gh }: World, sentence: string): Promise<void> {
  const about = naming();
  const answers = {
    github: await inbound.panelGithub?.(about),
    commit: await inbound.panelCommit?.(about, "ab".repeat(20)),
    item: await inbound.panelGithubItem?.(about, "issue", 7),
    templates: await inbound.panelIssueTemplates?.(about),
    issue: await inbound.panelIssue?.(about, { title: "T", body: "B" }),
  };
  assert.deepEqual(
    Object.fromEntries(Object.entries(answers).map(([what, answer]) => [what, refused(answer)])),
    Object.fromEntries(Object.keys(answers).map((what) => [what, sentence])),
  );
  assert.deepEqual(gh.calls(), []);
}

/** Makes the trust lookup of `folder` throw, as a record that cannot be read does. */
function unreadable(agent: WithFolderTrust, folder: string): void {
  const lookup = agent.trustedRepository;
  agent.trustedRepository = async (asked) => {
    if (asked === folder) throw Object.assign(new Error("record unreadable"), { code: "EIO" });
    return lookup(asked);
  };
}

test("the only candidate's trust cannot be read: the five requests say so, as they would for that folder", async (t) => {
  const made = await world(t);
  unreadable(made.agent, made.sub("demo"));
  await allRefuse(made, texts.GITHUB_TRUST_UNREAD);
});

test("the only candidate is not trusted: the five requests give the trust sentence", async (t) => {
  const made = await world(t);
  made.sub("private", "private", false);
  await allRefuse(made, named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES));
});

test("the only candidate's origin is not read in time: the lists say so", async (t) => {
  const { world: rig, sub, naming, inbound, gh } = await world(t);
  sub("slow");
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const marker = join(gh.dir, "get-url-started");
  writeFileSync(
    join(gh.dir, "git"),
    `#!/bin/sh\nfor a in "$@"; do [ "$a" = get-url ] && { : > '${marker}'; exec sleep 600; }; done\nexec '${real}' "$@"\n`,
  );
  chmodSync(join(gh.dir, "git"), 0o755);
  t.after(() => writeFileSync(join(gh.dir, "git"), `#!/bin/sh\nexec '${real}' "$@"\n`));
  const pending = Promise.resolve(inbound.panelGithub?.(naming()));
  await until(() => existsSync(marker), "git began to read the origin");
  await rig.clock.advance(20);
  assert.equal(refused(await settled(pending, "it waited for git")), texts.GITHUB_ORIGIN_UNREAD);
  assert.deepEqual(gh.calls(), []);
});

test("of several candidates that do not count, the first by name that is more than a missing GitHub remote gives the sentence", async (t) => {
  const made = await world(t);
  // A repository with no work tree git can list: it reads as none.
  const a = made.sub("a");
  const lookup = made.agent.trustedRepository;
  made.agent.trustedRepository = async (folder) => {
    const found = await lookup(folder);
    return folder === a && found !== null ? { ...found, insideGitDir: true } : found;
  };
  const b = made.sub("b");
  made.sub("c", "c", false);
  unreadable(made.agent, b);
  await allRefuse(made, texts.GITHUB_TRUST_UNREAD);
});

test("candidates that all have no GitHub remote give that sentence in the requests a code host answers", async (t) => {
  const made = await world(t);
  made.sub("bare-of-origin", null);
  git(made.repo(join(made.work, "lab"), null), "remote", "add", "origin", "https://gitlab.com/a/b");
  const { inbound, naming, gh } = made;
  const about = naming();
  assert.deepEqual(
    [
      refused(await inbound.panelGithubItem?.(about, "issue", 7)),
      refused(await inbound.panelIssueTemplates?.(about)),
      refused(await inbound.panelIssue?.(about, { title: "T", body: "B" })),
    ],
    Array(3).fill(texts.GITHUB_NO_REMOTE),
  );
  assert.deepEqual(gh.calls(), []);
});

test("with one candidate that counts after one that does not, a request naming none is told to name one, without waiting for a sibling that hangs", async (t) => {
  const { agent, work, sub, inbound, naming, gh } = await world(t);
  sub("a");
  sub("b");
  holding(t, agent, work, (name) => name === "a");
  const answer = await settled(
    Promise.resolve(inbound.panelGithubItem?.(naming(), "issue", 7)),
    "it waited for the sibling that hangs",
  );
  assert.equal(refused(answer), texts.GITHUB_NO_REPOSITORY_NAMED);
  assert.deepEqual(gh.calls(), []);
});
