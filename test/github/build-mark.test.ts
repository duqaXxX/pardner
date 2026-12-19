/**
 * The build mark (`.github/scripts/build-mark.mjs`): `prepack` writes `dist/build.json` for a pack
 * from a git checkout, and the release package leaves it out (`npm-package.mjs`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gitEnv } from "../support/git-layouts.ts";

// Plain JavaScript run on the runner's own node, loaded by URL with the types its JSDoc declares.
const { writeBuildMark, checkoutCommit } = (await import(
  new URL("../../.github/scripts/build-mark.mjs", import.meta.url).href
)) as {
  writeBuildMark: (paths: { root: string }) => string | null;
  checkoutCommit: (root: string) => string | null;
};
const { assemble } = (await import(
  new URL("../../.github/scripts/npm-package.mjs", import.meta.url).href
)) as { assemble: (paths: { root: string; out: string }) => void };

const ROOT = join(import.meta.dirname, "..", "..");
const MANIFEST = readFileSync(join(ROOT, "package.json"), "utf8");
const IDENTITY = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

/** A folder; `repository`: a repository with one commit made with plumbing, so that no hook of the machine runs. Returns the commit. Git runs without the `GIT_DIR` of an outer hook. */
function folder(t: { after(fn: () => void): void }, within = ""): string {
  const root = mkdtempSync(join(tmpdir(), "pardner-test-mark-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return within === "" ? root : join(root, within);
}
function repository(path: string, message = "mark"): string {
  mkdirSync(path, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", path, ...args], {
      encoding: "utf8",
      env: gitEnv(IDENTITY),
    }).trim();
  git("init", "-q");
  const tree = git("hash-object", "-t", "tree", "-w", "--stdin").trim();
  const commit = execFileSync("git", ["-C", path, "commit-tree", tree, "-m", message], {
    encoding: "utf8",
    env: gitEnv(IDENTITY),
    input: "",
  }).trim();
  git("update-ref", "HEAD", commit);
  return commit;
}

test("a checkout gets dist/build.json with its short commit", (t) => {
  const root = folder(t);
  const commit = repository(root);
  const written = writeBuildMark({ root });
  assert.ok(written !== null && /^[0-9a-f]{7,40}$/.test(written));
  assert.ok(commit.startsWith(written));
  assert.deepEqual(JSON.parse(readFileSync(join(root, "dist", "build.json"), "utf8")), {
    commit: written,
  });
});

test("a folder that is no checkout gets none, and a stale one is removed", (t) => {
  const root = folder(t);
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist", "build.json"), JSON.stringify({ commit: "abcdef0" }));
  assert.equal(writeBuildMark({ root }), null);
  assert.ok(!existsSync(join(root, "dist", "build.json")));
  assert.equal(writeBuildMark({ root: join(root, "missing") }), null, "a folder that is not there");
});

test("a folder inside another repository is no checkout of its own: it takes no commit of the outer one", (t) => {
  const outer = folder(t);
  repository(outer);
  const inner = join(outer, "unpacked-tarball");
  mkdirSync(inner);
  assert.equal(checkoutCommit(inner), null);
  assert.equal(writeBuildMark({ root: inner }), null);
  assert.ok(!existsSync(join(inner, "dist", "build.json")));
});

test("a GIT_DIR in the environment (a hook's) changes nothing: no mark for a non-checkout, the own commit for a checkout", (t) => {
  const other = folder(t);
  const otherCommit = repository(other, "another repository");
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = join(other, ".git");
  t.after(() => {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
  });
  const bare = folder(t);
  assert.equal(checkoutCommit(bare), null, "a folder that is no checkout");
  assert.equal(writeBuildMark({ root: bare }), null);
  const outer = folder(t);
  repository(outer);
  const inner = join(outer, "unpacked-tarball");
  mkdirSync(inner);
  assert.equal(checkoutCommit(inner), null, "a folder inside another repository");
  const own = folder(t);
  const ownCommit = repository(own);
  const written = checkoutCommit(own);
  assert.ok(written !== null && ownCommit.startsWith(written), "a checkout names its own commit");
  assert.ok(!otherCommit.startsWith(written));
});

test("a path with spaces and dots is a checkout like another", (t) => {
  const root = folder(t, "a b.c");
  repository(root);
  assert.notEqual(writeBuildMark({ root }), null);
  assert.ok(existsSync(join(root, "dist", "build.json")));
});

test("the release package leaves build.json out and keeps the rest of dist", (t) => {
  const root = folder(t);
  repository(root);
  writeFileSync(join(root, "package.json"), MANIFEST);
  writeFileSync(join(root, "LICENSE"), "MIT");
  mkdirSync(join(root, "npm"));
  writeFileSync(join(root, "npm", "README.md"), "readme");
  mkdirSync(join(root, "dist", "host"), { recursive: true });
  writeFileSync(join(root, "dist", "main.js"), "#!/usr/bin/env node\n");
  writeFileSync(
    join(root, "dist", "host", "build.json"),
    "a file of another folder is not the mark",
  );
  writeBuildMark({ root });
  assert.ok(existsSync(join(root, "dist", "build.json")), "the pack from the checkout holds it");
  const out = join(root, "out");
  assemble({ root, out });
  assert.ok(!existsSync(join(out, "dist", "build.json")), "the release package holds none");
  assert.ok(existsSync(join(out, "dist", "main.js")));
  assert.ok(existsSync(join(out, "dist", "host", "build.json")), "only the mark at dist's root");
});

test("prepack builds, then writes the mark", () => {
  const { scripts } = JSON.parse(MANIFEST) as { scripts: Record<string, string> };
  const steps = (scripts.prepack ?? "").split(" && ");
  assert.equal(steps.at(-2), "npm run build");
  assert.equal(steps.at(-1), "node .github/scripts/build-mark.mjs");
});
