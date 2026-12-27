/** The branch checked out, read of real git in each state `HEAD` can be in. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { currentBranch, type Run } from "../../../src/core/work/git.ts";
import { git, gitEnv, shimGit } from "../../support/git-layouts.ts";
import { tempDirSync } from "../../support/temp.ts";

const on =
  (folder: string): Run =>
  async (args) => {
    try {
      return execFileSync("git", [...args], {
        cwd: folder,
        env: gitEnv(),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 30_000,
      });
    } catch {
      return null;
    }
  };

test("the branch checked out, before the first commit too, by a git older than 2.22", async (t) => {
  // `branch --show-current` is of git 2.22: an older one refuses the option.
  shimGit(t, 'for a in "$@"; do [ "$a" = --show-current ] && exit 129; done');
  const folder = tempDirSync("pardner-test-branch-");
  git(folder, "init", "-q", "-b", "main");
  assert.equal(await currentBranch(on(folder)), "main", "unborn");
  git(folder, "commit", "-qm", "first", "--allow-empty");
  git(folder, "switch", "-qc", "feat/città");
  // A tag of the branch's name makes the short name `heads/feat/città`.
  git(folder, "tag", "feat/città");
  assert.equal(await currentBranch(on(folder)), "feat/città");
  git(folder, "switch", "-q", "--detach");
  assert.equal(await currentBranch(on(folder)), null, "detached");
  assert.equal(await currentBranch(on(tempDirSync("pardner-test-none-"))), null, "no repository");
});
