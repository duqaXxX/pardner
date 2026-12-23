/**
 * What the iPhone app bundles of the shared code, as `ios/build.sh` builds it (design M9): the built
 * `window.host` script runs in a page with the shell's handler alone, and the page's files load from
 * the app's scheme by relative addresses under its content policy.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { inflateSync } from "node:zlib";
import { EVENT_METHODS, REQUESTS, WINDOWS } from "../../app/host-interface.ts";
import { contentPolicy } from "../../app/main/content-policy.ts";
import { buildResources } from "../../ios/build-resources.ts";
import { tempDirSync } from "../support/temp.ts";

test("the build writes the two context scripts, the page's script, the pages and their policy", async () => {
  const out = tempDirSync("pardner-test-phone-build-");
  await buildResources(out);
  const read = (path: string) => readFileSync(join(out, path), "utf8");

  for (const script of ["main.js", "link.js"]) assert.ok(read(script).length > 1000, script);
  assert.equal(read("policy.txt"), contentPolicy("full"));

  // A second build replaces the pages: no file of the build before stays in the app.
  writeFileSync(join(out, "pages", "assets", "stale.js"), "");
  await buildResources(out);
  assert.equal(existsSync(join(out, "pages", "assets", "stale.js")), false);

  const index = read(join("pages", "index.html"));
  const addresses = [...index.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1] as string);
  assert.ok(addresses.length >= 2, index);
  for (const address of addresses) {
    assert.match(address, /^\.\/assets\//, "relative: the app's scheme serves the folder");
    assert.ok(existsSync(join(out, "pages", address)), address);
  }
  // Under `script-src 'self'` and `font-src 'self'` nothing is written into a page or an address.
  assert.doesNotMatch(index, /<script(?![^>]*\bsrc=)|<style|\sstyle=|data:/);
  for (const name of readdirSync(join(out, "pages", "assets")))
    if (name.endsWith(".css")) assert.doesNotMatch(read(join("pages", "assets", name)), /data:/);

  // The phone's page declares the static faces alone, and the licence of each family is in the app.
  const css = readdirSync(join(out, "pages", "assets"))
    .filter((name) => name.endsWith(".css"))
    .map((name) => read(join("pages", "assets", name)))
    .join("\n");
  const fontFiles = [...css.matchAll(/url\(\s*["']?\.\/([^"')]+\.(?:ttf|woff2))["']?\s*\)/g)].map(
    (match) => match[1] as string,
  );
  assert.equal(fontFiles.length, 13);
  for (const file of fontFiles) assert.match(file, /\.woff2$/);
  for (const file of fontFiles) assert.ok(existsSync(join(out, "pages", "assets", file)), file);
  assert.deepEqual(readdirSync(join(out, "licenses")).sort(), [
    "LICENSE-Inter.txt",
    "OFL-JetBrainsMono.txt",
    "OFL-SpaceGrotesk.txt",
  ]);

  // The script runs before the page's own, with nothing but the shell's handler to talk to.
  const posted: unknown[] = [];
  const loads: { listener: () => void; options: unknown }[] = [];
  const page = createContext({
    addEventListener: (type: string, listener: () => void, options: unknown) => {
      if (type === "load") loads.push({ listener, options });
    },
    webkit: {
      messageHandlers: {
        host: {
          postMessage: (message: unknown) => {
            posted.push(message);
            return Promise.resolve('"Pardner"');
          },
        },
      },
    },
  });
  runInContext("globalThis.window = globalThis", page);
  runInContext(read("bridge.js"), page);
  assert.deepEqual(
    Object.keys(runInContext("window.host", page)).sort(),
    [
      ...WINDOWS.phone.may.map((channel) => REQUESTS[channel].as),
      ...WINDOWS.phone.hears.map((event) => EVENT_METHODS[event]),
    ].sort(),
  );
  assert.equal(await runInContext("window.host.appInfo()", page), "Pardner");
  // The main context hears of a load from the document's own `load`, once.
  assert.deepEqual(JSON.parse(JSON.stringify(loads.map((one) => one.options))), [{ once: true }]);
  loads[0]?.listener();
  assert.deepEqual(JSON.parse(JSON.stringify(posted)), [
    { channel: "app:info", args: "[]" },
    { loaded: true },
  ]);
});

test("the app has its icons: 1024 px, the default one with no alpha, the dark one with it", () => {
  const ios = join(import.meta.dirname, "..", "..", "ios");
  const set = join(ios, "App", "Assets.xcassets", "AppIcon.appiconset");
  const { images } = JSON.parse(readFileSync(join(set, "Contents.json"), "utf8")) as {
    images: { filename: string; appearances?: { appearance: string; value: string }[] }[];
  };
  // The PNG's header: the width at byte 16, the height at 20, the colour type at 25 (2 is RGB alone, 6 has alpha).
  const header = (filename: string) => {
    const png = readFileSync(join(set, filename));
    return [png.readUInt32BE(16), png.readUInt32BE(20), png[25]];
  };
  assert.deepEqual(
    images.map((one) => [one.appearances?.map((a) => a.value) ?? [], header(one.filename)]),
    [
      [[], [1024, 1024, 2]],
      // iOS draws its own dark ground through the transparent one.
      [["dark"], [1024, 1024, 6]],
    ],
  );
  // The dark one's corner is clear. Of the first pixel of the first row, every PNG filter leaves the bytes as they are.
  const dark = readFileSync(join(set, images[1]?.filename as string));
  const data: Buffer[] = [];
  for (let at = 8; at < dark.length; at += dark.readUInt32BE(at) + 12)
    if (dark.toString("latin1", at + 4, at + 8) === "IDAT")
      data.push(dark.subarray(at + 8, at + 8 + dark.readUInt32BE(at)));
  // Byte 0 is the row's filter, 1 to 4 the pixel's red, green, blue and alpha.
  assert.equal(inflateSync(Buffer.concat(data))[4], 0);
  // Without the setting the build succeeds and the home screen shows a blank icon.
  const project = readFileSync(join(ios, "Pardner.xcodeproj", "project.pbxproj"), "utf8");
  assert.equal(project.split("ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;").length - 1, 2);
});

test("the ground of the launch and of the web view is the pages' `--color-bg`, light and dark", () => {
  const root = join(import.meta.dirname, "..", "..");
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const tokens = read("app/pages/shared/tokens.css");
  // The light theme's block comes first, then the dark one's.
  const [light, dark] = [...tokens.matchAll(/--color-bg: #([0-9A-F]{6});/g)].map((m) => m[1]);
  const { colors } = JSON.parse(read("ios/App/Assets.xcassets/Ground.colorset/Contents.json")) as {
    colors: { appearances?: { value: string }[]; color: { components: Record<string, string> } }[];
  };
  const hex = ({ components }: { components: Record<string, string> }) =>
    ["red", "green", "blue"].map((c) => components[c]?.slice(2)).join("");
  assert.deepEqual(
    colors.map((c) => [c.appearances?.[0]?.value, hex(c.color)]),
    [
      [undefined, light],
      ["dark", dark],
    ],
  );
  assert.match(read("ios/Info.plist"), /<key>UIColorName<\/key>\s*<string>Ground<\/string>/);
});

test("build.sh runs xcodebuild from the caller's folder, whatever CDPATH says", () => {
  const root = realpathSync(join(import.meta.dirname, "..", ".."));
  // `node` and `xcodebuild` are stand-ins: the first answers a version, the second says what it was given.
  const bin = tempDirSync("pardner-test-build-sh-bin-");
  const stand = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // The build tool writes each source's path relative to its folder: from another one, the builder's home.
  stand("node", 'if [ "$1" = -p ]; then echo 9.9.9; else echo "node in $(pwd -P)"; fi');
  stand("xcodebuild", 'pwd -P; printf "%s\\n" "$@"');
  const decoy = tempDirSync("pardner-test-build-sh-decoy-");
  mkdirSync(join(decoy, "ios"));
  const run = (from: string, script: string) =>
    execFileSync("/bin/sh", [script, "-derivedDataPath", "dd"], {
      cwd: from,
      env: { PATH: `${bin}:/usr/bin:/bin`, CDPATH: decoy },
      encoding: "utf8",
      timeout: 30_000,
    })
      .trimEnd()
      .split("\n");
  for (const [from, script] of [
    [root, join("ios", "build.sh")],
    [bin, join(root, "ios", "build.sh")],
  ] as const) {
    const [built, cwd, ...args] = run(from, script);
    assert.equal(built, `node in ${root}`, "the resources are built from the repository's root");
    assert.equal(cwd, realpathSync(from), "a relative path of the caller's stays theirs");
    const project = args[args.indexOf("-project") + 1] as string;
    assert.equal(resolve(cwd as string, project), join(root, "ios", "Pardner.xcodeproj"));
    assert.deepEqual(args.slice(-3), ["MARKETING_VERSION=9.9.9", "-derivedDataPath", "dd"]);
  }
});
