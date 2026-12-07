import { join } from "node:path";
import type { UserConfig } from "vite";

// The sandboxed preload may require `electron` and nothing else (electronjs.org/docs/latest/tutorial/sandbox),
// so what it imports is bundled into the one CommonJS file.
export default {
  root: join(import.meta.dirname, "..", "preload"),
  build: {
    // Relative to `root`: `desktop/out/preload`, which git ignores.
    outDir: "../out/preload",
    emptyOutDir: true,
    minify: false,
    lib: { entry: "index.ts", formats: ["cjs"], fileName: () => "index.cjs" },
    rollupOptions: { external: ["electron"] },
  },
} satisfies UserConfig;
