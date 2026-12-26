/**
 * The scratch repository in which the reuse of main's Swift analysis is tried: commits built with no
 * working tree, a checkout as `actions/checkout` leaves it, and an analysis as GitHub lists it.
 */
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type FakeGh, fakeGh } from "./fake-gh.ts";
import { gitReading } from "./git-layouts.ts";
import { HAS_JQ } from "./jq.ts";
import { tempDirSync } from "./temp.ts";

/** Why these tests cannot run here: the scripts run under bash, read POSIX paths and parse the list with jq. */
export const skipReuse =
  process.platform === "win32" ? "the script runs under bash" : !HAS_JQ && "no jq on this system";

/** The script that judges whether main's Swift result may be copied, in this checkout. */
export const REUSE_SCRIPT_FILE = fileURLToPath(
  new URL("../../.github/scripts/swift-analysis-reuse.sh", import.meta.url),
);

/** A test with a false `gh` of its own, which every command it runs answers from. */
export const reuseTest = (name: string, body: (gh: FakeGh) => void) =>
  test(name, { skip: skipReuse }, (t) => body(fakeGh(t)));

/** `git` with what it reads on stdin, in a repository where no setting of macOS folds two paths into one. */
export function gitIn(
  cwd: string,
  args: string[],
  input = "",
  extra: Record<string, string> = {},
): string {
  // Two paths that differ in case stay two, and the Kelvin sign stays itself.
  const config = ["-c", "core.ignorecase=false", "-c", "core.precomposeunicode=false"];
  return gitReading(cwd, [...config, ...args], input, extra);
}

/** A path's new content (`null` removes it), or a commit a submodule there points at. */
export type Change = Record<string, string | null | { submodule: string }>;

/**
 * A commit on `parents` (the first one's tree, with `change`) built in an index of its own, with no
 * working tree: paths that differ only in case stay two paths, on a Mac's disk too.
 */
export function commit(repo: string, change: Change, ...parents: string[]): string {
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

/** GitHub's merge commit of `head` into `base`: the head's tree, the base the first parent. */
export function mergeCommit(repo: string, base: string, head: string): string {
  const tree = gitIn(repo, ["rev-parse", `${head}^{tree}`]);
  return gitIn(repo, ["commit-tree", tree, "-p", base, "-p", head, "-m", "merge"]);
}

/**
 * A checkout under `root` of `ref` of the repository `origin`, as `actions/checkout` leaves it with
 * `fetch-depth: 2`: a pull request's merge commit, or the commit a push brought to main.
 */
export function checkoutOf(root: string, origin: string, ref: string): string {
  const checkout = join(root, "checkout");
  gitIn(root, ["init", "-q", checkout]);
  gitIn(checkout, ["remote", "add", "origin", pathToFileURL(origin).href]);
  gitIn(checkout, ["fetch", "-q", "--no-tags", "--depth=2", "origin", ref]);
  gitIn(checkout, ["checkout", "-q", "--detach", "FETCH_HEAD"]);
  return checkout;
}

/** An analysis of main as GitHub lists it, with synthetic ids. */
export function analysis(
  commitSha: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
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
export const javascript = (commitSha: string): Record<string, unknown> =>
  analysis(commitSha, { category: "/language:javascript-typescript", id: 1003, results_count: 13 });
