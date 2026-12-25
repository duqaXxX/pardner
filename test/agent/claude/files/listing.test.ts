import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { trustedRepository, untrustedRepository } from "../../../../src/agent/claude/trust.ts";
import type { Repository } from "../../../../src/agent/seam.ts";
import {
  folderFiles,
  projectFiles,
  type RepositoryLookup,
  repositoriesOf,
  untrustedRepositories,
  usable,
  walkFiles,
} from "../../../../src/core/files/listing.ts";
import { AsyncEvent, FakeClock } from "../../../support/fake-clock.ts";
import { addWorktree, committed, git, gitInit, trust } from "../../../support/git-layouts.ts";
import {
  anyRepository,
  commitAll,
  POSIX,
  repository,
  scratch,
  write,
  writeAll,
} from "./support.ts";

const tmp = scratch();
const BOTH = {
  skip: POSIX.skip,
};

/** A repository with one commit, `README`: the session's folder when it is itself one. */
function app(): string {
  return committed(join(tmp.dir, "app"));
}

/**
 * A session's folder: not a repository, trusted in Claude Code, repositories inside it. The
 * folder's trust covers none of them: a test records the trust of each it wants usable
 * (`trustAlso`).
 */
function work(): { work: string; home: string; lookup: RepositoryLookup } {
  const home = join(tmp.dir, "home");
  mkdirSync(home, { recursive: true });
  const folder = join(tmp.dir, "work");
  mkdirSync(folder, { recursive: true });
  trust(home, [folder]);
  return { work: folder, home, lookup: lookupIn(home) };
}

function lookupIn(home: string): RepositoryLookup {
  return (directory) => trustedRepository(directory, home);
}

/** The owner's trust of `repositories`, each on its own, beside the session's folder. */
function trustAlso(folder: string, home: string, ...repositories: string[]): void {
  trust(home, [folder, ...repositories]);
}

async function roots(folder: string, lookup: RepositoryLookup): Promise<string[]> {
  return (await repositoriesOf(folder, lookup)).map((found) => found.root).toSorted();
}

/** A budget no listing of a test uses up, on a loaded machine too. */
const ROOMY = 60;

/** The files of `folder` as the Files panel lists them: its repositories looked up, then listed. */
async function filesOf(lookup: RepositoryLookup, folder: string): Promise<readonly string[]> {
  const [files, complete] = await folderFiles(folder, await repositoriesOf(folder, lookup), ROOMY);
  assert.ok(complete);
  return files;
}

function fakeRepository(root: string): Repository {
  return { root, key: root, gitDir: join(root, ".git"), insideGitDir: false };
}

/** A clock that says when a sleep was asked for, so that a test advances it after that. */
class WatchedClock extends FakeClock {
  readonly slept = new AsyncEvent();

  override sleep(seconds: number, signal?: AbortSignal): Promise<void> {
    this.slept.set();
    return super.sleep(seconds, signal);
  }
}

// --- the file index ---

test("the index is the tracked files and the untracked ones not ignored", async () => {
  const folder = app();
  write(folder, ".gitignore", "*.log\nbuild/\n");
  write(folder, "src/tracked.py");
  commitAll(folder);
  write(folder, "src/new.py");
  write(folder, "debug.log");
  write(folder, "build/out.js");
  const found = (await projectFiles(await repository(folder), folder)) ?? [];
  assert.deepEqual(found.toSorted(), [".gitignore", "README", "src/new.py", "src/tracked.py"]);
});

// Windows forbids `*` in a file name, so the folder cannot exist there.
test("the index of a subfolder is relative to it and stops at its edge", {
  skip: process.platform === "win32" && "Windows forbids * in a file name",
}, async () => {
  const folder = app();
  // A folder named with glob characters: a pathspec must take it literally.
  const sub = join(folder, "we*ird [x]");
  write(folder, "we*ird [x]/in.py");
  write(folder, "we*ird [x]/deep/er.py");
  write(folder, "weeird x/outside.py");
  write(folder, "other.py");
  commitAll(folder);
  const found = (await projectFiles(await repository(folder), sub)) ?? [];
  assert.deepEqual(found.toSorted(), ["deep/er.py", "in.py"]);
});

test("the index follows a folder reached through a symlink", BOTH, async () => {
  const folder = app();
  write(folder, "sub/in.py");
  commitAll(folder);
  symlinkSync(join(folder, "sub"), join(tmp.dir, "via"));
  assert.deepEqual(await projectFiles(await repository(folder), join(tmp.dir, "via")), ["in.py"]);
});

test("a folder without a repository has no source", async () => {
  const plain = join(tmp.dir, "plain");
  mkdirSync(plain);
  assert.equal(usable(await anyRepository(plain)), null);
});

test("a git dir with no work tree is no source", async () => {
  const folder = app();
  const inside = await repository(join(folder, ".git"));
  assert.ok(inside.insideGitDir);
  assert.equal(usable(inside), null);
  assert.notEqual(usable(await repository(folder)), null);
});

// --- the repositories of a session's folder ---

test("a folder inside a repository has that repository", async () => {
  const folder = app();
  const home = join(tmp.dir, "home");
  mkdirSync(home);
  trust(home, [folder]);
  mkdirSync(join(folder, "src"));
  assert.deepEqual(await roots(folder, lookupIn(home)), [folder]);
  assert.deepEqual(await roots(join(folder, "src"), lookupIn(home)), [folder]);
});

test("a plain folder has the usable repositories two levels below it", async () => {
  const { work: folder, home, lookup } = work();
  const one = gitInit(join(folder, "one"));
  const two = gitInit(join(folder, "group", "two"));
  const three = gitInit(join(folder, "group", "deeper", "three")); // three levels down: not found
  trustAlso(folder, home, one, two, three);
  assert.deepEqual(await roots(folder, lookup), [one, two].toSorted());
});

test("a repository below a folder is kept only with its own trust", async () => {
  const { work: folder, home, lookup } = work();
  const trusted = gitInit(join(folder, "trusted"));
  gitInit(join(folder, "group", "other"));
  trustAlso(folder, home, trusted);
  assert.deepEqual(await roots(folder, lookup), [trusted]); // the folder's trust is not theirs
  trust(home, [folder]);
  assert.deepEqual(await roots(folder, lookup), []);
});

/** The keys of the repositories below `folder` still to trust, with the record in `home`. */
async function toTrust(folder: string, home: string): Promise<string[]> {
  const found = await untrustedRepositories(folder, lookupIn(home), (directory) =>
    untrustedRepository(directory, home),
  );
  return found.map((repository) => repository.key);
}

test("the repositories below a folder that lack their own trust are named, by key", async () => {
  // the ones `repositoriesOf` leaves out, which the owner can trust in the terminal.
  const { work: folder, home } = work();
  const trusted = gitInit(join(folder, "trusted"));
  const other = gitInit(join(folder, "group", "other"));
  const first = gitInit(join(folder, "a-first"));
  gitInit(join(folder, "group", "deeper", "three")); // three levels down: not looked at
  mkdirSync(join(folder, "plain")); // no repository
  trustAlso(folder, home, trusted);
  assert.deepEqual(await toTrust(folder, home), [first, other]);
  trust(home, [folder, trusted, other, first]);
  assert.deepEqual(await toTrust(folder, home), []);
});

test("worktrees of one checkout are named once, at the checkout their trust is keyed on", async () => {
  const { work: folder, home } = work();
  const main = gitInit(join(tmp.dir, "main"));
  addWorktree(main, join(folder, "wt-one"));
  addWorktree(main, join(folder, "wt-two"));
  assert.deepEqual(await toTrust(folder, home), [main]);
});

test("a repository no trust would cover is not named", async () => {
  const { work: folder, home } = work();
  git(folder, "init", "-q", "--bare", "store.git"); // a bare layout: no work tree, no key
  mkdirSync(join(folder, "broken"));
  writeFileSync(join(folder, "broken", ".git"), "not a gitfile\n"); // names no git dir
  assert.deepEqual(await toTrust(folder, home), []);
});

test("a folder in a usable repository names none below it", async () => {
  const folder = app();
  const home = join(tmp.dir, "home");
  mkdirSync(home);
  trust(home, [folder]);
  gitInit(join(folder, "vendor", "lib"));
  assert.deepEqual(await toTrust(folder, home), []);
});

test("the repositories below a folder are looked up together", async () => {
  const { work: folder } = work();
  for (const name of ["a", "b", "c", "d"]) gitInit(join(folder, name));
  // Every lookup answers for itself here: the trust is not what this test is about.
  let active = 0;
  let peak = 0;
  const slow: RepositoryLookup = async (directory) => {
    if (directory === folder) return null;
    active += 1;
    peak = Math.max(peak, active);
    // A turn of the event loop: the lookups that run together are all started by now.
    await nextTurn();
    active -= 1;
    return repository(directory);
  };
  assert.deepEqual(
    await roots(folder, slow),
    ["a", "b", "c", "d"].map((name) => join(folder, name)),
  );
  assert.equal(peak, 4); // not one after the other
});

test("a repository that is not usable is left out", BOTH, async () => {
  const { work: folder, home, lookup } = work();
  const kept = gitInit(join(folder, "a"));
  mkdirSync(join(folder, "broken"));
  writeFileSync(join(folder, "broken", ".git"), "not a gitfile\n"); // a `.git` that names no git dir
  const elsewhere = gitInit(join(tmp.dir, "elsewhere"));
  symlinkSync(elsewhere, join(folder, "link"));
  trustAlso(folder, home, kept, join(folder, "broken"), elsewhere);
  assert.deepEqual(await roots(folder, lookup), [join(folder, "a")]);
});

test("the search never goes into a repository for more", async () => {
  const { work: folder, home, lookup } = work();
  const outer = gitInit(join(folder, "outer"));
  const vendored = gitInit(join(outer, "vendored"));
  trustAlso(folder, home, outer, vendored);
  assert.deepEqual(await roots(folder, lookup), [outer]);
});

test("hidden folders are not searched for a repository", async () => {
  const { work: folder, home, lookup } = work();
  trustAlso(folder, home, gitInit(join(folder, ".hidden")));
  assert.deepEqual(await roots(folder, lookup), []);
});

test("a folder in an untrusted repository has nothing below it", async () => {
  const home = join(tmp.dir, "home");
  mkdirSync(home);
  const outer = gitInit(join(tmp.dir, "outer"));
  const folder = join(outer, "packages");
  const inner = gitInit(join(folder, "lib"));
  const lookup = lookupIn(home);
  assert.deepEqual(await roots(folder, lookup), []);
  trust(home, [inner]); // a repository the owner trusted on its own stays usable
  assert.deepEqual(await roots(folder, lookup), [inner]);
  trust(home, [outer]);
  assert.deepEqual(await roots(folder, lookup), [outer]);
});

// --- what a folder lists ---

test("a plain folder is walked for regular files only", POSIX, async () => {
  const plain = join(tmp.dir, "plain");
  writeAll(plain, "a.txt", "docs/b.md", "docs/deep/c.md", ".hidden/d.txt");
  write(join(tmp.dir, "outside"), "secret.txt");
  symlinkSync(join(tmp.dir, "outside"), join(plain, "dir-link"));
  symlinkSync(join(plain, "a.txt"), join(plain, "file-link"));
  writeAll(plain, ".git/config", "sub/.git/config");
  mkdirSync(join(plain, "empty-dir"));
  assert.deepEqual((await filesOf(anyRepository, plain)).toSorted(), [
    ".hidden/d.txt",
    "a.txt",
    "docs/b.md",
    "docs/deep/c.md",
  ]);
});

test("a folder inside a repository lists what git does not ignore", async () => {
  const folder = app();
  write(folder, ".gitignore", ".venv/\n*.log\n");
  writeAll(folder, "src/tracked.py");
  commitAll(folder);
  writeAll(folder, "src/new.py", ".venv/lib/pkg.py", "debug.log");
  assert.deepEqual((await filesOf(anyRepository, folder)).toSorted(), [
    ".gitignore",
    "README",
    "src/new.py",
    "src/tracked.py",
  ]);
  assert.deepEqual((await filesOf(anyRepository, join(folder, "src"))).toSorted(), [
    "new.py",
    "tracked.py",
  ]);
});

test("the files of nested repositories come from git and the rest from disk", async () => {
  const { work: folder, home, lookup } = work();
  const nested = gitInit(join(folder, "pardner-workspace"));
  write(nested, ".gitignore", ".venv/\n");
  writeAll(nested, "docs/setup.md", ".venv/lib/pkg.py");
  commitAll(nested);
  writeAll(nested, "docs/new.md", ".venv/lib/more.py");
  const deep = gitInit(join(folder, "a", "b", "c")); // three levels down: walked like any folder
  trustAlso(folder, home, nested, deep);
  writeAll(deep, "x.txt", ".venv/y.txt");
  writeAll(folder, "notes.md", "a/readme.md");
  assert.deepEqual((await filesOf(lookup, folder)).toSorted(), [
    "a/b/c/.venv/y.txt",
    "a/b/c/x.txt",
    "a/readme.md",
    "notes.md",
    "pardner-workspace/.gitignore",
    "pardner-workspace/docs/new.md",
    "pardner-workspace/docs/setup.md",
  ]);
});

test("the files of a repository that is not usable are walked", BOTH, async () => {
  const { work: folder, home } = work();
  // A symlinked folder is not entered, so a repository behind a link is not listed at all.
  const elsewhere = committed(join(tmp.dir, "elsewhere"));
  symlinkSync(elsewhere, join(folder, "link"));
  trustAlso(folder, home, elsewhere);
  write(folder, "plain.txt");
  assert.deepEqual(await filesOf(lookupIn(home), folder), ["plain.txt"]);
});

test("a walk that runs out of time returns what it found and says so", async () => {
  writeAll(tmp.dir, "top.txt", "one/mid.txt", "one/two/low.txt");
  const visits = [false, true]; // the root is read, then the time is up
  let visited = 0;
  assert.deepEqual(await walkFiles(tmp.dir, new Set(), () => visits[visited++] ?? true), [
    ["top.txt"],
    false,
  ]);
  const [done, complete] = await walkFiles(tmp.dir, new Set(), () => false);
  assert.deepEqual(done.toSorted(), ["one/mid.txt", "one/two/low.txt", "top.txt"]);
  assert.ok(complete);
});

test("a listing whose git part timed out says it is not complete", BOTH, async () => {
  const folder = app();
  write(folder, "src/found.py");
  commitAll(folder);
  const repositories = await repositoriesOf(folder, anyRepository);
  const clock = new WatchedClock();
  clock.now = 100;
  const stub = join(tmp.dir, "bin", "git");
  write(join(tmp.dir, "bin"), "git", "#!/bin/sh\nexec sleep 30\n");
  chmodSync(stub, 0o755);
  const path = process.env.PATH ?? "";
  process.env.PATH = `${join(tmp.dir, "bin")}:${path}`;
  try {
    const pending = folderFiles(folder, repositories, 0.2, { clock });
    await clock.slept.wait(); // the budget's clock is running: git does not answer in time
    await clock.advance(0.2);
    assert.deepEqual(await pending, [[], false]);
  } finally {
    process.env.PATH = path;
  }
});

test("a folder with no time left to be walked is listed as not complete", async () => {
  const plain = join(tmp.dir, "plain");
  writeAll(plain, "first.txt");
  assert.deepEqual(await folderFiles(plain, [], 0), [[], false]);
  assert.deepEqual(await folderFiles(plain, [], ROOMY), [["first.txt"], true]);
});

test("a nested repository s index is relative to the folder above it", async () => {
  const { work: folder } = work();
  const nested = gitInit(join(folder, "app"));
  writeAll(nested, "docs/setup.md");
  commitAll(nested);
  assert.deepEqual(await projectFiles(await repository(nested), folder), ["app/docs/setup.md"]);
});

// --- the changes of every repository of the folder ---

test("the listing runs git in at most a few repositories at once", async () => {
  const { work: folder } = work();
  let active = 0;
  let peak = 0;
  const listed: typeof projectFiles = async (found) => {
    active += 1;
    peak = Math.max(peak, active);
    await nextTurn();
    active -= 1;
    return [`${basename(found.root)}/a.py`];
  };
  const repositories = Array.from({ length: 8 }, (_, i) =>
    fakeRepository(join(folder, `r${String(i).padStart(2, "0")}`)),
  );
  const [files, complete] = await folderFiles(folder, repositories, 5, {
    chains: 2,
    list: listed,
    clock: new FakeClock(),
  });
  assert.ok(complete);
  assert.equal(files.length, 8);
  assert.equal(peak, 2);
});
