// The platform's composition over a host's primitives, with the protocol's vector runner, as one
// script for a JSContext: the Swift tests run it over the CryptoKit primitives. Vite bundles it, as
// it builds the phone's scripts (iPhone app design, M9).
//
//   node build-composition.mjs <repository> <out folder>
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [repository, out] = process.argv.slice(2);
if (!repository || !out) {
  console.error("usage: build-composition.mjs <repository> <out folder>");
  process.exit(2);
}
const root = resolve(repository);
const vite = await import(pathToFileURL(join(root, "node_modules/vite/dist/node/index.js")).href);
const entry = join(resolve(out), "entry.ts");
const from = (path) => JSON.stringify(join(root, path));
writeFileSync(
  entry,
  `export { createHpke } from ${from("src/platform-js/hpke.ts")};
export { createPlatform } from ${from("src/platform-js/platform.ts")};
export { runVectors } from ${from("src/protocol/vectors.ts")};
`,
);
const built = await vite.build({
  root,
  configFile: false,
  logLevel: "error",
  build: {
    write: false,
    minify: false,
    lib: { entry, formats: ["iife"], name: "composition", fileName: "composition" },
  },
});
writeFileSync(join(resolve(out), "composition.js"), [built].flat()[0].output[0].code);
