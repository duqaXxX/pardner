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
 *
 * The workflows are read as text: the repository has no YAML parser and takes no dependency. The
 * test does not follow YAML anchors, reusable workflows, a cache an action opens that these
 * inputs do not switch off, or a workspace path held in a variable before the `docker run`.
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
