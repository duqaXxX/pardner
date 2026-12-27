/**
 * What the iPhone app bundles of the shared code (iPhone app design, M9), written into `ios/built/`,
 * which the Xcode project copies into the app, or the folder given: the two context scripts, the
 * notification extension's script (in `push/`, which the extension copies too), the script of
 * `window.host`, the phone's pages, the content policy they are served with and the licences of the
 * fonts.
 */
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import { contentPolicy } from "../app/main/content-policy.ts";
import { PAGE_BUILD } from "../app/pages/build-options.ts";
import { buildContexts, buildScript, IOS_TARGET } from "./build-contexts.ts";

const ROOT = join(import.meta.dirname, "..");
const PAGES = join(ROOT, "app", "pages", "phone");
const FONTS = join(ROOT, "app", "pages", "shared", "fonts");

/** Writes what the app bundles into `out`; the pages of a build before are removed. */
export async function buildResources(out = join(ROOT, "ios", "built")): Promise<void> {
  const to = resolve(out);
  await buildContexts(to);
  await buildScript(join("app", "pages", "phone", "bridge.ts"), "PardnerBridge", "bridge.js", to);
  writeFileSync(join(to, "policy.txt"), contentPolicy("full") as string);
  rmSync(join(to, "licenses"), { recursive: true, force: true });
  cpSync(FONTS, join(to, "licenses"), {
    recursive: true,
    filter: (path) => path === FONTS || path.endsWith(".txt"),
  });
  rmSync(join(to, "pages"), { recursive: true, force: true });
  await build({
    configFile: false,
    root: PAGES,
    logLevel: "warn",
    base: PAGE_BUILD.base,
    build: {
      outDir: join(to, "pages"),
      emptyOutDir: true,
      target: IOS_TARGET,
      ...PAGE_BUILD.build,
    },
  });
}

if (import.meta.main) await buildResources(process.argv[2]);
