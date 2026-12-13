/**
 * `release.yml` must stay a workflow that can never hold the app's update signing key (self-update design, section 6: "no key reaches a
 * CI job"): the token reads the contents and nothing else of the repository, and no secret is named in the file. The signing key
 * lives on the maintainer's Mac; a workflow that could reach a secret, or write the repository, is where a key would end up.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const WORKFLOW = join(import.meta.dirname, "..", "..", "..", ".github", "workflows", "release.yml");

// The job needs the Actions read scope for the CI check and the OIDC token for npm's trusted publishing; nothing else.
const JOB_PERMISSIONS = new Set(["contents: read", "actions: read", "id-token: write"]);

/** What `text` holds that the design does not allow; an empty list is a workflow that is fine. */
function workflowProblems(text: string): string[] {
  const problems: string[] = [];
  // Comments count too: a secret named in a comment is one edit from being used.
  if (/\bsecrets\b/i.test(text)) problems.push("the workflow names a secret");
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
  if (jobs.length === 0) problems.push("the job has no permissions of its own");
  for (const { given } of jobs) {
    if (!given.includes("contents: read")) problems.push("the job does not keep contents: read");
    for (const line of given)
      if (!JOB_PERMISSIONS.has(line)) problems.push(`the job asks for ${line}`);
  }
  for (const [, value] of text.matchAll(/^\s*contents:\s*(\S+)/gm))
    if (value !== "read") problems.push(`contents: ${value}`);
  return problems;
}

test("release.yml keeps contents: read, grants the job nothing more, and names no secret", () => {
  assert.deepEqual(workflowProblems(readFileSync(WORKFLOW, "utf8")), []);
});

test("the check goes red on a workflow that could write the repository or reach a secret", () => {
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
  // The job's.
  const job = "      contents: read\n      actions: read";
  mutate(job, "      contents: write\n      actions: read", /contents: write/);
  mutate(job, "      actions: read", /does not keep contents: read/);
  mutate(
    "      id-token: write",
    "      id-token: write\n      packages: write",
    /packages: write/,
  );
  // A second job: its own `permissions` count as much as the first job's, inline or in a block, and so does a job with none to read.
  const second = (permissions: string) =>
    `\n  sign:\n    runs-on: ubuntu-latest\n${permissions}    steps:\n      - run: echo hi\n`;
  const append = (job: string, problem: RegExp) => {
    const found = workflowProblems(real + job);
    assert.ok(
      found.some((text) => problem.test(text)),
      `${job}: ${found}`,
    );
  };
  append(second("    permissions: write-all\n"), /write-all/);
  append(second("    permissions: { contents: write }\n"), /contents: write/);
  append(
    second("    permissions:\n      contents: read\n      packages: write\n"),
    /packages: write/,
  );
  append(
    second(
      "    permissions: # for the signing\n      contents: read\n      id-token: write\n      pull-requests: write\n",
    ),
    /pull-requests: write/,
  );
  append(second("    permissions:\n      actions: read\n"), /does not keep contents: read/);
  assert.deepEqual(workflowProblems(real + second("    permissions:\n      contents: read\n")), []);
  assert.deepEqual(workflowProblems(real + second("")), []);
  // A secret, in an expression, in a lookup, in a comment.
  const token = "$" + "{{ github.token }}";
  mutate(token, "$" + "{{ secrets.GITHUB_TOKEN }}", /names a secret/);
  mutate(token, "$" + "{{ secrets['SIGNING'] }}", /names a secret/);
  mutate(
    "      - run: npm run build:npm",
    "      # secrets.KEY\n      - run: npm run build:npm",
    /names a secret/,
  );
});
