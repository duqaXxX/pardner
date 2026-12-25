/**
 * `swift-analysis-reuse.sh` decides whether a pull request's CodeQL run uploads main's own Swift
 * result in place of analysing: a wrong "reuse" lets Swift code pass unread, so every condition and
 * every failure must give an empty output. It runs here against a scratch repository laid out as
 * `actions/checkout` leaves a pull request's merge commit (depth 2, the base branch's commit the
 * first parent) and a false `gh` that answers as GitHub does (the list of analyses, and the lines
 * `gh` writes for a failed call, both recorded on 2026-12-25 with gh against this repository).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test as nodeTest } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type FakeGh, fakeGh } from "../support/fake-gh.ts";
import { gitEnv } from "../support/git-layouts.ts";
import { tempDirSync } from "../support/temp.ts";

// The script runs under bash, reads POSIX paths and parses the list with jq.
const skip =
  process.platform === "win32"
    ? "the script runs under bash"
    : spawnSync("jq", ["--version"]).status !== 0 && "no jq on this system";
/** A test with a false `gh` of its own, which every run of the script it makes answers from. */
const test = (name: string, body: (gh: FakeGh) => void) =>
  nodeTest(name, { skip }, (t) => body(fakeGh(t)));

const SCRIPT = fileURLToPath(
  new URL("../../.github/scripts/swift-analysis-reuse.sh", import.meta.url),
);

/** `git` with what it reads on stdin, which the shared `git` cannot give it. */
function gitIn(
  cwd: string,
  args: string[],
  input = "",
  extra: Record<string, string> = {},
): string {
  // Neither setting of macOS: two paths that differ in case stay two, and the Kelvin sign stays itself.
  const config = ["-c", "core.ignorecase=false", "-c", "core.precomposeunicode=false"];
  const result = spawnSync("git", [...config, ...args], {
    cwd,
    encoding: "utf8",
    input,
    env: gitEnv(extra),
  });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A path's new content (`null` removes it), or a commit a submodule there points at. */
type Change = Record<string, string | null | { submodule: string }>;

/**
 * A commit on `parents` (the first one's tree, with `change`) built in an index of its own, with no
 * working tree: paths that differ only in case stay two paths, on a Mac's disk too.
 */
function commit(repo: string, change: Change, ...parents: string[]): string {
  const index = { GIT_INDEX_FILE: join(tempDirSync("pardner-test-reuse-index-"), "index") };
  const [first] = parents;
  gitIn(repo, first === undefined ? ["read-tree", "--empty"] : ["read-tree", first], "", index);
  for (const [path, content] of Object.entries(change)) {
    if (content === null) {
      // Mode 0 removes the path: `--force-remove` asks for a work tree.
      gitIn(repo, ["update-index", "--index-info"], `0 ${"0".repeat(40)}\t${path}\n`, index);
      continue;
    }
    const [mode, id] =
      typeof content === "string"
        ? ["100644", gitIn(repo, ["hash-object", "-w", "--stdin"], content)]
        : ["160000", content.submodule];
    gitIn(repo, ["update-index", "--add", "--cacheinfo", `${mode},${id},${path}`], "", index);
  }
  const tree = gitIn(repo, ["write-tree"], "", index);
  return gitIn(repo, [
    "commit-tree",
    tree,
    "-m",
    "c",
    ...parents.flatMap((parent) => ["-p", parent]),
  ]);
}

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

/** An analysis of main as GitHub lists it, with synthetic ids. */
function analysis(commitSha: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ref: "refs/heads/main",
    commit_sha: commitSha,
    analysis_key: ".github/workflows/codeql.yml:analyze",
    environment: '{"build-mode":"manual","language":"swift","runner":"macos-26"}',
    category: "/language:swift",
    error: "",
    created_at: "2026-12-25T14:33:37Z",
    results_count: 0,
    rules_count: 27,
    id: 1002,
    url: "https://api.github.com/repos/owner/name/code-scanning/analyses/1002",
    sarif_id: "00000000-0000-0000-0000-000000000000",
    tool: { name: "CodeQL", guid: null, version: "2.27.7" },
    deletable: true,
    warning: "",
    ...over,
  };
}

/** The analysis of another language, newer, with results as main's JavaScript one has. */
const javascript = (commitSha: string) =>
  analysis(commitSha, { category: "/language:javascript-typescript", id: 1003, results_count: 13 });

interface Scene {
  /** What the analysed commit holds beside `BASE`. */
  before?: Change;
  /** What the pull request changes over main. */
  change?: Change;
  /** What main gained after the analysed commit, before the pull request's merge. */
  since?: Change;
  /** The body `gh` answers with, from the analysed commit: by default, one clean Swift analysis. */
  list?: (analysed: string) => unknown;
  /** The lines `gh` writes to stderr for a failed call: it then exits 1. */
  failure?: string;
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

function run(gh: FakeGh, scene: Scene = {}): Run {
  const root = tempDirSync("pardner-test-reuse-");
  const origin = join(root, "origin.git");
  gitIn(root, ["init", "-q", "--bare", origin]);
  const analysed = commit(origin, { ...BASE, ...scene.before });
  // Main's analysed commit is the base of the pull request, unless main gained more since.
  const base = scene.since ? commit(origin, scene.since, analysed) : analysed;
  const head = commit(origin, scene.change ?? { "src/a.ts": "export const a = 2;\n" }, base);
  // GitHub's merge commit: the pull request's tree here, since main did not move under it.
  const merge = commit(origin, {}, head);
  const tree = gitIn(origin, ["rev-parse", `${merge}^{tree}`]);
  const merged = gitIn(origin, ["commit-tree", tree, "-p", base, "-p", head, "-m", "merge"]);
  gitIn(origin, ["update-ref", "refs/pull/1/merge", merged]);

  const checkout = join(root, "checkout");
  gitIn(root, ["init", "-q", checkout]);
  gitIn(checkout, ["remote", "add", "origin", pathToFileURL(origin).href]);
  gitIn(checkout, ["fetch", "-q", "--no-tags", "--depth=2", "origin", "refs/pull/1/merge"]);
  gitIn(checkout, ["checkout", "-q", "--detach", "FETCH_HEAD"]);

  const bin = join(root, "bin");
  const output = join(root, "output");
  const list = scene.list ? scene.list(analysed) : [analysis(analysed)];
  gh.behave({
    api: {
      stdout: typeof list === "string" ? list : JSON.stringify(list),
      stderr: scene.failure,
      code: scene.failure === undefined ? 0 : 1,
    },
  });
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

  const done = spawnSync("bash", [SCRIPT], {
    cwd: checkout,
    encoding: "utf8",
    timeout: 60_000,
    env: gitEnv({
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      EVENT: scene.event ?? "pull_request",
      REPO: "owner/name",
      GH_TOKEN: "none",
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
function assertWhole(gh: FakeGh, scene: Scene, why: RegExp): void {
  const done = run(gh, scene);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(done.output, "reuse=\n", done.stdout);
  assert.match(done.stdout, /^whole analysis: [^\n]+\n$/);
  assert.match(done.stdout, why);
}

/** A run that reuses the analysis `id`. */
function assertReuse(gh: FakeGh, scene: Scene, id = 1002): void {
  const done = run(gh, scene);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(done.output, `reuse=${id}\n`, done.stdout);
  assert.match(
    done.stdout,
    new RegExp(`^reusing main's Swift analysis ${id} of commit ${done.analysed}[^\\n]*\\n$`),
  );
}

test("a pull request with no compared file changed reuses main's newest Swift analysis", (gh) => {
  assertReuse(gh, {});
  assert.deepEqual(
    gh.calls().map((call) => call.args),
    [
      [
        "api",
        "repos/owner/name/code-scanning/analyses?ref=refs/heads/main&tool_name=CodeQL&per_page=100",
      ],
    ],
  );
});

test("files that are not compared may change", (gh) => {
  assertReuse(gh, {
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
  test(`a pull request that changes ${what} gets the whole analysis`, (gh) => {
    assertWhole(gh, { change }, /a compared file differs/);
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
  test(`a changed path with a character outside ASCII, ${what}, gets the whole analysis`, (gh) => {
    assertWhole(gh, scene, /holds a character outside ASCII/);
  });
}

test("a path outside ASCII that did not change does not count, and an ASCII one beside it reuses", (gh) => {
  assertReuse(gh, {
    before: { "docs/caf\u00e9.md": "x\n" },
    change: { "docs/a name with spaces & (signs)~.md": "x\n" },
  });
});

test("a submodule under ios/ that asks to be ignored is seen", (gh) => {
  assertWhole(
    gh,
    {
      change: {
        ".gitmodules": '[submodule "s"]\n\tpath = ios/Sub\n\turl = ./x\n\tignore = all\n',
        "ios/Sub": { submodule: "1".repeat(40) },
      },
    },
    /a compared file differs/,
  );
});

test("Swift that main gained after the analysed commit gives the whole analysis", (gh) => {
  assertWhole(gh, { since: { "ios/App/B.swift": "let b = 1\n" } }, /a compared file differs/);
});

test("other files main gained after the analysed commit do not", (gh) => {
  assertReuse(gh, { since: { "src/b.ts": "export const b = 1;\n" } });
});

for (const event of ["push", "schedule", "workflow_dispatch"]) {
  test(`the event \`${event}\` reuses nothing`, (gh) => {
    assertWhole(gh, { event }, /not a pull request/);
  });
}

test("a run with a variable missing writes no output and fails, so `plan` fails", (gh) => {
  const done = run(gh, { event: "" });
  assert.notEqual(done.status, 0);
  assert.equal(done.output, "");
  assert.match(done.stderr, /EVENT is required/);
});

test("main with no analysis gives the whole analysis", (gh) => {
  assertWhole(gh, { list: () => [] }, /no analysis of \/language:swift/);
});

test("main with analyses of other languages alone gives the whole analysis", (gh) => {
  assertWhole(gh, { list: (sha) => [javascript(sha)] }, /no analysis of \/language:swift/);
});

test("the Swift analysis is the one read, whatever a newer one of another language holds", (gh) => {
  assertReuse(gh, { list: (sha) => [javascript(sha), analysis(sha)] });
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
  test(`a newest analysis with ${what} is not reused, nor is the older clean one`, (gh) => {
    assertWhole(
      gh,
      { list: (sha) => [analysis(sha, over), analysis(sha, { id: 1001 })] },
      /an error, a warning or a result/,
    );
  });
}

test("the newest analysis is the one reused", (gh) => {
  assertReuse(
    gh,
    { list: (sha) => [analysis(sha, { id: 1004 }), analysis(sha, { results_count: 2 })] },
    1004,
  );
});

const MALFORMED: Record<string, Record<string, unknown>> = {
  "no id": { id: undefined },
  "an id that is no number": { id: "1002; true" },
  "no commit": { commit_sha: undefined },
  "a commit that is an option of git": { commit_sha: "--upload-pack=true" },
  "a commit that is a ref": { commit_sha: "main" },
};

for (const [what, over] of Object.entries(MALFORMED)) {
  test(`an analysis with ${what} is not reused`, (gh) => {
    assertWhole(gh, { list: (sha) => [analysis(sha, over)] }, /holds no usable id and commit/);
  });
}

test("a refused call says so with the API's status", (gh) => {
  // The second line is what gh adds when the token lacks a scope.
  assertWhole(
    gh,
    {
      list: () => ({ message: "Resource not accessible by integration", status: "403" }),
      failure:
        "gh: Resource not accessible by integration (HTTP 403)\ngh: This API operation needs a scope.\n",
    },
    /the call that lists main's analyses failed: .*\(HTTP 403\)/,
  );
});

test("a call that fails with no answer says what gh said", (gh) => {
  assertWhole(
    gh,
    { list: () => "", failure: "error connecting to api.github.com\ncheck your connection\n" },
    /failed: error connecting to api\.github\.com check your connection/,
  );
});

test("an answer that is no list of analyses gives the whole analysis", (gh) => {
  for (const body of ["<html></html>", '{"message":"Moved"}', '["x"]']) {
    assertWhole(gh, { list: () => body }, /is not what was expected/);
  }
});

test("an empty answer gives the whole analysis", (gh) => {
  assertWhole(gh, { list: () => "" }, /no analysis of \/language:swift/);
});

test("an analysed commit that cannot be fetched gives the whole analysis", (gh) => {
  assertWhole(
    gh,
    { list: () => [analysis("0123456789".repeat(4))] },
    /could not be fetched: .*0123456789/,
  );
});

test("a `git diff` that cannot list the changed paths gives the whole analysis", (gh) => {
  assertWhole(
    gh,
    { brokenDiff: "--name-only" },
    /the changed paths could not be listed: fatal: a failure made/,
  );
});

test("a `git diff` that fails to compare gives the whole analysis", (gh) => {
  assertWhole(
    gh,
    { brokenDiff: "--quiet" },
    /git diff failed with exit 128: fatal: a failure made/,
  );
});
