/** The change requests and repositories of a `work` field's `git`, for the tests that write one: each passes its own fields. Synthetic content. */
import type { GitItem, GitRepository, WorkGit } from "../../src/protocol/work-git.ts";

export const GITHUB = { name: "GitHub", change: "pull request", sign: "#" };

/** A change request the thread opened, still open. */
export const pull = (number: number, more: Partial<GitItem> = {}): GitItem => ({
  kind: "change",
  number,
  did: ["opened"],
  state: "open",
  title: `Request ${number}`,
  url: `https://github.com/example/shop/pull/${number}`,
  own: true,
  ...more,
});

export const repository = (more: Partial<GitRepository> = {}): GitRepository => ({
  name: "example/shop",
  host: GITHUB,
  commits: [],
  items: [],
  ...more,
});

/** A `work` field's `git` over these repositories, its counts taken from them unless given. */
export function threadGit(
  repositories: readonly GitRepository[],
  counts: Partial<WorkGit> = {},
): WorkGit {
  const items = repositories.flatMap((one) => one.items);
  return {
    commits: repositories.reduce((sum, one) => sum + one.commits.length, 0),
    items: items.length,
    issues: items.filter((one) => one.kind === "issue").length,
    repositories,
    ...counts,
  };
}
