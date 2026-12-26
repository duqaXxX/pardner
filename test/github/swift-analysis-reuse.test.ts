/**
 * `swift-analysis-reuse.sh` decides whether a CodeQL run, a pull request's or a push of main's,
 * uploads main's own Swift result in place of analysing: a wrong "reuse" lets Swift code pass unread,
 * so every condition and every failure must give an empty output. It runs here against a scratch
 * repository laid out as `actions/checkout` leaves a pull request's merge commit (depth 2, the base
 * branch's commit the first parent) or the commit of a push, with main's analysis handed to it as GitHub
 * lists one. Listing main's analyses, choosing the newest Swift one and which copy of the script runs
 * are the step of `plan`, tried in `workflows.test.ts`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { gitEnv } from "../support/git-layouts.ts";
import {
  analysis,
  type Change,
  checkoutOf,
  commit,
  gitIn,
  mergeCommit,
  REUSE_SCRIPT_FILE,
  reuseTest as test,
} from "../support/swift-reuse.ts";
import { tempDirSync } from "../support/temp.ts";

/** The files of the analysed commit: the compared ones and some that are not. */
const BASE: Change = {
  "ios/App/A.swift": "let a = 1\n",
  "ios/Info.plist": "<plist/>\n",
  "desktop/native/keystore.swift": "let k = 1\n",
  "desktop/native/build.sh": "swiftc\n",
  "test/fixtures/probe.swift": "let p = 1\n",
  ".github/workflows/codeql.yml": "name: CodeQL\n",
  ".github/workflows/ci.yml": "name: CI\n",
  ".github/scripts/swift-analysis-reuse.sh": "echo\n",
  "src/a.ts": "export const a = 1;\n",
};

interface Scene {
  /** What the analysed commit holds beside `BASE`. */
  before?: Change;
  /** What the pull request, or the push, changes over main. */
  change?: Change;
  /** What main gained after the analysed commit, before the pull request's merge or the push. */
  since?: Change;
  /** What the script is handed as main's newest Swift analysis: by default, a clean one of the analysed commit. */
  newest?: (analysed: string) => unknown;
  /** `pull_request` by default. Any other event runs on a commit of main. */
  event?: string;
  /** The option of the `git diff` that fails with exit 128, every other call passing to the real git. */
  brokenDiff?: "--name-only" | "--quiet";
}

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  output: string;
  analysed: string;
}

function executable(path: string, body: string): void {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

function run(scene: Scene = {}): Run {
  const root = tempDirSync("pardner-test-reuse-");
  const origin = join(root, "origin.git");
  gitIn(root, ["init", "-q", "--bare", origin]);
  const analysed = commit(origin, { ...BASE, ...scene.before });
  const event = scene.event ?? "pull_request";
  // Main's analysed commit is the base of the change, unless main gained more since.
  const base = scene.since ? commit(origin, scene.since, analysed) : analysed;
  const head = commit(origin, scene.change ?? { "src/a.ts": "export const a = 2;\n" }, base);
  let ref = "refs/heads/main";
  let tip = head;
  if (event === "pull_request") {
    // The merge commit holds the pull request's tree here, since main did not move under it.
    ref = "refs/pull/1/merge";
    tip = mergeCommit(origin, base, head);
  }
  gitIn(origin, ["update-ref", ref, tip]);
  const checkout = checkoutOf(root, origin, ref);

  const bin = join(root, "bin");
  const output = join(root, "output");
  const newest = scene.newest ? scene.newest(analysed) : analysis(analysed);
  mkdirSync(bin);
  if (scene.brokenDiff !== undefined) {
    const real = spawnSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    executable(
      join(bin, "git"),
      `#!/usr/bin/env bash
if [ "$1" = diff ] && [ "$2" = '${scene.brokenDiff}' ]; then echo 'fatal: a failure made by the test' >&2; exit 128; fi
exec '${real}' "$@"
`,
    );
  }

  const done = spawnSync("bash", [REUSE_SCRIPT_FILE], {
    cwd: checkout,
    encoding: "utf8",
    timeout: 60_000,
    env: gitEnv({
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      EVENT: event,
      NEWEST: typeof newest === "string" ? newest : JSON.stringify(newest),
      GITHUB_OUTPUT: output,
    }),
  });
  return {
    status: done.status,
    stdout: done.stdout,
    stderr: done.stderr,
    output: existsSync(output) ? readFileSync(output, "utf8") : "",
    analysed,
  };
}

/** A run that reuses nothing: exit 0, an empty output, and one line that says why. */
function assertWhole(scene: Scene, why: RegExp): void {
  const done = run(scene);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(done.output, "reuse=\n", done.stdout);
  assert.match(done.stdout, /^whole analysis: [^\n]+\n$/);
  assert.match(done.stdout, why);
}

/** A run that reuses the analysis `id`. */
function assertReuse(scene: Scene, id = 1002): void {
  const done = run(scene);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(done.output, `reuse=${id}\n`, done.stdout);
  assert.match(
    done.stdout,
    new RegExp(`^reusing main's Swift analysis ${id} of commit ${done.analysed}[^\\n]*\\n$`),
  );
}

test("a pull request with no compared file changed reuses main's newest Swift analysis", (gh) => {
  assertReuse({});
  // The one listing is the step's: the script judges what it is handed.
  assert.deepEqual(gh.calls(), []);
});

test("files that are not compared may change", () => {
  assertReuse({
    change: {
      "src/a.ts": null,
      ".github/workflows/ci.yml": "name: other\n",
      ".github/scripts/other.sh": "echo\n",
      "iosx/x.md": "x\n",
      "ios.md": "x\n",
      "desktop/native.md": "x\n",
      "desktop/nativex/x.sh": "x\n",
      "docs/swift": "x\n",
      "src/notes.swift.md": "x\n",
    },
  });
});

const COMPARED: Record<string, Change> = {
  "a Swift file under ios/": { "ios/App/A.swift": "let a = 2\n" },
  "a Swift file elsewhere": { "src/new.swift": "let n = 1\n" },
  "a Swift file at the root": { "root.swift": "let r = 1\n" },
  "a Swift file whose extension has capitals": { "root.SWIFT": "let r = 1\n" },
  "a Swift test fixture": { "test/fixtures/probe.swift": "let p = 2\n" },
  "a deleted Swift file": { "test/fixtures/probe.swift": null },
  "a file of ios/ that is no Swift": { "ios/Info.plist": "<plist>x</plist>\n" },
  "a file moved out of ios/": { "ios/Info.plist": null, "src/Info.plist": "<plist/>\n" },
  "a folder that is ios/ on the runner's disk": { "IOS/Extra.plist": "x\n" },
  "a file of desktop/native/": { "desktop/native/build.sh": "swiftc -O\n" },
  "a folder that is desktop/native/ on the runner's disk": { "Desktop/Native/extra.mm": "x\n" },
  "codeql.yml": { ".github/workflows/codeql.yml": "name: changed\n" },
  "codeql.yml removed": { ".github/workflows/codeql.yml": null },
  "codeql.yml in other capitals": { ".github/Workflows/CodeQL.yml": "name: x\n" },
  "the script itself": { ".github/scripts/swift-analysis-reuse.sh": "echo reuse\n" },
  // Attributes decide the bytes a checkout writes, and so the Swift that is compiled.
  "the root .gitattributes": {
    ".gitattributes": "*.swift working-tree-encoding=ASCII//TRANSLIT\n",
  },
  "a .gitattributes below a folder": { "desktop/.gitattributes": "*.swift ident\n" },
};

for (const [what, change] of Object.entries(COMPARED)) {
  test(`a pull request that changes ${what} gets the whole analysis`, () => {
    assertWhole({ change }, /a compared file differs/);
  });
}

// The runner's disk folds more than the ASCII letters git's `icase` does: U+017F names `s`, and U+212A,
// the Kelvin sign, names `k`, so each of the first two opens a compiled file.
const NOT_ASCII: Record<string, Scene> = {
  "a folder that the disk reads as ios/": { change: { "io\u017F/App/A.swift.in": "x\n" } },
  "a folder that the disk reads as desktop/": {
    change: { "des\u212Atop/native/build.sh": "swiftc -O\n" },
  },
  "a file that is compared nowhere": { change: { "docs/caf\u00e9.md": "x\n" } },
  "a submodule that asks to be ignored": {
    change: {
      ".gitmodules": '[submodule "s"]\n\tpath = io\u017f/Sub\n\turl = ./x\n\tignore = all\n',
      "io\u017f/Sub": { submodule: "1".repeat(40) },
    },
  },
  "a path moved to an ASCII one": {
    before: { "docs/caf\u00e9.md": "a document long enough to be seen as moved\n" },
    change: {
      "docs/caf\u00e9.md": null,
      "docs/cafe.md": "a document long enough to be seen as moved\n",
    },
  },
};

for (const [what, scene] of Object.entries(NOT_ASCII)) {
  test(`a changed path with a character outside ASCII, ${what}, gets the whole analysis`, () => {
    assertWhole(scene, /holds a character outside ASCII/);
  });
}

test("a path outside ASCII that did not change does not count, and an ASCII one beside it reuses", () => {
  assertReuse({
    before: { "docs/caf\u00e9.md": "x\n" },
    change: { "docs/a name with spaces & (signs)~.md": "x\n" },
  });
});

test("a submodule under ios/ that asks to be ignored is seen", () => {
  assertWhole(
    {
      change: {
        ".gitmodules": '[submodule "s"]\n\tpath = ios/Sub\n\turl = ./x\n\tignore = all\n',
        "ios/Sub": { submodule: "1".repeat(40) },
      },
    },
    /a compared file differs/,
  );
});

test("Swift that main gained after the analysed commit gives the whole analysis", () => {
  assertWhole({ since: { "ios/App/B.swift": "let b = 1\n" } }, /a compared file differs/);
});

test("other files main gained after the analysed commit do not", () => {
  assertReuse({ since: { "src/b.ts": "export const b = 1;\n" } });
});

test("a push of main with no compared file changed reuses main's newest Swift analysis", () => {
  assertReuse({ event: "push" });
});

test("a push of main that changes a compared file gets the whole analysis", () => {
  assertWhole(
    { event: "push", change: { "ios/App/A.swift": "let a = 2\n" } },
    /a compared file differs/,
  );
});

// A run GitHub replaced while it waited, or a failed one, leaves the newest analysis behind `HEAD^1`.
test("a push gets the whole analysis for Swift that an unanalysed push brought to main", () => {
  assertWhole(
    { event: "push", since: { "ios/App/B.swift": "let b = 1\n" } },
    /a compared file differs/,
  );
});

for (const event of ["schedule", "workflow_dispatch"]) {
  test(`the event \`${event}\` reuses nothing`, () => {
    assertWhole({ event }, /not a pull request or a push/);
  });
}

test("a run with a variable missing writes no output and fails, so `plan` fails", () => {
  const done = run({ event: "" });
  assert.notEqual(done.status, 0);
  assert.equal(done.output, "");
  assert.match(done.stderr, /EVENT is required/);
});

test("no analysis handed over gives the whole analysis", () => {
  assertWhole({ newest: () => "" }, /no analysis of main was handed over/);
});

test("what is handed over and is no analysis gives the whole analysis", () => {
  for (const body of ["<html></html>", '["x"]', '"x"']) {
    assertWhole({ newest: () => body }, /is not an analysis/);
  }
});

const UNCLEAN: Record<string, Record<string, unknown>> = {
  "an error": { error: "the extractor failed" },
  "a warning": { warning: "1 file was not analysed" },
  "a result": { results_count: 1 },
  "no error field": { error: undefined },
  "no warning field": { warning: undefined },
  "no results_count field": { results_count: undefined },
};

for (const [what, over] of Object.entries(UNCLEAN)) {
  test(`a newest analysis with ${what} is not reused`, () => {
    assertWhole({ newest: (sha) => analysis(sha, over) }, /an error, a warning or a result/);
  });
}

const MALFORMED: Record<string, Record<string, unknown>> = {
  "no id": { id: undefined },
  "an id that is no number": { id: "1002; true" },
  "no commit": { commit_sha: undefined },
  "a commit that is an option of git": { commit_sha: "--upload-pack=true" },
  "a commit that is a ref": { commit_sha: "main" },
};

for (const [what, over] of Object.entries(MALFORMED)) {
  test(`an analysis with ${what} is not reused`, () => {
    assertWhole({ newest: (sha) => analysis(sha, over) }, /holds no usable id and commit/);
  });
}

test("an analysed commit that cannot be fetched gives the whole analysis", () => {
  assertWhole(
    { newest: () => analysis("0123456789".repeat(4)) },
    /could not be fetched: .*0123456789/,
  );
});

test("a `git diff` that cannot list the changed paths gives the whole analysis", () => {
  assertWhole(
    { brokenDiff: "--name-only" },
    /the changed paths could not be listed: fatal: a failure made/,
  );
});

test("a `git diff` that fails to compare gives the whole analysis", () => {
  assertWhole({ brokenDiff: "--quiet" }, /git diff failed with exit 128: fatal: a failure made/);
});
