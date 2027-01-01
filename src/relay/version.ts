import { readFileSync } from "node:fs";
import { readableVersion } from "../protocol/profile-rules.ts";
import { DECLARATION_FIELD, readDeclaration } from "../requires.ts";

/**
 * What a start reads of the release the relay runs: its version (relay version design 4, A3) and the
 * oldest app and bot it takes, `requires.relay.app` (#705) and `requires.relay.bot` of its
 * `package.json` (messages design 11). Null where the release holds none that reads.
 */
export interface RelayRelease {
  readonly version: string | null;
  readonly minApp: string | null;
  readonly minBot: string | null;
}

/**
 * The release the relay runs from, read from the `package.json` two levels above this file, in
 * `src/relay/` and in an installed `dist/relay/` alike. No version `readableVersion` reads gives no
 * minimum either. Never throws: a relay with no version still serves (`about` is then closed with no
 * answer).
 */
export function relayRelease(
  manifest: string | URL = new URL("../../package.json", import.meta.url),
): RelayRelease {
  try {
    const release = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, unknown>;
    const { version } = release;
    if (readableVersion(version)) {
      // A minimum that reads is a version as `readableVersion` reads one, so it fits the frame.
      const declaration = readDeclaration(release[DECLARATION_FIELD], version);
      const least = declaration.kind === "declared" ? declaration.requires.relay : undefined;
      return { version, minApp: least?.app ?? null, minBot: least?.bot ?? null };
    }
  } catch {
    // no manifest, or no JSON object in it
  }
  return { version: null, minApp: null, minBot: null };
}
