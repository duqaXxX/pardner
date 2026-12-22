/**
 * The two scripts of the phone's JavaScriptCore contexts (iPhone app design, M1), one classic script
 * each, written into `ios/out/contexts/` or the folder given (a relative one from the current
 * folder): `link.js` (`app/link/`) and `main.js` (`app/main/`). Run it, or call `buildContexts`.
 */
import { join, resolve } from "node:path";
import { build } from "vite";

const ROOT = join(import.meta.dirname, "..");
const SCRIPTS = [
  { file: "link.js", entry: join("app", "link", "phone-script.ts"), global: "PardnerLink" },
  { file: "main.js", entry: join("app", "main", "phone-script.ts"), global: "PardnerMain" },
];

export async function buildContexts(out = join(ROOT, "ios", "out", "contexts")): Promise<void> {
  for (const { file, entry, global } of SCRIPTS) {
    await build({
      configFile: false,
      root: ROOT,
      logLevel: "warn",
      build: {
        outDir: resolve(out), // Vite takes a relative one from `root`
        emptyOutDir: false, // the other script is there
        copyPublicDir: false,
        minify: false,
        target: "safari26", // the app's iOS floor
        lib: { entry: join(ROOT, entry), formats: ["iife"], name: global, fileName: () => file },
      },
    });
  }
}

if (import.meta.main) await buildContexts(process.argv[2]);
