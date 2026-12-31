/**
 * What the iPhone app bundles of the shared code, as `ios/build.sh` builds it (design M9): the built
 * `window.host` script runs in a page with the shell's handler alone, and the page's files load from
 * the app's scheme by relative addresses under its content policy.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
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
import { SecureEnclaveKeyStore } from "../../app/link/key-store.ts";
import { ENTRY_FILE, NOTE_KEYS_FILE, PUSH_KEY } from "../../app/link/path.ts";
import { contentPolicy } from "../../app/main/content-policy.ts";
import {
  IOS_APP_GROUP,
  IOS_IDENTIFIER,
  IOS_SIGNED,
  iosEntitlements,
} from "../../desktop/build/release-ios.ts";
import { buildContexts } from "../../ios/build-contexts.ts";
import { buildResources } from "../../ios/build-resources.ts";
import { FALLBACK_ALERT } from "../../src/relay/apns.ts";
import { testHost } from "../support/link-host.ts";
import { bareContext } from "../support/phone-contexts.ts";
import { standIn } from "../support/stand-ins.ts";
import { tempDirSync } from "../support/temp.ts";

test("the build writes the three scripts, the page's script, the pages and their policy", async () => {
  const out = tempDirSync("pardner-test-phone-build-");
  await buildResources(out);
  const read = (path: string) => readFileSync(join(out, path), "utf8");

  // The extension's is in a folder of its own, which its target copies alone.
  for (const script of ["main.js", "link.js", join("push", "push.js")])
    assert.ok(read(script).length > 1000, script);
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

test("the extension's script loads with no global of Node's or of a browser's", async () => {
  const out = tempDirSync("pardner-test-phone-push-");
  await buildContexts(out);
  const { run } = bareContext();
  run(readFileSync(join(out, "push", "push.js"), "utf8"));
  assert.deepEqual(JSON.parse(run("JSON.stringify(Object.keys(PardnerPush).sort())") as string), [
    "device",
    "notification",
  ]);
});

test("the extension repeats the relay's fallback alert and the names of its three files as TypeScript writes them", () => {
  const swift = readFileSync(
    join(import.meta.dirname, "..", "..", "ios", "Notifications", "NotificationService.swift"),
    "utf8",
  );
  assert.ok(swift.includes(`content.title = "${FALLBACK_ALERT.title}"\n`));
  assert.ok(swift.includes(`content.body = "${FALLBACK_ALERT.body}"\n`));
  // The key's file as the link's key store names it.
  const folder = join(tempDirSync("pardner-test-phone-key-"), "device");
  const keys = new SecureEnclaveKeyStore(testHost(), folder);
  assert.ok(keys.make(PUSH_KEY, "p256-receive").ok);
  keys.close();
  const files = readdirSync(folder);
  assert.equal(files.length, 1);
  for (const name of [...files, NOTE_KEYS_FILE, ENTRY_FILE])
    assert.ok(swift.includes(`appendingPathComponent("${name}")`), name);
});

test("git keeps the folder of the extension's script, which a build of the project alone copies", () => {
  const root = join(import.meta.dirname, "..", "..");
  const ignored = (path: string) => {
    try {
      execFileSync("git", ["check-ignore", "-q", path], { cwd: root, timeout: 30_000 });
      return true;
    } catch {
      return false;
    }
  };
  assert.equal(ignored("ios/built/push/.gitignore"), false);
  assert.equal(ignored("ios/built/push/push.js"), true);
  assert.equal(ignored("ios/built/push.js"), true);
  assert.ok(existsSync(join(root, "ios", "built", "push", ".gitignore")));
});

test("the app and its extension take their identifier and their group each from one build setting, with the entitlements of each", () => {
  const read = (path: string) =>
    readFileSync(join(import.meta.dirname, "..", "..", "ios", path), "utf8").replace(/\t/g, "");
  const project = read("Pardner.xcodeproj/project.pbxproj");
  const settings = (name: string) =>
    [...project.matchAll(new RegExp(`^${name} = (.*);$`, "gm"))].map((match) => match[1]);
  // Debug, then Release. A value passed to `xcodebuild` reaches every target, so no identifier of the
  // app's or the extension's is written on its own: the extension's is derived.
  // Release's values are the ones the release script signs and checks.
  assert.deepEqual(settings("PARDNER_APP_ID"), [
    "io.github.duqaxxx.pardner.ios.dev",
    IOS_IDENTIFIER,
  ]);
  assert.deepEqual(
    settings("PRODUCT_BUNDLE_IDENTIFIER").filter((id) => !id?.endsWith("tests")),
    ['"$(PARDNER_APP_ID)"', '"$(PARDNER_APP_ID)"'].concat(
      Array(2).fill('"$(PARDNER_APP_ID).notifications"'),
    ),
  );
  assert.deepEqual(settings("PARDNER_APP_GROUP"), Array(2).fill(IOS_APP_GROUP));
  assert.deepEqual(settings("APS_ENVIRONMENT"), ["development", "production"]);
  // Without it an archive holds the extension on its own too, and cannot be exported.
  assert.deepEqual(settings("SKIP_INSTALL"), ["YES", "YES"]);

  const group =
    "<key>com.apple.security.application-groups</key>\n<array>\n<string>$(PARDNER_APP_GROUP)</string>\n</array>";
  const entitled = (path: string) => [...read(path).matchAll(/<key>(.*)<\/key>/g)].map((m) => m[1]);
  // What the release script signs with and what it then expects of the IPA name the same entitlements.
  for (const { entitlements, claims } of IOS_SIGNED) {
    const path = entitlements.replace("ios/", "");
    assert.deepEqual(entitled(path), Object.keys(claims), entitlements);
    const filled = iosEntitlements(read(path));
    for (const value of Object.values(claims).flat() as (string | boolean)[]) {
      const written = typeof value === "boolean" ? `<${value}/>` : `<string>${value}</string>`;
      assert.ok(filled.includes(written), `${entitlements}: ${value}`);
    }
    assert.ok(!filled.includes("$("), entitlements);
  }
  assert.ok(read("Pardner.entitlements").includes("<string>$(APS_ENVIRONMENT)</string>"));
  for (const path of ["Pardner.entitlements", "Notifications/PardnerNotifications.entitlements"])
    assert.ok(read(path).includes(group), path);
  for (const path of ["Info.plist", "Notifications/Info.plist"])
    assert.ok(
      read(path).includes("<key>PardnerAppGroup</key>\n<string>$(PARDNER_APP_GROUP)</string>"),
      path,
    );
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
  // The build tool writes each source's path relative to its folder: from another one, the builder's home.
  standIn(bin, "node", 'if [ "$1" = -p ]; then echo 9.9.9; else echo "node in $(pwd -P)"; fi');
  standIn(bin, "xcodebuild", 'pwd -P; printf "%s\\n" "$@"');
  const decoy = tempDirSync("pardner-test-build-sh-decoy-");
  mkdirSync(join(decoy, "ios"));
  const run = (from: string, script: string, given = ["-derivedDataPath", "dd"]) =>
    execFileSync("/bin/sh", [script, ...given], {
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
    assert.equal(args[0], "build");
  }
  // `archive` as the first argument is the action xcodebuild gets, in place of `build`.
  const [, , ...args] = run(root, join("ios", "build.sh"), ["archive", "-archivePath", "a b"]);
  assert.equal(args[0], "archive");
  assert.ok(!args.includes("build"));
  assert.deepEqual(args.slice(-3), ["MARKETING_VERSION=9.9.9", "-archivePath", "a b"]);
});

test("the app answers the export-compliance question and declares the file timestamps it reads", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", "..", path), "utf8");
  assert.match(read("ios/Info.plist"), /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  const privacy = read("ios/App/PrivacyInfo.xcprivacy").replace(/\s+/g, "");
  assert.ok(
    privacy.includes(
      "<key>NSPrivacyAccessedAPITypes</key><array><dict>" +
        "<key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryFileTimestamp</string>" +
        "<key>NSPrivacyAccessedAPITypeReasons</key><array><string>C617.1</string></array>" +
        "</dict></array>",
    ),
  );
  // Why the category is declared: the shell reads files' metadata.
  assert.match(read("ios/Shell/Disk.swift"), /\bstat\(/);
});
