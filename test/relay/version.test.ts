/**
 * The version the relay reads at its start (relay version design 4, A3): the `version` of the package's own
 * `package.json`, two levels above `src/relay/` and above `dist/relay/`, kept only when `readableVersion` reads it.
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { relayVersion } from "../../src/relay/version.ts";

const ROOT = join(import.meta.dirname, "..", "..");

test("the relay's version from the sources is the version package.json holds", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    version: string;
  };
  assert.equal(relayVersion(), manifest.version);
});

test("a manifest with no readable version gives null and never throws: missing, not JSON, none, not a string, outside the grammar", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "pardner-test-relay-version-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  const manifest = join(copy, "package.json");
  assert.equal(relayVersion(manifest), null, "no file");
  for (const text of [
    "not json",
    "null",
    "[]",
    "{}",
    JSON.stringify({ version: 1 }),
    JSON.stringify({ version: "" }),
    JSON.stringify({ version: "1.2" }),
    JSON.stringify({ version: "1.2.3+build" }),
    JSON.stringify({ version: `1.0.0-${"a".repeat(59)}` }),
  ]) {
    writeFileSync(manifest, text);
    assert.equal(relayVersion(manifest), null, text);
  }
  writeFileSync(manifest, JSON.stringify({ version: "1.0.0-rc.1" }));
  assert.equal(relayVersion(manifest), "1.0.0-rc.1");
});

test("a packed copy reads its own version: the module under dist/relay finds the package.json two levels up", async (t) => {
  const pack = mkdtempSync(join(tmpdir(), "pardner-test-relay-packed-"));
  t.after(() => rmSync(pack, { recursive: true, force: true }));
  writeFileSync(join(pack, "package.json"), JSON.stringify({ version: "9.8.7" }));
  // The relay's version module and the protocol it imports, laid out as `tsc -p tsconfig.build.json` puts them.
  mkdirSync(join(pack, "dist", "relay"), { recursive: true });
  cpSync(join(ROOT, "src", "protocol"), join(pack, "dist", "protocol"), { recursive: true });
  cpSync(join(ROOT, "src", "relay", "version.ts"), join(pack, "dist", "relay", "version.ts"));
  const packed = (await import(
    pathToFileURL(join(pack, "dist", "relay", "version.ts")).href
  )) as typeof import("../../src/relay/version.ts");
  assert.equal(packed.relayVersion(), "9.8.7");
  const build = JSON.parse(readFileSync(join(ROOT, "tsconfig.build.json"), "utf8")) as {
    compilerOptions: { rootDir: string; outDir: string };
  };
  assert.deepEqual(
    [build.compilerOptions.rootDir, build.compilerOptions.outDir],
    ["src", "dist"],
    "the build keeps the layout this test copies",
  );
});
