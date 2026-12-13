import { readFileSync } from "node:fs";
import { readableVersion } from "../protocol/profile.ts";

/**
 * The `version` of the package the relay runs from (relay version design 4, A3), or null when its
 * `package.json` cannot be read or holds no version `readableVersion` reads. The manifest sits two
 * levels above this file, in `src/relay/` and in an installed `dist/relay/` alike. Never throws:
 * a relay with no version still serves (`about` is then closed with no answer).
 */
export function relayVersion(
  manifest: string | URL = new URL("../../package.json", import.meta.url),
): string | null {
  try {
    const { version } = JSON.parse(readFileSync(manifest, "utf8")) as { version?: unknown };
    return readableVersion(version) ? version : null;
  } catch {
    return null;
  }
}
