/**
 * The version of pardner that runs, and the address of its setup guide. The version is the
 * `version` of the package's own `package.json`, which sits one level above this file both in the
 * sources (`src/`) and in the installed package (`dist/`), so a run from a checkout reads the
 * checkout's and an installed copy its own. Any layer may import this file: a text that sends the
 * owner to the guide names the page of the version that runs, since the package no longer carries
 * `docs/`.
 */
import { readFileSync } from "node:fs";

const REPOSITORY = "https://github.com/duqaXxX/pardner";

/**
 * The sections of `docs/setup.md` a text of the core sends the owner to, by their anchor on
 * GitHub; a module keeps the anchors of its own sections. `test/version.test.ts` holds each to a
 * heading of the page.
 */
export const SETUP_SECTIONS = {
  nodeOfItsOwn: "a-node-of-its-own",
  configuration: "part-2-configuration",
  protectedFolders: "folders-macos-protects",
} as const;

let version: string | null = null;

/**
 * The `version` of the package whose `package.json` is `manifest`, or null when it cannot be read
 * or has none. It names `node:fs` alone: this file is loaded before the Node is known to be new
 * enough (`main.ts`).
 */
export function packageVersion(manifest: string | URL): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
    const found =
      typeof parsed === "object" && parsed !== null && "version" in parsed ? parsed.version : null;
    return typeof found === "string" && found !== "" ? found : null;
  } catch {
    return null;
  }
}

/** The `version` field of the package's `package.json`; throws when the file has none. */
export function installedVersion(): string {
  if (version !== null) return version;
  const found = packageVersion(new URL("../package.json", import.meta.url));
  if (found === null) throw new Error("package.json has no version");
  version = found;
  return version;
}

/**
 * The `commit` of a `build.json` (what `prepack` writes in a checkout), or null when the file is
 * absent, unreadable or holds anything but 7 to 40 lowercase hex digits: the rule of
 * `Profile.build`, so that what is read is what a profile may carry.
 */
export function packageBuild(mark: string | URL): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(mark, "utf8"));
    const commit =
      typeof parsed === "object" && parsed !== null && "commit" in parsed ? parsed.commit : null;
    return typeof commit === "string" && /^[0-9a-f]{7,40}$/.test(commit) ? commit : null;
  } catch {
    return null;
  }
}

let build: string | null | undefined;

/**
 * The commit the running package was packed from, read once at the first call (the start): the
 * `dist/build.json` beside this file. Null for a release, which carries none, and for a run from
 * a checkout, whose `src/` holds none.
 */
export function installedBuild(): string | null {
  if (build === undefined) build = packageBuild(new URL("./build.json", import.meta.url));
  return build;
}

/** The address of the changelog as published with `version`: what that version changed. */
export function changelogOf(version: string): string {
  return `${REPOSITORY}/blob/v${version}/docs/CHANGELOG.md`;
}

/** The address of the page of what differs from the terminal, as published with the version that runs. */
export function limitsPage(): string {
  return `${REPOSITORY}/blob/v${installedVersion()}/docs/limits.md`;
}

/** The address of `section` of the setup guide, as published with the version that runs. */
export function setupGuide(section: string): string {
  return `${REPOSITORY}/blob/v${installedVersion()}/docs/setup.md#${section}`;
}
