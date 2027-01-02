/** A deck whose bot also writes a thread's `work` field, with the pull requests of what the thread did. Synthetic content. */
import type { GitItem, GitRepository } from "../../../src/protocol/work-git.ts";
import { pull as change, repository as shared } from "../git-items.ts";
import { at, BOT, Deck, ONE, type Ref } from "../requests/deck.ts";

/** How a request's checks stand: none yet, pending, one failed with others pending, ended with two failed, or passed. */
type Standing = "none" | "pending" | "failing" | "failed" | "passed";

const CHECKS = {
  pending: { failing: 0, pending: 2, passed: 1, all: 3 },
  failing: { failing: 1, pending: 1, passed: 1, all: 3 },
  failed: { failing: 2, pending: 0, passed: 1, all: 3 },
  passed: { failing: 0, pending: 0, passed: 3, all: 3 },
} as const;

/** A pull request of the thread's own, at the head `head`: a short name stands for the commit. */
export const pull = (
  number: number,
  head: string | undefined,
  standing: Standing,
  more: Partial<GitItem> = {},
): GitItem =>
  change(number, {
    ...(head !== undefined && { head }),
    ...(standing !== "none" && { checks: CHECKS[standing] }),
    ...more,
  });

/** The checks of `standing` as a bot says them when they ended `seconds` after `T0`, for `pull`'s `more`. */
export const endedAt = (
  standing: "failed" | "passed",
  seconds: number,
): Pick<GitItem, "checks"> => ({ checks: { ...CHECKS[standing], endedAt: at(seconds) } });

export const repository = (items: GitItem[], name?: string): GitRepository =>
  shared({ ...(name !== undefined && { name }), domain: "example.com", items });

export class ChecksDeck extends Deck {
  /** The bot's `work` field of the thread `root`, as it writes what the thread did. */
  work(root: Ref, seconds: number, repositories: GitRepository[], channel = ONE): void {
    const items = repositories.reduce((count, each) => count + each.items.length, 0);
    this.send(
      "work",
      channel,
      BOT,
      { git: { commits: 0, items, issues: 0, repositories } },
      seconds,
      {
        thread: root,
        field: { slot: "work", senderKind: "bot" },
      },
    );
  }
}
