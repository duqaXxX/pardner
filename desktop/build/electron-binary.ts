import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Where `npm install` puts the `electron` package. */
const PACKAGE = join(import.meta.dirname, "..", "..", "node_modules", "electron");

const MISSING = "the Electron binary is not installed: run `npm run electron:fetch`";

/**
 * The path of the Electron binary that `npm run electron:fetch` installed, or an error whose one line
 * says what to run. The package's own `require("electron")` downloads a missing binary by itself, so
 * it is not used here: a test run that fetches 250 MB unasked is the surprise this avoids.
 */
export function electronBinary(folder: string = PACKAGE): string {
  let relative: string;
  try {
    relative = readFileSync(join(folder, "path.txt"), "utf8");
  } catch {
    throw new Error(MISSING);
  }
  const binary = join(folder, "dist", relative);
  if (!existsSync(binary)) throw new Error(MISSING);
  return binary;
}

/** The binary's path for a script of this folder: a missing one ends the script with the one line. */
export function electronBinaryOrExit(): string {
  try {
    return electronBinary();
  } catch (error) {
    console.error(`pardner: ${(error as Error).message}`);
    process.exit(1);
  }
}
