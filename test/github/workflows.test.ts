/**
 * What the workflows' text must hold so that a job on the default branch's cache scope restores no
 * entry the SDK release watch could have written (that job installs a release nobody has
 * reviewed, and a scheduled run uses that scope):
 *
 * - no `actions/cache` step, and no `cache` or `dependency-caching` input other than `false`;
 * - every `actions/setup-node` step sets `package-manager-cache: false`, and every
 *   `github/codeql-action/init` step sets `trap-caching: false`;
 * - `sdk-release-watch.yml` runs `npm ci`, `npm install` and `npm test` only inside `docker run`,
 *   and no `docker run` there mounts the job's workspace (`$GITHUB_WORKSPACE`,
 *   `${{ github.workspace }}` or the working directory): the release's code could write the files
 *   that git and the post step of `actions/checkout` read and run there.
 * - `node-release-watch.yml` writes issues only: `issues: write` is the one write permission it
 *   holds, and no step of it or of its script opens a pull request.
 *
 * And one Node for the project: every `actions/setup-node` step reads `node-version-file:
 * .node-version` and has no `node-version` input (that input would win over the file), and
 * `.node-version` holds an exact version of the major `engines.node` names, at least its floor; and
 * every `node:<version>` image of `sdk-release-watch.yml` is that floor.
 *
 * The workflows are read as text: the repository has no YAML parser and takes no dependency. The
 * test does not follow YAML anchors, reusable workflows, a cache an action opens that these
 * inputs do not switch off, or a workspace path held in a variable before the `docker run`.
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

/**
 * The shell commands of a workflow's text: each backslash continuation joined to its line, then
 * each line split on the `;`, `&&`, `||`, `|` and `&` that sit outside quotes, with a `#` comment
 * cut off. What a quoted `sh -c '...'` holds stays in the command that carries it.
 */
function commandsOf(text: string): string[] {
  const commands: string[] = [];
  for (const line of codeOf(text)
    .join("\n")
    .replace(/\\\n\s*/g, " ")
    .split("\n")) {
    let current = "";
    let quote = "";
    for (let at = 0; at < line.length; at++) {
      const char = line[at] as string;
      if (quote) {
        if (char === "\\" && quote === '"') current += char + (line[++at] ?? "");
        else current += char;
        if (char === quote) quote = "";
      } else if (char === "'" || char === '"') {
        quote = char;
        current += char;
      } else if (char === "\\") {
        current += char + (line[++at] ?? "");
      } else if (char === "#" && (current === "" || /\s$/.test(current))) {
        break;
      } else if (char === ";" || char === "|" || char === "&") {
        if (line[at + 1] === char) at++;
        commands.push(current);
        current = "";
      } else {
        current += char;
      }
    }
    commands.push(current);
  }
  return commands.filter((command) => command.trim() !== "");
}

/** The `npm` commands that install or run the release under test, outside a `docker run`. */
function npmOutsideContainer(text: string): string[] {
  return commandsOf(text).filter(
    (command) => /\bnpm\s+(ci|install|test)\b/.test(command) && !/\bdocker\s+run\b/.test(command),
  );
}

/** Every spelling a step could use to name the job's workspace or its working directory. */
const WORKSPACE =
  /\$\{?GITHUB_WORKSPACE\b|\$\{\{\s*github\.workspace\s*\}\}|\$\{?PWD\b|\$\(\s*pwd\s*\)|`\s*pwd\s*`/;

/** The `docker run` commands that mount the job's workspace. */
function workspaceMounts(text: string): string[] {
  return commandsOf(text).filter(
    (command) => /\bdocker\s+run\b/.test(command) && WORKSPACE.test(command),
  );
}

/** What in a workflow's text lets a setup-node step run a Node other than the one in `.node-version`. */
function nodeVersionProblems(text: string): string[] {
  const problems: string[] = [];
  for (const step of stepsUsing(codeOf(text), "actions/setup-node")) {
    if (!sets(step, "node-version-file", ".node-version")) {
      problems.push(`setup-node without \`node-version-file: .node-version\`:\n${step.join("\n")}`);
    }
    if (step.some((line) => entry(line)?.key === "node-version")) {
      problems.push(
        `setup-node with a \`node-version\` input, which wins over the file:\n${step.join("\n")}`,
      );
    }
  }
  return problems;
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
  test(`${name} runs the Node of .node-version`, () => {
    assert.deepEqual(nodeVersionProblems(readFileSync(join(DIR, name), "utf8")), []);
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

/** The `node:<version>` images of a workflow's code that are not `floor`. */
function imagesOtherThan(text: string, floor: string): string[] {
  const images = [
    ...codeOf(text)
      .join("\n")
      .matchAll(/\bnode:([^\s"']+)/g),
  ];
  return images.map((found) => found[1] as string).filter((version) => version !== floor);
}

test(".node-version holds an exact version of the major engines.node names, at least its floor", () => {
  const pinned = readFileSync(join(ROOT, ".node-version"), "utf8").trim();
  assert.match(pinned, /^[0-9]+\.[0-9]+\.[0-9]+$/);
  const floor = enginesFloor();
  assert.equal(pinned.split(".")[0], floor.split(".")[0]);
  assert.ok(atLeast(pinned, floor), `.node-version ${pinned} is under engines.node ${floor}`);
});

test("a version is compared with the floor on all three numbers", () => {
  assert.equal(atLeast("26.4.0", "26.5.1"), false);
  assert.equal(atLeast("26.5.0", "26.5.1"), false);
  assert.equal(atLeast("25.9.9", "26.5.1"), false);
  assert.equal(atLeast("26.5.1", "26.5.1"), true);
  assert.equal(atLeast("26.14.0", "26.5.1"), true);
  assert.equal(atLeast("27.0.0", "26.5.1"), true);
});

test("sdk-release-watch.yml runs the floor of engines.node in its containers", () => {
  const text = readFileSync(join(DIR, "sdk-release-watch.yml"), "utf8");
  assert.ok(/\bnode:[0-9]/.test(codeOf(text).join("\n")), "no node image found");
  assert.deepEqual(imagesOtherThan(text, enginesFloor()), []);
});

test("an image other than the floor is found", () => {
  assert.deepEqual(imagesOtherThan("docker run --rm node:26.4.0 npm test", "26.5.1"), ["26.4.0"]);
  assert.deepEqual(imagesOtherThan("docker run --rm node:26 npm test", "26.5.1"), ["26"]);
  assert.deepEqual(imagesOtherThan("docker run --rm node:26.5.1 npm test", "26.5.1"), []);
  assert.deepEqual(imagesOtherThan("# node:26.4.0\ndocker run node:26.5.1 npm", "26.5.1"), []);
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

test("sdk-release-watch.yml runs its npm commands only in a container", () => {
  const text = readFileSync(join(DIR, "sdk-release-watch.yml"), "utf8");
  assert.ok(
    commandsOf(text).some((command) => /\bdocker\s+run\b.*\bnpm\s+test\b/.test(command)),
    "the suite does not run in a docker run",
  );
  assert.deepEqual(npmOutsideContainer(text), []);
});

test("sdk-release-watch.yml runs the suite under an init that reaps ended test processes", () => {
  const text = readFileSync(join(DIR, "sdk-release-watch.yml"), "utf8");
  const suite = commandsOf(text).filter((command) =>
    /\bdocker\s+run\b.*\bnpm\s+test\b/.test(command),
  );
  assert.ok(suite.length > 0, "the suite does not run in a docker run");
  for (const command of suite) assert.match(command, /\bdocker\s+run\b.*\s--init\b/);
});

test("sdk-release-watch.yml mounts no workspace in a container", () => {
  const text = readFileSync(join(DIR, "sdk-release-watch.yml"), "utf8");
  assert.ok(commandsOf(text).some((command) => /\bdocker\s+run\b/.test(command)));
  assert.deepEqual(workspaceMounts(text), []);
});

test("an npm command outside a docker run is found", () => {
  assert.equal(npmOutsideContainer("run: |\n  npm test\n").length, 1);
  assert.equal(npmOutsideContainer("run: |\n  if npm ci --silent; then :; fi\n").length, 1);
  assert.deepEqual(npmOutsideContainer("run: |\n  docker run --rm \\\n    node:26 npm test\n"), []);
  assert.deepEqual(npmOutsideContainer("run: |\n  npm view pkg version\n"), []);
  // What a quoted `sh -c` holds runs in the container.
  assert.deepEqual(
    npmOutsideContainer("run: |\n  docker run --rm node:26 sh -c 'npm ci && npm test'\n"),
    [],
  );
  assert.deepEqual(
    npmOutsideContainer("run: |\n  if ! docker run --rm node:26 npm test; then :; fi\n"),
    [],
  );
});

// Fixtures: a command that follows a `docker run` on its line is a command of its own.
const OUTSIDE_CONTAINER: Record<string, string> = {
  "a semicolon": "docker run --rm node:26 true; npm test",
  "an and": "docker run --rm node:26 true && npm test",
  "an or": "docker run --rm node:26 false || npm test",
  "a pipe": "docker run --rm node:26 true | npm test",
  "a background run": "docker run --rm node:26 true & npm install",
  "a command before it": "npm ci; docker run --rm node:26 true",
  "a then branch": "if docker run --rm node:26 true; then npm test; fi",
  "a quoted shell": 'bash -c "npm test"',
};

for (const [what, command] of Object.entries(OUTSIDE_CONTAINER)) {
  test(`an npm command after ${what} on a docker run line is found`, () => {
    assert.equal(npmOutsideContainer(`run: |\n  ${command}\n`).length, 1, command);
  });
}

test("a comment that names docker run hides no npm command", () => {
  assert.equal(npmOutsideContainer("run: |\n  npm test # docker run\n").length, 1);
  assert.deepEqual(npmOutsideContainer("run: |\n  # npm test\n"), []);
});

// Fixtures: each of these mounts the workspace, whatever the spelling, and must be found.
const MOUNTS_WORKSPACE: Record<string, string> = {
  $GITHUB_WORKSPACE: 'docker run --rm -v "$GITHUB_WORKSPACE:/w" -w /w node:26 npm test',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal `${...}` of a workflow
  "${GITHUB_WORKSPACE}": 'docker run --rm -v "${GITHUB_WORKSPACE}:/w" -w /w node:26 npm test',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal `${...}` of a workflow
  "${{ github.workspace }}": "docker run --rm -v ${{ github.workspace }}:/w -w /w node:26 npm test",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal `${...}` of a workflow
  "${{github.workspace}}": "docker run --rm -v ${{github.workspace}}:/w -w /w node:26 npm test",
  "--mount with $GITHUB_WORKSPACE":
    "docker run --rm --mount type=bind,src=$GITHUB_WORKSPACE,dst=/w node:26 npm test",
  $PWD: 'docker run --rm -v "$PWD:/w" -w /w node:26 npm test',
  "$(pwd)": 'docker run --rm -v "$(pwd):/w" -w /w node:26 npm test',
  "a continued line": 'docker run --rm \\\n    -v "$GITHUB_WORKSPACE:/w" \\\n    node:26 npm test',
};

for (const [what, command] of Object.entries(MOUNTS_WORKSPACE)) {
  test(`a docker run mounting ${what} is refused`, () => {
    assert.equal(workspaceMounts(`run: |\n  ${command}\n`).length, 1, command);
  });
}

test("a docker run mounting a copy in the runner's temp folder is accepted", () => {
  assert.deepEqual(
    workspaceMounts('run: |\n  docker run --rm -v "$COPY:/w" -w /w node:26 npm test\n'),
    [],
  );
  assert.deepEqual(
    workspaceMounts('run: |\n  docker run -v "$RUNNER_TEMP/x:/w" node:26 npm test\n'),
    [],
  );
  assert.deepEqual(workspaceMounts("run: |\n  echo $GITHUB_WORKSPACE\n"), []);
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
  assert.equal(macJobs.length, 3, "three jobs run the tests on macOS");
  const needs = /^ {4}needs: \[(.*)\]\s*$/m
    .exec(job)?.[1]
    ?.split(",")
    .map((id) => id.trim());
  assert.deepEqual(
    [...(needs ?? [])].sort(),
    [...macJobs].sort(),
    "it needs every macOS job, and no other, in the inline form `needs: [a, b, c]`",
  );
  // A skipped required check counts as passing: without `always()` a failed job would let this one be skipped.
  assert.match(job, /^ {4}if: always\(\)\s*$/m);
  assert.match(job, /RESULTS: \$\{\{ join\(needs\.\*\.result, ' '\) \}\}/);
  assert.match(job, /\[ "\$result" = "success" \] \|\| exit 1/);
  assert.doesNotMatch(job, /uses: |npm /, "it installs and tests nothing");
  assert.match(job, /^ {4}runs-on: ubuntu-/m, "it runs where it costs least");
});

test("each test command runs in exactly one macOS job", () => {
  const jobs = jobsOf(readFileSync(join(DIR, "ci.yml"), "utf8"));
  const macJobs = [...jobs.values()].filter((text) => /runs-on: macos-/.test(text));
  for (const command of [
    "npm test",
    "npm run test:desktop -- --windows-only",
    "npm run test:electron-node",
  ]) {
    const where = macJobs.filter((text) =>
      text.split("\n").some((line) => line.trim() === `- run: ${command}`),
    );
    assert.equal(where.length, 1, `${command} runs in one job`);
  }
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
  const runner = readFileSync(join(root, ".github", "scripts", "run-tests.mjs"), "utf8")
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

test("CodeQL's Swift step compiles the key addon's file with the flags of build.sh, and nothing else", () => {
  const root = join(import.meta.dirname, "..", "..");
  const codeql = codeOf(readFileSync(join(DIR, "codeql.yml"), "utf8"))
    .join("\n")
    .replace(/\s*\n\s+/g, " ");
  const script = readFileSync(join(root, "desktop", "native", "build.sh"), "utf8");
  const floor = script.match(/^FLOOR=(\S+)$/m)?.[1];
  assert.ok(floor, "build.sh names its macOS floor");
  assert.ok(
    codeql.includes(
      `swiftc -O -target "$(uname -m)-apple-macos${floor}" -parse-as-library -module-name KeyStore -emit-object desktop/native/keystore.swift`,
    ),
    "the compile of keystore.swift, as build.sh does it",
  );
  assert.ok(
    script.includes("-parse-as-library -module-name KeyStore -emit-object"),
    "build.sh still compiles it so",
  );
  // Only a step between `init` and `analyze` is traced, and only the Swift entry has a Swift compiler to run.
  const text = readFileSync(join(DIR, "codeql.yml"), "utf8");
  const compile = text.indexOf("swiftc -O");
  assert.ok(
    text.indexOf("codeql-action/init@") < compile &&
      compile < text.indexOf("codeql-action/analyze@"),
  );
  assert.match(
    text.slice(text.lastIndexOf("      - ", compile)),
    /^ {6}- if: matrix\.language == 'swift'\n {8}run:/,
  );
  // What CodeQL does not read stays out of the traced job: every traced binary costs minutes on a hosted runner.
  assert.doesNotMatch(codeql, /build\.sh|clang|codesign|setup-node/);
});
