/**
 * A bot's profile (bot-profile design 3.1 and 3.3; security design 5.13; package design 6.8): the
 * vectors of profile.json, written apart from the package by a generator of their own, on Node.
 * The joined script runs the same file (joined.test.ts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

test("the vectors of profile.json pass, and a changed expectation is named", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "profile.json"), "utf8"),
  );
  const platform = createNodePlatform();
  assert.deepEqual(runVectors(platform, file), []);
  assert.ok(file.cases.length >= 120);
  for (const op of ["profile-read", "profile-encode", "profile-shown"])
    assert.ok(
      file.cases.some((c: { op: string }) => c.op === op),
      `a case of ${op}`,
    );
  const changed = structuredClone(file);
  const shown = changed.cases.findIndex((c: { op: string }) => c.op === "profile-shown");
  changed.cases[0].output = "{}";
  changed.cases[shown].output = "someone else";
  assert.deepEqual(runVectors(platform, changed), [
    changed.cases[0].name,
    changed.cases[shown].name,
  ]);
});

// Names, review V2: the person's name is checked as kind 15 is read, in characters, not as a pairing string's bytes.
test("checkPersonName: 64 code points, whatever their bytes; no @, no hidden character, no space at either end", async () => {
  const { checkPersonName } = await import("../../src/protocol/profile.ts");
  const platform = createNodePlatform();
  assert.ok(
    checkPersonName(platform, "中".repeat(30)),
    "30 CJK characters are 90 bytes and one name",
  );
  assert.ok(checkPersonName(platform, "a".repeat(64)));
  assert.ok(!checkPersonName(platform, "a".repeat(65)));
  for (const bad of ["", " Ada", "Ada ", "Ada@home", "Ada​", "\ud800"])
    assert.ok(!checkPersonName(platform, bad), JSON.stringify(bad));
});

// The writer filters what it sends with these, so that a bad value costs the bot a field and not its profile.
test("readableVersion and readableBuild take what the codec reads and nothing else", async () => {
  const { readableBuild, readableVersion, readProfile } = await import(
    "../../src/protocol/profile.ts"
  );
  for (const good of ["0.17.0", "10.20.30", "1.0.0-rc.1", `1.0.0-${"a".repeat(58)}`])
    assert.ok(readableVersion(good), good);
  for (const bad of ["", "1.0", "v1.0.0", "01.0.0", "1.0.0+5", `1.0.0-${"a".repeat(59)}`, 1, null])
    assert.ok(!readableVersion(bad), String(bad));
  for (const good of ["abcdef0", "0123456789abcdef0123456789abcdef01234567"])
    assert.ok(readableBuild(good), good);
  for (const bad of ["abcdef", `${"a".repeat(41)}`, "ABCDEF0", "abcdefg", "", 1234567, null])
    assert.ok(!readableBuild(bad), String(bad));
  // The reader and the writer's filter are one rule.
  for (const value of ["1.0", "1.0.0"])
    assert.equal(
      readProfile(JSON.stringify({ name: "mini", version: value })).ok,
      readableVersion(value),
    );
  for (const value of ["abcdef", "abcdef0"])
    assert.equal(
      readProfile(JSON.stringify({ name: "mini", build: value })).ok,
      readableBuild(value),
    );
});

// The protocol package imports nothing outside itself, so it holds its own copy of the version
// grammar of src/semver.ts: the two accept the same texts.
test("readableVersion and isVersion of src/semver.ts accept the same pre-releases", async () => {
  const { readableVersion } = await import("../../src/protocol/profile.ts");
  const { isVersion } = await import("../../src/semver.ts");
  const cases = [
    "1.0.0",
    "1.0.0-0",
    "1.0.0-00",
    "1.0.0-01",
    "1.0.0-1",
    "1.0.0-10",
    "1.0.0-0a",
    "1.0.0-a0",
    "1.0.0-rc.1",
    "1.0.0-rc.01",
    "1.0.0-rc.0",
    "1.0.0-0.3.7",
    "1.0.0-0.03.7",
    "1.0.0-x.7.z.92",
    "1.0.0--",
    "1.0.0--1",
    "1.0.0-01a",
    "1.0.0-rc..1",
    "1.0.0-",
    "1.0.0-rc.1.",
    "1.0.0-rc_1",
    "1.0.0+5",
    "1.0.0-rc.1+5",
    "01.0.0",
    "1.00.0",
    "1.0.00",
    "1.0",
    "1.0.0.0",
    "v1.0.0",
    "1.0.0 ",
    "1.0.٣",
  ];
  for (const text of cases) assert.equal(readableVersion(text), isVersion(text), text);
});
