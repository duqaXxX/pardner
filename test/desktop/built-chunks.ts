/**
 * A Vite build run in the tests' own process, held in memory: what `window-host.test.ts` runs of the preload and what
 * `window-rights.test.ts` reads of each page.
 */
import { join } from "node:path";
import { build, type InlineConfig, type Rolldown } from "vite";

export const PRELOAD_CONFIG = join(
  import.meta.dirname,
  "..",
  "..",
  "desktop",
  "build",
  "vite.preload.config.ts",
);

/** The chunks of the build of `config`, which writes nothing. */
export async function builtChunks(config: InlineConfig): Promise<Rolldown.OutputChunk[]> {
  // A build takes the `NODE_ENV` it finds, and sets one when there is none. It must be the build's own here, whatever an
  // earlier test of this process left, and the tests that follow must not see what it sets.
  const env = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    const built = await build({
      ...config,
      logLevel: "silent",
      build: { ...config.build, write: false },
    });
    return [built]
      .flat()
      .flatMap((result) => ("output" in result ? result.output : []))
      .flatMap((output) => (output.type === "chunk" ? [output] : []));
  } finally {
    if (env === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env;
  }
}
