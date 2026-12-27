/**
 * What the workflows' text must hold so that a job on the default branch's cache scope restores no
 * entry the SDK release watch could have written (that job installs a release nobody has
 * reviewed, and a scheduled run uses that scope):
 *
 * - no `actions/cache` step, and no `cache` or `dependency-caching` input other than `false`;
 * - every `actions/setup-node` step sets `package-manager-cache: false`, and every
 *   `github/codeql-action/init` step sets `trap-caching: false`;
 * - the job `test` of `sdk-release-watch.yml`, which runs that release on a macOS runner with no
 *   container (the suite is for macOS), holds `cache-mode: none`, `timeout-minutes: 30` and
 *   `permissions` with `contents: read` alone, names no `secrets.` and no `github.token`, runs
 *   every `npm ci|install|test|run` step in a `working-directory` under `${{ runner.temp }}` (a
 *   copy of the checkout, which is no security boundary: the release's code runs as a user with
 *   passwordless sudo), and ignores a failure in one step only, `suite`, whose result the job's
 *   `outputs:` read as `steps.suite.outcome` (never `steps.suite.outputs`, which the release
 *   could write). The job `report`, the one that can write an issue, downloads no artifact, restores
 *   no cache, runs with its default condition and does not read `needs.test.result`; its last
 *   step also skips when the latest release is the pinned one.
 * - `node-release-watch.yml` writes issues only: `issues: write` is the one write permission it
 *   holds, and no step of it or of its script opens a pull request.
 *
 * And one Node for the project: every `actions/setup-node` step reads `node-version-file:
 * .node-version` and has no `node-version` input (that input would win over the file), but the
 * one of the job `other-node-tests` of `ci.yml`, which reads `.node-version-floor`; `.node-version`
 * holds an exact version of the major `engines.node` names, at least its floor, and
 * `.node-version-floor` holds that floor.
 *
 * The workflows are read as text: the repository has no YAML parser and takes no dependency. The
 * test does not follow YAML anchors, reusable workflows, or a cache an action opens that these
 * inputs do not switch off.
 *
 * And the three checks the main ruleset requires by name, which `ci.yml` must keep reporting (a renamed job leaves a
 * required check that never reports, and no pull request merges). `Tests (macOS)` only reports the result of the test
 * jobs, the Linux one included, and it must run, and fail, when one of them fails; no step of `ci.yml` may ignore its
 * own failure. The unit tests are in two parts: `node-tests` sets `PARDNER_TEST_PART` to `macos` and `linux-tests` to
 * `linux`, no other job or step sets it, and `linux-tests` has one `npm test` step, with a time limit and no condition.
 * The macOS test jobs are five runs at once, the runs a matrix starts counted one each, since GitHub runs five macOS jobs
 * at once: the window files' two halves (`--test-shard`) are both there and neither cancels the other, each test
 * command is in one job, and the Electron Node tests run after the floor's even when those failed. So that no run
 * goes uncounted, every job is written as `id:` with a runner label written out, and no other matrix is allowed.
 * The window tests have no condition, and they and the Electron Node tests have a time limit.
 *
 * And the iPhone's simulator: a step right after `npm ci` starts it (`phone-e2e.ts --start-simulator`), with a time
 * limit, and the step that runs the XCUITest takes its identifier, so that it boots while the app builds.
 *
 * And the evidence of a failed test: the jobs that draw the app set `PARDNER_TEST_FAILURES` on each step that
 * runs tests, the Swift tests leave their result bundle there, and each job's last step uploads that folder when
 * the job failed, for 14 days, under a name of its own for each job and half.
 *
 * And one rule about `codeql.yml`: the Swift entry uploads main's own result in place of analysing only for a
 * pull request or a push of `main`, never on the schedule, after `plan` succeeded and gave an analysis, and on a
 * push only when that `plan` ran in the current attempt of the run. `plan` checks out the event's own commit, has
 * the two read permissions it needs, and runs the base branch's copy of its script for a pull request and, for a
 * push, the copy at the commit of main's newest Swift analysis (its step runs here, against a scratch
 * repository). A failed `plan` still runs every analysis, whole. The workflow runs for pull requests to `main`,
 * pushes to `main` and the weekly schedule.
 *
 * And one rule about when CI runs: `ci.yml` runs on `main` only for a push that changes
 * `package.json`, the file `release.yml` reads the version from, and `release.yml` asks for that
 * push run on the tagged commit. The last test pins the two together.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { Behavior, FakeGh } from "../support/fake-gh.ts";
import { gitEnv } from "../support/git-layouts.ts";
import {
  analysis,
  checkoutOf,
  commit,
  gitIn,
  javascript,
  mergeCommit,
  REUSE_SCRIPT_FILE,
  reuseTest,
} from "../support/swift-reuse.ts";
import { tempDirSync } from "../support/temp.ts";

const DIR = join(import.meta.dirname, "..", "..", ".github", "workflows");
const WORKFLOWS = readdirSync(DIR).filter((name) => /\.ya?ml$/.test(name));

/** The lines of a workflow that are not comments, with their indentation kept. */
function codeOf(text: string): string[] {
  return text.split("\n").filter((line) => !/^\s*#/.test(line));
}

function indent(line: string): number {
  return line.length - line.trimStart().length;
}

/**
 * A `key: value` line, with the list dash, the quotes around the key, the space before the colon,
 * a trailing comment and the quotes around the value taken off. Null for any other line.
 */
function entry(line: string): { key: string; value: string } | null {
  const found = /^\s*(?:-\s+)?(["']?)([\w-]+)\1\s*:(?:\s+(.*))?$/.exec(line);
  if (!found) return null;
  const value = (found[3] ?? "")
    .replace(/\s+#.*$/, "")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2");
  return { key: found[2] as string, value };
}

/** Every list item of the workflow: its `- ` line and the lines more indented than the dash. */
function items(lines: string[]): string[][] {
  const result: string[][] = [];
  lines.forEach((line, at) => {
    if (!/^\s*- /.test(line)) return;
    const item = [line];
    for (const next of lines.slice(at + 1)) {
      if (next.trim() !== "" && indent(next) <= indent(line)) break;
      item.push(next);
    }
    result.push(item);
  });
  return result;
}

function usesOf(item: string[]): string[] {
  return item.flatMap((line) => {
    const found = entry(line);
    return found?.key === "uses" ? [found.value] : [];
  });
}

/** The list items that use `action`, whatever the quoting or the position of `uses:` in them. */
function stepsUsing(lines: string[], action: string): string[][] {
  return items(lines).filter((item) => usesOf(item).some((uses) => uses.startsWith(`${action}@`)));
}

function sets(step: string[], key: string, value: string): boolean {
  return step.some((line) => {
    const found = entry(line);
    return found?.key === key && found.value === value;
  });
}

/** A GitHub expression, built so that no string of this file holds a literal `${{`. */
const expr = (inner: string): string => `$\{{ ${inner} }}`;

/** What in a workflow's text restores a cache or leaves one switched on. */
function cacheProblems(text: string): string[] {
  const lines = codeOf(text);
  const problems: string[] = [];
  for (const line of lines) {
    const found = entry(line);
    if (found?.key === "uses" && /^actions\/cache(\/|@)/.test(found.value)) {
      problems.push(`actions/cache restores entries by a key anyone can compute: ${line.trim()}`);
    }
    if (
      (found?.key === "cache" || found?.key === "dependency-caching") &&
      found.value !== "false"
    ) {
      problems.push(`a \`${found.key}\` input restores a cache: ${line.trim()}`);
    }
  }
  for (const step of stepsUsing(lines, "actions/setup-node")) {
    // setup-node also caches on its own when package.json names a package manager.
    if (!sets(step, "package-manager-cache", "false")) {
      problems.push(`setup-node without \`package-manager-cache: false\`:\n${step.join("\n")}`);
    }
  }
  for (const step of stepsUsing(lines, "github/codeql-action/init")) {
    // CodeQL restores a TRAP cache by itself on a pull request.
    if (!sets(step, "trap-caching", "false")) {
      problems.push(`codeql-action/init without \`trap-caching: false\`:\n${step.join("\n")}`);
    }
  }
  return problems;
}

/** What in a job's text lets a setup-node step run a Node other than the one in `file`. */
function nodeVersionProblems(text: string, file = ".node-version"): string[] {
  const problems: string[] = [];
  for (const step of stepsUsing(codeOf(text), "actions/setup-node")) {
    if (!sets(step, "node-version-file", file)) {
      problems.push(`setup-node without \`node-version-file: ${file}\`:\n${step.join("\n")}`);
    }
    if (step.some((line) => entry(line)?.key === "node-version")) {
      problems.push(
        `setup-node with a \`node-version\` input, which wins over the file:\n${step.join("\n")}`,
      );
    }
  }
  return problems;
}

/** The one job that runs the floor of `engines.node`, and the file its Node comes from. */
const FLOOR_JOB = { workflow: "ci.yml", job: "other-node-tests", file: ".node-version-floor" };

/** The Node problems of a workflow, each job read against the file its Node must come from. */
function workflowNodeProblems(name: string, text: string): string[] {
  return [...jobsOf(text)].flatMap(([id, job]) =>
    nodeVersionProblems(
      job,
      name === FLOOR_JOB.workflow && id === FLOOR_JOB.job ? FLOOR_JOB.file : ".node-version",
    ),
  );
}

/** The permissions a workflow's text grants with write access, as `name: write`. */
function writePermissions(text: string): string[] {
  return codeOf(text).flatMap((line) => {
    const found = entry(line);
    if (found?.key === "permissions" && found.value === "write-all") {
      return ["permissions: write-all"];
    }
    return found?.value === "write" ? [`${found.key}: write`] : [];
  });
}

const WITH_SETUP_NODE = (inputs: string): string =>
  `jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@abc\n        with:\n${inputs}`;

test("there are workflows to check", () => {
  assert.ok(WORKFLOWS.length >= 5, WORKFLOWS.join(", "));
});

for (const name of WORKFLOWS) {
  test(`${name} restores no cache`, () => {
    assert.deepEqual(cacheProblems(readFileSync(join(DIR, name), "utf8")), []);
  });
}

for (const name of WORKFLOWS) {
  test(`${name} runs the Node of .node-version, the floor job aside`, () => {
    assert.deepEqual(workflowNodeProblems(name, readFileSync(join(DIR, name), "utf8")), []);
  });
}

test("the workflows hold the setup-node steps the Node check reads", () => {
  const count = WORKFLOWS.map((name) =>
    stepsUsing(codeOf(readFileSync(join(DIR, name), "utf8")), "actions/setup-node"),
  ).reduce((all, steps) => all + steps.length, 0);
  assert.ok(count >= 5, `${count} setup-node steps found`);
});

// Fixtures: each of these runs a Node the file does not name, and must be found.
const OTHER_NODE: Record<string, string> = {
  "a node-version input": WITH_SETUP_NODE("          node-version: 26\n"),
  "a quoted node-version input": WITH_SETUP_NODE('          "node-version": "26"\n'),
  "the file and a node-version input": WITH_SETUP_NODE(
    "          node-version-file: .node-version\n          node-version: 26\n",
  ),
  "another version file": WITH_SETUP_NODE("          node-version-file: package.json\n"),
  "no version at all": WITH_SETUP_NODE("          package-manager-cache: false\n"),
  "with: before uses:":
    "      - with:\n          node-version: 26\n        uses: actions/setup-node@abc\n",
};

for (const [what, text] of Object.entries(OTHER_NODE)) {
  test(`a setup-node step with ${what} is refused`, () => {
    assert.notDeepEqual(nodeVersionProblems(text), []);
  });
}

test("a setup-node step that reads .node-version passes", () => {
  assert.deepEqual(
    nodeVersionProblems(WITH_SETUP_NODE("          node-version-file: .node-version\n")),
    [],
  );
  assert.deepEqual(
    nodeVersionProblems(
      '      - uses: "actions/setup-node@abc"\n        with:\n          "node-version-file": ".node-version" # why\n',
    ),
    [],
  );
  // A comment that names the input is not the input.
  assert.deepEqual(
    nodeVersionProblems(
      WITH_SETUP_NODE("          # node-version: 26\n          node-version-file: .node-version\n"),
    ),
    [],
  );
});

const WORKFLOW_WITH_FLOOR_JOB = (floorFile: string, otherFile: string): string =>
  `jobs:\n  node-tests:\n    steps:\n      - uses: actions/setup-node@abc\n        with:\n          node-version-file: ${otherFile}\n  other-node-tests:\n    steps:\n      - uses: actions/setup-node@abc\n        with:\n          node-version-file: ${floorFile}\n`;

test("the floor job alone reads .node-version-floor, and it must", () => {
  const good = WORKFLOW_WITH_FLOOR_JOB(".node-version-floor", ".node-version");
  assert.deepEqual(workflowNodeProblems("ci.yml", good), []);
  // The floor job on the project's Node would test nothing the other job does not.
  assert.notDeepEqual(
    workflowNodeProblems("ci.yml", WORKFLOW_WITH_FLOOR_JOB(".node-version", ".node-version")),
    [],
  );
  // The floor file in any other job, or in a job of the same name in another workflow.
  assert.notDeepEqual(
    workflowNodeProblems(
      "ci.yml",
      WORKFLOW_WITH_FLOOR_JOB(".node-version-floor", ".node-version-floor"),
    ),
    [],
  );
  assert.notDeepEqual(workflowNodeProblems("sdk-release-watch.yml", good), []);
  // Any other file, in the floor job too.
  assert.notDeepEqual(
    workflowNodeProblems("ci.yml", WORKFLOW_WITH_FLOOR_JOB("package.json", ".node-version")),
    [],
  );
});

test("ci.yml holds the floor job and its setup-node step", () => {
  const job = jobsOf(readFileSync(join(DIR, FLOOR_JOB.workflow), "utf8")).get(FLOOR_JOB.job);
  assert.ok(job, "ci.yml has the job");
  assert.equal(stepsUsing(codeOf(job), "actions/setup-node").length, 1);
});

const ROOT = join(import.meta.dirname, "..", "..");

/** The version `engines.node` names as its floor, read from `package.json`. */
function enginesFloor(): string {
  const engines = (
    JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { engines: { node: string } }
  ).engines.node;
  const floor = /^>=([0-9]+\.[0-9]+\.[0-9]+)$/.exec(engines);
  assert.ok(floor, `engines.node is not a floor: ${engines}`);
  return floor[1] as string;
}

/** Whether `version` is `floor` or newer, comparing the three numbers. */
function atLeast(version: string, floor: string): boolean {
  const left = version.split(".").map(Number);
  const right = floor.split(".").map(Number);
  for (let at = 0; at < 3; at++) {
    if ((left[at] as number) !== (right[at] as number)) {
      return (left[at] as number) > (right[at] as number);
    }
  }
  return true;
}

test(".node-version holds an exact version of the major engines.node names, at least its floor", () => {
  const pinned = readFileSync(join(ROOT, ".node-version"), "utf8").trim();
  assert.match(pinned, /^[0-9]+\.[0-9]+\.[0-9]+$/);
  const floor = enginesFloor();
  assert.equal(pinned.split(".")[0], floor.split(".")[0]);
  assert.ok(atLeast(pinned, floor), `.node-version ${pinned} is under engines.node ${floor}`);
});

test(".node-version-floor holds the floor engines.node names", () => {
  assert.equal(readFileSync(join(ROOT, ".node-version-floor"), "utf8"), `${enginesFloor()}\n`);
});

test("a version is compared with the floor on all three numbers", () => {
  assert.equal(atLeast("26.4.0", "26.5.1"), false);
  assert.equal(atLeast("26.5.0", "26.5.1"), false);
  assert.equal(atLeast("25.9.9", "26.5.1"), false);
  assert.equal(atLeast("26.5.1", "26.5.1"), true);
  assert.equal(atLeast("26.14.0", "26.5.1"), true);
  assert.equal(atLeast("27.0.0", "26.5.1"), true);
});

test("node-release-watch.yml writes issues only and opens no pull request", () => {
  const text = readFileSync(join(DIR, "node-release-watch.yml"), "utf8");
  const script = readFileSync(join(DIR, "..", "scripts", "watch-node-release.sh"), "utf8");
  assert.deepEqual(writePermissions(text), ["issues: write"]);
  assert.match(text, /\bworkflow_dispatch:/);
  for (const source of [codeOf(text).join("\n"), script.replace(/^\s*#.*$/gm, "")]) {
    assert.doesNotMatch(source, /pull-requests|\bgh\s+pr\b|\bgh\s+api\b|\/pulls\b|\bgit\s+push\b/);
  }
});

test("write permissions are found whatever their spacing", () => {
  assert.deepEqual(writePermissions("permissions:\n  contents: read\n  issues: write\n"), [
    "issues: write",
  ]);
  assert.deepEqual(writePermissions('permissions:\n  "pull-requests": "write" # why\n'), [
    "pull-requests: write",
  ]);
  assert.deepEqual(writePermissions("permissions: write-all\n"), ["permissions: write-all"]);
  assert.deepEqual(writePermissions("permissions:\n  contents: read\n"), []);
});

// Fixtures: each of these must be found, or the check reads less than it claims.
const RESTORING: Record<string, string> = {
  "a quoted key": WITH_SETUP_NODE(
    '          "cache": npm\n          package-manager-cache: false\n',
  ),
  "a space before the colon": WITH_SETUP_NODE(
    "          cache : npm\n          package-manager-cache: false\n",
  ),
  "a quoted uses":
    'jobs:\n  a:\n    steps:\n      - uses: "actions/cache@abc"\n        with:\n          path: x\n',
  "a cache sub-action":
    "jobs:\n  a:\n    steps:\n      - uses: actions/cache/restore@abc\n        with:\n          path: x\n",
  "dependency-caching on":
    "      - uses: some/action@abc\n        with:\n          dependency-caching: true\n",
  "setup-node without the input": WITH_SETUP_NODE("          node-version: 26\n"),
  "setup-node with the input on": WITH_SETUP_NODE("          package-manager-cache: true\n"),
  "setup-node with the input quoted true": WITH_SETUP_NODE(
    "          package-manager-cache: 'true'\n",
  ),
  "setup-node with with: before uses:":
    "      - with:\n          node-version: 26\n        uses: actions/setup-node@abc\n",
  "codeql init without trap-caching":
    "      - uses: github/codeql-action/init@abc\n        with:\n          languages: swift\n",
  "codeql init with trap-caching on":
    "      - uses: github/codeql-action/init@abc\n        with:\n          trap-caching: true\n",
};

for (const [what, text] of Object.entries(RESTORING)) {
  test(`a workflow with ${what} is refused`, () => {
    assert.notDeepEqual(cacheProblems(text), []);
  });
}

// Fixtures: each of these is a cache switched off, in a form YAML allows, and must pass.
const SWITCHED_OFF: Record<string, string> = {
  "false with a trailing comment": WITH_SETUP_NODE(
    "          package-manager-cache: false # why\n",
  ),
  "false in quotes": WITH_SETUP_NODE('          "package-manager-cache": "false"\n'),
  "with: before uses:":
    "      - with:\n          package-manager-cache: false\n        uses: actions/setup-node@abc\n",
  "dependency-caching false":
    "      - uses: github/codeql-action/init@abc\n        with:\n          trap-caching: false\n          dependency-caching: false\n",
  "a quoted uses with the input off":
    '      - uses: "actions/setup-node@abc"\n        with:\n          package-manager-cache: false\n',
};

for (const [what, text] of Object.entries(SWITCHED_OFF)) {
  test(`a workflow with ${what} passes`, () => {
    assert.deepEqual(cacheProblems(text), []);
  });
}

test("ci.yml runs on main for the commit that sets the version, where release.yml reads its run", () => {
  const ci = readFileSync(join(DIR, "ci.yml"), "utf8");
  assert.match(
    ci,
    /\non:\n {2}push:\n {4}branches: \[main\]\n(?: {4}#.*\n)* {4}paths: \[package\.json\]\n {2}pull_request:\n/,
  );
  const release = readFileSync(join(DIR, "release.yml"), "utf8");
  assert.match(release, /^ {8}run: bash \.github\/scripts\/check-release-tag\.sh$/m);
  const checks = readFileSync(join(DIR, "..", "scripts", "check-release-tag.sh"), "utf8");
  assert.match(checks, /require\("\.\/package\.json"\)\.version/);
  assert.match(checks, /actions\/workflows\/ci\.yml\/runs\?head_sha=\$SHA&event=push&branch=main/);
});

/** The jobs of a workflow as `id` -> the text of the job, read from the lines two spaces in under `jobs:`. */
function jobsOf(text: string): Map<string, string> {
  const jobs = new Map<string, string>();
  const lines = text.slice(text.indexOf("\njobs:\n") + 1).split("\n");
  let id: string | null = null;
  for (const line of lines.slice(1)) {
    const head = /^ {2}([\w-]+):\s*$/.exec(line);
    if (head) {
      id = head[1] as string;
      jobs.set(id, "");
    } else if (id !== null && !/^\s*#/.test(line)) {
      jobs.set(id, `${jobs.get(id)}${line}\n`);
    }
  }
  return jobs;
}

const nameOf = (job: string): string | undefined => /^ {4}name: (.*)$/m.exec(job)?.[1]?.trim();

test("ci.yml reports the three checks the main ruleset requires", () => {
  const jobs = jobsOf(readFileSync(join(DIR, "ci.yml"), "utf8"));
  const names = [...jobs.values()].map(nameOf);
  for (const required of ["Sensitive-data scan", "Types and lint", "Tests (macOS)"]) {
    assert.equal(
      names.filter((name) => name === required).length,
      1,
      `exactly one job is named ${required}`,
    );
  }
});

/** The ids in the `needs` of a job's text, read in the inline form `needs: [a, b, c]`, sorted. */
const needsOf = (job: string): string[] =>
  (/^ {4}needs: \[(.*)\]\s*$/m.exec(job)?.[1]?.split(",") ?? []).map((id) => id.trim()).sort();

/**
 * What in ci.yml lets the failure of a test job pass `Tests (macOS)`: the job's `needs` is every
 * job that runs tests, the macOS ones and any other with an `npm test` command, and no other.
 */
function needsProblems(text: string): string[] {
  const jobs = jobsOf(text);
  const report = [...jobs.values()].find((job) => nameOf(job) === "Tests (macOS)") ?? "";
  const testJobs = [...jobs]
    .filter(
      ([, job]) =>
        job !== report &&
        (runsOn(job).startsWith("macos-") ||
          commandsOf(job).some((command) => /^npm (run )?test\b/.test(command))),
    )
    .map(([id]) => id)
    .sort();
  const needs = needsOf(report);
  return needs.join() === testJobs.join()
    ? []
    : [`needs: \`Tests (macOS)\` needs ${needs.join()}, and the test jobs are ${testJobs.join()}`];
}

test("`Tests (macOS)` runs nothing, needs every test job and runs even when one of them fails", () => {
  const jobs = jobsOf(readFileSync(join(DIR, "ci.yml"), "utf8"));
  const job = [...jobs.values()].find((job) => nameOf(job) === "Tests (macOS)");
  assert.ok(job, "ci.yml has the job");
  assert.deepEqual(needsProblems(readFileSync(join(DIR, "ci.yml"), "utf8")), []);
  // A skipped required check counts as passing: without `always()` a failed job would let this one be skipped.
  assert.match(job, /^ {4}if: always\(\)\s*$/m);
  assert.match(job, /RESULTS: \$\{\{ join\(needs\.\*\.result, ' '\) \}\}/);
  assert.match(job, /\[ "\$result" = "success" \] \|\| exit 1/);
  assert.doesNotMatch(job, /uses: |npm /, "it installs and tests nothing");
  assert.match(job, /^ {4}runs-on: ubuntu-/m, "it runs where it costs least");
});

const DESKTOP_COMMAND = 'npm run test:desktop -- --windows-only --test-shard="$SHARD/2"';

/** The script of a step: its `run:` value and the lines of a block under it. */
function runOf(step: string[]): string {
  const at = step.findIndex((line) => entry(line)?.key === "run");
  if (at < 0) return "";
  const key = step[at] as string;
  const column = key.indexOf("run:");
  const block = step.slice(at + 1);
  const end = block.findIndex((line) => line.trim() !== "" && indent(line) <= column);
  return [entry(key)?.value, ...block.slice(0, end < 0 ? block.length : end)].join("\n");
}

/** Each line of each step's script, so that a command inside a `run: |` block is one too. */
const commandsOf = (job: string): string[] =>
  items(codeOf(job)).flatMap((step) =>
    runOf(step)
      .split("\n")
      .map((line) => line.trim()),
  );

/** The runner a job asks for, its quotes taken off; "" when it names none on that line. */
const runsOn = (job: string): string => jobScalar(codeOf(job), "runs-on") ?? "";

/**
 * What the macOS test jobs of ci.yml must hold together: five runs, one for each macOS job GitHub
 * runs at once, both halves of the window files, and no test left out or run twice.
 */
function testJobsProblems(text: string): string[] {
  const jobs = jobsOf(text);
  const problems: string[] = [];
  // `jobsOf` starts a job at a plain `id:` line: one written in another form counts as part of the job above it.
  for (const line of codeOf(text.slice(text.indexOf("\njobs:\n")))) {
    if (indent(line) === 2 && !/^ {2}[\w-]+:\s*$/.test(line)) {
      problems.push(`form: a job that is not written as \`id:\`: ${line.trim()}`);
    }
  }
  // Only a label written out says whether a job takes one of the macOS places.
  for (const [id, job] of jobs) {
    if (!/^(ubuntu|macos)-[\w.-]+$/.test(runsOn(job))) {
      problems.push(`runs-on: ${id} names no Ubuntu or macOS label: ${runsOn(job) || "(none)"}`);
    }
  }
  const mac = [...jobs].filter(([, job]) => runsOn(job).startsWith("macos-"));
  // A matrix starts a run for each of its values, and only the halves' is counted below.
  for (const [id, job] of mac) {
    if (id !== "desktop-tests" && jobScalar(codeOf(job), "strategy") !== undefined) {
      problems.push(`strategy: ${id} may run more than once`);
    }
  }
  const runs = mac.reduce((all, [, job]) => {
    const shards = /^ +shard: \[(.*)\]$/m.exec(job)?.[1];
    return all + (shards === undefined ? 1 : shards.split(",").length);
  }, 0);
  if (runs !== 5) problems.push(`macOS runs: ${runs}, not 5`);
  const ids = mac.map(([id]) => id).sort();
  if (ids.join() !== "desktop-tests,ios-tests,node-tests,other-node-tests") {
    problems.push(`jobs: ${ids.join()}`);
  }
  // A skipped step leaves its job green. The Electron Node tests' own condition is held below, the uploads' by
  // `evidenceProblems`.
  for (const [id, job] of mac) {
    for (const item of items(codeOf(job))) {
      if (sets(item, "run", "npm run test:electron-node")) continue;
      if (usesOf(item).some((uses) => uses.startsWith("actions/upload-artifact@"))) continue;
      if (item.some((line) => entry(line)?.key === "if")) {
        problems.push(`condition: a step of ${id} can be skipped: ${item[0]?.trim()}`);
      }
    }
  }
  const where = (command: string): string =>
    mac
      .flatMap(([id, job]) => commandsOf(job).flatMap((run) => (run === command ? [id] : [])))
      .sort()
      .join();
  // The second run of `npm test` is the one on the floor of engines.node (`.node-version-floor`).
  for (const [command, expected] of [
    ["npm test", "node-tests,other-node-tests"],
    [DESKTOP_COMMAND, "desktop-tests"],
    ["npm run test:electron-node", "other-node-tests"],
  ] as const) {
    if (where(command) !== expected) {
      problems.push(`command: \`${command}\` runs in ${where(command) || "no job"}`);
    }
  }

  const desktop = codeOf(jobs.get("desktop-tests") ?? "");
  const dimensions = blockOf(desktop, "matrix", 6).filter((line) => line.trim() !== "");
  if (dimensions.some((line) => entry(line)?.key !== "shard")) {
    problems.push("strategy: the halves' matrix has another dimension");
  }
  const window = items(desktop).find((item) => sets(item, "run", DESKTOP_COMMAND));
  if (window && !sets(window, "timeout-minutes", "30")) {
    problems.push("time limit: the window step has no `timeout-minutes: 30`");
  }
  if (!desktop.some((line) => entry(line)?.key === "fail-fast" && entry(line)?.value === "false")) {
    problems.push("fail-fast: a red half cancels the other");
  }
  if (!desktop.some((line) => line.trim() === "shard: [1, 2]")) {
    problems.push("halves: the matrix is not `shard: [1, 2]`");
  }
  if (!desktop.some((line) => line.trim() === `SHARD: ${expr("matrix.shard")}`)) {
    problems.push("halves: SHARD is not the matrix's shard");
  }
  // Each half needs a name of its own to be told apart among the checks.
  if (!jobScalar(desktop, "name")?.includes(`${expr("matrix.shard")}/2`)) {
    problems.push("name: does not say which half it is");
  }

  const other = items(codeOf(jobs.get("other-node-tests") ?? ""));
  const step = (command: string): number => other.findIndex((item) => sets(item, "run", command));
  const floor = step("npm test");
  const electron = step("npm run test:electron-node");
  if (floor < 0 || electron < floor) problems.push("order: the floor's run is not first");
  if (!other[electron] || !sets(other[electron], "if", expr("!cancelled()"))) {
    problems.push("after a failure: the Electron Node tests are skipped when the floor's failed");
  }
  if (other[electron] && !sets(other[electron], "timeout-minutes", "15")) {
    problems.push("time limit: the Electron Node tests have no `timeout-minutes: 15`");
  }
  return problems;
}

const ciText = (): string => readFileSync(join(DIR, "ci.yml"), "utf8");

test("ci.yml runs every test in five macOS runs, the window files in two halves", () => {
  assert.deepEqual(testJobsProblems(ciText()), []);
});

/** The unit tests' step of `node-tests`, whole. */
const MACOS_TESTS = "      - run: npm test\n        env:\n          PARDNER_TEST_PART: macos\n";

const BROKEN_TEST_JOBS: Record<string, [from: string, to: string, rule: string]> = {
  "a third half": ["shard: [1, 2]", "shard: [1, 2, 3]", "macOS runs"],
  "a macOS job under another id": ["  ios-tests:\n", "  iphone-tests:\n", "jobs"],
  "the Electron Node tests before the floor's": [
    "      - run: npm run electron:fetch\n      # Without",
    "      - run: npm run electron:fetch\n      - run: npm run test:electron-node\n      # Without",
    "order",
  ],
  "one half alone": ["shard: [1, 2]", "shard: [1]", "halves"],
  "the same half twice": ["shard: [1, 2]", "shard: [1, 1]", "halves"],
  "a half not taken from the matrix": [`SHARD: ${expr("matrix.shard")}`, "SHARD: 1", "halves"],
  "a window command with no half": [' --test-shard="$SHARD/2"', "", "command"],
  "a red half that cancels the other": ["fail-fast: false", "fail-fast: true", "fail-fast"],
  "the default fail-fast": ["      fail-fast: false\n", "", "fail-fast"],
  "halves of one name": [`Desktop tests ${expr("matrix.shard")}/2`, "Desktop tests", "name"],
  "a sixth macOS job": [
    "  tests-result:\n",
    "  extra:\n    runs-on: macos-latest\n    steps:\n      - run: true\n  tests-result:\n",
    "macOS runs",
  ],
  "no Electron Node tests": [
    "- run: npm run test:electron-node",
    "- run: npm run other",
    "command",
  ],
  "the Electron Node tests in two jobs": [
    MACOS_TESTS,
    `${MACOS_TESTS}      - run: npm run test:electron-node\n`,
    "command",
  ],
  "a failed floor run that skips the Electron Node tests": [
    `        if: ${expr("!cancelled()")}\n`,
    "",
    "after a failure",
  ],
  "a sixth macOS job, its runner quoted": [
    "  tests-result:\n",
    '  extra:\n    runs-on: "macos-latest"\n    steps:\n      - run: true\n  tests-result:\n',
    "macOS runs",
  ],
  "a runner taken from a matrix": [
    "  tests-result:\n",
    `  extra:\n    runs-on: ${expr("matrix.os")}\n    steps:\n      - run: true\n  tests-result:\n`,
    "runs-on",
  ],
  "a sixth macOS job under a quoted id": [
    "  tests-result:\n",
    '  "extra":\n    runs-on: macos-latest\n    steps:\n      - run: true\n  tests-result:\n',
    "form",
  ],
  "a macOS job run twice by a matrix": [
    "    name: Node tests (macOS)\n",
    "    name: Node tests (macOS)\n    strategy:\n      matrix:\n        round: [1, 2]\n",
    "strategy",
  ],
  "a second dimension in the halves' matrix": [
    "shard: [1, 2]\n",
    "shard: [1, 2]\n        round: [1, 2]\n",
    "strategy",
  ],
  "no time limit on the window step": [
    '--test-shard="$SHARD/2"\n        timeout-minutes: 30\n',
    '--test-shard="$SHARD/2"\n',
    "time limit",
  ],
  "no time limit on the Electron Node tests": [
    "        timeout-minutes: 15\n\n  # The iPhone",
    "\n  # The iPhone",
    "time limit",
  ],
  "a condition on the window step": [
    '--test-shard="$SHARD/2"\n',
    '--test-shard="$SHARD/2"\n        if: matrix.shard == 1\n',
    "condition",
  ],
  "a condition on the unit tests": [
    MACOS_TESTS,
    `${MACOS_TESTS}        if: github.event_name == 'push'\n`,
    "condition",
  ],
  "a condition on the floor's tests": [
    "      - run: npm test\n        timeout-minutes: 30\n",
    "      - run: npm test\n        timeout-minutes: 30\n        if: github.event_name == 'push'\n",
    "condition",
  ],
  "a condition on the Swift tests": [
    'PardnerTests.xcresult"\n        timeout-minutes: 20\n',
    "PardnerTests.xcresult\"\n        timeout-minutes: 20\n        if: github.event_name == 'push'\n",
    "condition",
  ],
  "a condition on the simulator test": [
    "        timeout-minutes: 45\n",
    "        timeout-minutes: 45\n        if: github.event_name == 'push'\n",
    "condition",
  ],
  "a second run of the tests inside a run block": [
    MACOS_TESTS,
    `${MACOS_TESTS}      - run: |\n          npm ci\n          npm test\n`,
    "command",
  ],
};

for (const [what, [from, to, rule]] of Object.entries(BROKEN_TEST_JOBS)) {
  test(`ci.yml with ${what} is refused for its rule`, () => {
    const text = ciText();
    assert.ok(text.includes(from), `the text is in ci.yml: ${from}`);
    const problems = testJobsProblems(text.replace(from, () => to));
    assert.ok(
      problems.some((problem) => problem.startsWith(rule)),
      `${rule}: ${problems.join(" | ")}`,
    );
  });
}

/** Where the tests of a job that draws the app leave what it showed (`PARDNER_TEST_FAILURES`). */
const FAILURES = `${expr("runner.temp")}/test-failures`;

/** The artifact of each of those jobs: one name to a job, a half and an attempt, since a run takes a name once. */
const ARTIFACTS = {
  "desktop-tests": `desktop-tests-${expr("matrix.shard")}-attempt-${expr("github.run_attempt")}`,
  "ios-tests": `ios-tests-attempt-${expr("github.run_attempt")}`,
};

/** What the jobs that draw the app must hold so that a red run leaves what it showed. */
function evidenceProblems(text: string): string[] {
  const jobs = jobsOf(text);
  const problems: string[] = [];
  for (const [id, name] of Object.entries(ARTIFACTS)) {
    const steps = items(blockOf(codeOf(jobs.get(id) ?? ""), "steps"));
    // The step that only starts the simulator runs no test (`simulatorProblems`).
    const testing = steps.filter(
      (step) =>
        /\bnpm (run )?test\b|\bxcodebuild test\b|\bnode test\/support\/phone-e2e\.ts\b/.test(
          runOf(step),
        ) && !runOf(step).includes("--start-simulator"),
    );
    if (testing.length === 0) problems.push(`tests: no step of ${id} is read as running any`);
    for (const step of testing) {
      // On the step: the `runner` context is not available in a job's `env`.
      if (!sets(step, "PARDNER_TEST_FAILURES", FAILURES)) {
        problems.push(`variable: a test step of ${id} does not set it:\n${step.join("\n")}`);
      }
      const script = runOf(step);
      const bundle = '-resultBundlePath "$PARDNER_TEST_FAILURES/PardnerTests.xcresult"';
      if (/\bxcodebuild test\b/.test(script) && !script.includes(bundle)) {
        problems.push("bundle: the Swift tests leave no result bundle in the folder");
      }
    }
    // Last, so that it comes after every test step.
    const upload = steps.at(-1) ?? [];
    if (!usesOf(upload).some((uses) => uses.startsWith("actions/upload-artifact@"))) {
      problems.push(`upload: the last step of ${id} is no upload`);
      continue;
    }
    for (const [rule, key, value] of [
      ["condition", "if", "failure()"],
      ["name", "name", name],
      ["path", "path", FAILURES],
      ["retention", "retention-days", "14"],
    ] as const) {
      if (!sets(upload, key, value))
        problems.push(`${rule}: ${id}'s upload has no ${key} ${value}`);
    }
  }
  return problems;
}

test("a red run of the jobs that draw the app keeps what it showed, as an artifact for 14 days", () => {
  assert.deepEqual(evidenceProblems(ciText()), []);
});

const SET = `        env:\n          PARDNER_TEST_FAILURES: ${FAILURES}\n`;

const BROKEN_EVIDENCE: Record<string, [from: string, to: string, rule: string]> = {
  "window tests without the variable": [
    `          PARDNER_TEST_FAILURES: ${FAILURES}\n`,
    "",
    "variable",
  ],
  "Swift tests without the variable": [
    `timeout-minutes: 20\n${SET}`,
    "timeout-minutes: 20\n",
    "variable",
  ],
  "an end to end run without the variable": [
    `timeout-minutes: 45\n${SET}`,
    "timeout-minutes: 45\n",
    "variable",
  ],
  "Swift tests with no result bundle": [
    ' -resultBundlePath "$PARDNER_TEST_FAILURES/PardnerTests.xcresult"',
    "",
    "bundle",
  ],
  "no upload": ["actions/upload-artifact@", "actions/other@", "upload"],
  "a step after the upload": [
    "  # The required check",
    "      - run: npm test\n  # The required check",
    "upload",
  ],
  "an upload of every run": ["if: failure()", "if: always()", "condition"],
  "halves that upload under one name": [
    `name: desktop-tests-${expr("matrix.shard")}`,
    "name: desktop-tests",
    "name",
  ],
  "an iPhone artifact under a half's name": [
    "name: ios-tests-attempt",
    "name: desktop-tests-1-attempt",
    "name",
  ],
  "a second attempt that uploads under the first one's name": [
    `name: ios-tests-attempt-${expr("github.run_attempt")}`,
    "name: ios-tests",
    "name",
  ],
  "an upload of another folder": [`path: ${FAILURES}`, `path: ${expr("runner.temp")}`, "path"],
  "an artifact kept for another time": ["retention-days: 14", "retention-days: 90", "retention"],
};

for (const [what, [from, to, rule]] of Object.entries(BROKEN_EVIDENCE)) {
  test(`ci.yml with ${what} is refused for its rule`, () => {
    const text = ciText();
    assert.ok(text.includes(from), `the text is in ci.yml: ${from}`);
    const problems = evidenceProblems(text.replace(from, () => to));
    assert.ok(
      problems.some((problem) => problem.startsWith(rule)),
      `${rule}: ${problems.join(" | ")}`,
    );
  });
}

const START = 'udid="$(node test/support/phone-e2e.ts --newest --start-simulator)"';

/** What the iPhone job must hold so that its simulator boots while the app builds, and its test takes it. */
function simulatorProblems(text: string): string[] {
  const steps = items(blockOf(codeOf(jobsOf(text).get("ios-tests") ?? ""), "steps"));
  const starts = steps.filter((step) => runOf(step).includes("--start-simulator"));
  const [start] = starts;
  if (starts.length !== 1 || !start)
    return [`start: ${starts.length} steps start a simulator, not one`];
  const problems: string[] = [];
  // The assignment first, on its own: a substitution inside `echo` would lose the script's exit status.
  const lines = runOf(start)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "|" && line !== "");
  if (lines.join("\n") !== `${START}\necho "udid=$udid" >> "$GITHUB_OUTPUT"`) {
    problems.push(`status: the step does not keep the script's status:\n${lines.join("\n")}`);
  }
  if (!sets(start, "timeout-minutes", "10")) {
    problems.push("time limit: the simulator's step has no `timeout-minutes: 10`");
  }
  if (steps.indexOf(start) !== steps.findIndex((step) => sets(step, "run", "npm ci")) + 1) {
    problems.push("order: the simulator does not start right after `npm ci`, before the builds");
  }
  const id = start.map(entry).find((found) => found?.key === "id")?.value;
  const tests = steps.filter((step) => step !== start && runOf(step).includes("phone-e2e.ts"));
  const [run] = tests;
  if (
    tests.length !== 1 ||
    !run ||
    !runOf(run).includes(' --simulator "$SIMULATOR"') ||
    !sets(run, "SIMULATOR", expr(`steps.${id}.outputs.udid`))
  ) {
    problems.push("identifier: the XCUITest's step does not take the simulator that was started");
  }
  return problems;
}

test("ci.yml starts the iPhone's simulator while the app builds, and its test takes it", () => {
  assert.deepEqual(simulatorProblems(ciText()), []);
});

const BROKEN_SIMULATOR: Record<string, [from: string, to: string, rule: string]> = {
  "no step that starts the simulator": [" --start-simulator", "", "start"],
  "the test's run turned into a second start": [
    ' --simulator "$SIMULATOR"',
    " --start-simulator",
    "start",
  ],
  "a start that loses the script's status": [
    `${START}\n          echo "udid=$udid"`,
    `echo "udid=$(node test/support/phone-e2e.ts --newest --start-simulator)"`,
    "status",
  ],
  "no time limit on the start": ["        timeout-minutes: 10\n", "", "time limit"],
  "a start after the builds": [
    "      - id: simulator\n",
    "      - run: sleep 1\n      - id: simulator\n",
    "order",
  ],
  "a test that makes a simulator of its own": [' --simulator "$SIMULATOR"', "", "identifier"],
  "an identifier taken from another step": [
    "steps.simulator.outputs",
    "steps.other.outputs",
    "identifier",
  ],
  "a start under another id": ["id: simulator", "id: boot", "identifier"],
};

for (const [what, [from, to, rule]] of Object.entries(BROKEN_SIMULATOR)) {
  test(`ci.yml with ${what} is refused for its rule`, () => {
    const text = ciText();
    assert.ok(text.includes(from), `the text is in ci.yml: ${from}`);
    const problems = simulatorProblems(text.replace(from, () => to));
    assert.ok(
      problems.some((problem) => problem.startsWith(rule)),
      `${rule}: ${problems.join(" | ")}`,
    );
  });
}

test("the iPhone job builds the app unsigned, runs both its test suites and checks the Release build", () => {
  const job = jobsOf(readFileSync(join(DIR, "ci.yml"), "utf8")).get("ios-tests") ?? "";
  // The runner image with the Xcode and the iOS 26 simulators the job takes.
  assert.match(job, /^ {4}runs-on: macos-26$/m);
  const steps = items(codeOf(job));
  for (const command of [
    /ios\/build\.sh -configuration Release -destination 'generic\/platform=iOS' .*CODE_SIGNING_ALLOWED=NO$/,
    /xcodebuild test -project ios\/Pardner\.xcodeproj -scheme PardnerTests /,
    /^node test\/support\/phone-e2e\.ts /,
    /^sh \.github\/scripts\/check-ios-release\.sh .*Release-iphoneos.* .*Debug-iphonesimulator/,
  ]) {
    const found = steps.filter((step) =>
      step.some((line) => entry(line)?.key === "run" && command.test(entry(line)?.value ?? "")),
    );
    assert.equal(found.length, 1, `one step runs ${command}`);
    // The default limit is 360 minutes, and a simulator that hangs would take them all.
    assert.ok(
      found[0]?.some((line) => entry(line)?.key === "timeout-minutes"),
      `${command} has a limit`,
    );
  }
});

/**
 * A job runs `npm test` once, with no argument, in a step or in a line of its block, and that step has a
 * time limit of `minutes`: the default is 360.
 */
function npmTestLimitProblems(job: string, minutes: number): string[] {
  const runs = commandsOf(job).filter((command) => /\bnpm (run )?test(?![\w:-])/.test(command));
  if (runs.join() !== "npm test") {
    return [`command: the job runs ${runs.join() || "no test"}, not one \`npm test\``];
  }
  const step = items(codeOf(job)).find((item) =>
    runOf(item)
      .split("\n")
      .map((line) => line.trim())
      .includes("npm test"),
  );
  return step && sets(step, "timeout-minutes", String(minutes))
    ? []
    : [`time limit: the \`npm test\` step has no \`timeout-minutes: ${minutes}\``];
}

test("the `npm test` step of the floor job has a time limit, as its sibling jobs' steps do", () => {
  const job = jobsOf(readFileSync(join(DIR, FLOOR_JOB.workflow), "utf8")).get(FLOOR_JOB.job);
  assert.deepEqual(npmTestLimitProblems(job ?? "", 30), []);
});

test("an `npm test` step with no time limit, or with another one, is refused", () => {
  const good =
    "    steps:\n      - run: npm ci\n      - run: npm test\n        timeout-minutes: 30\n";
  assert.deepEqual(npmTestLimitProblems(good, 30), []);
  assert.notDeepEqual(
    npmTestLimitProblems(good.replace("        timeout-minutes: 30\n", ""), 30),
    [],
  );
  assert.notDeepEqual(npmTestLimitProblems(good.replace("30", "360"), 30), []);
  assert.notDeepEqual(npmTestLimitProblems(good.replace("      - run: npm test\n", ""), 30), []);
  // A run inside a `run: |` block is one too.
  const block = good.replace(
    "- run: npm test\n",
    "- run: |\n          npm ci\n          npm test\n",
  );
  assert.deepEqual(npmTestLimitProblems(block, 30), []);
  assert.notDeepEqual(npmTestLimitProblems(`${block}      - run: npm test\n`, 30), []);
});

test("no step of ci.yml ignores its own failure", () => {
  const ci = codeOf(readFileSync(join(DIR, "ci.yml"), "utf8")).join("\n");
  // With it, a red `npm test` gives a green job, and a green `Tests (macOS)` rests on that job's say-so.
  assert.doesNotMatch(ci, /continue-on-error/);
});

test("the desktop job leaves out the `.test.ts` files only because `npm test` runs them, all of them", () => {
  const root = join(import.meta.dirname, "..", "..");
  assert.match(
    readFileSync(join(DIR, "ci.yml"), "utf8"),
    /- run: npm run test:desktop -- --windows-only /,
  );
  assert.equal(
    JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.test,
    "node .github/scripts/run-tests.mjs",
  );
  // The glob is in the file list's own module (test-files.mjs), which the runner imports.
  const runner = ["run-tests.mjs", "test-files.mjs"]
    .map((file) => readFileSync(join(root, ".github", "scripts", file), "utf8"))
    .join("\n")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");
  assert.ok(
    runner.includes('"test/**/*.test.ts"'),
    "npm test runs every `.test.ts` file, those of test/desktop/ included",
  );
  assert.doesNotMatch(
    runner,
    /--test-(skip-pattern|name-pattern|exclude)|--test-only/,
    "and takes out none of them",
  );
});

/** The text of `job` under its key `key:`, `column` spaces in (4, the job's own level), one line each. */
function blockOf(lines: string[], key: string, column = 4): string[] {
  const at = lines.findIndex((line) => indent(line) === column && entry(line)?.key === key);
  if (at < 0) return [];
  const block: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() !== "" && indent(line) <= column) break;
    block.push(line);
  }
  return block;
}

/** The value of the job's own `key: value` line (four spaces in), or undefined when it has none. */
function jobScalar(lines: string[], key: string): string | undefined {
  for (const line of lines) {
    const found = indent(line) === 4 ? entry(line) : null;
    if (found?.key === key) return found.value;
  }
  return undefined;
}

/**
 * The job `test`'s `outcome` output, whole. A substring check let `steps.suite.conclusion` through,
 * which is `success` after `continue-on-error` and so read `pass` for every broken release.
 */
const EXPECTED_OUTCOME = expr(
  "steps.install.outputs.outcome == 'install failed' && 'install failed' || (steps.suite.outcome == 'success' && 'pass' || 'fail')",
);

/**
 * What the `test` job of `sdk-release-watch.yml` must hold, each problem opening with the name of
 * the rule: the job runs a release nobody has reviewed as a user with passwordless sudo, on a VM
 * that is thrown away, and these keep what that release could reach to a read-only token.
 */
function releaseJobProblems(job: string): string[] {
  const lines = codeOf(job);
  const text = lines.join("\n");
  const problems: string[] = [];
  if (!jobScalar(lines, "runs-on")?.startsWith("macos-")) problems.push("runs-on: not a macOS job");
  if (jobScalar(lines, "cache-mode") !== "none") problems.push("cache-mode: not `none`");
  if (jobScalar(lines, "timeout-minutes") !== "30") problems.push("timeout-minutes: not 30");
  const whole = jobScalar(lines, "permissions");
  const granted =
    whole === undefined || whole !== ""
      ? [`permissions: ${whole ?? "(none)"}`]
      : blockOf(lines, "permissions").map((line) => `${entry(line)?.key}: ${entry(line)?.value}`);
  if (granted.join() !== "contents: read") {
    problems.push(`permissions: not \`contents: read\` alone: ${granted.join()}`);
  }
  if (/\bsecrets\b|\bgithub\.token\b/.test(text))
    problems.push("secrets: names a secret or the token");
  for (const problem of cacheProblems(text)) problems.push(`cache: ${problem}`);
  for (const step of items(lines)) {
    if (!step.some((line) => /\bnpm\s+(ci|install|test|run)\b/.test(line))) continue;
    // The copy of the checkout is no boundary; it keeps git and the post steps off the release's files.
    const dir = step.map(entry).find((found) => found?.key === "working-directory")?.value ?? "";
    if (!/^\$\{\{ runner\.temp \}\}\/(?!.*\.\.)/.test(dir)) {
      problems.push(`npm working-directory: not under runner.temp:\n${step.join("\n")}`);
    }
  }
  const ignoring = items(lines).filter((step) =>
    step.some((line) => entry(line)?.key === "continue-on-error"),
  );
  const [only] = ignoring;
  if (
    ignoring.length !== 1 ||
    !only ||
    !sets(only, "id", "suite") ||
    !sets(only, "continue-on-error", "true") ||
    !sets(only, "run", "npm test")
  ) {
    problems.push("continue-on-error: the `suite` step (npm test) alone ignores its failure");
  }
  // The release can write the outputs of the step that runs it; the runner's own result it cannot.
  if (/steps\.suite\.outputs/.test(text))
    problems.push("suite outputs: reads what the release wrote");
  const outputs = blockOf(lines, "outputs");
  for (const name of ["pinned", "latest", "fixture_cli", "cli", "outcome"]) {
    if (!outputs.some((line) => entry(line)?.key === name))
      problems.push(`outputs: no \`${name}\``);
  }
  const outcome = outputs.map(entry).find((found) => found?.key === "outcome")?.value;
  if (outcome !== EXPECTED_OUTCOME) {
    problems.push(`outputs: \`outcome\` is not the expected expression: ${outcome}`);
  }
  // `conclusion` is the result after `continue-on-error`: `success` for a suite that failed.
  if (/steps\.suite\.conclusion/.test(text))
    problems.push("suite conclusion: reads the result after continue-on-error");
  // A step that hangs would hold the job to its limit, and a job cancelled by it skips `report`.
  const suite = items(lines).find((step) => sets(step, "id", "suite")) ?? [];
  const suiteLimit = Number(
    suite.map(entry).find((found) => found?.key === "timeout-minutes")?.value,
  );
  const jobLimit = Number(jobScalar(lines, "timeout-minutes"));
  if (!(suiteLimit > 0 && suiteLimit < jobLimit)) {
    problems.push(`suite timeout-minutes: not set under the job's ${jobLimit}: ${suiteLimit}`);
  }
  return problems;
}

/** What the `report` job, the one that can write an issue, must not hold or read. */
function reportJobProblems(job: string): string[] {
  const lines = codeOf(job);
  const text = lines.join("\n");
  const problems: string[] = [];
  if (/actions\/download-artifact/.test(text))
    problems.push("download-artifact: reads what test wrote");
  for (const problem of cacheProblems(text)) problems.push(`cache: ${problem}`);
  if (/actions\/cache/.test(text)) problems.push("cache: restores entries");
  // A job-level `if` would let a failed `test` skip it, or hide the failure of a step before it.
  if (jobScalar(lines, "if") !== undefined)
    problems.push("if: report runs on its default condition");
  // Without it `report` starts at once, before `test` has any output to read.
  if (jobScalar(lines, "needs") !== "test")
    problems.push("needs: report needs `test` and nothing else");
  if (/needs\.test\.result/.test(text))
    problems.push("needs.test.result: a failed test skips report");
  if (/continue-on-error/.test(text)) problems.push("continue-on-error: report ignores a failure");
  const last = items(lines).at(-1) ?? [];
  const when = last.map(entry).find((found) => found?.key === "if")?.value ?? "";
  if (
    !/needs\.test\.outputs\.outcome != 'pass'/.test(when) ||
    !/needs\.test\.outputs\.latest != needs\.test\.outputs\.pinned/.test(when)
  ) {
    problems.push(
      "last step: fails the run when the suite failed and the latest is not the pinned",
    );
  }
  return problems;
}

const GOOD_TEST_JOB = `
    runs-on: macos-latest
    permissions:
      contents: read
    cache-mode: none
    timeout-minutes: 30
    outputs:
      pinned: \${{ steps.versions.outputs.pinned }}
      latest: \${{ steps.versions.outputs.latest }}
      fixture_cli: \${{ steps.versions.outputs.fixture_cli }}
      cli: \${{ steps.install.outputs.cli || steps.cli.outputs.cli }}
      outcome: \${{ steps.install.outputs.outcome == 'install failed' && 'install failed' || (steps.suite.outcome == 'success' && 'pass' || 'fail') }}
    steps:
      - uses: actions/checkout@abc
        with:
          persist-credentials: false
      - uses: actions/setup-node@abc
        with:
          node-version-file: .node-version
          package-manager-cache: false
      - name: Install
        id: install
        working-directory: \${{ runner.temp }}/release-under-test
        run: npm install --ignore-scripts --no-save pkg
      - id: suite
        working-directory: \${{ runner.temp }}/release-under-test
        continue-on-error: true
        timeout-minutes: 20
        run: npm test
`;

const GOOD_REPORT_JOB = `
    needs: test
    runs-on: ubuntu-latest
    permissions:
      contents: read
      issues: write
    steps:
      - uses: actions/checkout@abc
      - name: Open the issue
        run: bash x.sh
      - name: Fail the run when the suite failed
        if: needs.test.outputs.outcome != 'pass' && needs.test.outputs.latest != needs.test.outputs.pinned
        run: exit 1
`;

test("sdk-release-watch.yml's jobs hold the rules that keep a release nobody reviewed on a read-only token", () => {
  const text = readFileSync(join(DIR, "sdk-release-watch.yml"), "utf8");
  const jobs = jobsOf(text);
  assert.deepEqual(releaseJobProblems(jobs.get("test") ?? ""), []);
  assert.deepEqual(reportJobProblems(jobs.get("report") ?? ""), []);
  assert.deepEqual([...jobs.keys()], ["test", "report"]);
  // No other step of the file, and none of `report`, ignores its own failure.
  assert.equal(codeOf(text).filter((line) => entry(line)?.key === "continue-on-error").length, 1);
});

test("the good fixtures of the watch's jobs pass", () => {
  assert.deepEqual(releaseJobProblems(GOOD_TEST_JOB), []);
  assert.deepEqual(reportJobProblems(GOOD_REPORT_JOB), []);
});

const WD = `working-directory: ${expr("runner.temp")}/release-under-test`;

// Fixtures: each of these takes one rule out of the good job, and that rule must name it.
const BROKEN_TEST_JOB: Record<string, [from: string, to: string, rule: string]> = {
  "an Ubuntu runner": ["macos-latest", "ubuntu-latest", "runs-on"],
  "no cache-mode": ["    cache-mode: none\n", "", "cache-mode"],
  "cache-mode read": ["cache-mode: none", "cache-mode: read", "cache-mode"],
  "no time limit": ["    timeout-minutes: 30\n", "", "timeout-minutes"],
  "a long time limit": ["timeout-minutes: 30", "timeout-minutes: 360", "timeout-minutes"],
  "no permissions": ["    permissions:\n      contents: read\n", "", "permissions"],
  "write-all": [
    "    permissions:\n      contents: read\n",
    "    permissions: write-all\n",
    "permissions",
  ],
  "an extra permission": [
    "      contents: read\n",
    "      contents: read\n      issues: read\n",
    "permissions",
  ],
  "contents write": ["contents: read", "contents: write", "permissions"],
  "a secret": [
    "        run: npm test\n",
    `        env:\n          T: ${expr("secrets.NPM_TOKEN")}\n        run: npm test\n`,
    "secrets",
  ],
  "the token": [
    "        run: npm test\n",
    `        env:\n          T: ${expr("github.token")}\n        run: npm test\n`,
    "secrets",
  ],
  "an actions/cache step": [
    "      - uses: actions/checkout@abc\n",
    "      - uses: actions/cache@abc\n        with:\n          path: x\n      - uses: actions/checkout@abc\n",
    "cache:",
  ],
  "setup-node caching": ["package-manager-cache: false", "package-manager-cache: true", "cache:"],
  "npm install in no folder": [
    `        ${WD}\n        run: npm install`,
    "        run: npm install",
    "npm working-directory",
  ],
  "npm test in the workspace": [
    `        ${WD}\n        continue-on-error: true`,
    `        working-directory: ${expr("github.workspace")}\n        continue-on-error: true`,
    "npm working-directory",
  ],
  "npm test in a dot folder": [
    `        ${WD}\n        continue-on-error: true`,
    "        working-directory: .\n        continue-on-error: true",
    "npm working-directory",
  ],
  "npm test in a folder that leaves the temp one": [
    `        ${WD}\n        continue-on-error: true`,
    `        working-directory: ${expr("runner.temp")}/../work\n        continue-on-error: true`,
    "npm working-directory",
  ],
  "an npm ci in no folder": [
    "      - id: suite\n",
    "      - run: npm ci\n      - id: suite\n",
    "npm working-directory",
  ],
  "an npm run in no folder": [
    "      - id: suite\n",
    "      - run: npm run electron:fetch\n      - id: suite\n",
    "npm working-directory",
  ],
  "a failure ignored by another step": [
    "        id: install\n",
    "        id: install\n        continue-on-error: true\n",
    "continue-on-error",
  ],
  "no continue-on-error on the suite": [
    "        continue-on-error: true\n",
    "",
    "continue-on-error",
  ],
  "continue-on-error false on the suite": [
    "continue-on-error: true",
    "continue-on-error: false",
    "continue-on-error",
  ],
  "a continue-on-error on a step that is not the suite": [
    "      - id: suite\n",
    "      - id: other\n",
    "continue-on-error",
  ],
  "an output read from the suite step": [
    "steps.suite.outcome == 'success'",
    "steps.suite.outputs.outcome == 'pass'",
    "suite outputs",
  ],
  "an output that names no outcome": [
    "(steps.suite.outcome == 'success' && 'pass' || 'fail')",
    "'pass'",
    "outputs: `outcome`",
  ],
  "no install outcome": [
    "steps.install.outputs.outcome == 'install failed' && 'install failed' || ",
    "",
    "outputs: `outcome`",
  ],
  "an outcome that reads the conclusion": [
    "steps.suite.outcome == 'success'",
    "(steps.suite.conclusion == 'success' || steps.suite.outcome == 'success')",
    "suite conclusion",
  ],
  "an outcome that reads another step": [
    "steps.suite.outcome == 'success'",
    "steps.install.outcome == 'success'",
    "outputs: `outcome` is not",
  ],
  "no time limit on the suite step": ["        timeout-minutes: 20\n", "", "suite timeout-minutes"],
  "a time limit on the suite step as long as the job's": [
    "timeout-minutes: 20",
    "timeout-minutes: 30",
    "suite timeout-minutes",
  ],
  "no pinned output": ["      pinned: ", "      pinnedx: ", "outputs: no `pinned`"],
  "no cli output": ["      cli: ", "      clix: ", "outputs: no `cli`"],
};

for (const [what, [from, to, rule]] of Object.entries(BROKEN_TEST_JOB)) {
  test(`the test job with ${what} is refused for its rule`, () => {
    assert.ok(GOOD_TEST_JOB.includes(from), `the fixture's text is in the good job: ${from}`);
    const problems = releaseJobProblems(GOOD_TEST_JOB.replace(from, () => to));
    assert.ok(
      problems.some((problem) => problem.startsWith(rule)),
      `${rule}: ${problems.join(" | ")}`,
    );
  });
}

const BROKEN_REPORT_JOB: Record<string, [from: string, to: string, rule: string]> = {
  "a download of the artifacts": [
    "      - uses: actions/checkout@abc\n",
    "      - uses: actions/download-artifact@abc\n      - uses: actions/checkout@abc\n",
    "download-artifact",
  ],
  "an actions/cache step": [
    "      - uses: actions/checkout@abc\n",
    "      - uses: actions/cache@abc\n      - uses: actions/checkout@abc\n",
    "cache:",
  ],
  "no needs": ["    needs: test\n", "", "needs:"],
  "a needs of another job": ["    needs: test\n", "    needs: other\n", "needs:"],
  "a needs of test and another job": ["    needs: test\n", "    needs: [test, other]\n", "needs:"],
  "a job condition": ["    needs: test\n", "    needs: test\n    if: always()\n", "if:"],
  "a read of needs.test.result": [
    "        run: exit 1\n",
    `        run: test '${expr("needs.test.result")}' = success\n`,
    "needs.test.result",
  ],
  "a step that ignores its failure": [
    "        run: bash x.sh\n",
    "        run: bash x.sh\n        continue-on-error: true\n",
    "continue-on-error",
  ],
  "a last step that does not skip when the latest is the pinned": [
    " && needs.test.outputs.latest != needs.test.outputs.pinned",
    "",
    "last step",
  ],
  "a last step that runs when the suite passed": [
    "needs.test.outputs.outcome != 'pass' && ",
    "",
    "last step",
  ],
};

for (const [what, [from, to, rule]] of Object.entries(BROKEN_REPORT_JOB)) {
  test(`the report job with ${what} is refused for its rule`, () => {
    assert.ok(GOOD_REPORT_JOB.includes(from), `the fixture's text is in the good job: ${from}`);
    const problems = reportJobProblems(GOOD_REPORT_JOB.replace(from, () => to));
    assert.ok(
      problems.some((problem) => problem.startsWith(rule)),
      `${rule}: ${problems.join(" | ")}`,
    );
  });
}

const SKIP_VARIABLE = "PARDNER_TEST_SKIP_DIRS";
const PART_VARIABLE = "PARDNER_TEST_PART";

/**
 * The rules on a variable that makes `npm test` run fewer files: in `ci.yml`, the `npm test` step of
 * each job of `values` sets it to that value, once, and no other job, nor a workflow's own header,
 * mentions it, so that no job skips tests in silence.
 */
function variableProblems(
  name: string,
  text: string,
  variable: string,
  values: Record<string, string>,
): string[] {
  const problems: string[] = [];
  const mentions = (part: string): number =>
    codeOf(part).filter((line) => line.includes(variable)).length;
  let inJobs = 0;
  for (const [id, job] of jobsOf(text)) {
    const count = mentions(job);
    inJobs += count;
    const value = name === "ci.yml" ? values[id] : undefined;
    if (value !== undefined) {
      const steps = items(codeOf(job)).filter((step) => sets(step, "run", "npm test"));
      const [step] = steps;
      if (steps.length !== 1 || !step || !sets(step, variable, value) || count !== 1) {
        problems.push(`${id}: its \`npm test\` step must set ${variable} to \`${value}\`, once`);
      }
    } else if (count > 0) {
      problems.push(`${name}: job ${id} mentions ${variable} and skips tests in silence`);
    }
  }
  if (mentions(text) !== inJobs) {
    problems.push(`${name}: ${variable} outside a job, which every job would inherit`);
  }
  return problems;
}

/** The floor job alone leaves a folder out: the package ships `dist` only, and `desktop/` runs on Electron's Node. */
const skipDirsProblems = (name: string, text: string): string[] =>
  variableProblems(name, text, SKIP_VARIABLE, { [FLOOR_JOB.job]: "desktop" });

/** The two jobs that run one part each, which between them run every file (`test-files.test.ts`). */
const partProblems = (name: string, text: string): string[] =>
  variableProblems(name, text, PART_VARIABLE, { "node-tests": "macos", "linux-tests": "linux" });

/** What the Linux job must hold: one `npm test` step, with a time limit, and no condition. */
function linuxJobProblems(text: string): string[] {
  const job = jobsOf(text).get("linux-tests");
  if (job === undefined) return ["job: ci.yml has no `linux-tests`"];
  const problems = npmTestLimitProblems(job, 20);
  if (codeOf(job).some((line) => entry(line)?.key === "if")) {
    problems.push("condition: the Linux job or a step of it can be skipped");
  }
  return problems;
}

/** Every rule that the two parts of the unit tests rest on. */
const twoPartsProblems = (text: string): string[] => [
  ...needsProblems(text),
  ...linuxJobProblems(text),
  ...partProblems("ci.yml", text).map((problem) => `part: ${problem}`),
];

test("ci.yml runs the unit tests in two parts, on macOS and on Linux, and waits for both", () => {
  assert.deepEqual(twoPartsProblems(ciText()), []);
  for (const name of WORKFLOWS) {
    assert.deepEqual(partProblems(name, readFileSync(join(DIR, name), "utf8")), [], name);
  }
});

/** The unit tests' step of `linux-tests`, down to its time limit. */
const LINUX_TESTS = "      - run: npm test\n        timeout-minutes: 20\n";

const BROKEN_PARTS: Record<string, [from: string, to: string, rule: string]> = {
  "no Linux job among the needs": [", linux-tests", "", "needs"],
  "a test job nobody waits for": [
    "  tests-result:\n",
    "  extra:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n  tests-result:\n",
    "needs",
  ],
  "no Linux job": ["  linux-tests:\n", "  other-tests:\n", "job"],
  "a Linux job that tests nothing": [
    LINUX_TESTS,
    LINUX_TESTS.replace("npm test", "npm run other"),
    "command",
  ],
  "two runs of the tests on Linux": [
    LINUX_TESTS,
    `      - run: npm test\n${LINUX_TESTS}`,
    "command",
  ],
  "a second run of the tests inside a block on Linux": [
    LINUX_TESTS,
    `      - run: |\n          npm ci\n          npm test\n${LINUX_TESTS}`,
    "command",
  ],
  "no time limit on Linux": [LINUX_TESTS, "      - run: npm test\n", "time limit"],
  "a condition on the Linux step": [
    LINUX_TESTS,
    `${LINUX_TESTS}        if: github.event_name == 'push'\n`,
    "condition",
  ],
  "a condition on the Linux job": [
    "    name: Node tests (Linux)\n",
    "    name: Node tests (Linux)\n    if: github.event_name == 'push'\n",
    "condition",
  ],
  "macOS running every file": ["          PARDNER_TEST_PART: macos\n", "", "part"],
  "macOS running Linux's part": ["PART: macos", "PART: linux", "part"],
  "Linux running every file": ["          PARDNER_TEST_PART: linux\n", "", "part"],
  "Linux running macOS's part": ["PART: linux", "PART: macos", "part"],
  "the floor's run taking a part": [
    "          PARDNER_TEST_SKIP_DIRS: desktop\n",
    "          PARDNER_TEST_SKIP_DIRS: desktop\n          PARDNER_TEST_PART: macos\n",
    "part",
  ],
  "a part on another step": [
    "      - run: npm run electron:fetch\n      - run: npm test\n",
    "      - run: npm run electron:fetch\n        env:\n          PARDNER_TEST_PART: macos\n      - run: npm test\n",
    "part",
  ],
  "a part for every job": ["\njobs:\n", "\nenv:\n  PARDNER_TEST_PART: macos\njobs:\n", "part"],
};

for (const [what, [from, to, rule]] of Object.entries(BROKEN_PARTS)) {
  test(`ci.yml with ${what} is refused for its rule`, () => {
    const text = ciText();
    assert.ok(text.includes(from), `the text is in ci.yml: ${from}`);
    const problems = twoPartsProblems(text.replace(from, () => to));
    assert.ok(
      problems.some((problem) => problem.startsWith(rule)),
      `${rule}: ${problems.join(" | ")}`,
    );
  });
}

test("the floor job's `npm test` step leaves out test/desktop/ and no other job skips tests", () => {
  for (const name of WORKFLOWS) {
    assert.deepEqual(skipDirsProblems(name, readFileSync(join(DIR, name), "utf8")), []);
  }
  const ci = readFileSync(join(DIR, FLOOR_JOB.workflow), "utf8");
  assert.equal(jobsOf(ci).get(FLOOR_JOB.job)?.includes(`${SKIP_VARIABLE}: desktop`), true);
});

const SKIPPING_FLOOR_JOB = (env: string): string =>
  `jobs:\n  node-tests:\n    steps:\n      - run: npm test\n  other-node-tests:\n    steps:\n      - run: npm test\n${env}`;

test("the variable that skips directories is held to the floor job's `npm test` step, set to desktop", () => {
  const good = SKIPPING_FLOOR_JOB(`        env:\n          ${SKIP_VARIABLE}: desktop\n`);
  assert.deepEqual(skipDirsProblems("ci.yml", good), []);
  // The floor job must skip desktop, and only that.
  assert.notDeepEqual(skipDirsProblems("ci.yml", SKIPPING_FLOOR_JOB("")), []);
  assert.notDeepEqual(
    skipDirsProblems(
      "ci.yml",
      good.replace(`${SKIP_VARIABLE}: desktop`, `${SKIP_VARIABLE}: desktop,agent`),
    ),
    [],
  );
  assert.notDeepEqual(
    skipDirsProblems("ci.yml", good.replace(`${SKIP_VARIABLE}: desktop`, `${SKIP_VARIABLE}: ""`)),
    [],
  );
  // Another job of the same file, another workflow, a job-level or a workflow-level `env`.
  const main = good.replace(
    "  node-tests:\n    steps:\n      - run: npm test\n",
    `  node-tests:\n    steps:\n      - run: npm test\n        env:\n          ${SKIP_VARIABLE}: desktop\n`,
  );
  assert.notDeepEqual(skipDirsProblems("ci.yml", main), []);
  assert.notDeepEqual(skipDirsProblems("sdk-release-watch.yml", good), []);
  assert.notDeepEqual(skipDirsProblems("ci.yml", `env:\n  ${SKIP_VARIABLE}: desktop\n${good}`), []);
  assert.notDeepEqual(
    skipDirsProblems(
      "ci.yml",
      good.replace(
        "- run: npm test\n  other-node",
        `- run: ${SKIP_VARIABLE}=desktop npm test\n  other-node`,
      ),
    ),
    [],
  );
});

const CODEQL = "codeql.yml";

test("codeql.yml runs for a pull request to main, a push to main and the week's schedule alone", () => {
  // A pull request elsewhere has no base that main's result speaks for, and without the push main has
  // no new result to reuse.
  assert.match(
    readFileSync(join(DIR, CODEQL), "utf8"),
    /\non:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n {4}branches: \[main\]\n {2}schedule:\n {4}- cron: "[^"]+"\n\npermissions:\n/,
  );
});

/**
 * The four conditions of a reuse, three of them written out and the fourth, `reuse` set, by each of
 * the two expressions that read it: `runs-on` cannot read `env`, so the job holds them twice. The
 * event's condition takes a push only with a `plan` of the current attempt.
 */
const REUSE_WHEN =
  "matrix.language == 'swift' && (github.event_name == 'pull_request' || github.event_name == 'push' && needs.plan.outputs.attempt == github.run_attempt) && needs.plan.result == 'success'";
const EXPECTED_RUNS_ON = expr(
  `${REUSE_WHEN} && needs.plan.outputs.reuse != '' && 'ubuntu-latest' || matrix.runner`,
);
const EXPECTED_REUSE = expr(`${REUSE_WHEN} && needs.plan.outputs.reuse || ''`);

/** A run script that GitHub writes a value into before the shell reads it. */
function interpolationProblems(job: string): string[] {
  return items(codeOf(job))
    .filter((step) => runOf(step).includes("${{"))
    .map(
      (step) => `interpolation: a value goes into a script, not through env:\n${step.join("\n")}`,
    );
}

/** What the job `plan` of codeql.yml must hold, each problem opening with the name of the rule. */
function planProblems(job: string): string[] {
  const lines = codeOf(job);
  const problems = interpolationProblems(job);
  const granted = blockOf(lines, "permissions").map(
    (line) => `${entry(line)?.key}: ${entry(line)?.value}`,
  );
  if (granted.join() !== "contents: read,security-events: read") {
    problems.push(`permissions: not the two reads alone: ${granted.join()}`);
  }
  if (jobScalar(lines, "timeout-minutes") !== "5") problems.push("timeout-minutes: not 5");
  if (!jobScalar(lines, "runs-on")?.startsWith("ubuntu-")) problems.push("runs-on: not Linux");
  // With another ref, `HEAD^1` can be a commit of the pull request, whose script would judge it.
  if (
    stepsUsing(lines, "actions/checkout").some((step) =>
      step.some((line) => entry(line)?.key === "ref"),
    )
  ) {
    problems.push("ref: the checkout is not the event's own commit");
  }
  const [checkout] = stepsUsing(lines, "actions/checkout");
  if (!checkout || !sets(checkout, "fetch-depth", "2")) {
    problems.push("fetch-depth: the base branch's commit is not checked out");
  }
  // The pull request's own copy of the script could loosen the comparison that judges it.
  const scripts = items(lines).map(runOf).join("\n");
  if (!scripts.includes("git show HEAD^1:.github/scripts/swift-analysis-reuse.sh >")) {
    problems.push("base copy: the script is not the base branch's");
  }
  if (/\b(bash|sh|source) +(\.\/)?\.github\/scripts\//.test(scripts)) {
    problems.push("own copy: runs a script of the pull request");
  }
  if (!/^\s*export NEWEST$/m.test(scripts)) {
    problems.push("one choice: the script is not handed the analysis the step chose");
  }
  if (!scripts.includes('if [ "$EVENT" = "push" ]; then')) {
    problems.push("event choice: the script's copy is not chosen by the event's name");
  }
  const outputs = blockOf(lines, "outputs").map(entry);
  if (
    outputs.find((found) => found?.key === "reuse")?.value !== expr("steps.reuse.outputs.reuse")
  ) {
    problems.push("outputs: no `reuse` from the step `reuse`");
  }
  // "Re-run failed jobs" keeps this output from the attempt that ran `plan`.
  if (outputs.find((found) => found?.key === "attempt")?.value !== expr("github.run_attempt")) {
    problems.push("attempt: no output with the attempt `plan` ran in");
  }
  return problems;
}

/** What the job `analyze` of codeql.yml must hold so that a reuse takes all four conditions. */
function analyzeProblems(job: string): string[] {
  const lines = codeOf(job);
  const problems = interpolationProblems(job);
  if (jobScalar(lines, "needs") !== "plan") problems.push("needs: not `plan`");
  // Without it a failed `plan` skips every analysis.
  if (jobScalar(lines, "if") !== expr("!cancelled()")) problems.push("if: not `!cancelled()`");
  if (jobScalar(lines, "runs-on") !== EXPECTED_RUNS_ON) {
    problems.push(`runs-on: ${jobScalar(lines, "runs-on")}`);
  }
  const reuse = blockOf(lines, "env")
    .map(entry)
    .find((found) => found?.key === "REUSE_ANALYSIS")?.value;
  if (reuse !== EXPECTED_REUSE) problems.push(`REUSE_ANALYSIS: ${reuse}`);
  const steps = items(blockOf(lines, "steps"));
  const reusing = steps.filter((step) =>
    /upload-sarif@|\/code-scanning\/analyses\//.test(step.join("\n")),
  );
  if (reusing.length !== 2) problems.push(`reuse steps: ${reusing.length}, not two`);
  for (const step of steps) {
    if (usesOf(step).some((uses) => uses.startsWith("actions/checkout@"))) continue;
    const when = step.map(entry).find((found) => found?.key === "if")?.value ?? "";
    const guard = reusing.includes(step)
      ? /^env\.REUSE_ANALYSIS != ''$/
      : /^(matrix\.language == 'swift' && )?env\.REUSE_ANALYSIS == ''$/;
    if (!guard.test(when)) problems.push(`step guard: \`if: ${when}\` in\n${step.join("\n")}`);
  }
  const upload = stepsUsing(lines, "github/codeql-action/upload-sarif")[0];
  if (!upload || !sets(upload, "category", "/language:swift")) {
    problems.push("category: the upload is not main's Swift category");
  }
  if (/continue-on-error/.test(lines.join("\n"))) {
    problems.push("continue-on-error: a failed download or upload must fail the job");
  }
  // The analysis key and the environment of an upload are the job's id and its matrix values.
  if (!/language: swift\n\s+build-mode: manual\n\s+runner: macos-26\n/.test(lines.join("\n"))) {
    problems.push("matrix: Swift's entry changed");
  }
  return problems;
}

const codeqlJob = (id: string): string =>
  jobsOf(readFileSync(join(DIR, CODEQL), "utf8")).get(id) ?? "";

test("codeql.yml's jobs reuse main's Swift result only under the four conditions", () => {
  assert.deepEqual(planProblems(codeqlJob("plan")), []);
  assert.deepEqual(analyzeProblems(codeqlJob("analyze")), []);
});

/**
 * What the Swift entry of `analyze` does with a plan's outputs: the two expressions of codeql.yml
 * read as JavaScript, whose `&&`, `||` and `==` of strings give what GitHub's give here.
 */
function swiftEntry(event: string, attempt: string, plan: { result: string; outputs: object }) {
  const lines = codeOf(codeqlJob("analyze"));
  const env = blockOf(lines, "env")
    .map(entry)
    .find((found) => found?.key === "REUSE_ANALYSIS")?.value;
  const value = (expression = ""): unknown =>
    runInNewContext(expression.replace(/^\$\{\{|\}\}$/g, ""), {
      matrix: { language: "swift", runner: "macos-26" },
      github: { event_name: event, run_attempt: attempt },
      needs: { plan },
    });
  return { uploads: value(env), runsOn: value(jobScalar(lines, "runs-on")) };
}

const COPIES = { uploads: "1002", runsOn: "ubuntu-latest" };
const ANALYSES = { uploads: "", runsOn: "macos-26" };
/** `plan` as the first attempt of a run left it. */
const PLANNED = { result: "success", outputs: { reuse: "1002", attempt: "1" } };

test("a push copies only with the plan of its own attempt, a pull request with an earlier one's too", () => {
  assert.deepEqual(swiftEntry("push", "1", PLANNED), COPIES);
  // "Re-run failed jobs", or the Swift job alone: `plan` did not run again, and a finding made since
  // its attempt is in no output of it.
  assert.deepEqual(swiftEntry("push", "2", PLANNED), ANALYSES);
  // A re-run of every job, `plan` included.
  const again = { result: "success", outputs: { reuse: "1002", attempt: "2" } };
  assert.deepEqual(swiftEntry("push", "2", again), COPIES);
  assert.deepEqual(swiftEntry("pull_request", "2", PLANNED), COPIES);
  for (const event of ["schedule", "workflow_dispatch"]) {
    assert.deepEqual(swiftEntry(event, "1", PLANNED), ANALYSES, event);
  }
  for (const event of ["push", "pull_request"]) {
    assert.deepEqual(swiftEntry(event, "1", { ...PLANNED, result: "failure" }), ANALYSES, event);
    const none = { result: "success", outputs: { reuse: "", attempt: "1" } };
    assert.deepEqual(swiftEntry(event, "1", none), ANALYSES, event);
  }
});

type Break = [from: string, to: string, rule: string];

const BROKEN_PLAN_JOB: Record<string, Break> = {
  "no security-events": ["      security-events: read\n", "", "permissions"],
  "no contents": ["      contents: read\n", "", "permissions"],
  "a write permission": ["security-events: read", "security-events: write", "permissions"],
  "no time limit": ["    timeout-minutes: 5\n", "", "timeout-minutes"],
  "a macOS runner": ["runs-on: ubuntu-latest", "runs-on: macos-latest", "runs-on"],
  "a shallow checkout of one commit": ["fetch-depth: 2", "fetch-depth: 1", "fetch-depth"],
  "the pull request's script": [
    'bash "$script"',
    "bash .github/scripts/swift-analysis-reuse.sh",
    "own copy",
  ],
  "a script read from the merge commit": ["git show HEAD^1:", "git show HEAD:", "base copy"],
  "a value written into the script": [
    'bash "$script"',
    `bash "$script" ${expr("github.event_name")}`,
    "interpolation",
  ],
  "a copy chosen by a value being empty": [
    'if [ "$EVENT" = "push" ]; then',
    'if [ -z "$BASE" ]; then',
    "event choice",
  ],
  "a choice the script does not get": ["export NEWEST\n", "\n", "one choice"],
  "no attempt output": ["      attempt: ", "      tried: ", "attempt"],
  "an attempt that is not the run's": ["github.run_attempt }}", "github.run_number }}", "attempt"],
  "no output": ["      reuse: ", "      reused: ", "outputs"],
  "the pull request's head checked out": [
    "fetch-depth: 2\n",
    `fetch-depth: 2\n          ref: ${expr("github.event.pull_request.head.sha")}\n`,
    "ref",
  ],
};

const BROKEN_ANALYZE_JOB: Record<string, Break> = {
  "no needs": ["    needs: plan\n", "", "needs"],
  "no job condition": [`    if: ${expr("!cancelled()")}\n`, "", "if:"],
  "a condition that waits for plan": [expr("!cancelled()"), expr("success()"), "if:"],
  "a runner chosen for any language": [
    "runs-on: ${{ matrix.language == 'swift' && ",
    "runs-on: ${{ ",
    "runs-on",
  ],
  "a runner chosen on any event": [
    "&& (github.event_name == 'pull_request' || github.event_name == 'push' && needs.plan.outputs.attempt == github.run_attempt) && needs.plan.result == 'success' && needs.plan.outputs.reuse != ''",
    "&& needs.plan.result == 'success' && needs.plan.outputs.reuse != ''",
    "runs-on",
  ],
  "a runner chosen on the schedule": [
    "github.run_attempt) && needs.plan.result == 'success' && needs.plan.outputs.reuse != ''",
    "github.run_attempt || github.event_name == 'schedule') && needs.plan.result == 'success' && needs.plan.outputs.reuse != ''",
    "runs-on",
  ],
  "a runner chosen on a push with an earlier attempt's plan": [
    " && needs.plan.outputs.attempt == github.run_attempt) && needs.plan.result == 'success' && needs.plan.outputs.reuse != ''",
    ") && needs.plan.result == 'success' && needs.plan.outputs.reuse != ''",
    "runs-on",
  ],
  "a runner chosen after a failed plan": [
    "needs.plan.result == 'success' && needs.plan.outputs.reuse != ''",
    "needs.plan.outputs.reuse != ''",
    "runs-on",
  ],
  "a runner chosen with no analysis": [" && needs.plan.outputs.reuse != ''", "", "runs-on"],
  "a reuse for any language": [
    "REUSE_ANALYSIS: ${{ matrix.language == 'swift' && ",
    "REUSE_ANALYSIS: ${{ ",
    "REUSE_ANALYSIS",
  ],
  "a reuse on any event": [
    "&& (github.event_name == 'pull_request' || github.event_name == 'push' && needs.plan.outputs.attempt == github.run_attempt) && needs.plan.result == 'success' && needs.plan.outputs.reuse || ''",
    "&& needs.plan.result == 'success' && needs.plan.outputs.reuse || ''",
    "REUSE_ANALYSIS",
  ],
  "a reuse on the schedule": [
    "github.run_attempt) && needs.plan.result == 'success' && needs.plan.outputs.reuse || ''",
    "github.run_attempt || github.event_name == 'schedule') && needs.plan.result == 'success' && needs.plan.outputs.reuse || ''",
    "REUSE_ANALYSIS",
  ],
  "a reuse on a push with an earlier attempt's plan": [
    " && needs.plan.outputs.attempt == github.run_attempt) && needs.plan.result == 'success' && needs.plan.outputs.reuse || ''",
    ") && needs.plan.result == 'success' && needs.plan.outputs.reuse || ''",
    "REUSE_ANALYSIS",
  ],
  "a reuse after a failed plan": [
    "needs.plan.result == 'success' && needs.plan.outputs.reuse || ''",
    "needs.plan.outputs.reuse || ''",
    "REUSE_ANALYSIS",
  ],
  "a reuse that needs no id": [" && needs.plan.outputs.reuse || ''", " || ''", "REUSE_ANALYSIS"],
  "an analysis step with no guard": [
    "      - if: env.REUSE_ANALYSIS == ''\n        uses: github/codeql-action/analyze@",
    "      - uses: github/codeql-action/analyze@",
    "step guard",
  ],
  "a build that runs for a reuse": [
    "      - if: matrix.language == 'swift' && env.REUSE_ANALYSIS == ''\n        run: desktop/native/build.sh",
    "      - if: matrix.language == 'swift'\n        run: desktop/native/build.sh",
    "step guard",
  ],
  "an upload with no guard": [
    "      - if: env.REUSE_ANALYSIS != ''\n        uses: github/codeql-action/upload-sarif@",
    "      - uses: github/codeql-action/upload-sarif@",
    "step guard",
  ],
  "no upload": ["github/codeql-action/upload-sarif@", "github/codeql-action/other@", "category"],
  "no download": ["/code-scanning/analyses/$REUSE_ANALYSIS", "/other", "reuse steps"],
  "an id written into the download": [
    '$REUSE_ANALYSIS"',
    `${expr("env.REUSE_ANALYSIS")}"`,
    "interpolation",
  ],
  "an upload under another category": [
    "category: /language:swift",
    "category: /language:other",
    "category",
  ],
  "a failed upload that is ignored": [
    "          category: /language:swift\n",
    "          category: /language:swift\n        continue-on-error: true\n",
    "continue-on-error",
  ],
  "another runner in Swift's matrix entry": ["runner: macos-26\n", "runner: macos-15\n", "matrix"],
};

for (const [id, broken, problemsOf] of [
  ["plan", BROKEN_PLAN_JOB, planProblems],
  ["analyze", BROKEN_ANALYZE_JOB, analyzeProblems],
] as const) {
  for (const [what, [from, to, rule]] of Object.entries(broken)) {
    test(`the job ${id} with ${what} is refused for its rule`, () => {
      const job = codeqlJob(id);
      assert.ok(job.includes(from), `the text is in the job: ${from}`);
      const problems = problemsOf(job.replace(from, () => to));
      assert.ok(
        problems.some((problem) => problem.startsWith(rule)),
        `${rule}: ${problems.join(" | ")}`,
      );
    });
  }
}

const REUSE_PATH = ".github/scripts/swift-analysis-reuse.sh";
const REUSE_SCRIPT = readFileSync(REUSE_SCRIPT_FILE, "utf8");
/** The script with its comparison of the compared files switched off, as a merge could bring it. */
const LOOSE_SCRIPT = REUSE_SCRIPT.replace("differs=$?\n", "differs=0\n");

/** A repository whose one commit of main is the one analysed whole, with the script as it is. */
function analysedMain(): { origin: string; analysed: string } {
  assert.notEqual(LOOSE_SCRIPT, REUSE_SCRIPT);
  const root = tempDirSync("pardner-test-plan-");
  const origin = join(root, "origin.git");
  gitIn(root, ["init", "-q", "--bare", origin]);
  const analysed = commit(origin, {
    [REUSE_PATH]: REUSE_SCRIPT,
    "ios/App/A.swift": "let a = 1\n",
    "src/a.ts": "1\n",
  });
  return { origin, analysed };
}

/**
 * The step `reuse` of the job `plan`, run as the runner runs it (`bash -e`) on a checkout of `sha`,
 * with `gh` answering the list of analyses with `list`. `reuse` is the job's output.
 */
function plan(
  gh: FakeGh,
  origin: string,
  sha: string,
  list: unknown[] | Behavior,
  event = "push",
): { reuse: string; stdout: string } {
  const root = tempDirSync("pardner-test-plan-run-");
  const checkout = checkoutOf(root, origin, sha);
  gh.behave({ api: Array.isArray(list) ? { stdout: JSON.stringify(list) } : list });
  const [step] = items(codeOf(codeqlJob("plan"))).filter((item) => sets(item, "id", "reuse"));
  assert.ok(step, "`plan` has a step with the id `reuse`");
  const file = join(root, "step.sh");
  // The first line is the block's `|`.
  writeFileSync(file, runOf(step).split("\n").slice(1).join("\n"));
  const output = join(root, "output");
  const done = spawnSync("bash", ["-e", file], {
    cwd: checkout,
    encoding: "utf8",
    timeout: 60_000,
    env: gitEnv({
      EVENT: event,
      REPO: "owner/name",
      GH_TOKEN: "none",
      RUNNER_TEMP: root,
      GITHUB_OUTPUT: output,
    }),
  });
  assert.equal(done.status, 0, done.stderr);
  const written = existsSync(output) ? readFileSync(output, "utf8") : "";
  return { reuse: /^reuse=(.*)$/m.exec(written)?.[1] ?? "", stdout: done.stdout };
}

reuseTest("a push copies main's result after a commit with no Swift, not after one with", (gh) => {
  const { origin, analysed } = analysedMain();
  const list = [javascript(analysed), analysis(analysed)];
  const quiet = commit(origin, { "src/a.ts": "2\n" }, analysed);
  assert.equal(plan(gh, origin, quiet, list).reuse, "1002");
  // One listing: the script judges the analysis whose commit it was read from.
  assert.deepEqual(
    gh.calls().map((call) => call.args),
    [
      [
        "api",
        "repos/owner/name/code-scanning/analyses?ref=refs/heads/main&tool_name=CodeQL&per_page=100",
      ],
    ],
  );
  const swift = commit(origin, { "ios/App/A.swift": "let a = 2\n" }, quiet);
  assert.equal(plan(gh, origin, swift, list).reuse, "");
});

// Merge P1 changes the script and a Swift file, and its run waits behind the one analysing. Merge P2
// changes no Swift, and its run replaces P1's: `HEAD^1` is then P1, which no analysis read.
reuseTest(
  "a push whose pending predecessor was replaced is judged by the analysed script",
  (gh) => {
    const { origin, analysed } = analysedMain();
    const p1 = commit(
      origin,
      { [REUSE_PATH]: LOOSE_SCRIPT, "ios/App/A.swift": "let a = 2\n" },
      analysed,
    );
    const p2 = commit(origin, { "src/a.ts": "2\n" }, p1);
    // A newer analysis of another language, of the commit with the loose script, is not the one read.
    const done = plan(gh, origin, p2, [javascript(p1), analysis(analysed)]);
    assert.equal(done.reuse, "", done.stdout);
    assert.match(done.stdout, /a compared file differs/);
  },
);

reuseTest("a rebase merge of two commits is judged by the script from before both", (gh) => {
  const { origin, analysed } = analysedMain();
  const first = commit(origin, { [REUSE_PATH]: LOOSE_SCRIPT }, analysed);
  const second = commit(origin, { "ios/App/A.swift": "let a = 2\n" }, first);
  const done = plan(gh, origin, second, [analysis(analysed)]);
  assert.equal(done.reuse, "", done.stdout);
  assert.match(done.stdout, /a compared file differs/);
});

/** Commits from which a push gets no script, so that none runs: not the one of `HEAD^1` either. */
const NO_SCRIPT: Record<string, (origin: string) => unknown[]> = {
  // `HEAD` would read the run's own script.
  "a commit that is a ref": () => [analysis("HEAD")],
  "a commit that cannot be fetched": () => [analysis("0123456789".repeat(4))],
  "a commit with no script": (origin) => [analysis(commit(origin, { "src/a.ts": "1\n" }))],
};

for (const [what, listOf] of Object.entries(NO_SCRIPT)) {
  reuseTest(`a push gets the whole analysis after ${what}`, (gh) => {
    const { origin, analysed } = analysedMain();
    gitIn(origin, ["update-ref", "refs/heads/main", analysed]);
    const quiet = commit(origin, { "src/a.ts": "2\n" }, analysed);
    const done = plan(gh, origin, quiet, listOf(origin));
    assert.equal(done.reuse, "", done.stdout);
    assert.match(done.stdout, /^whole analysis: the script at the commit of main's newest Swift/);
  });
}

/** The step on a pull request that changes no Swift, with `gh` answering as `listOf` says. */
function onQuietPull(gh: FakeGh, listOf: (analysed: string) => unknown[] | Behavior) {
  const { origin, analysed } = analysedMain();
  const quiet = mergeCommit(origin, analysed, commit(origin, { "src/a.ts": "2\n" }, analysed));
  return plan(gh, origin, quiet, listOf(analysed), "pull_request");
}

/** Answers of GitHub that give no analysis to judge, with the line the step says for each. */
const NO_ANALYSIS: Record<string, [(analysed: string) => unknown[] | Behavior, RegExp]> = {
  "main with no analysis gives the whole analysis": [() => [], /no analysis of \/language:swift/],
  "main with analyses of other languages alone gives the whole analysis": [
    (sha) => [javascript(sha)],
    /no analysis of \/language:swift/,
  ],
  // The second line is what gh adds when the token lacks a scope.
  "a refused call says so with the API's status": [
    () => ({
      stdout: '{"message":"Resource not accessible by integration","status":"403"}',
      stderr:
        "gh: Resource not accessible by integration (HTTP 403)\ngh: This API operation needs a scope.\n",
      code: 1,
    }),
    /the call that lists main's analyses failed: .*\(HTTP 403\)/,
  ],
  "a call that fails with no answer says what gh said": [
    () => ({
      stdout: "",
      stderr: "error connecting to api.github.com\ncheck your connection\n",
      code: 1,
    }),
    /failed: error connecting to api\.github\.com check your connection/,
  ],
  "an empty answer gives the whole analysis": [
    () => ({ stdout: "" }),
    /no analysis of \/language:swift/,
  ],
};

for (const [name, [listOf, why]] of Object.entries(NO_ANALYSIS)) {
  reuseTest(name, (gh) => {
    const done = onQuietPull(gh, listOf);
    assert.equal(done.reuse, "", done.stdout);
    assert.match(done.stdout, /^whole analysis: [^\n]+\n$/);
    assert.match(done.stdout, why);
  });
}

reuseTest("an answer that is no list of analyses gives the whole analysis", (gh) => {
  for (const body of ["<html></html>", '{"message":"Moved"}', '["x"]']) {
    const done = onQuietPull(gh, () => ({ stdout: body }));
    assert.equal(done.reuse, "", done.stdout);
    assert.match(done.stdout, /is not what was expected/);
  }
});

reuseTest(
  "the Swift analysis is the one read, whatever a newer one of another language holds",
  (gh) => {
    assert.equal(onQuietPull(gh, (sha) => [javascript(sha), analysis(sha)]).reuse, "1002");
  },
);

reuseTest("the newest analysis is the one reused", (gh) => {
  const done = onQuietPull(gh, (sha) => [
    analysis(sha, { id: 1004 }),
    analysis(sha, { results_count: 2 }),
  ]);
  assert.equal(done.reuse, "1004", done.stdout);
});

reuseTest("a newest analysis that is not clean is not passed over for an older clean one", (gh) => {
  const done = onQuietPull(gh, (sha) => [
    analysis(sha, { results_count: 1 }),
    analysis(sha, { id: 1001 }),
  ]);
  assert.equal(done.reuse, "", done.stdout);
  assert.match(done.stdout, /an error, a warning or a result/);
});

reuseTest("a pull request is judged by the base branch's script, and lists once", (gh) => {
  const { origin, analysed } = analysedMain();
  const list = [analysis(analysed)];
  const merged = (change: Record<string, string>) =>
    mergeCommit(origin, analysed, commit(origin, change, analysed));
  const quiet = merged({ "src/a.ts": "2\n" });
  assert.equal(plan(gh, origin, quiet, list, "pull_request").reuse, "1002");
  assert.equal(gh.calls().length, 1);
  const loose = merged({ [REUSE_PATH]: LOOSE_SCRIPT, "ios/App/A.swift": "let a = 2\n" });
  const done = plan(gh, origin, loose, list, "pull_request");
  assert.equal(done.reuse, "", done.stdout);
  assert.match(done.stdout, /a compared file differs/);
});

reuseTest("the schedule copies nothing", (gh) => {
  const { origin, analysed } = analysedMain();
  const quiet = commit(origin, { "src/a.ts": "2\n" }, analysed);
  const done = plan(gh, origin, quiet, [analysis(analysed)], "schedule");
  assert.equal(done.reuse, "", done.stdout);
  assert.match(done.stdout, /the event 'schedule' is not a pull request or a push/);
});
