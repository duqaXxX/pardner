/**
 * What reading for a thread's register costs, and what a stop waits for, with real git: how many
 * runs, how many at once, and which processes are kept for another reading. One ref format: none of
 * it depends on it (`recorder.test.ts` runs what is recorded in both).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { GIT_CHAINS } from "../../../src/core/files/listing.ts";
import { RUN_SECONDS } from "../../../src/core/turn-end.ts";
import { git, shimGit } from "../../support/git-layouts.ts";
import { tempDirSync } from "../../support/temp.ts";
import { anHourAgo, commit, terminal, until } from "./shell.ts";
import { A, commitsLogged, head, World } from "./world.ts";

const LIMIT = { timeout: 120_000 };

/**
 * The recorder's own runs of git from here on, those for what it tells a thread included: `runGit` turns `core.fsmonitor` off, and
 * the recorder's alone carry `NO_FETCH`'s variables, unlike the walk that finds what the channel's view serves, which has its own
 * `GIT_CHAINS`. The subcommand of each, and the most that ran at once.
 */
function watchedGit(t: TestContext) {
  const log = join(tempDirSync("pardner-test-git-runs-"), "runs");
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  shimGit(
    t,
    `case "$GIT_NO_LAZY_FETCH:$*" in 1:*core.fsmonitor=false*) echo "start $5" >> '${log}'; '${real}' "$@"; code=$?; echo end >> '${log}'; exit $code;; esac`,
  );
  const lines = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  const runs = () => lines().flatMap((line) => (line.startsWith("start ") ? [line.slice(6)] : []));
  return {
    runs,
    named: () => runs().filter((name) => name === "name-rev").length,
    most: () => {
      let now = 0;
      let most = 0;
      for (const line of lines()) {
        now += line === "end" ? -1 : 1;
        most = Math.max(most, now);
      }
      return most;
    },
    clear: () => writeFileSync(log, ""),
  };
}

const bound = () => {
  const world = new World("files");
  const repo = world.repo("app");
  world.open(repo, A);
  return { world, repo };
};

test(
  "a reading's runs of git follow what changed, not what was ever recorded",
  LIMIT,
  async (t) => {
    const { world, repo } = bound();
    const hashes: string[] = [];
    for (let n = 0; n < 8; n += 1) {
      await world.sh(A, `git switch -qc b${n}; ${commit(`f${n}`)}`, repo);
      hashes.push(head(repo));
    }
    const seen = watchedGit(t);

    await world.sh(A, "git fetch -q origin", repo);
    assert.equal(seen.named(), 0, "no ref moved, so no commit is named again");
    assert.ok(seen.runs().length <= 7, seen.runs().join(" "));

    // One branch moves: its own commits, the new one and whether it is pushed.
    seen.clear();
    await world.sh(A, commit("more"), repo);
    hashes.push(head(repo));
    assert.ok(seen.named() <= 3, `${seen.named()} runs of name-rev`);
    assert.deepEqual(world.hashes(A), hashes);

    seen.clear();
    await world.sh(A, "git push -q origin b3", repo);
    assert.ok(seen.named() <= 2, `${seen.named()} runs of name-rev`);
    assert.deepEqual(
      hashes.map((hash) => world.recorded(hash)?.pushed),
      hashes.map((_, n) => n <= 3),
    );
  },
);

test("a command that only reads starts no run of git", LIMIT, async (t) => {
  const { world, repo } = bound();
  await world.sh(A, commit("a"), repo);
  const seen = watchedGit(t);
  await world.sh(A, "git status; git log -1; git diff; git rev-parse HEAD; git remote -v", repo);
  assert.deepEqual(seen.runs(), []);
});

test("a commit a remote branch alone holds is given up when that branch goes", LIMIT, async () => {
  const { world, repo } = bound();
  git(repo, "switch", "-q", "-c", "topic");
  await world.sh(A, `${commit("a")}; git push -q origin topic`, repo);
  const hash = head(repo);
  await world.sh(A, "git reset -q --hard HEAD~1", repo);
  assert.equal(world.recorded(hash)?.held, true);
  // The local branch of that name has not moved.
  await world.sh(A, "git push -q origin --delete topic", repo);
  assert.equal(world.recorded(hash)?.held, false);
});

test(
  "no more runs of git at once than the listings have, however many repositories",
  LIMIT,
  async (t) => {
    const world = new World("files");
    const folder = join(world.root, "projects");
    mkdirSync(folder);
    for (let n = 0; n < 12; n += 1) {
      git(world.root, "init", "-q", join(folder, `r${n}`));
      terminal(commit("first"), join(folder, `r${n}`), anHourAgo());
    }
    world.open(folder, A);
    // The first telling walks the folder for the channel's view and keeps what it found. Walked
    // here, so that the subjects told afterwards are read while the repositories are.
    await world.sh(A, "git -C r0 commit -q --allow-empty -m walked", folder);
    const seen = watchedGit(t);
    // Each its own message: the same commit in two repositories would be one hash.
    await world.sh(A, "for r in r*; do git -C $r commit -q --allow-empty -m $r; done", folder);
    assert.equal(world.hashes(A).length, 13);
    assert.ok(seen.runs().length >= 36, "every repository is read");
    assert.ok(seen.most() <= GIT_CHAINS, `${seen.most()} at once`);
  },
);

test("commits that end while a repository is read share one more reading", LIMIT, async (t) => {
  const { world, repo } = bound();
  await world.sh(A, commit("a"), repo);
  const seen = watchedGit(t);
  await world.sh(A, commit("b"), repo);
  const one = seen.runs().length;
  seen.clear();
  let open = () => {};
  world.gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const running = await world.start(
    A,
    "for n in $(seq 20); do git commit -q --allow-empty -m $n; done",
    repo,
  );
  assert.equal((await running.done).code, 0);
  await world.marks.drain();
  open();
  await world.recorder.settled();
  // The first is read alone, and the others together.
  assert.ok(seen.runs().length <= one * 2 + 3, `${seen.runs().length} runs, ${one} for one`);
  assert.equal(world.hashes(A).length, 22);
});

test("of the processes no reading could read, the newest 50 are kept", LIMIT, async () => {
  const { world, repo } = bound();
  world.stall = true;
  const running = await world.start(
    A,
    "for n in $(seq 52); do git commit -q --allow-empty -m $n; done",
    repo,
  );
  assert.equal((await running.done).code, 0);
  let read = false;
  const reading = world.recorder.settled().then(() => {
    read = true;
  });
  await until(() => world.clock.sleeping > 0 || read, "the lookups wait");
  while (!read) await world.clock.advance(RUN_SECONDS);
  await reading;
  world.stall = false;
  assert.deepEqual(world.hashes(A), []);
  await world.sh(A, "git fetch -q origin", repo);
  assert.equal(commitsLogged(repo).length, 53);
  assert.equal(world.hashes(A).length, 50);
});

test(
  "a stop waits for the readings a limited time, and nothing is written after it",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    // One repository more than there are turns for git: the last lookup starts when the first
    // ones are given up, so that the readings take two of their limits.
    const repos = [repo];
    for (let n = 1; n <= GIT_CHAINS; n += 1) repos.push(world.repo(`app-${n}`));
    let answer = () => {};
    world.gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    for (const each of repos) {
      assert.equal((await (await world.start(A, commit("a"), each)).done).code, 0);
    }
    await world.marks.drain();
    let stopped = false;
    const stopping = world.recorder.stop().then(() => {
      stopped = true;
    });
    // Below the daemon's `SHUTDOWN_LIMIT_SECONDS` (30), which ends a stop that makes no progress.
    for (let second = 0; second < 29; second += 1) await world.clock.advance(1);
    // The rest of the stop, its reader's end included, takes real time and none on the clock.
    await until(() => stopped, "the stop, 29 s on the clock after it began");
    await stopping;
    // The last lookup answers now, after the stop: its commit is written nowhere.
    answer();
    await world.recorder.settled();
    assert.deepEqual(world.hashes(A), []);
    assert.equal(readFileSync(world.path, "utf8").includes("register"), false);
    // Stopped for good: no thread is marked.
    assert.equal(await world.recorder.mark(A), null);
  },
);
