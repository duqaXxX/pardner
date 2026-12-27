/**
 * The three scripts of the phone's JavaScriptCore contexts (iPhone app design, M1; push design 7),
 * one classic script each, written into `ios/out/contexts/` or the folder given (a relative one from
 * the current folder): `link.js` (`app/link/`), `main.js` (`app/main/`) and `push/push.js`
 * (`app/push/`), the notification extension's, in a folder of its own since its target copies that
 * folder alone. Run it, or call `buildContexts`.
 */
import { join, resolve } from "node:path";
import { build } from "vite";

const ROOT = join(import.meta.dirname, "..");
const SCRIPTS = [
  { file: "link.js", entry: join("app", "link", "phone-script.ts"), global: "PardnerLink" },
  { file: "main.js", entry: join("app", "main", "phone-script.ts"), global: "PardnerMain" },
  {
    file: join("push", "push.js"),
    entry: join("app", "push", "phone-script.ts"),
    global: "PardnerPush",
  },
];

/** What Vite writes for: the app's iOS floor. */
export const IOS_TARGET = "safari26";

/** Builds `entry` and what it imports as the one classic script `file` of the folder `out`. */
export async function buildScript(entry: string, global: string, file: string, out: string) {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "warn",
    build: {
      outDir: resolve(out), // Vite takes a relative one from `root`
      emptyOutDir: false, // the folder holds other scripts
      copyPublicDir: false,
      minify: false,
      target: IOS_TARGET,
      lib: { entry: join(ROOT, entry), formats: ["iife"], name: global, fileName: () => file },
    },
  });
}

export async function buildContexts(out = join(ROOT, "ios", "out", "contexts")): Promise<void> {
  for (const { file, entry, global } of SCRIPTS) await buildScript(entry, global, file, out);
}

if (import.meta.main) await buildContexts(process.argv[2]);
