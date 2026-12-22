import { join } from "node:path";
import type { Plugin, UserConfig } from "vite";

const PAGES = join(import.meta.dirname, "..", "..", "app", "pages");

// One page for each window kind that has one: the main window's at the root, the others in the folder
// `WINDOWS` names (`app://form/` serves `form/index.html`). A part that builds a kind adds its line. Only
// for the app's own pages: the test builds take this configuration with a root and entries of their own.
const pageKinds: Plugin = {
  name: "pardner-page-kinds",
  config(config) {
    if (config.root !== PAGES) return;
    const input = {
      index: join(PAGES, "index.html"),
      form: join(PAGES, "form", "index.html"),
      settings: join(PAGES, "settings", "index.html"),
      reply: join(PAGES, "reply", "index.html"),
      composer: join(PAGES, "composer", "index.html"),
      file: join(PAGES, "file", "index.html"),
      table: join(PAGES, "table", "index.html"),
      issue: join(PAGES, "issue", "index.html"),
      "menu-panel": join(PAGES, "menu-panel", "index.html"),
      "thread-window": join(PAGES, "thread-window", "index.html"),
      "thread-frame": join(PAGES, "thread-frame", "index.html"),
    };
    return { build: { rolldownOptions: { input } } };
  },
};

// The pages are built, never served: Vite is run as `vite build` and has no development server here.
// It transforms TSX itself (Oxc, with the automatic JSX runtime), so `@vitejs/plugin-react`, whose
// part is Fast Refresh in a development server, is not used.
export default {
  root: PAGES,
  plugins: [pageKinds],
  // The app's scheme serves the files, so every address in the built page is relative.
  base: "./",
  build: {
    // Relative to `root`: `desktop/out/pages`, which git ignores.
    outDir: "../../desktop/out/pages",
    emptyOutDir: true,
    // Vite's default inlines an asset under 4 KiB as a `data:` address, which the content policy
    // (`img-src 'self' blob:`, `font-src 'self'`) refuses; the scheme serves it as a file instead.
    assetsInlineLimit: 0,
    // The polyfill is for old browsers and makes requests the policy (`connect-src 'none'`) blocks.
    modulePreload: { polyfill: false },
  },
} satisfies UserConfig;
