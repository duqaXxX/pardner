/**
 * The world the GitHub panel's tests run in: a channel bound to a folder that is a trusted
 * repository whose `origin` names `alice/demo`, the flows on the world's fake clock, and gh a fake
 * script on `PATH` (`test/support/fake-gh.ts`).
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { GithubPanel, PanelAbout } from "../../../src/chat/seam.ts";
import { type Behavior, fakeGh } from "../../support/fake-gh.ts";
import { commitAt, git, gitInit } from "../../support/git-layouts.ts";
import { MessagesWorld, WithFolderTrust } from "./messages-world.ts";

export const START = 1_790_000_000;
// The repository the tests' `origin` names, as gh's `--repo` takes it.
export const REPO = "github.com/alice/demo";
export const refused = (answer: unknown): string | null =>
  typeof answer === "object" && answer !== null && "refusal" in answer
    ? String(answer.refusal)
    : null;

/** `agent`'s `trustedRepository` as the real one answers: the nearest folder at or above the asked one with a `.git`. */
export function locatingUp(agent: WithFolderTrust): void {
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
export async function githubWorld(t: Parameters<typeof MessagesWorld.make>[0], bound?: string) {
  const agent = new WithFolderTrust();
  locatingUp(agent);
  const world = await MessagesWorld.make(t, { agent, files: true, fileLimit: 10_000_000 });
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-github-")));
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
export function trustedRepo(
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

/**
 * `githubWorld` for a channel whose folder holds its repositories in subfolders, gh answering `lists`. `repo` makes one on disk at
 * `path`, its `origin` being `origin` (none with null), trusted unless told otherwise; `listed` asks for the lists of the subfolder
 * `repository` names.
 */
export async function subfolderWorld(
  t: Parameters<typeof githubWorld>[0],
  lists: Record<string, Behavior> = { "*": { stdout: "[]" } },
) {
  const gh = fakeGh(t, lists);
  const made = await githubWorld(t);
  const { agent, inbound, about } = made;
  const repo = (path: string, origin: string | null, trusted = true): string => {
    gitInit(path);
    if (origin !== null) git(path, "remote", "add", "origin", origin);
    if (trusted) agent.trusted.add(realpathSync(path));
    return path;
  };
  const naming = (repository?: string): PanelAbout =>
    repository === undefined ? about : { ...about, repository };
  const panel = async (repository?: string) => {
    const answer = await inbound.panelGithub?.(naming(repository));
    assert.ok(answer);
    return answer;
  };
  const listed = async (repository?: string): Promise<GithubPanel> => {
    const answer = await panel(repository);
    assert.equal(refused(answer), null);
    return answer as GithubPanel;
  };
  return { ...made, gh, repo, naming, panel, listed };
}
