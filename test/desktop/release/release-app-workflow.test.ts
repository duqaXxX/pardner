/**
 * `release-app.yml` must stay a workflow that can never hold the app's update signing key and never publish (app release in CI design,
 * sections 3 and 5): the token reads the contents and nothing else of the repository, the job adds only what `actions/attest` and the
 * check of CI's run need, no secret is named in the file, every action is pinned by commit and no cache is restored. It is the twin of
 * `release-workflow.test.ts`, which pins `release.yml` the same way for npm.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const WORKFLOW = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  ".github",
  "workflows",
  "release-app.yml",
);

// The job's grants, exactly: the contents, the Actions read scope for the check of CI's run, and the OIDC token and attestation
// write that `actions/attest` v4.2.2 asks of a file subject (its `artifact-metadata: write` belongs to a registry push).
const JOB_PERMISSIONS = [
  "actions: read",
  "attestations: write",
  "contents: read",
  "id-token: write",
].sort();

/** The lines of `text` that are not comments. */
function codeOf(text: string): string[] {
  return text.split("\n").filter((line) => !/^\s*#/.test(line));
}

/** What `text` holds that the design does not allow; an empty list is a workflow that is fine. */
function workflowProblems(text: string): string[] {
  const problems: string[] = [];
  // Comments count too: a secret named in a comment is one edit from being used.
  if (/secrets/i.test(text)) problems.push("the workflow names a secret");
  // Every `permissions:` of the file, in any job, in block form or inline: a second job is as much a place for a key as the first.
  const lines = text.split("\n");
  const blocks: { indent: number; given: string[] }[] = [];
  lines.forEach((line, at) => {
    const found = /^( *)permissions:[ \t]*([^#]*?)[ \t]*(?:#.*)?$/.exec(line);
    if (found === null) return;
    const indent = (found[1] ?? "").length;
    if (found[2] !== "") {
      // `write-all`, `read-all`, `{ ... }`: an inline value is read as the one grant it is.
      blocks.push({ indent, given: [found[2] as string] });
      return;
    }
    const given: string[] = [];
    for (const next of lines.slice(at + 1)) {
      const body = next.trim();
      if (body !== "" && !next.startsWith(`${" ".repeat(indent)} `)) break;
      if (body !== "" && !body.startsWith("#")) given.push(body);
    }
    blocks.push({ indent, given });
  });
  const top = blocks.filter((block) => block.indent === 0);
  if (top.length !== 1 || top[0]?.given.join("\n") !== "contents: read")
    problems.push("the workflow's permissions are not exactly contents: read");
  const jobs = blocks.filter((block) => block.indent > 0);
  if (jobs.length !== 1) problems.push(`the workflow has ${jobs.length} job permissions, not one`);
  for (const { given } of jobs)
    if ([...given].sort().join("\n") !== JOB_PERMISSIONS.join("\n"))
      problems.push(`the job's permissions are not exactly: ${JOB_PERMISSIONS.join(", ")}`);
  for (const [, value] of text.matchAll(/^\s*contents:\s*(\S+)/gm))
    if (value !== "read") problems.push(`contents: ${value}`);

  const code = codeOf(text);
  // Every action is a full commit, the way a tag that moves cannot swap the code a run holds.
  for (const line of code) {
    const used = /^\s*(?:-\s+)?uses:\s*(\S+)/.exec(line);
    if (used !== null && !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(used[1] as string))
      problems.push(`an action is not pinned by a full commit: ${line.trim()}`);
  }
  // No cache: a restored cache is a way into the zip.
  for (const line of code) {
    if (/^\s*(?:-\s+)?uses:\s*actions\/cache[/@]/.test(line))
      problems.push(`actions/cache: ${line.trim()}`);
    const key = /^\s*(?:-\s+)?["']?(cache|dependency-caching)["']?\s*:/.exec(line);
    if (key !== null) problems.push(`a \`${key[1]}\` input restores a cache: ${line.trim()}`);
  }
  const setups = code.filter((line) => /uses:\s*actions\/setup-node@/.test(line)).length;
  const noCacheLines = code.filter((line) =>
    /^\s*package-manager-cache:\s*false\s*(?:#.*)?$/.test(line),
  ).length;
  const cacheLines = code.filter((line) => /^\s*package-manager-cache:/.test(line)).length;
  if (setups === 0 || noCacheLines !== setups || cacheLines !== setups)
    problems.push("every setup-node step needs `package-manager-cache: false`");

  // The trigger is the push of a `v*` tag and nothing else: the block under `on:`, in order.
  const at = code.findIndex((line) => /^on:\s*$/.test(line));
  const onBlock: string[] = [];
  for (const line of code.slice(at + 1)) {
    if (line.trim() !== "" && !line.startsWith(" ")) break;
    if (line.trim() !== "") onBlock.push(line.replace(/\s+#.*$/, "").trimEnd());
  }
  if (at < 0 || onBlock.join("\n") !== '  push:\n    tags: ["v*"]')
    problems.push("the trigger is not the push of a v* tag alone");

  // One job, on the arm64 hosted runner.
  const runners = code.flatMap((line) => /^\s*runs-on:\s*(.*?)\s*$/.exec(line)?.[1] ?? []);
  if (runners.length !== 1 || runners[0] !== "macos-latest")
    problems.push(`the runner is ${runners.join(", ")}, not macos-latest alone`);
  return problems;
}

test("release-app.yml holds the permissions, pins, trigger and runner of the design and names no secret", () => {
  assert.deepEqual(workflowProblems(readFileSync(WORKFLOW, "utf8")), []);
});

test("the workflow never writes the contents and never holds a key", () => {
  const text = readFileSync(WORKFLOW, "utf8");
  assert.equal(/contents:\s*write/.test(text), false);
  assert.equal(/secrets/i.test(text), false);
  assert.equal(/artifact-metadata/.test(text), false);
});

test("the check goes red on a workflow that could write, reach a secret, run unpinned code or restore a cache", () => {
  const real = readFileSync(WORKFLOW, "utf8");
  const mutate = (from: string | RegExp, to: string, problem: RegExp) => {
    const mutated = real.replace(from, to);
    assert.notEqual(mutated, real, `the mutation of ${from} changed nothing`);
    const found = workflowProblems(mutated);
    assert.ok(
      found.some((text) => problem.test(text)),
      `${from}: ${found}`,
    );
  };
  // The workflow's token.
  const top = /^permissions:\n {2}contents: read\n/m;
  mutate(top, "permissions:\n  contents: write\n", /contents: write/);
  mutate(top, "", /not exactly/);
  mutate(top, "permissions: write-all\n", /not exactly/);
  mutate(top, "permissions:\n  contents: read\n  issues: write\n", /not exactly/);
  // The job's: a second permission, one missing, one changed.
  mutate(
    "      id-token: write",
    "      id-token: write\n      packages: write",
    /job's permissions/,
  );
  mutate(
    "      attestations: write",
    "      attestations: write\n      artifact-metadata: write",
    /job's permissions/,
  );
  mutate("      attestations: write\n", "", /job's permissions/);
  mutate("      actions: read\n", "", /job's permissions/);
  mutate(
    "      contents: read\n      actions",
    "      contents: write\n      actions",
    /contents: write/,
  );
  // A second job: its own `permissions` count as much as the first job's, inline or in a block.
  const second = (permissions: string) =>
    `\n  sign:\n    runs-on: macos-latest\n${permissions}    steps:\n      - run: echo hi\n`;
  for (const extra of [
    "    permissions: write-all\n",
    "    permissions: { contents: write }\n",
    "    permissions:\n      contents: read\n",
  ])
    assert.ok(
      workflowProblems(real + second(extra)).some((text) => /not one|runner/.test(text)),
      extra,
    );
  // A secret, in an expression, in a lookup, in a comment.
  const token = "$" + "{{ github.token }}";
  mutate(token, "$" + "{{ secrets.GITHUB_TOKEN }}", /names a secret/);
  mutate(token, "$" + "{{ secrets['SIGNING'] }}", /names a secret/);
  mutate("      - run: npm ci", "      # secrets.KEY\n      - run: npm ci", /names a secret/);
  // An action moved off its commit: a tag, a branch, a short sha, a Docker image.
  mutate(/actions\/attest@[0-9a-f]{40}/, "actions/attest@v4", /not pinned/);
  mutate(/actions\/upload-artifact@[0-9a-f]{40}/, "actions/upload-artifact@main", /not pinned/);
  mutate(/actions\/checkout@[0-9a-f]{40}/, "actions/checkout@3d3c42e", /not pinned/);
  mutate(/actions\/setup-node@[0-9a-f]{40}/, "actions/setup-node@" + "A".repeat(40), /not pinned/);
  mutate(
    "      - run: npm ci",
    "      - uses: docker://alpine:3\n      - run: npm ci",
    /not pinned/,
  );
  // A cache: the action, the input of a setup, a setup-node left on its default.
  mutate(
    "      - run: npm ci",
    "      - uses: actions/cache@" + "a".repeat(40) + "\n      - run: npm ci",
    /actions\/cache/,
  );
  mutate(
    "          package-manager-cache: false",
    "          package-manager-cache: true",
    /setup-node/,
  );
  mutate("          package-manager-cache: false\n", "", /setup-node/);
  mutate("          package-manager-cache: false", "          cache: npm", /restores a cache/);
  mutate(
    "          package-manager-cache: false",
    "          package-manager-cache: false\n          package-manager-cache: true",
    /setup-node/,
  );
  // The trigger and the runner.
  mutate('    tags: ["v*"]', '    tags: ["*"]', /trigger/);
  mutate('    tags: ["v*"]', '    tags: ["v*"]\n    branches: ["main"]', /trigger/);
  mutate('  push:\n    tags: ["v*"]', '  push:\n    tags: ["v*"]\n  pull_request:', /trigger/);
  mutate("on:\n", "on_:\n", /trigger/);
  mutate("runs-on: macos-latest", "runs-on: ubuntu-latest", /macos-latest/);
  mutate("runs-on: macos-latest", "runs-on: [self-hosted, macOS]", /macos-latest/);
});
