/** The arguments `npm run test:desktop` hands to `node --test`: CI's `--windows-only` leaves out the unit files only. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  desktopTestArgs,
  UNIT_FILES,
  WINDOW_FILES,
} from "../../desktop/build/test-desktop-args.ts";

test("with no argument both the unit files and the window files run", () => {
  assert.deepEqual(desktopTestArgs([]), [
    "--test",
    "--test-timeout=900000",
    UNIT_FILES,
    WINDOW_FILES,
  ]);
});

test("--windows-only leaves out the unit files, keeps the window files and is not passed on", () => {
  const args = desktopTestArgs(["--windows-only"]);
  assert.deepEqual(args, ["--test", "--test-timeout=900000", WINDOW_FILES]);
  assert.ok(!args.includes("--windows-only"));
});

test("another argument goes before the files, in either position of the flag", () => {
  for (const argv of [
    ["--test-name-pattern=x", "--windows-only"],
    ["--windows-only", "--test-name-pattern=x"],
  ]) {
    assert.deepEqual(desktopTestArgs(argv), [
      "--test",
      "--test-timeout=900000",
      "--test-name-pattern=x",
      WINDOW_FILES,
    ]);
  }
  assert.deepEqual(desktopTestArgs(["--test-name-pattern=x"]), [
    "--test",
    "--test-timeout=900000",
    "--test-name-pattern=x",
    UNIT_FILES,
    WINDOW_FILES,
  ]);
});

test("the two globs name what their words say", () => {
  assert.ok(UNIT_FILES.endsWith(".test.ts") && WINDOW_FILES.endsWith(".window.ts"));
});
