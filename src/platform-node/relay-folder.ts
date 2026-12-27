import { existsSync } from "node:fs";
import { join } from "node:path";

/** Whether `dir` holds a relay: `key.pem` is what `init` writes, and a folder without it is none. */
export function holdsRelay(dir: string): boolean {
  return existsSync(join(dir, "key.pem"));
}
