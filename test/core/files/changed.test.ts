import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { Repository } from "../../../src/agent/seam.ts";
import {
  changedAcross,
  changedParts,
  GIT_FAILED,
  startCommit,
} from "../../../src/core/files/changed.ts";
import { projectFiles } from "../../../src/core/files/listing.ts";
import { GIT_TIMEOUT } from "../../../src/core/turn-end.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import {
  commitAll,
  commitOf,
  dated,
  datedRepo,
  emptyTree,
  plainRepository as repository,
  scratch,
  started,
  T0,
  write,
} from "../../support/files.ts";
import {
  commitAt,
  committed,
  git,
  gitAt,
  gitFailing,
  gitInit,
  shimGit,
} from "../../support/git-layouts.ts";

const tmp = scratch();

// `changedAcross` gives each repository 5 seconds, which real git can pass on a loaded machine. A
// test that is not about that limit runs on a clock nothing advances.
const unhurried = { clock: new FakeClock() };

/** A repository with one commit, `README`: the session's folder when it is itself one. */
function app(): string {
  return committed(join(tmp.dir, "app"));
}

/** A session's folder that is not a repository, with repositories inside it. */
function work(): string {
  const folder = join(tmp.dir, "work");
  mkdirSync(folder, { recursive: true });
  return folder;
}

function fakeRepository(root: string): Repository {
  return { root, key: root, gitDir: join(root, ".git"), insideGitDir: false };
}

// --- the start commit and the changed files ---

test("the start is where head was when the thread started", async () => {
  const repo = dated(join(tmp.dir, "dated"));
  const found = await repository(repo);
  assert.equal(await startCommit(found, started(T0 + 250)), commitOf(repo, 1));
  assert.equal(await startCommit(found, started(T0 + 200)), commitOf(repo, 1));
  assert.equal(await startCommit(found, started(T0 + 199)), commitOf(repo, 2));
  // A thread started after the last move: HEAD itself.
  assert.equal(await startCommit(found, started(T0 + 300)), commitOf(repo, 0));
  assert.equal(await startCommit(found, started(T0 + 9999)), commitOf(repo, 0));
});

test("a reflog that does not go back that far gives its oldest entry", async () => {
  // What `git reflog expire` leaves: the first entry gone. git answers the oldest it has (and
  // warns on stderr, which the daemon never reads).
  const repo = dated(join(tmp.dir, "dated"));
  const log = join(repo, ".git", "logs", "HEAD");
  const lines = readFileSync(log, "utf8").split(/(?<=\n)/);
  writeFileSync(log, lines.slice(1).join(""));
  assert.equal(await startCommit(await repository(repo), started(T0 + 10)), commitOf(repo, 2));
});

test("a repository made after the thread began counts every file", async () => {
  // git answers the first commit itself for a time before the log began, so the first commit's
  // files would never be listed: the start is the empty tree.
  const repo = dated(join(tmp.dir, "dated"));
  const found = await repository(repo);
  const start = await startCommit(found, started(T0 + 10));
  assert.equal(start, emptyTree(repo));
  assert.notEqual(start, commitOf(repo, 2));
  assert.deepEqual((await changedParts(found, repo, start))?.committed?.toSorted(), [
    "c1.py",
    "c2.py",
    "c3.py",
  ]);
  // A thread that began once the first commit was made counts from it, as before.
  assert.equal(await startCommit(found, started(T0 + 100)), commitOf(repo, 2));
  // git exits 128 for the oldest entry's null old value: no failure.
  const across = await changedAcross(repo, [found], started(T0 + 10), unhurried);
  assert.deepEqual(across.paths, ["c1.py", "c2.py", "c3.py"]);
  assert.equal(across.complete, true);
});

test("a clone made after the thread began counts every file", async () => {
  // The log of a clone starts with `clone: from ...`, whose old value is null as well.
  const source = dated(join(tmp.dir, "dated"));
  const clone = join(tmp.dir, "clone");
  gitAt(tmp.dir, T0 + 500, "clone", "-q", source, clone);
  const found = await repository(clone);
  assert.equal(await startCommit(found, started(T0 + 400)), emptyTree(clone));
  assert.equal(await startCommit(found, started(T0 + 600)), commitOf(clone, 0));
});

/** A repository with one commit at `T0`, and a linked worktree of branch `feat` added at `madeAt`. */
function withWorktree(name: string, madeAt: number) {
  const main = gitInit(join(tmp.dir, name));
  for (const file of ["a.txt", "b.txt", "c.txt"]) write(main, file);
  gitAt(main, T0, "add", "-A");
  gitAt(main, T0, "commit", "-q", "-m", "base");
  const folder = join(main, ".claude", "worktrees", "feat");
  gitAt(main, madeAt, "worktree", "add", "-q", "-b", "feat", folder, "main");
  const found: Repository = {
    root: folder,
    key: main,
    gitDir: join(main, ".git", "worktrees", "feat"),
    insideGitDir: false,
  };
  return { main, folder, found };
}

test("a linked worktree made after the thread began counts from the commit it was made at", async () => {
  // Its own HEAD log begins at `worktree add` with a null old value: the empty tree would label
  // every file the thread never touched.
  const { main, folder, found } = withWorktree("linked-after", T0 + 200);
  write(folder, "new.txt", "work");
  assert.equal(await startCommit(found, started(T0 + 100)), commitOf(main, 0));
  assert.notEqual(await startCommit(found, started(T0 + 100)), emptyTree(main));
  assert.deepEqual((await changedAcross(folder, [found], started(T0 + 100), unhurried)).paths, [
    "new.txt",
  ]);
});

test("a linked worktree made before the thread began counts from where its head was", async () => {
  const { folder, found } = withWorktree("linked-before", T0 + 50);
  write(folder, "d.txt");
  gitAt(folder, T0 + 150, "add", "-A");
  gitAt(folder, T0 + 150, "commit", "-q", "-m", "d");
  assert.deepEqual((await changedAcross(folder, [found], started(T0 + 100), unhurried)).paths, [
    "d.txt",
  ]);
});

test("a repository that is no linked worktree keeps the empty tree for a thread that began first", async () => {
  const repo = datedRepo(join(tmp.dir, "plain-after"));
  assert.equal(await startCommit(await repository(repo), started(T0 + 10)), emptyTree(repo));
});

test("the empty tree is the one of the repository s hash algorithm", async () => {
  const repo = join(tmp.dir, "sha256");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main", "--object-format=sha256");
  commitAt(repo, "a.py", T0 + 100);
  const start = await startCommit(await repository(repo), started(T0 + 10));
  assert.equal(start, emptyTree(repo));
  assert.equal((start ?? "").length, 64);
});

test("without a reflog there is no start", async () => {
  const repo = gitInit(join(tmp.dir, "unlogged"));
  git(repo, "config", "core.logAllRefUpdates", "false");
  commitAt(repo, "a.py", T0 + 100);
  assert.ok(!existsSync(join(repo, ".git", "logs")));
  assert.equal(await startCommit(await repository(repo), started(T0 + 150)), null);
  // The list is then what is uncommitted or untracked now.
  write(repo, "b.py");
  commitAt(repo, "c.py", T0 + 200);
  write(repo, "d.py");
  const across = await changedAcross(repo, [await repository(repo)], started(T0 + 150), unhurried);
  assert.deepEqual(across.paths, ["d.py"]);
  assert.equal(across.complete, true);
});

test("a repository with no commit has no start and lists what is staged", async () => {
  const fresh = gitInit(join(tmp.dir, "fresh"));
  write(fresh, "staged.py");
  git(fresh, "add", "staged.py");
  write(fresh, "untracked.py");
  assert.equal(await startCommit(await repository(fresh), started(T0)), null);
  const found = await changedAcross(fresh, [await repository(fresh)], started(T0), unhurried);
  assert.deepEqual(found.paths.toSorted(), ["staged.py", "untracked.py"]);
  assert.equal(found.complete, true);
});

test("a reflog with no entry left has no start and stays complete", async () => {
  // What `git gc` leaves of a repository quiet for 90 days: git exits 128, as for a failure.
  const repo = datedRepo(join(tmp.dir, "expired"));
  git(repo, "reflog", "expire", "--expire=all", "--all");
  write(repo, "b.py");
  const found = await repository(repo);
  assert.equal(await startCommit(found, started(T0 + 150)), null);
  const across = await changedAcross(repo, [found], started(T0 + 150), unhurried);
  assert.deepEqual(across, { paths: ["b.py"], committed: [], complete: true });
});

test("a thread that started before a branch switch counts from where it began", async () => {
  const repo = gitInit(join(tmp.dir, "switching"));
  commitAt(repo, "base.py", T0 + 100);
  const mainTip = commitAt(repo, "on_main.py", T0 + 200);
  gitAt(repo, T0 + 300, "switch", "-q", "-c", "feature");
  commitAt(repo, "on_feature.py", T0 + 400);
  // Begun on main, now on feature: what feature holds beyond main's tip is what changed.
  const start = await startCommit(await repository(repo), started(T0 + 250));
  assert.equal(start, mainTip);
  assert.deepEqual(await changedParts(await repository(repo), repo, start), {
    uncommitted: [],
    committed: ["on_feature.py"],
  });
  // Begun on feature, now back on main: the files of feature are not there to be opened.
  gitAt(repo, T0 + 500, "switch", "-q", "main");
  const begunOnFeature = await startCommit(await repository(repo), started(T0 + 450));
  assert.equal(begunOnFeature, git(repo, "rev-parse", "feature"));
  assert.deepEqual(await changedParts(await repository(repo), repo, begunOnFeature), {
    uncommitted: [],
    committed: [],
  });
});

test("a start that git fails to read is told from none", async () => {
  const repo = dated(join(tmp.dir, "dated"));
  const found = await repository(repo);
  const broken = { ...found, gitDir: join(repo, "no-such-git-dir") };
  assert.equal(await startCommit(broken, started(T0 + 250)), GIT_FAILED);
});

test("the changed files are those added or modified since the start", async () => {
  const folder = app();
  write(folder, "kept.py");
  write(folder, "gone.py");
  write(folder, "reverted.py", "one\n");
  commitAll(folder);
  const start = git(folder, "rev-parse", "HEAD");
  // Committed since the start.
  write(folder, "committed_new.py");
  write(folder, "kept.py", "changed\n");
  write(folder, "reverted.py", "two\n");
  commitAll(folder);
  write(folder, "reverted.py", "one\n");
  commitAll(folder);
  // Not committed: staged, unstaged and untracked; a deletion; an ignored file.
  write(folder, "staged.py");
  git(folder, "add", "staged.py");
  write(folder, "README", "edited\n");
  write(folder, "untracked.py");
  rmSync(join(folder, "gone.py"));
  write(folder, ".gitignore", "ignored.py\n");
  write(folder, "ignored.py");
  const found = await changedParts(await repository(folder), folder, start);
  // `reverted.py` was committed changed and committed back: no net change since the start.
  assert.deepEqual(found?.committed?.toSorted(), ["committed_new.py", "kept.py"]);
  assert.deepEqual(found?.uncommitted.toSorted(), [
    ".gitignore",
    "README",
    "gone.py", // named, though gone: a deletion is a change
    "staged.py",
    "untracked.py",
  ]);
});

test("without a start commit only the uncommitted files count", async () => {
  const folder = app();
  write(folder, "untracked.py");
  write(folder, "README", "edited\n");
  const found = await changedParts(await repository(folder), folder, null);
  assert.deepEqual(found?.uncommitted.toSorted(), ["README", "untracked.py"]);
  assert.deepEqual(found?.committed, []);
});

test("the changed files of a subfolder are relative to it", async () => {
  const folder = app();
  write(folder, "sub/a.py");
  commitAll(folder);
  const start = git(folder, "rev-parse", "HEAD");
  write(folder, "sub/b.py");
  write(folder, "elsewhere.py");
  commitAll(folder);
  write(folder, "sub/c.py");
  write(folder, "elsewhere2.py");
  const found = await changedParts(await repository(folder), join(folder, "sub"), start);
  assert.deepEqual(found, { uncommitted: ["c.py"], committed: ["b.py"] });
});

// --- git never writes the index here (measured on git 2.54.0, 2026-10-05) ---

function indexState(repo: string): [bigint, bigint, string] {
  const index = join(repo, ".git", "index");
  const found = statSync(index, { bigint: true });
  return [found.ino, found.mtimeNs, createHash("sha256").update(readFileSync(index)).digest("hex")];
}

/** A tracked file whose stat differs from the index and whose content does not. */
function touched(repo: string): void {
  const future = Date.now() / 1000 + 1000;
  utimesSync(join(repo, "README"), future, future);
}

/** Files older than the index, so that no entry is racily clean and hides a change. */
function settled(repo: string): void {
  const past = Date.now() / 1000 - 100;
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) utimesSync(path, past, past);
    }
  };
  visit(repo);
  git(repo, "update-index", "--refresh");
}

// Only a touched file makes git want to refresh the index: a clean, an edited or an untracked
// one cannot tell a command that writes it from one that does not.
test("no command of the file lists writes the index or leaves a lock", async () => {
  const folder = app();
  write(folder, "sub/more.py");
  commitAll(folder);
  const start = git(folder, "rev-parse", "HEAD");
  write(folder, "sub/after.py");
  commitAll(folder);
  settled(folder);
  touched(folder);
  const before = indexState(folder);
  const found = await repository(folder);
  // Each command ran and answered, so that an unchanged index is not a command that failed:
  // a thread that began before this repository was made runs every command of `startCommit`
  // (the time, the entries up to it, all the entries, the first one's old value, the empty tree).
  // Git reads a date under nine digits as a day of the month, so `1` failed on every 1st.
  assert.equal(await startCommit(found, started(100_000_000)), emptyTree(folder));
  assert.equal(
    await startCommit(found, started(Math.trunc(Date.now() / 1000) + 1)),
    git(folder, "rev-parse", "HEAD"),
  );
  await projectFiles(found, folder);
  await projectFiles(found, join(folder, "sub"));
  await changedParts(found, folder, start);
  await changedParts(found, join(folder, "sub"), start);
  assert.deepEqual(indexState(folder), before);
  assert.ok(!existsSync(join(folder, ".git", "index.lock")));
});

test("a file that was only touched is not reported as changed", async () => {
  const folder = app();
  settled(folder);
  touched(folder);
  const found = await changedParts(
    await repository(folder),
    folder,
    git(folder, "rev-parse", "HEAD"),
  );
  assert.deepEqual(found, { uncommitted: [], committed: [] });
  // The commands the turn-end message uses report it, which is why they are not used here.
  assert.equal(git(folder, "diff-files", "--name-only"), "README");
});

test("the measurement would notice a write", () => {
  // A control: `git status` without `--no-optional-locks` refreshes the index of a touched
  // file, which is what the assertions above are made to catch.
  const folder = app();
  settled(folder);
  touched(folder);
  const before = indexState(folder);
  git(folder, "status", "--porcelain");
  assert.notDeepEqual(indexState(folder), before);
});

// --- the changes of every repository of the folder ---

test("git runs in at most a few repositories at once", async () => {
  const folder = work();
  let active = 0;
  let peak = 0;
  let done = 0;
  const start: typeof startCommit = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await nextTurn();
    return null;
  };
  const parts: typeof changedParts = async (found) => {
    active -= 1;
    done += 1;
    return { uncommitted: [`${basename(found.root)}.py`], committed: [] };
  };
  const repositories = Array.from({ length: 12 }, (_, i) =>
    fakeRepository(join(folder, `r${String(i).padStart(2, "0")}`)),
  );
  const { paths: found } = await changedAcross(folder, repositories, started(T0), {
    chains: 3,
    start,
    parts,
    clock: new FakeClock(),
  });
  assert.equal(done, 12);
  assert.equal(found.length, 12);
  assert.equal(peak, 3);
});

test("the changes of nested repositories are relative to the folder", async () => {
  const folder = work();
  const one = datedRepo(join(folder, "one"));
  const two = datedRepo(join(folder, "group", "two"));
  write(one, "a.py");
  commitAt(two, "b.py", T0 + 400);
  write(two, "c.py");
  const { paths: found } = await changedAcross(
    folder,
    [await repository(one), await repository(two)],
    started(T0 + 300),
    unhurried,
  );
  assert.deepEqual(found.toSorted(), ["group/two/b.py", "group/two/c.py", "one/a.py"]);
});

test("each repository is counted from where its own head was", async () => {
  const folder = work();
  const one = datedRepo(join(folder, "one"));
  const two = datedRepo(join(folder, "two"));
  commitAt(one, "before.py", T0 + 200); // before the thread began
  commitAt(two, "also_before.py", T0 + 250);
  commitAt(one, "during_one.py", T0 + 400);
  commitAt(two, "during_two.py", T0 + 500);
  const { paths: found } = await changedAcross(
    folder,
    [await repository(one), await repository(two)],
    started(T0 + 300),
    unhurried,
  );
  assert.deepEqual(found.toSorted(), ["one/during_one.py", "two/during_two.py"]);
});

test("a repository whose git fails adds no changes", async () => {
  const folder = work();
  const one = datedRepo(join(folder, "one"));
  write(one, "a.py");
  const found = await repository(one);
  const broken = { ...found, gitDir: join(folder, "no-such-git-dir") };
  assert.deepEqual((await changedAcross(folder, [broken], started(T0 + 150), unhurried)).paths, []);
  assert.deepEqual((await changedAcross(folder, [found], started(T0 + 150), unhurried)).paths, [
    "one/a.py",
  ]);
});

test("a repository with nothing made since the thread began has no changes", async () => {
  const folder = work();
  const repo = datedRepo(join(folder, "one"));
  const found = await changedAcross(folder, [await repository(repo)], started(T0 + 400), unhurried);
  assert.deepEqual(found, { paths: [], committed: [], complete: true });
});

test("the changes of a repository inside the folder are listed, the folder s own files are not", async () => {
  const folder = work();
  const nested = datedRepo(join(folder, "workspace"));
  write(nested, "docs/new.md");
  write(folder, "notes.txt"); // outside any repository: not a change
  const found = await changedAcross(
    folder,
    [await repository(nested)],
    started(T0 + 400),
    unhurried,
  );
  assert.deepEqual(found.paths, ["workspace/docs/new.md"]);
});

// --- whether every repository answered, and what was committed since the start ---

/** A repository under `work()` with `during.py` committed since `T0 + 300` and `dirty.py` not. */
async function changedRepository() {
  const folder = work();
  const one = datedRepo(join(folder, "one"));
  commitAt(one, "during.py", T0 + 400);
  write(one, "dirty.py");
  return { folder, found: await repository(one) };
}

test("every repository answering makes the changes complete, told apart by what was committed", async () => {
  const { folder, found: one } = await changedRepository();
  const found = await changedAcross(folder, [one], started(T0 + 300), unhurried);
  assert.equal(found.complete, true);
  assert.deepEqual(found.paths.toSorted(), ["one/dirty.py", "one/during.py"]);
  assert.deepEqual(found.committed, ["one/during.py"]);
});

test("a repository whose git fails makes the changes incomplete, the others still answer", async () => {
  const folder = work();
  const one = datedRepo(join(folder, "one"));
  const two = datedRepo(join(folder, "two"));
  write(one, "a.py");
  write(two, "b.py");
  const broken = { ...(await repository(one)), gitDir: join(folder, "no-such-git-dir") };
  const found = await changedAcross(
    folder,
    [broken, await repository(two)],
    started(T0 + 150),
    unhurried,
  );
  assert.equal(found.complete, false);
  assert.deepEqual(found.paths, ["two/b.py"]);
});

test("a repository that runs over the time limit makes the changes incomplete", async () => {
  const folder = work();
  const clock = new FakeClock();
  const parts: typeof changedParts = () => new Promise(() => {});
  const pending = changedAcross(folder, [fakeRepository(join(folder, "one"))], started(T0), {
    clock,
    parts,
  });
  await nextTurn();
  await clock.advance(GIT_TIMEOUT / 1000);
  assert.deepEqual(await pending, { paths: [], committed: [], complete: false });
});

test("a diff that fails makes the changes incomplete and keeps the uncommitted files", async (t) => {
  const { folder, found } = await changedRepository();
  gitFailing(t, "diff-tree");
  const start = await startCommit(found, started(T0 + 300));
  assert.equal((await changedParts(found, folder, start as string))?.committed, null);
  assert.deepEqual(await changedAcross(folder, [found], started(T0 + 300), unhurried), {
    paths: ["one/dirty.py"],
    committed: [],
    complete: false,
  });
});

test("a start that git fails to read makes the changes incomplete and keeps the uncommitted files", async (t) => {
  const { folder, found } = await changedRepository();
  gitFailing(t, "rev-parse");
  assert.deepEqual(await changedAcross(folder, [found], started(T0 + 300), unhurried), {
    paths: ["one/dirty.py"],
    committed: [],
    complete: false,
  });
});

// A thread that began before the repository was made has `startCommit` ask all it can of the log.
for (const [call, pattern, failure] of [
  ["the count of the entries up to the thread's start", "*'rev-list -g --until='*", "exit 128"],
  ["the count of all the entries", "*'rev-list -g --count HEAD --'", "exit 128"],
  // Exit 128 is git's answer for a null old value: a signal is a failure it can be told from.
  ["the oldest entry's old value", "*'rev-parse --verify --quiet HEAD@{'[0-9]'}'", "kill -9 $$"],
  ["the empty tree", "*'hash-object -t tree'*", "exit 128"],
] as const) {
  test(`git failing on ${call} makes the changes incomplete`, async (t) => {
    const { folder, found } = await changedRepository();
    shimGit(t, `case "$*" in ${pattern}) ${failure};; esac`);
    assert.deepEqual(await changedAcross(folder, [found], started(T0 + 10), unhurried), {
      paths: ["one/dirty.py"],
      committed: [],
      complete: false,
    });
  });
}

// A path at the root named like the revision: git takes a bare `HEAD` for either, and refuses it. `head`
// is the same name to the file system of a Mac.
for (const [bound, expected] of [
  ["", ["HEAD/x.txt", "app/during.py"]],
  ["app", ["during.py"]],
] as const) {
  test(`a folder named HEAD leaves the changes complete, bound to "${bound}"`, async () => {
    const repo = datedRepo(join(work(), "one"));
    commitAt(repo, "HEAD/x.txt", T0 + 400);
    commitAt(repo, "app/during.py", T0 + 401);
    const found = [await repository(repo)];
    const folder = join(repo, bound);
    for (const thread of [T0 + 10, T0 + 300]) {
      const changed = await changedAcross(folder, found, started(thread), unhurried);
      assert.equal(changed.complete, true, `thread of ${thread}`);
      for (const path of expected) assert.ok(changed.committed.includes(path), path);
    }
  });
}

test("a start that no longer resolves makes the changes incomplete", async () => {
  // Rewritten history: the commit the reflog names is gone.
  const { folder, found } = await changedRepository();
  const gone = "0123456789".repeat(4);
  assert.deepEqual(
    await changedAcross(folder, [found], started(T0 + 300), {
      ...unhurried,
      start: async () => gone,
    }),
    { paths: ["one/dirty.py"], committed: [], complete: false },
  );
});

test("no repository is complete with no changes", async () => {
  assert.deepEqual(await changedAcross(work(), [], started(T0)), {
    paths: [],
    committed: [],
    complete: true,
  });
});
