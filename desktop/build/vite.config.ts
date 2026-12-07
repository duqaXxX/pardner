import { join } from "node:path";
import type { UserConfig } from "vite";

// The pages are built, never served: Vite is run as `vite build` and has no development server here.
// It transforms TSX itself (Oxc, with the automatic JSX runtime), so `@vitejs/plugin-react`, whose
// part is Fast Refresh in a development server, is not used.
export default {
  root: join(import.meta.dirname, "..", "pages"),
  // The app's scheme serves the files, so every address in the built page is relative.
  base: "./",
  build: {
    // Relative to `root`: `desktop/out/pages`, which git ignores.
    outDir: "../out/pages",
    emptyOutDir: true,
    // Vite's default inlines an asset under 4 KiB as a `data:` address, which the content policy
    // (`img-src 'self' blob:`, `font-src 'self'`) refuses; the scheme serves it as a file instead.
    assetsInlineLimit: 0,
    // The polyfill is for old browsers and makes requests the policy (`connect-src 'none'`) blocks.
    modulePreload: { polyfill: false },
  },
} satisfies UserConfig;
