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
 * one of the job `node-floor-tests` of `ci.yml`, which reads `.node-version-floor`; `.node-version`
 * holds an exact version of the major `engines.node` names, at least its floor, and
 * `.node-version-floor` holds that floor.
 *
 * The workflows are read as text: the repository has no YAML parser and takes no dependency. The
 * test does not follow YAML anchors, reusable workflows, or a cache an action opens that these
 * inputs do not switch off.
 *
 * And the three checks the main ruleset requires by name, which `ci.yml` must keep reporting (a renamed job leaves a
 * required check that never reports, and no pull request merges). `Tests (macOS)` only reports the result of the macOS
 * test jobs, and it must run, and fail, when one of them fails; no step of `ci.yml` may ignore its own failure.
 *
 * And one rule about when CI runs: `ci.yml` runs on `main` only for a push that changes
 * `package.json`, the file `release.yml` reads the version from, and `release.yml` asks for that
 * push run on the tagged commit. The last test pins the two together.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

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
const FLOOR_JOB = { workflow: "ci.yml", job: "node-floor-tests", file: ".node-version-floor" };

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
  `jobs:\n  node-tests:\n    steps:\n      - uses: actions/setup-node@abc\n        with:\n          node-version-file: ${otherFile}\n  node-floor-tests:\n    steps:\n      - uses: actions/setup-node@abc\n        with:\n          node-version-file: ${floorFile}\n`;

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
  assert.match(release, /require\("\.\/package\.json"\)\.version/);
  assert.match(release, /actions\/workflows\/ci\.yml\/runs\?head_sha=\$SHA&event=push&branch=main/);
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

test("`Tests (macOS)` runs nothing, needs every macOS test job and runs even when one of them fails", () => {
  const jobs = jobsOf(readFileSync(join(DIR, "ci.yml"), "utf8"));
  const report = [...jobs].find(([, job]) => nameOf(job) === "Tests (macOS)");
  assert.ok(report, "ci.yml has the job");
  const [reportId, job] = report;
  const macJobs = [...jobs]
    .filter(([id, text]) => id !== reportId && /runs-on: macos-/.test(text))
    .map(([id]) => id);
  assert.equal(macJobs.length, 5, "five jobs run the tests on macOS");
  assert.ok(macJobs.includes("node-floor-tests"), "one of them is the run on the Node floor");
  assert.ok(macJobs.includes("ios-tests"), "one of them is the iPhone app's");
  const needs = /^ {4}needs: \[(.*)\]\s*$/m
    .exec(job)?.[1]
    ?.split(",")
    .map((id) => id.trim());
  assert.deepEqual(
    [...(needs ?? [])].sort(),
    [...macJobs].sort(),
    "it needs every macOS job, and no other, in the inline form `needs: [a, b, c, d, e]`",
  );
  // A skipped required check counts as passing: without `always()` a failed job would let this one be skipped.
  assert.match(job, /^ {4}if: always\(\)\s*$/m);
  assert.match(job, /RESULTS: \$\{\{ join\(needs\.\*\.result, ' '\) \}\}/);
  assert.match(job, /\[ "\$result" = "success" \] \|\| exit 1/);
  assert.doesNotMatch(job, /uses: |npm /, "it installs and tests nothing");
  assert.match(job, /^ {4}runs-on: ubuntu-/m, "it runs where it costs least");
});

test("each test command runs in exactly one macOS job, `npm test` in the two that differ in Node", () => {
  const jobs = jobsOf(readFileSync(join(DIR, "ci.yml"), "utf8"));
  const macJobs = [...jobs].filter(([, text]) => /runs-on: macos-/.test(text));
  const where = (command: string): string[] =>
    macJobs
      .filter(([, text]) => text.split("\n").some((line) => line.trim() === `- run: ${command}`))
      .map(([id]) => id);
  // The second run of `npm test` is the one on the floor of engines.node (`.node-version-floor`).
  assert.deepEqual(where("npm test").sort(), ["node-floor-tests", "node-tests"]);
  assert.deepEqual(where("npm run test:desktop -- --windows-only"), ["desktop-tests"]);
  assert.deepEqual(where("npm run test:electron-node"), ["electron-node-tests"]);
});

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

/** The `npm test` step of a job, and whether it has a time limit: the default is 360 minutes. */
function npmTestLimitProblems(job: string): string[] {
  const steps = items(codeOf(job)).filter((step) => sets(step, "run", "npm test"));
  if (steps.length !== 1) return [`${steps.length} \`npm test\` steps, not one`];
  const [step] = steps;
  return step && sets(step, "timeout-minutes", "30")
    ? []
    : ["the `npm test` step has no `timeout-minutes: 30`"];
}

test("the `npm test` step of the floor job has a time limit, as its sibling jobs' steps do", () => {
  const job = jobsOf(readFileSync(join(DIR, FLOOR_JOB.workflow), "utf8")).get(FLOOR_JOB.job);
  assert.deepEqual(npmTestLimitProblems(job ?? ""), []);
});

test("an `npm test` step with no time limit, or with another one, is refused", () => {
  const good =
    "    steps:\n      - run: npm ci\n      - run: npm test\n        timeout-minutes: 30\n";
  assert.deepEqual(npmTestLimitProblems(good), []);
  assert.notDeepEqual(npmTestLimitProblems(good.replace("        timeout-minutes: 30\n", "")), []);
  assert.notDeepEqual(npmTestLimitProblems(good.replace("30", "360")), []);
  assert.notDeepEqual(npmTestLimitProblems(good.replace("      - run: npm test\n", "")), []);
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
    /- run: npm run test:desktop -- --windows-only\n/,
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

/** The text of `job` under its key `key:` at the job's own level (four spaces in), one line each. */
function blockOf(lines: string[], key: string): string[] {
  const at = lines.findIndex((line) => indent(line) === 4 && entry(line)?.key === key);
  if (at < 0) return [];
  const block: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() !== "" && indent(line) <= 4) break;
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

/** A GitHub expression, built so that no string of this file holds a literal `${{`. */
const expr = (inner: string): string => `$\{{ ${inner} }}`;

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

/**
 * The rules on the variable that makes `npm test` leave directories of `test/` out: the `npm test`
 * step of the floor job sets it to `desktop` and nothing else (the package ships `dist` only, and
 * the code of `desktop/` runs on Electron's Node), and no other job, nor a workflow's own header,
 * mentions it, so that no job skips tests in silence.
 */
function skipDirsProblems(name: string, text: string): string[] {
  const problems: string[] = [];
  const mentions = (part: string): number =>
    codeOf(part).filter((line) => line.includes(SKIP_VARIABLE)).length;
  let inJobs = 0;
  for (const [id, job] of jobsOf(text)) {
    const count = mentions(job);
    inJobs += count;
    if (name === FLOOR_JOB.workflow && id === FLOOR_JOB.job) {
      const steps = items(codeOf(job)).filter((step) => sets(step, "run", "npm test"));
      const [step] = steps;
      if (steps.length !== 1 || !step || !sets(step, SKIP_VARIABLE, "desktop") || count !== 1) {
        problems.push(
          `${id}: its \`npm test\` step must set ${SKIP_VARIABLE} to \`desktop\`, once`,
        );
      }
    } else if (count > 0) {
      problems.push(`${name}: job ${id} mentions ${SKIP_VARIABLE} and skips tests in silence`);
    }
  }
  if (mentions(text) !== inJobs) {
    problems.push(`${name}: ${SKIP_VARIABLE} outside a job, which every job would inherit`);
  }
  return problems;
}

test("the floor job's `npm test` step leaves out test/desktop/ and no other job skips tests", () => {
  for (const name of WORKFLOWS) {
    assert.deepEqual(skipDirsProblems(name, readFileSync(join(DIR, name), "utf8")), []);
  }
  const ci = readFileSync(join(DIR, FLOOR_JOB.workflow), "utf8");
  assert.equal(jobsOf(ci).get(FLOOR_JOB.job)?.includes(`${SKIP_VARIABLE}: desktop`), true);
});

const SKIPPING_FLOOR_JOB = (env: string): string =>
  `jobs:\n  node-tests:\n    steps:\n      - run: npm test\n  node-floor-tests:\n    steps:\n      - run: npm test\n${env}`;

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
        "- run: npm test\n  node-floor",
        `- run: ${SKIP_VARIABLE}=desktop npm test\n  node-floor`,
      ),
    ),
    [],
  );
});
