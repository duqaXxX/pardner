import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readableBuild } from "../src/protocol/profile-rules.ts";
import {
  installedBuild,
  installedVersion,
  packageBuild,
  packageVersion,
  SETUP_SECTIONS,
  setupGuide,
} from "../src/version.ts";

const ROOT = join(import.meta.dirname, "..");

test("the version is the one package.json holds", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    version: string;
  };
  assert.equal(installedVersion(), manifest.version);
});

test("a package's version is the version of its package.json, null when it cannot be read", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "pardner-test-version-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  const manifest = join(copy, "package.json");
  assert.equal(packageVersion(manifest), null);
  writeFileSync(manifest, "not json");
  assert.equal(packageVersion(manifest), null);
  writeFileSync(manifest, JSON.stringify({ name: "pardner" }));
  assert.equal(packageVersion(manifest), null);
  writeFileSync(manifest, JSON.stringify({ version: "0.2.0" }));
  assert.equal(packageVersion(manifest), "0.2.0");
});

test("a package's build is the commit of its build.json, null unless that is 7 to 40 lowercase hex digits", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "pardner-test-build-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  const mark = join(copy, "build.json");
  assert.equal(packageBuild(mark), null, "no file: a release, or a run from a checkout");
  writeFileSync(mark, "not json");
  assert.equal(packageBuild(mark), null);
  for (const commit of [
    undefined,
    null,
    1234567,
    "",
    "abcdef",
    "ABCDEF0",
    "g".repeat(7),
    "a".repeat(41),
  ]) {
    writeFileSync(mark, JSON.stringify({ commit }));
    assert.equal(packageBuild(mark), null, String(commit));
  }
  writeFileSync(mark, JSON.stringify([]));
  assert.equal(packageBuild(mark), null);
  writeFileSync(mark, JSON.stringify({ commit: "abcdef0" }));
  assert.equal(packageBuild(mark), "abcdef0");
  writeFileSync(mark, JSON.stringify({ commit: "a".repeat(40) }));
  assert.equal(packageBuild(mark), "a".repeat(40));
});

// The core reaches `src/version.ts` and never imports the protocol, so the build's test is written there too.
test("the build a package reads of itself is the one the protocol takes", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "pardner-test-build-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  const mark = join(copy, "build.json");
  for (const commit of [
    "",
    "abcdef",
    "abcdef0",
    "ABCDEF0",
    "g".repeat(7),
    "a".repeat(40),
    "a".repeat(41),
    "abcdef0\n",
    " abcdef0",
  ]) {
    writeFileSync(mark, JSON.stringify({ commit }));
    assert.equal(packageBuild(mark), readableBuild(commit) ? commit : null, JSON.stringify(commit));
  }
});

test("a run from the checkout has no build: src/ holds no build.json", () => {
  assert.equal(installedBuild(), null);
});

test("the guide's address names the setup page at the version's tag", () => {
  assert.equal(
    setupGuide(SETUP_SECTIONS.configuration),
    `https://github.com/duqaXxX/pardner/blob/v${installedVersion()}/docs/setup.md#part-2-configuration`,
  );
});

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces as hyphens. */
function anchor(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s/g, "-");
}

test("every section a text sends the owner to is a heading of docs/setup.md", () => {
  const headings = readFileSync(join(ROOT, "docs", "setup.md"), "utf8")
    .split("\n")
    .filter((line) => /^#{1,6} /.test(line))
    .map((line) => anchor(line.replace(/^#+ /, "")));
  for (const section of Object.values(SETUP_SECTIONS)) {
    assert.ok(headings.includes(section), `docs/setup.md has no heading for #${section}`);
  }
});
