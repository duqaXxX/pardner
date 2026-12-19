/** The development binary's lookup: a missing one is one line that names the command to run. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { electronBinary } from "../../desktop/build/electron-binary.ts";
import { tempDirSync } from "../support/temp.ts";

const LINE = "the Electron binary is not installed: run `npm run electron:fetch`";

test("a package with no path.txt, as `npm install` leaves it without the fetch, is one clear line", () => {
  const folder = tempDirSync("pardner-test-electron-");
  assert.throws(() => electronBinary(folder), { message: LINE });
});

test("a path.txt whose binary is not on disk is the same line", () => {
  const folder = tempDirSync("pardner-test-electron-");
  writeFileSync(join(folder, "path.txt"), "Electron.app/Contents/MacOS/Electron");
  assert.throws(() => electronBinary(folder), { message: LINE });
});

test("the binary that path.txt names, under dist/, is returned", () => {
  const folder = tempDirSync("pardner-test-electron-");
  mkdirSync(join(folder, "dist", "Electron.app", "Contents", "MacOS"), { recursive: true });
  const binary = join(folder, "dist", "Electron.app", "Contents", "MacOS", "Electron");
  writeFileSync(binary, "");
  writeFileSync(join(folder, "path.txt"), "Electron.app/Contents/MacOS/Electron");
  assert.equal(electronBinary(folder), binary);
});

test("the message is one line", () => {
  assert.ok(!LINE.includes("\n"));
  const folder = tempDirSync("pardner-test-electron-");
  assert.throws(
    () => electronBinary(folder),
    (error: Error) => !error.message.includes("\n"),
  );
});
