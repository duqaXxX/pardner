/**
 * The turn-end message's git calls over a repository an agent handed the core (`test/support/repositories.ts`:
 * any folder with a `.git` directory). The core runs git with the repository it is given and never
 * lets git search for one, so a planted filter of a repository nested or beside it does not run.
 * What a real agent's trust record has to tell apart (worktrees, gitfiles, bare layouts, folders
 * without trust) is tested with the Claude module (`test/agent/claude/turn-end-git.test.ts`).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { gitReading, gitState, readGit, runGit } from "../../src/core/turn-end.ts";
import { committed, git, gitEnv, UNHURRIED_GIT } from "../support/git-layouts.ts";
import { repositoryAt } from "../support/repositories.ts";

let tmp = "";
let marker = "";
let app = "";

beforeEach(() => {
  tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "pardner-test-core-turn-end-git-")));
  // The file a planted filter touches when git runs it.
  marker = join(tmp, "filter-ran");
  app = realpathSync(committed(join(tmp, "code", "app")));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** Someone else's repository: a clean filter bound to every path, and a file git must read. */
function planted(path: string): string {
  committed(path);
  git(path, "config", "filter.planted.clean", `sh -c 'touch "${marker}"; cat'`);
  mkdirSync(join(path, ".git", "info"), { recursive: true });
  writeFileSync(join(path, ".git", "info", "attributes"), "* filter=planted\n");
  writeFileSync(join(path, "README"), "two\nthree\n");
  return path;
}

function filterRan(): boolean {
  const ran = existsSync(marker);
  rmSync(marker, { force: true });
  return ran;
}

/** What a turn-end message that lets git find the repository runs in `folder`. */
function gitDiffsThere(folder: string): void {
  spawnSync("git", ["-C", folder, "diff-files", "--shortstat"], { env: gitEnv(), stdio: "ignore" });
}

test("the branch and the changes of a plain repository", async () => {
  writeFileSync(join(app, "README"), "one\nmore\n");
  assert.deepEqual(await gitState(app, repositoryAt, UNHURRIED_GIT), ["main", [1, 0]]);
  mkdirSync(join(app, "src"));
  assert.deepEqual(await gitState(join(app, "src"), repositoryAt, UNHURRIED_GIT), ["main", [1, 0]]);
  assert.deepEqual(await gitState(join(tmp, "nowhere"), repositoryAt, UNHURRIED_GIT), [null, null]);
});

test("readGit tells a run killed at its cap, counted in bytes, from one that ended on its own, and runGit keeps its text", async () => {
  const repository = await repositoryAt(app);
  assert.ok(repository);
  // 200 bytes of 0xE9 are 600 once decoded: over a cap of 300 as text, under it as bytes.
  writeFileSync(join(app, "latin"), Buffer.alloc(200, 0xe9));
  git(app, "add", "latin");
  const args = ["cat-file", "blob", ":latin"];
  const whole = await readGit(repository, args, undefined, 300);
  assert.equal(whole?.capped, false);
  assert.equal(whole?.code, 0);
  assert.equal(whole?.text.length, 200);
  const cut = await readGit(repository, args, undefined, 100);
  assert.equal(cut?.capped, true);
  assert.ok((cut?.text.length ?? 0) > 0);
  assert.equal(await runGit(repository, args, undefined, 100), cut?.text);
  const refused = await readGit(repository, ["cat-file", "blob", "0".repeat(40)]);
  assert.equal(refused?.capped, false);
  assert.equal(refused?.code, 128);
  assert.equal(await runGit(repository, ["cat-file", "blob", "0".repeat(40)]), null);
});

test("a nested repository staged as a gitlink is not entered", async () => {
  const nested = planted(join(app, "nested"));
  writeFileSync(join(nested, "README"), "two\n"); // the committed size: only its content tells
  git(app, "add", "nested");
  git(app, "commit", "-q", "-m", "gitlink");
  filterRan();
  // The control: a plain diff asks the nested repository whether it is dirty, under its config.
  gitDiffsThere(app);
  assert.ok(filterRan());
  assert.deepEqual(await gitState(app, repositoryAt, UNHURRIED_GIT), ["main", [0, 0]]);
  assert.ok(!filterRan());
});

test("a submodule counts by its commit alone", async () => {
  git(app, "submodule", "add", "-q", committed(join(tmp, "lib")), "sub");
  git(app, "config", "-f", ".gitmodules", "submodule.sub.ignore", "all");
  git(app, "commit", "-q", "-am", "sub");
  writeFileSync(join(app, "sub", "new"), "untracked\n");
  writeFileSync(join(app, "sub", "README"), "changed\n");
  assert.deepEqual(await gitState(app, repositoryAt, UNHURRIED_GIT), ["main", [0, 0]]);
  git(join(app, "sub"), "commit", "-q", "-am", "moved");
  assert.deepEqual(await gitState(app, repositoryAt, UNHURRIED_GIT), ["main", [1, 1]]);
});

test("a file named head at the root does not change the count", async () => {
  // git runs at the root: `HEAD` there must still be read as the commit, not as that file.
  mkdirSync(join(app, "src"));
  writeFileSync(join(app, "HEAD"), "a file\n".repeat(500));
  git(app, "add", "-A");
  git(app, "commit", "-q", "-m", "a file named HEAD");
  assert.deepEqual(await gitState(join(app, "src"), repositoryAt, UNHURRIED_GIT), ["main", [0, 0]]);
});

test("git is given the repository and never looks for one", async () => {
  // A folder whose `.git` git itself rejects, inside someone else's repository: git left to
  // search from there would walk up into that repository and run its filter.
  const clone = planted(join(dirname(app), "clone"));
  const kept = join(clone, "kept");
  for (const entry of ["objects", "refs"]) {
    mkdirSync(join(kept, ".git", entry), { recursive: true });
  }
  writeFileSync(join(kept, ".git", "HEAD"), "no ref at all\n");
  filterRan();
  gitDiffsThere(kept);
  assert.ok(filterRan()); // the control
  assert.deepEqual(await gitState(kept, repositoryAt, UNHURRIED_GIT), [null, null]);
  assert.ok(!filterRan());
});

// The stub is a shell script found through a `:` separated PATH.
test("every git call shares one time limit", {
  skip: process.platform === "win32" && "the stub git is a shell script",
}, async () => {
  const stub = join(tmp, "bin", "git");
  mkdirSync(dirname(stub));
  writeFileSync(stub, "#!/bin/sh\nsleep 0.5\n");
  chmodSync(stub, 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${dirname(stub)}:${path}`;
  try {
    assert.deepEqual(await gitState(app, repositoryAt, 800), [null, null]);
  } finally {
    process.env.PATH = path;
  }
});

test("a verdict of an untrusted repository gives the repository and no git fields", async () => {
  const repository = await repositoryAt(app);
  const reading = await gitReading(app, async () => ({ untrusted: repository as never }));
  assert.deepEqual(reading.state, [null, null]);
  assert.equal(reading.untrusted, repository);
});

test("a verdict that never answers gives no mark and no git fields within the limit", async () => {
  const never = new Promise<never>(() => {});
  const reading = await gitReading(app, () => never, 50);
  assert.deepEqual(reading.state, [null, null]);
  assert.equal(reading.untrusted, null);
});
