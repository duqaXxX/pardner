/**
 * `desktop/build/build-release-zip.ts` (app release in CI design, sections 3 and 7) against a runner of the test's own: no `git`,
 * `codesign` or `ditto` runs, and the pack is a fake that makes the folder the real one makes. Each refusal is a test, and each checks
 * that nothing ran after it.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import {
  buildReleaseZip,
  summaryLine,
  type ZipDeps,
} from "../../../desktop/build/build-release-zip.ts";
import type { Run } from "../../../desktop/build/release-tools.ts";
import { MAX_SIZE } from "../../../desktop/main/app-manifest.ts";
import { tempDirSync } from "../../support/temp.ts";

const NODE = "/fake/node";

interface World {
  version: string;
  platform: string;
  arch: string;
  /** What `git status --porcelain` prints. */
  dirty: string;
  zipBytes: number;
  /** Commands (by their start) that end with code 1. */
  failing: string[];
}

const world = (over: Partial<World> = {}): World => ({
  version: "0.19.0",
  platform: "darwin",
  arch: "arm64",
  dirty: "",
  zipBytes: 4096,
  failing: [],
  ...over,
});

/** Runs `buildReleaseZip` on `w`; returns what was called, what it gave or threw, and the folders it used. */
async function build(w: World, tag = `v${w.version}`) {
  const root = tempDirSync("pardner-test-zip-root-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ version: w.version }));
  const out = join(tempDirSync("pardner-test-zip-out-"), "release");
  const calls: string[] = [];
  const run: Run = (file, args, cwd) => {
    const line = [file, ...args].join(" ");
    calls.push(`${line} @ ${cwd}`);
    const reply = (stdout = "", code = 0) => ({
      code,
      stdout,
      stderr: code === 0 ? "" : "fake failure",
    });
    if (w.failing.some((start) => line.startsWith(start))) return reply("", 1);
    if (line.startsWith("git status")) return reply(w.dirty);
    if (file === NODE) {
      mkdirSync(join(args[2] as string, "Pardner.app"), { recursive: true });
      return reply();
    }
    if (line.startsWith("/usr/bin/ditto")) {
      const zip = args.at(-1) as string;
      writeFileSync(zip, "");
      truncateSync(zip, w.zipBytes);
      return reply();
    }
    return reply();
  };
  const deps: ZipDeps = { run, root, execPath: NODE, platform: w.platform, arch: w.arch };
  let failure: Error | undefined;
  let result: Awaited<ReturnType<typeof buildReleaseZip>> | undefined;
  try {
    result = await buildReleaseZip(tag, out, deps);
  } catch (error) {
    failure = error as Error;
  }
  return { calls, failure, result, root, out };
}

test("a clean tag on an arm64 Mac is packed, verified and zipped with the exact calls", async () => {
  const { calls, failure, result, root, out } = await build(world());
  assert.equal(failure, undefined);
  const app = join(out, "Pardner.app");
  const zip = join(out, "Pardner-0.19.0-arm64.zip");
  assert.deepEqual(calls, [
    `git status --porcelain @ ${root}`,
    `${NODE} ${join(root, "desktop", "build", "pack.ts")} release ${out} @ ${root}`,
    `/usr/bin/codesign --verify --strict ${app} @ ${root}`,
    `/usr/bin/ditto -c -k --keepParent ${app} ${zip} @ ${root}`,
  ]);
  const bytes = readFileSync(zip);
  assert.deepEqual(result, {
    zip,
    size: 4096,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
});

test("the output folder is made absolute before the pack and the zip use it", async () => {
  const root = tempDirSync("pardner-test-zip-root-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ version: "0.19.0" }));
  // Below the temp folder, so that the fake pack leaves nothing in the working directory.
  const absoluteOut = join(tempDirSync("pardner-test-zip-rel-"), "release");
  const relativeOut = relative(process.cwd(), absoluteOut);
  const packed: string[] = [];
  const run: Run = (file, args) => {
    if (file === NODE) {
      packed.push(args[2] as string);
      mkdirSync(join(args[2] as string, "Pardner.app"), { recursive: true });
    }
    if (file === "/usr/bin/ditto") writeFileSync(args.at(-1) as string, "x");
    return { code: 0, stdout: "", stderr: "" };
  };
  const result = await buildReleaseZip("v0.19.0", relativeOut, {
    run,
    root,
    execPath: NODE,
    platform: "darwin",
    arch: "arm64",
  });
  assert.equal(packed[0], absoluteOut);
  assert.equal(result.zip, join(absoluteOut, "Pardner-0.19.0-arm64.zip"));
});

const refusals: [string, Partial<World>, string, RegExp][] = [
  ["a platform other than darwin", { platform: "linux" }, "v0.19.0", /arm64 Mac/],
  ["an arch other than arm64", { arch: "x64" }, "v0.19.0", /arm64 Mac/],
  ["a tag without the v", {}, "0.19.0", /not a tag of the form/],
  ["a tag with a prerelease", {}, "v0.19.0-rc.1", /not a tag of the form/],
  ["a tag with a leading zero", {}, "v01.2.3", /not a tag of the form/],
  ["a tag with a missing part", {}, "v0.19", /not a tag of the form/],
  ["an empty tag", {}, "", /not a tag of the form/],
  ["a tag that does not name package.json's version", {}, "v0.19.1", /does not name package\.json/],
  ["a dirty tree", { dirty: " M src/a.ts\n" }, "v0.19.0", /not clean/],
  ["an untracked file", { dirty: "?? stray\n" }, "v0.19.0", /not clean/],
];

for (const [name, over, tag, message] of refusals) {
  test(`refuses ${name} and runs nothing after`, async () => {
    const { calls, failure } = await build(world(over), tag);
    assert.match(failure?.message ?? "", message);
    // The tree check is the one call a refusal may follow; the pack, the signature check and the zip never start.
    assert.deepEqual(
      calls.filter((call) => !call.startsWith("git status")),
      [],
    );
  });
}

test("a platform or arch refusal makes no call at all, not even git", async () => {
  assert.deepEqual((await build(world({ platform: "linux" }))).calls, []);
  assert.deepEqual((await build(world({ arch: "x64" }))).calls, []);
});

test("a version of 64 characters is built, and a longer one is refused before any call", async () => {
  const longest = `${"1".repeat(60)}.0.0`;
  assert.equal((await build(world({ version: longest }))).failure, undefined);
  const { calls, failure } = await build(world({ version: `1${longest}` }));
  assert.match(failure?.message ?? "", /not a tag of the form/);
  assert.deepEqual(calls, []);
});

test("a tag that is refused for its form or its version makes no call", async () => {
  assert.deepEqual((await build(world(), "vx")).calls, []);
  assert.deepEqual((await build(world(), "v0.19.1")).calls, []);
});

test("each failing call stops the build with its own message and nothing after it", async () => {
  const order = ["git status", NODE, "/usr/bin/codesign", "/usr/bin/ditto"];
  for (const [at, start] of order.entries()) {
    const { calls, failure } = await build(world({ failing: [start] }));
    assert.match(failure?.message ?? "", /failed: fake failure/, start);
    assert.equal(calls.length, at + 1, `${start}: ${calls.join(" | ")}`);
  }
});

test("a zip of 0 bytes or above the app's limit is refused", async () => {
  assert.match((await build(world({ zipBytes: 0 }))).failure?.message ?? "", /accepts 1 byte/);
  const over = await build(world({ zipBytes: MAX_SIZE + 1 }));
  assert.match(over.failure?.message ?? "", /accepts 1 byte/);
  assert.equal((await build(world({ zipBytes: 1 }))).failure, undefined);
});

test("the summary is one line with the zip's name, size and SHA-256", () => {
  const line = summaryLine({
    zip: "/o/Pardner-0.19.0-arm64.zip",
    size: 123,
    sha256: "ab".repeat(32),
  });
  assert.equal(line, `Pardner-0.19.0-arm64.zip size=123 sha256=${"ab".repeat(32)}`);
  assert.equal(line.includes("\n"), false);
});

test("a root without package.json is refused", async () => {
  const root = tempDirSync("pardner-test-zip-empty-");
  const calls: string[] = [];
  await assert.rejects(
    buildReleaseZip("v0.19.0", join(root, "out"), {
      run: (file) => {
        calls.push(file);
        return { code: 0, stdout: "", stderr: "" };
      },
      root,
      execPath: NODE,
      platform: "darwin",
      arch: "arm64",
    }),
    /package\.json/,
  );
  assert.deepEqual(calls, []);
});
