import { mergeConfig, type UserConfig } from "vite";
import preload from "../../../desktop/build/vite.preload.config.ts";

// The product's preload build, on the fake host's preload; the test names the output with `--outDir`.
export default mergeConfig(preload, {
  root: import.meta.dirname,
  build: { lib: { entry: "fake-preload.ts" } },
}) satisfies UserConfig;
