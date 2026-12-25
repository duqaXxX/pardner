/**
 * The evidence of a failed test (CI design, section 4): the folder `PARDNER_TEST_FAILURES` names, for a failed CI job to upload. The
 * variable is the tests' alone; unset, as on a Mac, nothing is captured.
 */
import { appendFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";

export const failuresFolder = (): string | undefined =>
  process.env.PARDNER_TEST_FAILURES || undefined;

/** Sets the variable to `folder`, or unsets it, until the test `t` ends; what it returns sets it again within the test. */
export function setFailuresFolder(
  t: TestContext,
  folder: string | undefined,
): (value: string | undefined) => void {
  const set = (value: string | undefined) => {
    if (value === undefined) delete process.env.PARDNER_TEST_FAILURES;
    else process.env.PARDNER_TEST_FAILURES = value;
  };
  const was = process.env.PARDNER_TEST_FAILURES;
  t.after(() => set(was));
  set(folder);
  return set;
}

/** `text` with no line break, for the places that hold one line. */
export const oneLine = (text: string): string => text.replace(/[\r\n]+/g, " ");

/** One line of the folder's `log.txt`, the test's full title first. It never fails: the test's own error stays the one reported. */
export function note(title: string, text: string): void {
  const folder = failuresFolder();
  if (folder === undefined) return;
  try {
    mkdirSync(folder, { recursive: true });
    appendFileSync(join(folder, "log.txt"), `${oneLine(title)} | ${oneLine(text)}\n`);
  } catch (error) {
    console.error(`not noted: ${title}: ${text}: ${error}`);
  }
}

/** What `xcodebuild test` takes to leave its result bundle (screenshots and log) in a fresh folder of the evidence; nothing without one. */
export function resultBundle(name: string): string[] {
  const folder = failuresFolder();
  if (folder === undefined) return [];
  mkdirSync(folder, { recursive: true });
  // `xcodebuild` refuses a path that exists.
  const fresh = mkdtempSync(join(folder, "pardner-test-xcresult-"));
  return ["-resultBundlePath", resolve(fresh, `${name}.xcresult`)];
}
