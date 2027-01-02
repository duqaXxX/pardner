/**
 * `npm run pack:desktop -- <release|dev> [out folder]`: packs the app by hand, as Electron's page on
 * application distribution describes (electronjs.org/docs/latest/tutorial/application-distribution,
 * "manual distribution"): a copy of the prebuilt `Electron.app`, the app's files in
 * `Contents/Resources/app`, the names, the identifier and the quarantine key in `Info.plist`, the executable renamed
 * (Electron reads "packaged" from it), the app's icon in place of Electron's, the fuses, then an ad hoc signature. No archive: its
 * integrity check has no anchor without a real signature (design 6). Beside the menu bar item's
 * committed images, the app holds what the pack builds itself, in a folder of its own that is
 * removed after: the pages and the preload by Vite, the main process and the link as JavaScript
 * compiled by `tsc` (design 3.3), so that no `.ts` file ships, and the two addons, the link's key
 * store and the main process's QR code (`desktop/native/build.sh`), so that a stale build in
 * `desktop/out/` cannot be packed. The app is left under `desktop/out/` unless a folder is given; a
 * copy of the same name there is replaced.
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { checkoutCommit } from "../../.github/scripts/build-mark.mjs";
import { electronBinary } from "./electron-binary.ts";
import { frameworkBinary, RELEASE_FUSES, setFuses } from "./fuses.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const DESKTOP = join(ROOT, "desktop");

/** The two sets of design D7, each with its own name and identifier (so its own data folder). */
export const SETS = {
  release: { name: "Pardner", identifier: "io.github.duqaxxx.pardner.desktop" },
  dev: { name: "Pardner Dev", identifier: "io.github.duqaxxx.pardner.desktop.dev" },
} as const;

export type SetName = keyof typeof SETS;

/**
 * Builds the pages and the preload (Vite), compiles the main process and the link (`tsc`) and builds
 * the addons into `stage`. The environment has no `NODE_ENV`: a test run sets it, and React would
 * build its development runtime.
 */
function build(stage: string): void {
  const { NODE_ENV: _, ...env } = process.env;
  const exec = (what: string, file: string, args: string[], environment = env) => {
    try {
      execFileSync(file, args, { cwd: ROOT, env: environment, stdio: "pipe" });
    } catch (error) {
      const { stdout, stderr } = error as { stdout: Buffer; stderr: Buffer };
      throw new Error(`${what} failed:\n${stdout}${stderr}`.slice(0, 4000));
    }
  };
  const run = (script: string[], args: string[]) =>
    exec(script.join("/"), process.execPath, [join(ROOT, "node_modules", ...script), ...args]);
  const vite = ["vite", "bin", "vite.js"];
  // `--bypass-lock`: each build goes to a folder of its own, so it may run beside another build.
  for (const [config, folder] of [
    ["vite.config.ts", "pages"],
    ["vite.preload.config.ts", "preload"],
  ] as const) {
    run(vite, [
      ...["build", "--config", join(DESKTOP, "build", config)],
      ...["--outDir", join(stage, folder), "--bypass-lock"],
    ]);
  }
  for (const [project, folder] of [
    [join(DESKTOP, "main"), "main-js"],
    [join(DESKTOP, "link-node"), "link-js"],
  ] as const) {
    run(
      ["typescript", "bin", "tsc"],
      [...["-p", join(project, "tsconfig.json")], ...["--outDir", join(stage, folder)]],
    );
  }
  // Where the compiled link looks for it (`DEV_ADDON`). `build.sh` takes the Node-API headers of the
  // `node` on the path, which is made the one that packs.
  const addon = join(stage, "link-js", "desktop", "out", "native");
  exec("desktop/native/build.sh", join(DESKTOP, "native", "build.sh"), [addon], {
    ...env,
    PATH: `${dirname(process.execPath)}${delimiter}${env.PATH}`,
  });
  // The QR code's goes beside the main process, which alone loads it (`main/qr-code.ts`): the link's
  // folder holds the key store's alone.
  const own = join(stage, "main-js", "desktop", "out", "native");
  mkdirSync(own, { recursive: true });
  renameSync(join(addon, "qrcode.node"), join(own, "qrcode.node"));
}

/**
 * Packs one set under `out` and returns the path of its `.app`. Throws when the Electron binary is
 * not installed (`electronFolder` is the package's folder, for a test) and when a build fails.
 */
export function pack(
  set: SetName,
  out: string = join(DESKTOP, "out"),
  electronFolder?: string,
): string {
  // The development binary sits in `node_modules/electron/dist/`, beside the `Electron.app` to copy.
  const prebuilt = join(electronBinary(electronFolder), "..", "..", "..");
  const stage = mkdtempSync(join(tmpdir(), "pardner-pack-"));
  try {
    build(stage);
    return assemble(set, out, prebuilt, stage);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** Copies the prebuilt app to `out`, puts the built files in it, names it, sets the fuses and signs it. */
function assemble(set: SetName, out: string, prebuilt: string, stage: string): string {
  const { name, identifier } = SETS[set];
  const app = join(out, `${name}.app`);
  rmSync(app, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // `cp -R` keeps the framework's links as links, and `-c` clones the files on APFS.
  execFileSync("/bin/cp", ["-Rc", prebuilt, app]);

  const resources = join(app, "Contents", "Resources");
  rmSync(join(resources, "default_app.asar"), { force: true });
  // The app's icon, committed beside this script: `iconutil -c icns` of ten images,
  // the 1x ones named without their "@1x".
  rmSync(join(resources, "electron.icns"));
  cpSync(join(DESKTOP, "build", "icon.icns"), join(resources, "icon.icns"));
  const files = join(resources, "app");
  // The compiled main process holds `app/`, `desktop/` and `src/` side by side, as its imports ask.
  const packed = join(files, "desktop");
  mkdirSync(join(packed, "out"), { recursive: true });
  // The whole compiled folder: the main process imports the contract (`app/host-interface.js`, `src/protocol/shape.js`) from beside it.
  cpSync(join(stage, "main-js"), files, { recursive: true });
  // Apart from it: the link is compiled by its own project, `app/` and `src/` side by side too.
  cpSync(join(stage, "link-js"), join(packed, "link"), { recursive: true });
  cpSync(join(stage, "pages"), join(packed, "out", "pages"), { recursive: true });
  cpSync(join(stage, "preload"), join(packed, "out", "preload"), { recursive: true });
  // The menu bar item's images are committed, not built: where `main/os/menu-bar.js` looks for them.
  cpSync(join(DESKTOP, "build", "menu-bar"), join(packed, "build", "menu-bar"), {
    recursive: true,
  });
  const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version as string;
  // A development app tells the commit it was packed from, as a bot's dev pack does (`build.json`); a release carries none.
  const commit = set === "dev" ? checkoutCommit(ROOT) : null;
  const manifest = {
    ...JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8")),
    // The packed app starts the compiled entry; the development manifest names the `.ts` one.
    main: "desktop/main/index.js",
    productName: name,
    version,
    identifier,
    ...(commit !== null && { build: commit }),
  };
  // Twice: Electron reads the one at the app's root, and `main/app.js` imports the one beside `main/`, which
  // `tsc` copies there as the development manifest holds it.
  for (const folder of [files, packed]) {
    writeFileSync(join(folder, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  }

  const plist = join(app, "Contents", "Info.plist");
  const set_ = (key: string, value: string) => `Set :${key} ${value}`;
  execFileSync("/usr/libexec/PlistBuddy", [
    ...["-c", set_("CFBundleIdentifier", identifier)],
    ...["-c", set_("CFBundleName", name)],
    ...["-c", set_("CFBundleDisplayName", name)],
    ...["-c", set_("CFBundleShortVersionString", version)],
    ...["-c", set_("CFBundleVersion", version)],
    ...["-c", set_("CFBundleExecutable", name)],
    ...["-c", set_("CFBundleIconFile", "icon.icns")],
    // The key store's addon needs ML-KEM, ML-DSA and SHA-3 of CryptoKit (`native/build.sh`).
    ...["-c", set_("LSMinimumSystemVersion", "26.0")],
    // macOS then marks every file the app creates as downloaded, a saved file among them (P8 design,
    // "Save"; its own stores still load, probe 2026-12-10).
    ...["-c", "Add :LSFileQuarantineEnabled bool true"],
    plist,
  ]);
  renameSync(join(app, "Contents", "MacOS", "Electron"), join(app, "Contents", "MacOS", name));

  setFuses(frameworkBinary(app), RELEASE_FUSES);
  // The signature comes last: the fuses changed a signed binary.
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "-s", "-", app], { stdio: "ignore" });
  execFileSync("/usr/bin/codesign", ["-v", app]);
  return app;
}

if (import.meta.main) {
  const [set, out] = process.argv.slice(2);
  if (set !== "release" && set !== "dev") {
    console.error("usage: node desktop/build/pack.ts <release|dev> [out folder]");
    process.exit(2);
  }
  try {
    console.log(`packed ${pack(set, out)}`);
  } catch (error) {
    console.error(`pardner: ${(error as Error).message}`);
    process.exit(1);
  }
}
