/** `failures.ts`: what `xcodebuild test` is given to leave its result bundle among the evidence. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { resultBundle, setFailuresFolder } from "./failures.ts";
import { tempDirSync } from "./temp.ts";

test("each result bundle has a path that does not exist yet, in a fresh folder of the evidence; none without one", (t) => {
  const set = setFailuresFolder(t, undefined);
  assert.deepEqual(resultBundle("iOS-26.1"), []);
  const folder = join(tempDirSync("pardner-test-bundles-"), "a folder. é");
  set(folder);
  const paths = [resultBundle("iOS-26.1"), resultBundle("iOS-26.1")].map(([flag, path = ""]) => {
    assert.equal(flag, "-resultBundlePath");
    // `xcodebuild` refuses a path that exists.
    assert.equal(existsSync(path), false);
    assert.equal(dirname(dirname(path)), folder);
    assert.match(path, /\/iOS-26\.1\.xcresult$/);
    assert.ok(existsSync(dirname(path)));
    return path;
  });
  assert.equal(new Set(paths).size, 2);
});
