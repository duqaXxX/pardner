/**
 * What the relay reads at its start of the release it runs (relay version design 4, A3): the `version` of the package's own
 * `package.json`, two levels above `src/relay/` and above `dist/relay/`, kept only when `readableVersion` reads it, and the
 * oldest app and bot its `pardner` field declares (`requires.relay.app`, #705, and `requires.relay.bot`), as `readDeclaration` reads it.
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { relayRelease } from "../../src/relay/version.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const NOTHING = { version: null, minApp: null, minBot: null };

test("the relay's release from the sources is the version package.json holds, and the oldest app and bot it declares", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    version: string;
    pardner: { requires: { relay?: { app?: string; bot?: string } } };
  };
  assert.deepEqual(relayRelease(), {
    version: manifest.version,
    minApp: manifest.pardner.requires.relay?.app ?? null,
    minBot: manifest.pardner.requires.relay?.bot ?? null,
  });
});

test("the oldest app and bot are `requires.relay.app` and `.bot` of a declaration that reads, and none for one that declares no such thing or does not read", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "pardner-test-relay-min-app-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  const manifest = join(copy, "package.json");
  const read = (requires: unknown, version = "1.2.0") => {
    writeFileSync(manifest, JSON.stringify({ version, pardner: requires }));
    return relayRelease(manifest);
  };
  for (const [app, what] of [
    ["1.1.0", "an older version"],
    ["1.2.0", "the release's own"],
    ["1.2.0-rc.1", "a pre-release"],
  ])
    assert.deepEqual(
      read({ requires: { relay: { app } } }),
      { version: "1.2.0", minApp: app, minBot: null },
      what,
    );
  assert.deepEqual(read({ requires: { relay: { bot: "1.1.0" } } }), {
    version: "1.2.0",
    minApp: null,
    minBot: "1.1.0",
  });
  for (const [field, what] of [
    [undefined, "no field"],
    [{}, "no requires"],
    [{ requires: {} }, "no part"],
    [{ requires: { relay: {} } }, "no minimum for the app"],
    [{ requires: { relay: { bot: "1.2.1" } } }, "a bot's above the release's own version"],
    [{ requires: { bot: { app: "1.0.0" } } }, "what the bot asks, not the relay"],
    [{ requires: { relay: { app: "1.2.1" } } }, "above the release's own version"],
    [{ requires: { relay: { app: "^1.0.0" } } }, "a range"],
    [{ requires: { relay: { app: 1 } } }, "no text"],
    [{ requires: { relay: { app: "1.0.0" }, Relay: {} } }, "a part that is no name"],
  ] as const)
    assert.deepEqual(read(field), { version: "1.2.0", minApp: null, minBot: null }, what);
  assert.deepEqual(read({ requires: { relay: { app: "1.0.0" } } }, "1.2"), NOTHING, "no version");
});

test("a manifest with no readable version gives null and never throws: missing, not JSON, none, not a string, outside the grammar", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "pardner-test-relay-version-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  const manifest = join(copy, "package.json");
  assert.deepEqual(relayRelease(manifest), NOTHING, "no file");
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
    assert.deepEqual(relayRelease(manifest), NOTHING, text);
  }
  writeFileSync(manifest, JSON.stringify({ version: "1.0.0-rc.1" }));
  assert.equal(relayRelease(manifest).version, "1.0.0-rc.1");
});

test("a packed copy reads its own version: the module under dist/relay finds the package.json two levels up", async (t) => {
  const pack = mkdtempSync(join(tmpdir(), "pardner-test-relay-packed-"));
  t.after(() => rmSync(pack, { recursive: true, force: true }));
  writeFileSync(
    join(pack, "package.json"),
    JSON.stringify({ version: "9.8.7", pardner: { requires: { relay: { app: "9.0.0" } } } }),
  );
  // The relay's version module and what it imports, laid out as `tsc -p tsconfig.build.json` puts them.
  mkdirSync(join(pack, "dist", "relay"), { recursive: true });
  cpSync(join(ROOT, "src", "protocol"), join(pack, "dist", "protocol"), { recursive: true });
  for (const file of ["requires.ts", "semver.ts", "values.ts", "relay/version.ts"])
    cpSync(join(ROOT, "src", file), join(pack, "dist", file));
  const packed = (await import(
    pathToFileURL(join(pack, "dist", "relay", "version.ts")).href
  )) as typeof import("../../src/relay/version.ts");
  assert.deepEqual(packed.relayRelease(), { version: "9.8.7", minApp: "9.0.0", minBot: null });
  const build = JSON.parse(readFileSync(join(ROOT, "tsconfig.build.json"), "utf8")) as {
    compilerOptions: { rootDir: string; outDir: string };
  };
  assert.deepEqual(
    [build.compilerOptions.rootDir, build.compilerOptions.outDir],
    ["src", "dist"],
    "the build keeps the layout this test copies",
  );
});
