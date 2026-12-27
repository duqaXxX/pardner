/**
 * `release-ios.yml` must stay a workflow that holds no Apple key and signs and publishes nothing (iPhone release design, point 1):
 * the twin of `release-app-workflow.test.ts`, plus what the script on the key holder's Mac reads from its run.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { iosArchiveZip, iosArtifact } from "../../../desktop/build/release-ios.ts";
import { codeOf, pinReleaseWorkflow, workflowText } from "../../support/release-workflow-checks.ts";

// `macos-26`, as the job of `ci.yml` that builds and tests the app: the toolchain that ships is the one tested.
pinReleaseWorkflow("release-ios.yml", "macos-26");

const expr = (inner: string) => `$\{{ ${inner} }}`;

/** What in `text` would give the Mac another artifact than the one it looks for; an empty list is fine. */
function buildProblems(text: string): string[] {
  const code = codeOf(text).join("\n");
  const problems: string[] = [];
  const wanted: [string, string][] = [
    [
      "an unsigned archive of the Release build",
      "run: ios/build.sh archive -configuration Release",
    ],
    ["a device build", "-destination 'generic/platform=iOS'"],
    ["no signing", "CODE_SIGNING_ALLOWED=NO"],
    // A re-run delivers a new build of the same version.
    ["the run's attempt as the build number", 'CURRENT_PROJECT_VERSION="$RUN_ATTEMPT"'],
    ["the attempt handed in", `RUN_ATTEMPT: ${expr("github.run_attempt")}`],
    ["the zip that keeps the archive's folder", "ditto -c -k --keepParent"],
    ["the artifact's name", `name: ${iosArtifact(expr("github.ref_name"))}`],
    // Without it a re-run of the same run cannot upload under the name again.
    ["a re-run replaces the artifact", "overwrite: true"],
    ["the artifact kept seven days", "retention-days: 7"],
    ["a missing zip is a failure", "if-no-files-found: error"],
  ];
  for (const [what, line] of wanted) if (!code.includes(line)) problems.push(what);
  // The zip made, attested and uploaded is the one file the Mac asks for, by its name.
  const zip = `${expr("runner.temp")}/release/${iosArchiveZip("*")}`;
  if (!code.includes(`subject-path: ${zip}`)) problems.push("the attested file");
  // The upload's own key: `subject-path:` holds the same words.
  if (!code.split("\n").some((line) => line.trim() === `path: ${zip}`))
    problems.push("the uploaded file");
  if (!code.includes(`"$RUNNER_TEMP/release/${iosArchiveZip("$" + "{version}")}"`))
    problems.push("the zip's name");
  return problems;
}

test("release-ios.yml builds, attests and uploads what the release script asks for", () => {
  assert.deepEqual(buildProblems(workflowText("release-ios.yml")), []);
});

test("the check goes red on a release-ios.yml that signs, numbers or names the build otherwise", () => {
  const real = workflowText("release-ios.yml");
  for (const [from, to] of [
    ["build.sh archive", "build.sh"],
    ["-configuration Release", "-configuration Debug"],
    ["generic/platform=iOS'", "generic/platform=iOS Simulator'"],
    [" CODE_SIGNING_ALLOWED=NO", ""],
    ['CURRENT_PROJECT_VERSION="$RUN_ATTEMPT"', "CURRENT_PROJECT_VERSION=1"],
    ["github.run_attempt", "github.run_number"],
    ["--keepParent", ""],
    ["name: pardner-ios-", "name: pardner-app-"],
    ["overwrite: true", "overwrite: false"],
    ["retention-days: 7", "retention-days: 90"],
    ["if-no-files-found: error", "if-no-files-found: warn"],
    ["subject-path: ", "subject-path: other/"],
    ["          path: ", "          path: other/"],
    ['-ios.xcarchive.zip"', '.xcarchive.zip"'],
  ] as const) {
    const mutated = real.replace(from, to);
    assert.notEqual(mutated, real, `the mutation of ${from} changed nothing`);
    assert.notDeepEqual(buildProblems(mutated), [], from);
  }
});
