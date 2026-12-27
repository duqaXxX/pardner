/**
 * `.github/scripts/check-release-tag.sh`, the checks the three release workflows make before they build or publish: with `git` and `gh`
 * stand-ins, in a folder that holds a `package.json` and a changelog of its own. It runs only on a tag, where a broken check
 * costs the version number, so it is run here.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { standIn } from "../../support/stand-ins.ts";
import { tempDirSync } from "../../support/temp.ts";

const SCRIPT = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  ".github",
  "scripts",
  "check-release-tag.sh",
);
const SHA = "a1".repeat(20);

function check(
  over: { tag?: string; version?: string; changelog?: string; ancestor?: number; ci?: string } = {},
) {
  const version = over.version ?? "1.2.3";
  const root = tempDirSync("pardner-test-check-tag-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ version }));
  mkdirSync(join(root, "docs"));
  writeFileSync(
    join(root, "docs", "CHANGELOG.md"),
    over.changelog ?? `## [${version}] - 2026-01-01\n`,
  );
  const bin = join(root, "bin");
  mkdirSync(bin);
  standIn(
    bin,
    "git",
    `echo "git $*" >> calls; [ "$1" = merge-base ] && exit ${over.ancestor ?? 0}; exit 0`,
  );
  standIn(bin, "gh", `echo "gh $*" >> calls; echo '${over.ci ?? "success"}'`);
  const done = spawnSync("/bin/bash", [SCRIPT], {
    cwd: root,
    env: {
      PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      TAG: over.tag ?? `v${version}`,
      SHA,
      REPO: "owner/name",
    },
    encoding: "utf8",
    timeout: 30_000,
  });
  return { code: done.status, out: done.stdout + done.stderr, root };
}

test("a tag that names the version, on main, with its section and a successful CI run passes", () => {
  const done = check();
  assert.equal(done.code, 0);
  // The questions themselves: of `main` as it is now, and of CI's push run on it, a run still going included.
  assert.deepEqual(readFileSync(join(done.root, "calls"), "utf8").trimEnd().split("\n"), [
    "git fetch --no-tags origin main",
    `git merge-base --is-ancestor ${SHA} origin/main`,
    `gh api repos/owner/name/actions/workflows/ci.yml/runs?head_sha=${SHA}&event=push&branch=main --jq [.workflow_runs[] | (.conclusion // .status)] | join(" ")`,
  ]);
});

test("every other tag or commit stops the run, with its reason", () => {
  for (const [over, reason] of [
    [{ tag: "v1.2.4" }, /does not name package\.json's version 1\.2\.3/],
    [{ version: "1.2.3-rc.1" }, /prerelease/],
    [{ version: "1.2.3+1" }, /prerelease/],
    [{ changelog: "## [1.2.2] - 2026-01-01\n" }, /no section for 1\.2\.3/],
    [{ ancestor: 1 }, /is not on main/],
    [{ ci: "" }, /CI has no push run/],
    [{ ci: "failure" }, /CI on .*: failure/],
    [{ ci: "success in_progress" }, /CI on /],
  ] as const) {
    const done = check(over);
    assert.notEqual(done.code, 0, String(reason));
    assert.match(done.out, reason);
  }
});
