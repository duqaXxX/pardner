/**
 * `release.yml` must stay a workflow that can never hold the app's update signing key (self-update design, section 6: "no key reaches a
 * CI job"): the token reads the contents and nothing else of the repository, and no secret is named in the file. The signing key
 * lives on the maintainer's Mac; a workflow that could reach a secret, or write the repository, is where a key would end up.
 * What that asks of its text is in `test/support/release-workflow-checks.ts`, shared with the two workflows that build an app. The
 * checks of the tag are `.github/scripts/check-release-tag.sh` (`check-release-tag.test.ts`); the one of npm is in the file.
 */
import assert from "node:assert/strict";
import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { test } from "node:test";
import { workflowProblems, workflowText } from "../../support/release-workflow-checks.ts";
import { standIn } from "../../support/stand-ins.ts";
import { tempDirSync } from "../../support/temp.ts";

const RUNNER = "ubuntu-latest";
// The job needs the Actions read scope for the CI check and the OIDC token for npm's trusted publishing; nothing else.
const GRANTS = ["contents: read", "actions: read", "id-token: write"];
const problemsOf = (text: string) => workflowProblems(text, RUNNER, GRANTS);

test("release.yml keeps contents: read, grants the job exactly what it needs, and names no secret", () => {
  assert.deepEqual(problemsOf(workflowText("release.yml")), []);
});

test("the check goes red on a workflow that could write the repository or reach a secret", () => {
  const real = workflowText("release.yml");
  const mutate = (from: string | RegExp, to: string, problem: RegExp) => {
    const mutated = real.replace(from, to);
    assert.notEqual(mutated, real, `the mutation of ${from} changed nothing`);
    const found = problemsOf(mutated);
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
  // The job's: each grant changed, missing or added.
  const job = "      contents: read\n      actions: read";
  mutate(job, "      contents: write\n      actions: read", /contents: write/);
  mutate(job, "      actions: read", /job's permissions/);
  mutate("      actions: read\n", "", /job's permissions/);
  mutate("      id-token: write\n", "", /job's permissions/);
  mutate(
    "      id-token: write",
    "      id-token: write\n      packages: write",
    /job's permissions/,
  );
  // A second job, whatever it grants itself, inline, in a block or not at all.
  const second = (permissions: string) =>
    `\n  sign:\n    runs-on: ${RUNNER}\n${permissions}    steps:\n      - run: echo hi\n`;
  for (const permissions of [
    "",
    "    permissions: write-all\n",
    "    permissions: { contents: write }\n",
    "    permissions:\n      contents: read\n",
    "    permissions: # for the signing\n      contents: read\n      pull-requests: write\n",
  ]) {
    const found = problemsOf(real + second(permissions));
    assert.ok(
      found.some((text) => /not one|runner/.test(text)),
      `${permissions}: ${found}`,
    );
  }
  // A secret, in an expression, in a lookup, in a comment.
  const token = "$" + "{{ github.token }}";
  mutate(token, "$" + "{{ secrets.GITHUB_TOKEN }}", /names a secret/);
  mutate(token, "$" + "{{ secrets['SIGNING'] }}", /names a secret/);
  mutate(
    "      - run: npm run build:npm",
    "      # secrets.KEY\n      - run: npm run build:npm",
    /names a secret/,
  );
  // The checks of the tag: gone, softened, or after the install.
  const check = "        run: bash .github/scripts/check-release-tag.sh\n";
  mutate(check, "        run: true\n", /not checked/);
  mutate(check, "        run: bash .github/scripts/check-release-tag.sh || true\n", /not checked/);
  mutate(
    "      - name: Check the tag",
    "      - run: npm ci --ignore-scripts\n      - name: Check the tag",
    /not checked/,
  );
});

test("the tag is checked with what the script reads, and npm after it, before anything is installed or published", () => {
  const text = workflowText("release.yml");
  const expr = (inner: string) => `$\{{ ${inner} }}`;
  const step =
    /- name: Check the tag and the commit\n {8}env:\n((?: {10}.*\n)+) {8}run: bash \.github\/scripts\/check-release-tag\.sh\n/.exec(
      text,
    );
  assert.deepEqual(
    step?.[1]
      ?.split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
    [
      `TAG: ${expr("github.ref_name")}`,
      `SHA: ${expr("github.sha")}`,
      `REPO: ${expr("github.repository")}`,
      `GH_TOKEN: ${expr("github.token")}`,
    ],
  );
  const order = [step?.[0], "- name: Check npm", "- run: npm ci", "- run: npm publish"].map(
    (part) => text.indexOf(part as string),
  );
  assert.ok(order.every((at) => at >= 0));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
});

test("the job stops on an npm older than trusted publishing needs", () => {
  const block = /- name: Check npm\n {8}run: \|\n((?: {10}.*\n)+)/.exec(
    workflowText("release.yml"),
  )?.[1];
  assert.ok(block, "the step's script");
  const bin = tempDirSync("pardner-test-release-npm-");
  for (const [version, passes] of [
    ["10.9.2", false],
    ["11.5.0", false],
    ["11.5.1", true],
    ["11.10.0", true],
    ["12.0.0", true],
  ] as const) {
    standIn(bin, "npm", `echo ${version}`);
    // As the runner runs a step with no `shell`: `bash -e`.
    const done: SpawnSyncReturns<string> = spawnSync("/bin/bash", ["-e", "-c", block], {
      env: { PATH: `${bin}:/usr/bin:/bin` },
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(done.status === 0, passes, `${version}: ${done.stdout}${done.stderr}`);
    if (!passes) assert.match(done.stdout, /older than 11\.5\.1/);
  }
});
