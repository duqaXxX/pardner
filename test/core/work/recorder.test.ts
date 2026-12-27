/**
 * What a thread's git processes record, with real git and real sockets, in both ref formats. Whose
 * a commit is when others commit too: `attribution.test.ts`. The dates are git's own: a commit
 * whose date is forced is outside every process's time.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import { RUN_SECONDS } from "../../../src/core/turn-end.ts";
import { git, shimGit } from "../../support/git-layouts.ts";
import { PLAIN_REMOTE } from "../../support/plain-host.ts";
import { tempDirSync } from "../../support/temp.ts";
import { anHourAgo, commit, held, holdScript, release, terminal, until } from "./shell.ts";
import { A, B, CHANNEL, commitsLogged, FORMATS, head, World } from "./world.ts";

const LIMIT = { timeout: 90_000 };

for (const format of FORMATS) {
  /** A world whose channel is bound to a repository with an `origin`, with `threads` open. */
  const bound = (...threads: (typeof A)[]) => {
    const world = new World(format);
    const repo = world.repo("app");
    world.open(repo, ...threads);
    return { world, repo };
  };
  /** The hashes of the last `count` commit entries of `folder`, the oldest first. */
  const made = (folder: string, count: number): string[] =>
    commitsLogged(folder)
      .slice(-count)
      .map(({ hash }) => hash);

  describe(`what a thread's git records (${format})`, { concurrency: 4 }, () => {
    test(
      "a commit is recorded by hash, branch and time, and pushed once a remote holds it",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        await world.sh(A, commit("a", "secret-subject"), repo);
        const hash = head(repo);
        const time = Number(git(repo, "log", "-1", "--format=%ct"));
        assert.deepEqual(world.repositories(), [
          {
            folder: repo,
            place: null,
            commits: [{ hash, branch: "main", time, pushed: false, held: true }],
            items: [],
          },
        ]);
        await world.sh(A, "git push -q origin main", repo);
        assert.equal(world.recorded(hash)?.pushed, true);
      },
    );

    test("nothing but references reaches the disk", LIMIT, async () => {
      const { world, repo } = bound();
      await world.sh(A, commit("secret-file", "secret-subject"), repo);
      const stored = readFileSync(world.path, "utf8");
      assert.equal(world.hashes().length, 1);
      for (const secret of ["secret-subject", "secret-file", "git commit", "alice"]) {
        assert.ok(!stored.includes(secret), secret);
      }
    });

    test(
      "the place is the one a host reads in origin, else the host and path of its URL",
      LIMIT,
      async () => {
        const { world, repo } = bound(A);
        const bare = git(repo, "remote", "get-url", "origin");
        git(repo, "config", "remote.origin.pushurl", bare);
        git(repo, "config", "remote.origin.url", PLAIN_REMOTE);
        await world.sh(A, commit("a"), repo);
        assert.deepEqual(world.repositories()[0]?.place, {
          host: "plain.example",
          path: "group/sub/project",
        });
        git(repo, "config", "remote.origin.url", "ssh://forge.example/team/app.git");
        await world.sh(A, commit("b"), repo);
        assert.deepEqual(world.repositories()[0]?.place, {
          host: "forge.example",
          path: "team/app",
        });
      },
    );

    test(
      "a commit whose command pushes it and leaves the branch is recorded under it",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        await world.sh(
          A,
          `git switch -qc topic; ${commit("a")}; git push -q origin topic; git switch -q main`,
          repo,
        );
        const hash = head(repo, "topic");
        assert.partialDeepStrictEqual(world.recorded(hash), {
          branch: "topic",
          pushed: true,
          held: true,
        });
      },
    );

    test(
      "a commit and a switch to a new branch in one command: a branch that holds it",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        await world.sh(A, `${commit("a")}; git switch -qc other`, repo);
        const recorded = world.recorded(head(repo));
        assert.equal(recorded?.held, true);
        // Which of the two depends on whether the reading comes before the switch.
        assert.ok(
          recorded?.branch === "main" || recorded?.branch === "other",
          `${recorded?.branch}`,
        );
      },
    );

    test(
      "an amend replaces the commit it rewrote, and a pushed one stays until the forced push",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        await world.sh(A, commit("a"), repo);
        const first = head(repo);
        await world.sh(A, "git commit -q --amend --allow-empty -m again", repo);
        const second = head(repo);
        assert.equal(world.recorded(first)?.held, false);
        assert.equal(world.recorded(second)?.held, true);
        await world.sh(A, "git push -q origin main", repo);
        await world.sh(A, "git commit -q --amend --allow-empty -m 'once more'", repo);
        const third = head(repo);
        // The remote branch still holds the old one.
        assert.equal(world.recorded(second)?.held, true);
        assert.equal(world.recorded(third)?.pushed, false);
        await world.sh(A, "git push -qf origin main", repo);
        assert.equal(world.recorded(second)?.held, false);
        assert.equal(world.recorded(second)?.pushed, true);
        assert.equal(world.recorded(third)?.pushed, true);
      },
    );

    test(
      "a stopped rebase removes nothing, an aborted one neither, a continued one records its commits",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        git(repo, "switch", "-q", "-c", "topic");
        await world.sh(
          A,
          `${commit("clean")}; echo topic > shared; git add shared; git commit -qm two`,
          repo,
        );
        const first = head(repo, "HEAD~1");
        const second = head(repo);
        git(repo, "switch", "-q", "main");
        terminal("echo main > shared; git add shared; git commit -qm upstream", repo);
        git(repo, "switch", "-q", "topic");
        const held = () => [first, second].map((hash) => world.recorded(hash)?.held);

        await world.sh(A, "git rebase -q main", repo, { fails: true });
        assert.deepEqual(held(), [true, true]);
        await world.sh(A, "git rebase --abort", repo);
        assert.deepEqual(held(), [true, true]);
        assert.equal(world.recorded(second)?.branch, "topic");

        await world.sh(
          A,
          "git rebase -q main || true; echo both > shared; git add -A; git -c core.editor=true rebase --continue",
          repo,
        );
        assert.deepEqual(
          made(repo, 2).map((hash) => world.recorded(hash)?.held),
          [true, true],
        );
        assert.deepEqual(held(), [false, false]);
      },
    );

    for (const [name, flag] of [
      ["squash", "--squash=HEAD"],
      ["fixup", "--fixup=HEAD"],
    ] as const) {
      test(`a ${name} records the commit it made in place of the two`, LIMIT, async () => {
        const { world, repo } = bound();
        await world.sh(
          A,
          `${commit("one")}; echo more > more; git add more; git -c core.editor=true commit -q ${flag}`,
          repo,
        );
        const parts = [head(repo, "HEAD~1"), head(repo)];
        await world.sh(
          A,
          "git -c sequence.editor=true -c core.editor=true rebase -q -i --autosquash HEAD~2",
          repo,
        );
        assert.equal(world.recorded(head(repo))?.held, true);
        assert.deepEqual(
          parts.map((hash) => world.recorded(hash)?.held),
          [false, false],
        );
      });
    }

    test(
      "pull --rebase records the commits it wrote again, from a remote's name and from a URL",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        const bare = git(repo, "remote", "get-url", "origin");
        const other = join(world.root, "other");
        git(world.root, "clone", "-q", bare, other);
        for (const [name, from] of [
          ["by-name", "origin"],
          ["by-url", `file://${bare}`],
        ] as const) {
          git(other, "pull", "-q", "origin", "main");
          terminal(`${commit(`theirs-${name}`)}; git push -q origin main`, other);
          await world.sh(A, commit(`mine-${name}`), repo);
          const mine = head(repo);
          await world.sh(A, `git pull -q --rebase ${from} main`, repo);
          const again = head(repo);
          assert.notEqual(again, mine, name);
          assert.equal(world.recorded(again)?.held, true, name);
          assert.equal(world.recorded(mine)?.held, false, name);
        }
      },
    );

    test("cherry-pick, revert and am are commits", LIMIT, async () => {
      const { world, repo } = bound();
      git(repo, "switch", "-q", "-c", "side");
      terminal(`${commit("theirs")}; ${commit("mailed")}`, repo);
      const patch = join(world.root, "mailed.patch");
      terminal(`git format-patch -1 --stdout HEAD > '${patch}'`, repo);
      git(repo, "switch", "-q", "main");
      await world.sh(
        A,
        `git cherry-pick side~1 >/dev/null; git revert --no-edit HEAD >/dev/null; git am -q '${patch}'`,
        repo,
      );
      assert.deepEqual(world.hashes().sort(), made(repo, 3).sort());
    });

    test(
      "an am that stops and is aborted, and a cherry-pick that fast-forwards, make none",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        git(repo, "switch", "-q", "-c", "side");
        terminal("echo theirs > same; git add same; git commit -qm theirs", repo);
        const patch = join(world.root, "theirs.patch");
        terminal(`git format-patch -1 --stdout > '${patch}'`, repo);
        git(repo, "switch", "-q", "main");
        git(repo, "switch", "-q", "-c", "topic");
        await world.sh(A, "git cherry-pick --ff side >/dev/null", repo);
        git(repo, "reset", "-q", "--hard", "main");
        terminal("echo his > same; git add same; git commit -qm 'the owner own'", repo);
        const owners = head(repo);
        await world.sh(A, `git am -q '${patch}' || git am --abort`, repo);
        assert.equal(head(repo), owners);
        assert.deepEqual(world.hashes(), []);
      },
    );

    test("a rebase of the apply backend records the commits it wrote again", LIMIT, async () => {
      const { world, repo } = bound();
      git(repo, "switch", "-q", "-c", "topic");
      terminal(commit("on-topic"), repo);
      git(repo, "switch", "-q", "main");
      terminal(commit("on-main"), repo);
      git(repo, "switch", "-q", "topic");
      await world.sh(A, "git rebase -q --apply main", repo);
      assert.deepEqual(world.hashes(), [head(repo)]);
    });

    test(
      "a merge that made a commit is one, a fast-forward and a checkout are not",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        git(repo, "switch", "-q", "-c", "side");
        terminal(commit("theirs"), repo);
        git(repo, "switch", "-q", "main");
        await world.sh(A, "git switch -qc ahead; git merge -q side; git switch -q main", repo);
        assert.deepEqual(world.hashes(), []);
        await world.sh(A, "git merge -q --no-ff --no-edit side", repo);
        assert.deepEqual(world.hashes(), [head(repo)]);
      },
    );

    test(
      "a commit keeps its branch while it holds it, though another was made from it",
      LIMIT,
      async () => {
        const { world, repo } = bound(A, B);
        await world.sh(A, `git switch -qc base; ${commit("under")}`, repo);
        const under = head(repo);
        await world.sh(B, `git switch -qc stacked; ${commit("over")}`, repo);
        // `base` goes two commits further, so the other branch is the nearer one.
        git(repo, "switch", "-q", "base");
        terminal(`${commit("more")}; ${commit("further")}`, repo);
        await world.sh(A, "git fetch -q origin", repo);
        assert.equal(world.recorded(under)?.branch, "base");
        git(repo, "switch", "-q", "stacked");
        await world.sh(A, "git branch -qD base", repo);
        assert.equal(world.recorded(under)?.branch, "stacked");
      },
    );

    test("a commit on no branch is kept and not held, until a branch holds it", LIMIT, async () => {
      const { world, repo } = bound();
      git(repo, "switch", "-q", "--detach");
      await world.sh(A, commit("a"), repo);
      const hash = head(repo);
      assert.partialDeepStrictEqual(world.recorded(hash), {
        branch: null,
        pushed: false,
        held: false,
      });
      await world.sh(A, "git switch -qc kept", repo);
      assert.equal(world.recorded(hash)?.held, true);
      assert.equal(world.recorded(hash)?.branch, "kept");
    });

    test("a commit git has deleted is held by no branch", LIMIT, async () => {
      const { world, repo } = bound();
      git(repo, "switch", "-q", "-c", "gone");
      await world.sh(A, commit("a"), repo);
      const hash = head(repo);
      terminal(
        "git switch -q main; git branch -qD gone; git reflog expire --expire=now --all; git gc -q --prune=now",
        repo,
      );
      assert.throws(() => git(repo, "cat-file", "-e", hash));
      await world.sh(A, "git fetch -q origin", repo);
      assert.equal(world.recorded(hash)?.held, false);
    });

    test(
      "a rebase of another thread's branch: the new commits are this thread's, the old leave",
      LIMIT,
      async () => {
        const { world, repo } = bound(A, B);
        git(repo, "switch", "-q", "-c", "topic");
        await world.sh(A, commit("a"), repo);
        const old = head(repo);
        git(repo, "switch", "-q", "main");
        terminal(commit("upstream"), repo);
        await world.sh(B, "git rebase -q main topic", repo);
        const again = head(repo);
        assert.equal(world.recorded(old, A)?.held, false);
        assert.equal(world.recorded(again, B)?.held, true);
        assert.deepEqual(world.hashes(A), [old]);
        assert.deepEqual(world.hashes(B), [again]);
      },
    );

    test("a backup branch made before a rebase keeps both sets of commits", LIMIT, async () => {
      const { world, repo } = bound();
      git(repo, "switch", "-q", "-c", "topic");
      await world.sh(A, commit("a"), repo);
      const old = head(repo);
      git(repo, "switch", "-q", "main");
      terminal(commit("upstream"), repo);
      git(repo, "switch", "-q", "topic");
      await world.sh(A, "git branch backup; git rebase -q main", repo);
      assert.equal(world.recorded(old)?.held, true);
      assert.equal(world.recorded(old)?.branch, "backup");
      assert.equal(world.recorded(head(repo))?.branch, "topic");
    });

    test("another thread's push marks the commits of every thread pushed", LIMIT, async () => {
      const { world, repo } = bound(A, B);
      await world.sh(A, commit("a"), repo);
      const hash = head(repo);
      await world.sh(B, "git push -q origin main", repo);
      assert.equal(world.recorded(hash, A)?.pushed, true);
      assert.deepEqual(world.hashes(B), []);
    });
  });

  describe(`what a thread's mark reaches (${format})`, { concurrency: 4 }, () => {
    test("a script that commits in another worktree without naming it", LIMIT, async () => {
      const { world, repo } = bound();
      const wt = world.worktree(repo, "feat/x");
      const script = join(world.root, "release.sh");
      world.write(world.root, "release.sh", `cd '${wt}'; ${commit("released")}\n`);
      await world.sh(A, `sh '${script}'`, repo);
      assert.deepEqual(world.hashes(), [head(wt)]);
      assert.equal(world.recorded(head(wt))?.branch, "feat/x");
    });

    test("a process a command leaves running keeps the thread's mark", LIMIT, async () => {
      const { world, repo } = bound();
      const hold = tempDirSync("pardner-test-hold-");
      // As a development server: it commits long after its command ended.
      const later = `n=0; while [ ! -e '${hold}/go' ] && [ $n -lt 600 ]; do sleep 0.05; n=$((n+1)); done; ${commit("late")}; touch '${hold}/done'`;
      await world.sh(A, `(${later}) >/dev/null 2>&1 </dev/null &`, repo);
      assert.deepEqual(world.hashes(), []);
      release(hold);
      await until(() => commitsLogged(repo).length === 2, "the late commit");
      await until(() => world.hashes().length > 0, "it is recorded");
      assert.deepEqual(world.hashes(), [head(repo)]);
    });

    test("a commit whose time was forced is outside every process's time", LIMIT, async () => {
      const { world, repo } = bound();
      await world.sh(
        A,
        `GIT_COMMITTER_DATE='1000000000 +0000' git commit -q --allow-empty -m x`,
        repo,
      );
      assert.deepEqual(world.hashes(), []);
    });

    test("a commit git's log does not hold is not recorded", LIMIT, async () => {
      const { world, repo } = bound();
      await world.sh(A, "git update-ref refs/heads/made $(git commit-tree -m x HEAD^{tree})", repo);
      assert.equal(commitsLogged(repo).length, 1);
      assert.deepEqual(world.hashes(), []);
    });

    test("a worktree its command removes before the reading is not read", LIMIT, async () => {
      const { world, repo } = bound();
      const wt = world.worktree(repo, "passing");
      let open = () => {};
      world.gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      const running = await world.start(
        A,
        `${commit("a")}; cd '${repo}'; git worktree remove --force '${wt}'`,
        wt,
      );
      assert.equal((await running.done).code, 0);
      open();
      await world.recorder.settled();
      assert.deepEqual(world.hashes(), []);
    });
  });

  describe(`which repositories are read (${format})`, { concurrency: 4 }, () => {
    test("a repository with no origin only when it is the channel's own", LIMIT, async () => {
      const world = new World(format);
      const repo = world.repo("app", { origin: false });
      const scratch = world.repo("scratch", { origin: false });
      world.open(repo);
      await world.sh(A, `cd '${scratch}'; ${commit("a")}; cd '${repo}'; ${commit("b")}`, repo);
      assert.deepEqual(
        world.repositories().map(({ folder, place }) => [folder, place]),
        [[repo, null]],
      );
      assert.deepEqual(world.hashes(), [head(repo)]);
    });

    test(
      "a repository outside the channel with an origin is read, and followed later",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        const lib = world.repo("lib");
        await world.sh(A, `cd ../lib; ${commit("a")}`, repo);
        const hash = head(lib);
        assert.deepEqual(
          world.repositories().map(({ folder }) => folder),
          [lib],
        );
        await world.sh(A, "git -C ../lib push -q origin main", repo);
        assert.equal(world.recorded(hash)?.pushed, true);
      },
    );

    test(
      "a repository of a channel whose folder holds several is one of its own",
      LIMIT,
      async () => {
        const world = new World(format);
        const work = join(world.root, "work");
        mkdirSync(work);
        const inner = world.repo("work/inner", { origin: false });
        world.open(work);
        await world.sh(A, `cd inner; ${commit("a")}`, work);
        assert.deepEqual(world.hashes(), [head(inner)]);
      },
    );

    test(
      "a repository the agent does not trust is not read, a worktree of a trusted one included",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        const lib = world.repo("lib");
        const wt = world.worktree(repo, "side");
        world.untrusted.add(lib);
        world.untrusted.add(wt);
        await world.sh(A, `cd '${lib}'; ${commit("a")}; cd '${wt}'; ${commit("b")}`, repo);
        assert.deepEqual(world.hashes(), []);
      },
    );

    test(
      "a repository whose git directory stands elsewhere is read in its work tree",
      LIMIT,
      async () => {
        const world = new World(format);
        const repo = join(world.root, "apart");
        git(
          world.root,
          "init",
          "-q",
          `--ref-format=${format}`,
          `--separate-git-dir=${join(world.root, "apart.git")}`,
          "-b",
          "main",
          repo,
        );
        terminal(commit("first"), repo, anHourAgo());
        world.open(repo);
        await world.sh(A, commit("a"), repo);
        assert.deepEqual(
          world.repositories().map(({ folder }) => folder),
          [repo],
        );
        assert.deepEqual(world.hashes(), [head(repo)]);
      },
    );

    test("a reading past its time is tried again with the next one", LIMIT, async () => {
      const { world, repo } = bound();
      world.stall = true;
      const running = await world.start(A, commit("a"), repo);
      assert.equal((await running.done).code, 0);
      let read = false;
      const reading = world.recorder.settled().then(() => {
        read = true;
      });
      // Every lookup of the reading passes its time.
      await until(() => world.clock.sleeping > 0 || read, "the lookup waits");
      while (!read) await world.clock.advance(RUN_SECONDS);
      await reading;
      world.stall = false;
      assert.deepEqual(world.hashes(), []);
      await world.sh(A, "git fetch -q origin", repo);
      assert.deepEqual(world.hashes(), [head(repo)]);
    });
  });

  describe(`the register over time (${format})`, { concurrency: 4 }, () => {
    test("a restart reads it back and goes on from it", LIMIT, async () => {
      const { world, repo } = bound();
      await world.sh(A, commit("a"), repo);
      const first = head(repo);
      await world.restart();
      assert.deepEqual(world.hashes(), [first]);
      await world.sh(A, `${commit("b")}; git push -q origin main`, repo);
      assert.deepEqual(world.hashes(), [first, head(repo)]);
      assert.equal(world.recorded(first)?.pushed, true);
    });

    test("a restart does not write the file again while nothing changed", LIMIT, async () => {
      const { world, repo } = bound();
      await world.sh(A, commit("a"), repo);
      await world.restart();
      const written = () => {
        const { ino, mtimeNs } = statSync(world.path, { bigint: true });
        return [ino, mtimeNs];
      };
      const before = written();
      await world.sh(A, "git fetch -q origin", repo);
      assert.deepEqual(written(), before);
    });

    test(
      "a thread deleted while its commit is read gets no register, and none with its removal",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        // The thread goes as the reading asks about its repository.
        world.onLookup = () => world.state.removeThread(CHANNEL, A.thread);
        await world.sh(A, commit("a"), repo);
        assert.equal(world.state.thread(CHANNEL, A.thread), null);
        assert.ok(!readFileSync(world.path, "utf8").includes("register"));
      },
    );

    test(
      "a remote written, an init and a clone ask for the channel's repository to be checked",
      LIMIT,
      async () => {
        const { world, repo } = bound();
        await world.sh(
          A,
          "git status >/dev/null; git remote -v >/dev/null; git log -1 >/dev/null",
          repo,
        );
        assert.deepEqual(world.checked, []);
        const at = world.root;
        for (const script of [
          `git -C '${repo}' remote add other ../x`,
          `git init -q '${join(at, "made")}'`,
          `git clone -q '${repo}' '${join(at, "cloned")}' 2>/dev/null`,
        ]) {
          world.checked.length = 0;
          await world.sh(A, script, repo);
          assert.deepEqual(world.checked[0], [CHANNEL, true], script);
        }
      },
    );

    test("a commit its hook holds is read when its process ends", LIMIT, async () => {
      const { world, repo } = bound();
      holdScript(join(repo, ".git/hooks/post-commit"));
      const hold = tempDirSync("pardner-test-hold-");
      const running = await world.start(A, commit("a"), repo, { HOLD: hold });
      await held(hold);
      await world.recorder.settled();
      assert.deepEqual(world.hashes(), [], "the process has not ended");
      release(hold);
      assert.equal((await running.done).code, 0);
      await world.recorder.settled();
      assert.deepEqual(world.hashes(), [head(repo)]);
    });
  });
}

/**
 * The flag that makes the recorder's runs of git matching `run` (`runGit` alone turns
 * `core.fsmonitor` off) wait while it is there, or fail with `code` when that is given.
 */
function flaggedGit(t: TestContext, run: string, code?: number): string {
  const flag = join(tempDirSync("pardner-test-flag-"), "flag");
  const then =
    code === undefined
      ? `n=0; while [ -e '${flag}' ] && [ $n -lt 600 ]; do sleep 0.05; n=$((n+1)); done`
      : `[ -e '${flag}' ] && exit ${code}`;
  shimGit(t, `case "$*" in *core.fsmonitor=false*"${run}"*) ${then};; esac`);
  return flag;
}

for (const own of [true, false]) {
  test(
    `a worktree removed before it is read loses its own commits alone (the channel's own repository: ${own})`,
    LIMIT,
    async (t) => {
      const world = new World("files");
      const repo = world.repo("app");
      world.open(own ? repo : world.repo("other"));
      const wt = world.worktree(repo, "feat");
      const looked: string[] = [];
      world.onLookup = (folder) => looked.push(folder);
      // A first reading holds the repository, so that the next processes share one.
      const flag = flaggedGit(t, "");
      writeFileSync(flag, "");
      const run = async (script: string, folder: string) => {
        const { code, stderr } = await (await world.start(A, script, folder)).done;
        assert.equal(code, 0, stderr);
        await world.marks.drain();
      };
      await run(commit("a"), repo);
      const first = head(repo);
      await run(`${commit("f")}; git push -q origin feat`, wt);
      await run(commit("m"), repo);
      await until(() => looked.includes(wt), "the worktree is found");
      git(repo, "worktree", "remove", "--force", wt);
      rmSync(flag);
      await world.recorder.settled();
      assert.deepEqual(world.hashes(), [first, head(repo)]);
    },
  );
}

// Said of `origin` outside the repository, `git remote` lists it in a repository that has none.
test("a repository with no origin, whatever the global config says of one", LIMIT, async (t) => {
  const earlier = process.env.GIT_CONFIG_GLOBAL;
  t.after(() => {
    if (earlier === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = earlier;
  });
  for (const line of [
    "prune = true",
    "fetch = +refs/pull/*/head:refs/remotes/origin/pr/*",
    "url = https://forge.example/team/app",
  ]) {
    const world = new World("files");
    const repo = world.repo("app", { origin: false });
    world.open(repo);
    const config = join(world.root, "gitconfig");
    world.write(world.root, "gitconfig", `[remote "origin"]\n\t${line}\n`);
    // Read by the bot's own git; the thread's shell has none of the Mac's config.
    process.env.GIT_CONFIG_GLOBAL = config;
    await world.sh(A, commit("a"), repo);
    assert.deepEqual(world.hashes(), [head(repo)], line);
    assert.equal(world.repositories()[0]?.place, null, line);
  }
});

test(
  "an origin that could not be read leaves the stored place, and is read again",
  LIMIT,
  async (t) => {
    const world = new World("files");
    const repo = world.repo("app");
    git(repo, "config", "remote.origin.pushurl", git(repo, "remote", "get-url", "origin"));
    git(repo, "config", "remote.origin.url", PLAIN_REMOTE);
    world.open(repo);
    await world.sh(A, commit("a"), repo);
    const place = world.repositories()[0]?.place;
    assert.ok(place);
    // Only the read of the URL fails, and then that of the config's keys too.
    const url = flaggedGit(t, "remote get-url", 128);
    const keys = flaggedGit(t, "config --local", 128);
    for (const [at, flags] of [[url], [url, keys]].entries()) {
      for (const flag of flags) writeFileSync(flag, "");
      await world.sh(A, commit(`b${at}`), repo);
      assert.deepEqual(world.repositories()[0]?.place, place);
      assert.equal(world.hashes().length, 1 + at, "nothing is recorded of a reading that failed");
      for (const flag of flags) rmSync(flag);
      await world.sh(A, "git branch -f spare", repo);
      assert.equal(world.hashes().length, 2 + at);
      assert.deepEqual(world.repositories()[0]?.place, place);
    }
    // An origin that is gone is no failure.
    git(repo, "remote", "remove", "origin");
    await world.sh(A, commit("c"), repo);
    assert.equal(world.repositories()[0]?.place, null);
    assert.equal(world.hashes().length, 4);
  },
);
