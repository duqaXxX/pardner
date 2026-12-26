/**
 * Every step before a host's program has a limit (issue 521): the trust lookup, the read of
 * `origin` and the root check of a subfolder share one for each repository, so that one that never
 * answers gives a refusal and leaves the other subfolders.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import type { Repository } from "../../../src/agent/seam.ts";
import type { PanelAbout } from "../../../src/chat/seam.ts";
import { getLogger } from "../../../src/log.ts";
import { fakeGh } from "../../support/fake-gh.ts";
import { git, gitInit } from "../../support/git-layouts.ts";
import * as texts from "../../support/github-host.ts";
import { hasGithubRemote } from "../../support/github-host.ts";
import { stuck } from "../../support/stuck-fs.ts";
import { githubWorld, refused, trustedRepo } from "./github-world.ts";
import type { WithFolderTrust } from "./messages-world.ts";

const never = <T>(): Promise<T> => new Promise<T>(() => {});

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

/** A lookup that resolves the folder first, as the real one does, and answers from `agent.trusted`. */
function locatingReal(agent: WithFolderTrust): void {
  agent.trustedRepository = async (folder): Promise<Repository | null> => {
    for (let root = realpathSync(folder); ; root = dirname(root)) {
      const entry = join(root, ".git");
      if (existsSync(entry)) {
        const trusted = [...agent.trusted].some(
          (one) => existsSync(one) && realpathSync(one) === root,
        );
        return trusted ? { root, key: root, gitDir: entry, insideGitDir: false } : null;
      }
      if (dirname(root) === root) return null;
    }
  };
}

/** A folder in no repository whose subfolders `names` are trusted GitHub repositories. */
async function subfolders(t: TestContext, ...names: string[]) {
  const gh = fakeGh(t, { "*": { stdout: "[]" } });
  const made = await githubWorld(t);
  const { agent, work, about } = made;
  locatingReal(agent);
  for (const name of names) {
    const path = join(work, name);
    gitInit(path);
    git(path, "remote", "add", "origin", `https://github.com/alice/${name}.git`);
    agent.trusted.add(realpathSync(path));
  }
  const naming = (repository: string): PanelAbout => ({ ...about, repository });
  return { ...made, gh, naming };
}

/** The five requests of the panel about `about`. */
const requests = (
  inbound: Awaited<ReturnType<typeof githubWorld>>["inbound"],
  about: PanelAbout,
): readonly (readonly [string, () => Promise<unknown> | undefined])[] => [
  ["github", () => inbound.panelGithub?.(about)],
  ["commit", () => inbound.panelCommit?.(about, "ab".repeat(20))],
  ["item", () => inbound.panelGithubItem?.(about, "issue", 7)],
  ["templates", () => inbound.panelIssueTemplates?.(about)],
  ["issue", () => inbound.panelIssue?.(about, { title: "T", body: "B" })],
];

test("a trust lookup that never answers refuses each request of the panel after 20 seconds", async (t) => {
  const gh = fakeGh(t, { "*": { stdout: "[]" } });
  const { world, agent, work, about, inbound } = await githubWorld(t);
  trustedRepo(agent, work);
  let lookups = 0;
  agent.trustedRepository = () => {
    lookups += 1;
    return never();
  };
  for (const [what, ask] of requests(inbound, about)) {
    const before = lookups;
    const pending = Promise.resolve(ask());
    await until(() => lookups > before, `${what}: the lookup began`);
    await world.clock.advance(20);
    assert.equal(
      refused(await settled(pending, `${what}: it waited for the lookup`)),
      texts.GITHUB_TRUST_UNREAD,
      what,
    );
  }
  assert.deepEqual(gh.calls(), []);
});

test("a trust lookup that never answers leaves the folder with no GitHub remote after 20 seconds", async (t) => {
  const { world, agent, work } = await githubWorld(t);
  trustedRepo(agent, work);
  let asked = false;
  agent.trustedRepository = () => {
    asked = true;
    return never();
  };
  const has = hasGithubRemote(
    { agent, clock: world.clock },
    work,
    getLogger("pardner.test.caller"),
  );
  await until(() => asked, "the lookup began");
  await world.clock.advance(20);
  assert.equal(await settled(has, "it waited for the lookup"), false);
});

test("the trust lookup and the read of origin share the 20 seconds of one repository", async (t) => {
  const gh = fakeGh(t, { "*": { stdout: "[]" } });
  const { world, agent, work, about, inbound } = await githubWorld(t);
  trustedRepo(agent, work);
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const marker = join(gh.dir, "get-url-started");
  writeFileSync(
    join(gh.dir, "git"),
    `#!/bin/sh\nfor a in "$@"; do [ "$a" = get-url ] && { : > '${marker}'; exec sleep 600; }; done\nexec '${real}' "$@"\n`,
  );
  chmodSync(join(gh.dir, "git"), 0o755);
  t.after(() => writeFileSync(join(gh.dir, "git"), `#!/bin/sh\nexec '${real}' "$@"\n`));
  const lookup = agent.trustedRepository;
  let asked = false;
  agent.trustedRepository = async (folder) => {
    asked = true;
    await world.clock.sleep(15, new AbortController().signal);
    return lookup(folder);
  };
  const pending = Promise.resolve(inbound.panelGithub?.(about));
  await until(() => asked, "the lookup began");
  await world.clock.advance(15);
  await until(() => existsSync(marker), "git began to read the origin");
  await world.clock.advance(5);
  assert.equal(
    refused(await settled(pending, "it waited past 20 seconds")),
    texts.GITHUB_ORIGIN_UNREAD,
  );
});

test("a subfolder whose trust lookup never answers is left out of the list after 20 seconds", async (t) => {
  const { world, agent, inbound, about } = await subfolders(t, "alpha", "stuck");
  const lookup = agent.trustedRepository;
  let asked = false;
  agent.trustedRepository = async (folder) => {
    if (!folder.endsWith("/stuck")) return lookup(folder);
    asked = true;
    return never();
  };
  const pending = Promise.resolve(inbound.panelGithub?.(about));
  // `alpha`'s own limits are gone once it is read: what is left waiting is `stuck`'s.
  await until(() => asked && world.clock.sleeping === 1, "alpha was read, stuck was asked");
  await world.clock.advance(20);
  const answer = await settled(pending, "it waited for the lookup");
  assert.deepEqual(answer && "repositories" in answer && answer.repositories, ["alpha"]);
});

test("a look at the channel's folder that never answers refuses each request of the panel after 20 seconds", async (t) => {
  const gh = fakeGh(t, { "*": { stdout: "[]" } });
  const { world, agent, work, about, inbound } = await githubWorld(t);
  trustedRepo(agent, work);
  const looks = stuck(t, "stat", (path) => path === work);
  for (const [what, ask] of requests(inbound, about)) {
    const before = looks();
    const pending = Promise.resolve(ask());
    await until(() => looks() > before, `${what}: the look began`);
    await world.clock.advance(20);
    assert.equal(
      refused(await settled(pending, `${what}: it waited for the folder`)),
      texts.GITHUB_ROOT_UNREAD,
      what,
    );
  }
  assert.deepEqual(gh.calls(), []);
});

test("a root check that never answers leaves its subfolder out of the list after 20 seconds", async (t) => {
  const { world, inbound, about, naming } = await subfolders(t, "alpha", "stuck");
  // The walk asks about the entry too: the root check alone asks in bigint.
  const looks = stuck(t, "lstat", (path, bigint) => bigint && path.endsWith("/stuck"));
  const listed = Promise.resolve(inbound.panelGithub?.(about));
  await until(() => looks() > 0 && world.clock.sleeping === 1, "alpha was read, stuck was checked");
  await world.clock.advance(20);
  const answer = await settled(listed, "it waited for the root check");
  assert.deepEqual(answer && "repositories" in answer && answer.repositories, ["alpha"]);
  // Named, it is told the folder could not be read: nothing says the repository is gone.
  for (const [what, ask] of requests(inbound, naming("stuck")).slice(1)) {
    const before = looks();
    const pending = Promise.resolve(ask());
    await until(() => looks() > before, `${what}: the root check began`);
    await world.clock.advance(20);
    assert.equal(
      refused(await settled(pending, `${what}: it waited for the root check`)),
      texts.GITHUB_ROOT_UNREAD,
      what,
    );
  }
});
