import { readdirSync } from "node:fs";
import { join } from "node:path";
import { mergeConfig, type UserConfig } from "vite";
import pages from "../../../desktop/build/vite.config.ts";

// The test pages (hostile text, the attacker's code, the network cases) are built as the app's own
// pages are, one entry for each `.html` here; the test names the output folder with `--outDir`.
const root = join(import.meta.dirname, "pages");
const input = Object.fromEntries(
  readdirSync(root)
    .filter((name) => name.endsWith(".html"))
    .map((name) => [name.replace(/\.html$/, ""), join(root, name)]),
);

export default mergeConfig(pages, {
  root,
  build: { rollupOptions: { input } },
}) satisfies UserConfig;
