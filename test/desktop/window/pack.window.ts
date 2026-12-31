/**
 * The packed app, for both sets of design D7 (`Pardner`, and `Pardner Dev` with `.dev` after its
 * identifier): it carries its name and identifier, the four fuses are off in the file on disk, the
 * ad hoc signature verifies, and the app starts, names its data folder by its identifier and ends
 * on SIGTERM. The home folder is a scratch one (`CFFIXED_USER_HOME`, measured 2026-12-07 to move
 * `appData` where `HOME` does not), so that no data folder of a real build is made.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { electronBinary } from "../../../desktop/build/electron-binary.ts";
import { frameworkBinary, readFuses } from "../../../desktop/build/fuses.ts";
import { pack, SETS, type SetName } from "../../../desktop/build/pack.ts";
import { createQrCode } from "../../../desktop/main/qr-code.ts";
import { tempDirSync } from "../../support/temp.ts";
import { quietData } from "./quiet.ts";
import { finish, launch } from "./run.ts";

const out = realpathSync(tempDirSync("pardner-test-pack-"));
after(() => rmSync(out, { recursive: true, force: true }));

const plist = (app: string, key: string) =>
  execFileSync(
    "/usr/bin/plutil",
    ["-extract", key, "raw", "-o", "-", join(app, "Contents", "Info.plist")],
    {
      encoding: "utf8",
    },
  ).trim();

/** The `.ts`, `.mts` and `.cts` files under `folder` (a declaration file is one too). */
function typeScriptFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[mc]?tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

const isLink = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

/**
 * Starts `executable` with a scratch home and Chromium's debugging port on a free one, waits for the
 * data folder's lock, reads the pages the port lists, and ends the app with SIGTERM.
 */
async function startAndEnd(
  executable: string,
  identifier: string,
  env: NodeJS.ProcessEnv = {},
  args: string[] = [],
) {
  const home = realpathSync(tempDirSync("pardner-test-home-"));
  mkdirSync(join(home, "Library"), { recursive: true });
  const folder = join(home, "Library", "Application Support", identifier);
  quietData(folder);
  const child = launch(executable, [...args, "--remote-debugging-port=0"], {
    CFFIXED_USER_HOME: home,
    ...env,
  });
  const done = finish(child, 180_000);
  const deadline = Date.now() + 120_000;
  const port = join(folder, "DevToolsActivePort");
  while (!(isLink(join(folder, "SingletonLock")) && existsSync(port)) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const started = isLink(join(folder, "SingletonLock"));
  let pages: { url: string; title: string; type: string }[] = [];
  // A page lists at once; its title is its address until the document has loaded.
  while (
    started &&
    pages.filter((page) => page.title === "Pardner").length < 2 &&
    Date.now() < deadline + 10_000
  ) {
    try {
      const number = readFileSync(port, "utf8").split("\n")[0];
      pages = (await (await fetch(`http://127.0.0.1:${number}/json/list`)).json()) as typeof pages;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill("SIGTERM");
  const exit = await done;
  return { started, exit, folder, pages };
}

for (const set of Object.keys(SETS) as SetName[]) {
  const { name, identifier } = SETS[set];

  test(`${name}: packed with its identifier, the fuses off, a signature that verifies`, () => {
    const app = pack(set, out);
    assert.equal(app, join(out, `${name}.app`));
    assert.equal(plist(app, "CFBundleIdentifier"), identifier);
    assert.equal(plist(app, "CFBundleName"), name);
    assert.equal(plist(app, "CFBundleExecutable"), name);
    // macOS marks every file the app creates as downloaded, a saved file among them.
    assert.equal(plist(app, "LSFileQuarantineEnabled"), "true");
    // The app's icon is the committed one, and Electron's is gone.
    assert.equal(plist(app, "CFBundleIconFile"), "icon.icns");
    // The floor of the key store's addon.
    assert.equal(plist(app, "LSMinimumSystemVersion"), "26.0");
    const resources = join(app, "Contents", "Resources");
    assert.ok(
      readFileSync(join(resources, "icon.icns")).equals(
        readFileSync(join(import.meta.dirname, "../../../desktop/build/icon.icns")),
      ),
    );
    assert.ok(!existsSync(join(resources, "electron.icns")));
    assert.ok(existsSync(join(app, "Contents", "MacOS", name)));
    assert.ok(!existsSync(join(app, "Contents", "MacOS", "Electron")));
    assert.ok(!existsSync(join(app, "Contents", "Resources", "default_app.asar")));
    const files = join(app, "Contents", "Resources", "app");
    const manifest = JSON.parse(readFileSync(join(files, "package.json"), "utf8"));
    assert.equal(manifest.identifier, identifier);
    assert.equal(manifest.productName, name);
    // The one `main/app.js` imports: the same manifest, not the development copy `tsc` leaves there.
    assert.deepEqual(
      JSON.parse(readFileSync(join(files, "desktop", "package.json"), "utf8")),
      manifest,
    );
    // The packed app holds JavaScript compiled by `tsc` (design 3.3), whose entry the manifest names.
    assert.equal(manifest.main, "desktop/main/index.js");
    for (const file of [
      "desktop/main/index.js",
      "desktop/main/app.js",
      // What the main process takes from `src/`, beside it.
      "src/protocol/name-rule.js",
      "src/text.js",
      "desktop/out/pages/index.html",
      "desktop/out/preload/index.cjs",
      // The shared code the main process takes from `app/`, beside it.
      "app/main/router.js",
      "app/host-interface.js",
      // The link as `tsc` lays it out, `app/` beside `src/`, with the key store's addon.
      "desktop/link/desktop/link-node/main.js",
      "desktop/link/desktop/out/native/keystore.node",
      // The QR code's addon, beside the main process, which alone loads it.
      "desktop/out/native/qrcode.node",
      "desktop/link/src/protocol/index.js",
      // The menu bar's panel and the item's committed images, where the compiled main looks for them.
      "desktop/out/pages/menu-panel/index.html",
      "desktop/build/menu-bar/idleTemplate.png",
      "desktop/build/menu-bar/waiting-dark@2x.png",
    ]) {
      assert.ok(existsSync(join(files, file)), file);
    }
    assert.deepEqual(typeScriptFiles(files), [], "no TypeScript file is in the app");
    assert.ok(!existsSync(join(files, "desktop/link/desktop/out/native/qrcode.node")));
    // Signed, and it draws from the pack.
    const qr = join(files, "desktop", "out", "native", "qrcode.node");
    execFileSync("/usr/bin/codesign", ["--verify", "--strict", qr]);
    assert.ok(createQrCode(qr)("x").length > 0);
    // The compiled imports name the compiled files.
    const appJs = readFileSync(join(files, "desktop", "main", "app.js"), "utf8");
    assert.match(appJs, /from "\.\/lockdown\.js"/);
    assert.ok(!/from "\.\/[\w-]+\.ts"/.test(appJs));
    // The fuses as the file holds them after the signature: four off, the rest as Electron ships.
    const shipped = readFuses(frameworkBinary(join(electronBinary(), "..", "..", "..")));
    assert.deepEqual(readFuses(frameworkBinary(app)), {
      ...shipped,
      runAsNode: "off",
      nodeOptions: "off",
      nodeCliInspect: "off",
      grantFileProtocolExtraPrivileges: "off",
    });
    execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  });

  test(`${name}: starts, makes the folder its identifier names and ignores ELECTRON_RUN_AS_NODE`, async () => {
    const app = join(out, `${name}.app`);
    const real = join(homedir(), "Library", "Application Support", identifier);
    const existedBefore = existsSync(real);
    const executable = join(app, "Contents", "MacOS", name);
    const run = await startAndEnd(executable, identifier);
    assert.ok(run.started, `${run.folder} has no lock: ${run.exit.stderr.slice(-300)}`);
    assert.equal(run.exit.timedOut, false, "SIGTERM ended it");
    // The packed link ran and loaded its addon: it made its stores before it answered the stop.
    for (const store of ["keys", "pairing"])
      assert.ok(existsSync(join(run.folder, store)), `the packed link made ${store}/`);
    const window = run.pages.filter((page) => page.type === "page");
    assert.deepEqual(
      window.map((page) => [page.url, page.title]).sort(),
      [
        ["app://main/", "Pardner"],
        ["app://menu-panel/", "Pardner"],
      ],
      "the main window and the menu bar's hidden panel, on the pages the scheme serves",
    );

    // With the fuse off the variable no longer turns the binary into Node: the app starts instead.
    const asNode = await startAndEnd(executable, identifier, { ELECTRON_RUN_AS_NODE: "1" }, [
      "-e",
      "console.log('ran as node')",
    ]);
    assert.ok(asNode.started, "the app started although the variable was set");
    assert.ok(!asNode.exit.stdout.includes("ran as node"));
    assert.equal(existsSync(real), existedBefore, "no data folder of the real home was made");
  });
}

test("a missing Electron binary is an error of the call, not the end of the process", () => {
  const empty = tempDirSync("pardner-test-no-electron-");
  assert.throws(() => pack("dev", join(out, "none"), empty), /npm run electron:fetch/);
  assert.ok(!existsSync(join(out, "none")), "nothing was made");
});

test("control: the development binary, whose fuse is on, does run as Node", () => {
  const printed = execFileSync(electronBinary(), ["-e", "console.log('ran as node')"], {
    encoding: "utf8",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    timeout: 600_000,
  });
  assert.match(printed, /ran as node/);
});
