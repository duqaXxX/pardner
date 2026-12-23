/**
 * The CI step that fails when the Release build of the iPhone app holds the software key store
 * (iPhone app design, section 8): on app folders of a few bytes, shaped as `xcodebuild` leaves them.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDirSync } from "../support/temp.ts";

// The script runs under `sh` and reads POSIX paths.
const test = process.platform === "win32" ? nodeTest.skip : nodeTest;

const SCRIPT = fileURLToPath(
  new URL("../../.github/scripts/check-ios-release.sh", import.meta.url),
);

/** An app folder with one binary that holds `text` among bytes that are no text. */
function app(text: string, file = "Pardner"): string {
  const dir = join(tempDirSync("pardner-test-ios-release-"), "Pardner App.app");
  mkdirSync(dir);
  writeFileSync(
    join(dir, file),
    Buffer.concat([Buffer.from([0, 0xff, 0]), Buffer.from(text), Buffer.from([0])]),
  );
  return dir;
}

const check = (...apps: string[]) =>
  spawnSync("sh", [SCRIPT, ...apps], { encoding: "utf8", timeout: 30_000 });

const MARK = "pardner-software-key";
const NAME = "_$s7Pardner15SoftwareEnclaveVMn";
/** A Debug build holds both, its code in a library beside the executable. */
const debug = () => app(`${NAME}\0${MARK}`, "Pardner.debug.dylib");

test("a Release build with neither the software key store's name nor its mark passes", () => {
  const done = check(app("_$s7Pardner15KeystoreEnclaveVMn"), debug());
  assert.equal(done.status, 0, done.stderr);
});

test("a Release build that holds the name or the mark is refused", () => {
  for (const held of [NAME, MARK]) {
    const done = check(app(held), debug());
    assert.equal(done.status, 1, held);
    assert.match(done.stderr, /holds the software key store/);
  }
});

test("a Debug build that lacks one of the two fails the check, which would else see nothing", () => {
  for (const held of [NAME, MARK]) {
    const done = check(app("x"), app(held));
    assert.equal(done.status, 1, held);
    assert.match(done.stderr, /the Debug build does not hold/);
  }
});

test("a folder that is missing or empty, or a missing argument, is not a pass", () => {
  const empty = tempDirSync("pardner-test-ios-release-");
  for (const apps of [
    [],
    [debug()],
    [join(empty, "none.app"), debug()],
    [empty, debug()],
    [app("x"), empty],
  ]) {
    assert.equal(check(...apps).status, 2, apps.join(" "));
  }
});
