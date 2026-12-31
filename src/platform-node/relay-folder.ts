import { existsSync } from "node:fs";
import { join } from "node:path";

/** The file of a relay's folder with the 32 bytes its keys are derived from. */
export const KEY_FILE = "key";
/** Whether `dir` holds a relay: `init` writes `KEY_FILE`, and a folder without it is none. */
export function holdsRelay(dir: string): boolean {
  return existsSync(join(dir, KEY_FILE));
}
