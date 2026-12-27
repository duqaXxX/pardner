/**
 * Whose each commit is when git writes several, others commit meanwhile or git is killed, with
 * real git and real sockets in both ref formats. In every sequence a commit whose message begins
 * with `terminal` is the owner's and nobody's, one beginning with `B ` is the second thread's, and
 * every other one the sequence makes is the first thread's. A program that holds git (`holdScript`)
 * stands for a slow hook.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { git } from "../../support/git-layouts.ts";
import { tempDirSync } from "../../support/temp.ts";
import { anHourAgo, commit, held, holdScript, release, terminal } from "./shell.ts";
import { A, B, commitsLogged, FORMATS, World } from "./world.ts";

const LIMIT = { timeout: 90_000 };
/** Stops the commands of a test from opening an editor. */
const NO_EDITOR = { GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true" };

interface Sequence {
  readonly world: World;
  readonly repo: string;
  /** The folder a held program waits in. */
  readonly hold: string;
  /** `.git/hooks/<name>` runs `body`; with no body it holds git when `HOLD` is set. */
  hook(name: string, body?: string): void;
  /** One command of the first thread, run to its end; some of it may fail, as in a terminal. */
  run(script: string, env?: Record<string, string>): Promise<void>;
  /** Starts it and leaves it running. */
  start(script: string, env?: Record<string, string>): ReturnType<World["start"]>;
  /** The owner's own commit, in his terminal. */
  byHand(): void;
}

interface Case {
  /** Made before, with no mark. */
  readonly before?: string;
  /** A hook and its body, set after `before`. */
  readonly hook?: readonly [name: string, body: string];
  /** The command of the first thread; else `go`. */
  readonly a?: string;
  readonly go?: (s: Sequence) => Promise<void>;
}

/** A branch `f` of three commits, checked out, and `main` one commit past where it began. */
const BEHIND =
  'git switch -qc f; for i in 1 2 3; do echo $i > f$i; git add f$i; git commit -qm "x $i"; done; git switch -q main; echo m > m; git add m; git commit -qm m; git switch -q f';
/** The same with two commits, the first of them in conflict with `main`. */
const CONFLICTING =
  'git switch -qc f; echo f > base; git commit -qam "x 1"; echo g > g; git add g; git commit -qm "x 2"; git switch -q main; echo m > base; git commit -qam m; git switch -q f';
/** A branch `side` in conflict with `main`. */
const SIDES =
  "git switch -qc side; echo s > base; git commit -qam x; git switch -q main; echo m > base; git commit -qam y";
const SIDE = "git switch -qc side; echo s > s; git add s; git commit -qm x; git switch -q main";
const AMEND = `git commit -q --amend --no-edit --author="alice <alice@example.com>"`;
/** A hook that commits, once. */
const HOOK_COMMITS =
  '[ -n "$IN" ] && exit 0; IN=1; export IN; echo v >> ver; git add ver; git commit -qm "A hook"';

/** The first thread's command is held by the program `holding` starts, the owner commits, and it is killed. */
const killedWhileHeld =
  (script: string, env: (s: Sequence) => Record<string, string> = () => ({})) =>
  async (s: Sequence) => {
    const running = await s.start(script, { HOLD: s.hold, ...env(s) });
    await held(s.hold);
    s.byHand();
    await running.kill();
  };

/** The owner commits while the first thread's `script` is held. */
const byHandWhileHeld = (script: string) => async (s: Sequence) => {
  const running = await s.start(script, { HOLD: s.hold });
  await held(s.hold);
  s.byHand();
  release(s.hold);
  await running.done;
};

const CASES: Record<string, Case> = {
  "the same second, two threads": {
    async go(s) {
      for (let n = 0; n < 3; n += 1) {
        await s.run(commit(`a${n}`, `A ${n}`));
        await (await s.world.start(B, commit(`b${n}`, `B ${n}`), s.repo)).done;
      }
    },
  },
  "by hand while a pre-commit hook runs": {
    async go(s) {
      s.hook("pre-commit");
      await byHandWhileHeld(commit("a", "A 1"))(s);
    },
  },
  "by hand while a post-commit hook runs": {
    async go(s) {
      s.hook("post-commit");
      await byHandWhileHeld(commit("a", "A 1"))(s);
    },
  },
  "a hook that leaves a process behind": {
    async go(s) {
      const left = holdScript(join(s.world.root, "left.sh"));
      s.hook("post-commit", `[ -n "$HOLD" ] && { '${left}' >/dev/null 2>&1 </dev/null & }; exit 0`);
      await s.run(commit("a", "A 1"), { HOLD: s.hold });
      // Its connection is still open, and the commit is read all the same.
      await held(s.hold);
      await s.world.recorder.settled();
      assert.equal(s.world.hashes(A).length, 1);
      s.byHand();
      release(s.hold);
    },
  },
  "with core.fsmonitor": {
    async go(s) {
      git(s.repo, "config", "core.fsmonitor", "true");
      try {
        await s.run("echo a >> base; git commit -qam 'A 1'");
        s.byHand();
        await s.world.recorder.settled();
        assert.equal(s.world.hashes(A).length, 1);
      } finally {
        terminal("git fsmonitor--daemon stop || true", s.repo);
      }
    },
  },
  "a rebase with an exec that does nothing": {
    before: BEHIND,
    a: "git rebase -q --exec true main",
  },
  "a rebase that amends each commit": { before: BEHIND, a: `git rebase -q --exec '${AMEND}' main` },
  "a rebase down to a root that amends each commit": {
    before: 'for i in 1 2 3; do echo $i > f$i; git add f$i; git commit -qm "x $i"; done',
    a: `git rebase -q --exec '${AMEND}' HEAD~3`,
  },
  amends: {
    a: `${commit("a", "A 1")}; git commit -q --amend -m "A 1b"; echo z > z; git add z; git commit -q --amend -m "A 1c"`,
  },
  "a merge ended by commit": {
    before: SIDES,
    a: "git merge -q side; echo r > base; git add base; git commit -q --no-edit",
  },
  "git merge --continue after a conflict": {
    before: SIDES,
    a: "git merge -q side; echo r > base; git add base; git merge --continue",
  },
  "a pull that conflicts, then merge --continue": {
    before:
      "git clone -q . ../o; (cd ../o; echo s > base; git commit -qam x); git remote add origin ../o; echo m > base; git commit -qam y",
    a: "git pull -q --no-rebase origin main; echo r > base; git add base; git merge --continue",
  },
  "a merge with a commit of its own": { before: SIDE, a: "git merge -q --no-ff side" },
  "a merge and a commit by aliases": {
    before: `${SIDE}; git config alias.m 'merge --no-ff'; git config alias.c '!git commit'`,
    a: "git m -q side; echo q > q; git add q; git c -qm 'A 2'",
  },
  "a post-merge hook that commits": {
    // git words the hook's commit as a commit, and the merge's own as the merge.
    before: SIDE,
    hook: ["post-merge", 'echo v >> ver; git add ver; git commit -qm "A hook"'],
    a: "git merge -q --no-ff side",
  },
  "a post-commit hook that commits": {
    hook: ["post-commit", HOOK_COMMITS],
    a: commit("a", "A 1"),
  },
  "a cherry-pick whose post-commit hook commits": {
    before: `${SIDE}; echo m > m; git add m; git commit -qm m`,
    hook: ["post-commit", HOOK_COMMITS],
    a: "git cherry-pick side",
  },
  "a pre-commit hook that commits": {
    hook: [
      "pre-commit",
      '[ -n "$IN" ] && exit 0; IN=1; export IN; git commit -qm "A hook" --allow-empty',
    ],
    a: commit("a", "A 1"),
  },
  "rebase --continue": {
    before: CONFLICTING,
    a: "git rebase -q main; echo r > base; git add base; git rebase --continue",
  },
  "rebase --apply --continue": {
    before: CONFLICTING,
    a: "git rebase -q --apply main; echo r > base; git add base; git rebase --continue",
  },
  "rebase --apply": {
    before:
      'git switch -qc f; echo g > g; git add g; git commit -qm "x 2"; git switch -q main; echo m > base; git commit -qam m; git switch -q f',
    a: "git rebase -q --apply main",
  },
  "a stopped rebase, a commit, --continue": {
    before: CONFLICTING,
    a: "git rebase -q main; echo r > base; git add base; git commit -q --no-edit; git rebase --continue",
  },
  autosquash: {
    before:
      'git switch -qc f; for i in 1 2 3; do echo $i > f$i; git add f$i; git commit -qm "x $i"; done; echo q > f1; git add f1; git commit -qm "squash! x 1"; echo q > f2; git add f2; git commit -qm "fixup! x 2"',
    a: "git rebase -q -i --autosquash main",
  },
  "a reword and an edit": {
    before:
      'git switch -qc f; for i in 1 2 3; do echo $i > f$i; git add f$i; git commit -qm "x $i"; done',
    a: `GIT_SEQUENCE_EDITOR="sed -i '' -e '2s/pick/reword/' -e '3s/pick/edit/'" git rebase -q -i --no-ff main; git commit -q --amend -m "A edited"; git rebase --continue`,
  },
  "a rebase that keeps merges": {
    before:
      "git switch -qc side; echo s > s; git add s; git commit -qm x; git switch -qc f main; echo f > f; git add f; git commit -qm y; git merge -q --no-ff --no-edit side; git switch -q main; echo m > m; git add m; git commit -qm m; git switch -q f",
    a: "git rebase -q -r main",
  },
  "cherry-pick --continue": {
    before:
      'git switch -qc side; echo s > base; git commit -qam "x 1"; echo t > t; git add t; git commit -qm "x 2"; git switch -q main; echo m > base; git commit -qam m',
    a: "git cherry-pick main..side; echo r > base; git add base; git cherry-pick --continue --no-edit",
  },
  "cherry-pick -n then commit": {
    before: 'git switch -qc side; echo t > t; git add t; git commit -qm "x 2"; git switch -q main',
    a: 'git cherry-pick -n side; git commit -qm "A 1"',
  },
  revert: {
    before: 'echo t > t; git add t; git commit -qm "x 2"',
    a: "git revert --no-edit HEAD",
  },
  "revert --continue": {
    before: 'echo 1 > base; git commit -qam "x 1"; echo 2 > base; git commit -qam "x 2"',
    a: "git revert --no-edit HEAD~1; echo r > base; git add base; git revert --continue --no-edit",
  },
  am: {
    before:
      'git switch -qc side; echo t > t; git add t; git commit -qm "x 2"; echo s > base; git commit -qam "x 3"; git format-patch -q -o ../p main; git switch -q main',
    a: "git am -q ../p/*",
  },
  "am -3 --continue": {
    before:
      'git switch -qc side; echo s > base; git commit -qam "x 3"; git format-patch -q -o ../p main; git switch -q main; echo m > base; git commit -qam m',
    a: "git am -q -3 ../p/*; echo r > base; git add base; git am --continue",
  },
  "pull --rebase": {
    before:
      'git clone -q . ../o; (cd ../o; echo s > s; git add s; git commit -qm x); git remote add origin ../o; for i in 1 2; do echo $i > f$i; git add f$i; git commit -qm "y $i"; done',
    a: "git pull -q --rebase origin main",
  },
  "pull.rebase, a stop, --continue": {
    before:
      "git clone -q . ../o; (cd ../o; echo s > base; git commit -qam x); git remote add origin ../o; git config pull.rebase true; echo m > base; git commit -qam y; echo m > m; git add m; git commit -qm z",
    a: "git pull -q origin main; echo r > base; git add base; git rebase --continue",
  },
  "a pull that merges": {
    before:
      "git clone -q . ../o; (cd ../o; echo s > s; git add s; git commit -qm x); git remote add origin ../o; echo m > m; git add m; git commit -qm z",
    a: "git pull -q --no-rebase origin main",
  },
  "a squashed merge": { before: SIDE, a: "git merge -q --squash side; git commit -qm 'A squash'" },
  "a commit piped to a reader that has closed": {
    async go(s) {
      s.hook("post-commit");
      // The reader closes, then lets the hook end: git writes its summary into nothing.
      await s.run(`echo a > a; git add a; git commit -m "A 1" | { exec <&-; : > "$HOLD/go"; }`, {
        HOLD: s.hold,
      });
    },
  },
  "killed in its post-commit hook": {
    async go(s) {
      s.hook("post-commit");
      const running = await s.start(commit("a", "A 1"), { HOLD: s.hold });
      await held(s.hold);
      await running.kill();
    },
  },
  "killed in its pre-commit hook, a commit by hand meanwhile": {
    async go(s) {
      s.hook("pre-commit");
      await killedWhileHeld(commit("a", "A 1"))(s);
    },
  },
  "killed in prepare-commit-msg, a commit by hand meanwhile": {
    async go(s) {
      s.hook("prepare-commit-msg");
      await killedWhileHeld(commit("a", "A 1"))(s);
    },
  },
  "killed in commit-msg, a commit by hand meanwhile": {
    async go(s) {
      s.hook("commit-msg");
      await killedWhileHeld(commit("a", "A 1"))(s);
    },
  },
  "killed in the editor, a commit by hand meanwhile": {
    go: killedWhileHeld("echo a > a; git add a; git commit", (s) => ({
      GIT_EDITOR: holdScript(join(s.world.root, "editor.sh")),
    })),
  },
  "killed while signing, a commit by hand meanwhile": {
    async go(s) {
      git(s.repo, "config", "gpg.program", holdScript(join(s.world.root, "signer.sh")));
      await killedWhileHeld('echo a > a; git add a; git commit -S -qm "A 1"')(s);
    },
  },
  "killed in a configured pre-commit hook, a commit by hand meanwhile": {
    async go(s) {
      git(s.repo, "config", "hook.x.event", "pre-commit");
      git(s.repo, "config", "hook.x.command", holdScript(join(s.world.root, "hook.sh")));
      await killedWhileHeld(commit("a", "A 1"))(s);
    },
  },
  "killed in a configured post-commit hook": {
    async go(s) {
      git(s.repo, "config", "hook.x.event", "post-commit");
      git(s.repo, "config", "hook.x.command", holdScript(join(s.world.root, "hook.sh")));
      const running = await s.start(commit("a", "A 1"), { HOLD: s.hold });
      await held(s.hold);
      await running.kill();
    },
  },
  "rebase --continue, a commit by hand while its post-commit hook runs": {
    before: CONFLICTING,
    async go(s) {
      s.hook("post-commit");
      await s.run("git rebase -q main; echo r > base; git add base");
      await byHandWhileHeld("git rebase --continue")(s);
    },
  },
  "a commit by hand during a long rebase": {
    before: BEHIND,
    async go(s) {
      const slow = holdScript(join(s.world.root, "exec.sh"));
      await byHandWhileHeld(`git rebase -q --exec '${slow}' main`)(s);
    },
  },
};

/** The repository of a sequence, bound to the channel with both threads, and what drives it. */
function sequence(format: (typeof FORMATS)[number], { before, hook: set }: Case): Sequence {
  const world = new World(format);
  const repo = world.repo("app", { origin: false });
  terminal("echo 0 > base; git add base; git commit -qm base", repo, anHourAgo());
  if (before !== undefined) terminal(before, repo, anHourAgo());
  world.open(repo, A, B);
  const hold = tempDirSync("pardner-test-hold-");
  const hooks = join(repo, ".git/hooks");
  mkdirSync(hooks, { recursive: true });
  let byHand = 0;
  const made: Sequence = {
    world,
    repo,
    hold,
    hook(name, body) {
      const path = join(hooks, name);
      if (body === undefined) holdScript(path);
      else world.write(hooks, name, `#!/bin/sh\n${body}\n`);
      terminal(`chmod +x '${path}'`, repo);
    },
    async run(script, env = {}) {
      // A command of a sequence that stops in a conflict goes on to the next.
      const running = await world.start(A, `set +e\n${script}`, repo, { ...NO_EDITOR, ...env });
      await running.done;
      await world.recorder.settled();
    },
    start: (script, env = {}) =>
      world.start(A, `set +e\n${script}`, repo, { ...NO_EDITOR, ...env }),
    byHand() {
      byHand += 1;
      terminal(commit(`t${byHand}`, `terminal ${byHand}`), repo);
    },
  };
  if (set !== undefined) made.hook(...set);
  return made;
}

for (const format of FORMATS) {
  describe(`whose each commit is (${format})`, { concurrency: 4 }, () => {
    for (const [name, each] of Object.entries(CASES)) {
      test(name, LIMIT, async (t) => {
        const s = sequence(format, each);
        t.after(() => release(s.hold));
        const before = commitsLogged(s.repo).length;
        if (each.go !== undefined) await each.go(s);
        else await s.run(each.a as string);
        await s.world.recorder.settled();
        const made = commitsLogged(s.repo).slice(before);
        assert.ok(made.length > 0, "the sequence made no commit");
        const first = new Set(s.world.hashes(A));
        const second = new Set(s.world.hashes(B));
        assert.deepEqual(
          made.map(({ hash, reason }) => [
            reason,
            [first.has(hash) && "A", second.has(hash) && "B"].filter(Boolean).join() || "nobody",
          ]),
          made.map(({ reason }) => [
            reason,
            /: terminal/.test(reason) ? "nobody" : /: B /.test(reason) ? "B" : "A",
          ]),
        );
      });
    }

    // Accepted by the design: the two may be swapped, and neither is lost or counted twice.
    test("another thread commits while a post-commit hook runs", LIMIT, async () => {
      const s = sequence(format, {});
      s.hook("post-commit");
      const before = commitsLogged(s.repo).length;
      const running = await s.start(commit("a", "A 1"), { HOLD: s.hold });
      await held(s.hold);
      await (await s.world.start(B, commit("b", "B 1"), s.repo)).done;
      await s.world.recorder.settled();
      release(s.hold);
      await running.done;
      await s.world.recorder.settled();
      const made = commitsLogged(s.repo)
        .slice(before)
        .map(({ hash }) => hash);
      assert.equal(s.world.hashes(A).length, 1);
      assert.equal(s.world.hashes(B).length, 1);
      assert.deepEqual([...s.world.hashes(A), ...s.world.hashes(B)].sort(), made.sort());
    });
  });
}
