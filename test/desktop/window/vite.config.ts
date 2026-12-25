import { readdirSync } from "node:fs";
import { join } from "node:path";
import { mergeConfig, type Plugin, type UserConfig } from "vite";
import pages from "../../../desktop/build/vite.config.ts";

// The test pages (hostile text, the attacker's code, the network cases) are built as the app's own
// pages are, one entry for each `.html` here; the test names the output folder with `--outDir`.
const root = join(import.meta.dirname, "pages");
const input = Object.fromEntries(
  readdirSync(root)
    .filter((name) => name.endsWith(".html"))
    .map((name) => [name.replace(/\.html$/, ""), join(root, name)]),
);

// In a test page the app's own manifest, by which `linkWarning` judges the relay, is `manifest.json` here: a test chooses the relay's
// version around the minimum it declares, which the repository's own `package.json` need not have.
const ownManifest: Plugin = {
  name: "pardner-test-manifest",
  enforce: "pre",
  resolveId: (source, importer) =>
    source.endsWith("/package.json") && importer?.endsWith("/app/pages/updates/together.ts")
      ? join(import.meta.dirname, "manifest.json")
      : null,
};

export default mergeConfig(pages, {
  root,
  plugins: [ownManifest],
  build: { rollupOptions: { input } },
}) satisfies UserConfig;
