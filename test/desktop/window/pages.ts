/** The test pages, built once for the process: `pages/` holds them, with files to try to reach. */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, mergeConfig } from "vite";
import appPages from "../../../desktop/build/vite.config.ts";
import { WINDOWS } from "../../../desktop/host-interface.ts";
import { tempDirSync } from "../../support/temp.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
let built: string | undefined;

/**
 * Builds `test/desktop/window/pages/` with Vite, as `npm run build:pages` builds the app's. Beside
 * the built folder it puts `secret.js`, which no path of the scheme may reach, and in it `link.js`,
 * a link to it. Returns the built folder.
 */
export function testPages(): string {
  if (built !== undefined) return built;
  const folder = tempDirSync("pardner-test-pages-");
  const pages = join(folder, "pages");
  // A test run sets NODE_ENV, which would select React's development build.
  const { NODE_ENV: _, ...env } = process.env;
  const result = spawnSync(
    process.execPath,
    [
      join(ROOT, "node_modules", "vite", "bin", "vite.js"),
      "build",
      "--config",
      join(ROOT, "test", "desktop", "window", "vite.config.ts"),
      "--outDir",
      pages,
      // Vite refuses a second build of the project while one runs; the test files run at once,
      // each into a folder of its own.
      "--bypass-lock",
    ],
    { cwd: ROOT, env, encoding: "utf8", timeout: 600_000 },
  );
  if (result.status !== 0)
    throw new Error(`the test pages did not build: ${result.stdout}${result.stderr}`);
  mkdirSync(pages, { recursive: true });
  // Every page also stands in each kind's folder, which that kind's origin serves; its scripts
  // are the build's shared `assets/`, which every origin serves.
  for (const { entry } of Object.values(WINDOWS)) {
    if (entry === ".") continue;
    mkdirSync(join(pages, entry), { recursive: true });
    for (const name of readdirSync(pages).filter((file) => file.endsWith(".html")))
      copyFileSync(join(pages, name), join(pages, entry, name));
  }
  writeFileSync(join(pages, "plain.js"), "export const served = 1;\n");
  writeFileSync(join(folder, "secret.js"), "export const secret = 'mkmark-secret';\n");
  symlinkSync(join(folder, "secret.js"), join(pages, "link.js"));
  built = pages;
  return pages;
}

/** A pages folder with a small page for every origin of the table, in the folder the table names. */
export function pagesOfEveryKind(): string {
  const root = join(tempDirSync("pardner-test-kind-pages-"), "pages");
  for (const [kind, spec] of Object.entries(WINDOWS)) {
    const folder = join(root, spec.entry);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "index.html"),
      `<!doctype html><title>${kind}</title><p>${kind}</p>`,
    );
  }
  return root;
}

/**
 * A real build of the shape the app ships, by the app's own Vite configuration: the main page at
 * the root and a `settings` page in its folder, both importing one module, so that Vite writes the
 * scripts and the shared chunk into one `assets/` folder beside the two entries. Each page's script
 * sets the page's title to the shared module's answer, which proves that it ran. Returns the built folder.
 */
export async function builtKindPages(): Promise<string> {
  const site = tempDirSync("pardner-test-kinds-site-");
  const out = join(tempDirSync("pardner-test-kinds-out-"), "pages");
  mkdirSync(join(site, "settings"));
  const page = (script: string) =>
    `<!doctype html><title>x</title><script type="module" src="${script}"></script>\n`;
  writeFileSync(join(site, "index.html"), page("./main.ts"));
  writeFileSync(join(site, "settings", "index.html"), page("./settings.ts"));
  writeFileSync(join(site, "shared.ts"), "export const shared = (s: string) => s.toUpperCase();\n");
  writeFileSync(
    join(site, "main.ts"),
    'import { shared } from "./shared.ts";\ndocument.title = shared("main");\n',
  );
  writeFileSync(
    join(site, "settings", "settings.ts"),
    'import { shared } from "../shared.ts";\ndocument.title = shared("settings");\n',
  );
  await build(
    mergeConfig(appPages, {
      root: site,
      configFile: false,
      logLevel: "silent",
      build: {
        outDir: out,
        rollupOptions: {
          input: { main: join(site, "index.html"), settings: join(site, "settings", "index.html") },
        },
      },
    }),
  );
  return out;
}
