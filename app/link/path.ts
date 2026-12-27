/** The one path join of the link, which has no `node:path`: `name` is fixed or a checked id. */
export const join = (folder: string, name: string): string =>
  `${folder.replace(/\/+$/, "")}/${name}`;

/** The folders of a person's stores under their data folder: the link makes them, and the app knows a person by them. */
export const KEYS_FOLDER = "keys";
export const PAIRING_FOLDER = "pairing";
export const LINK_FOLDER = "link";

/** The files of a person's folder that the app writes itself, beside the stores': their writers and a removal name them alike. */
export const PREFS_FILE = "prefs.json";
export const DRAFTS_FILE = "drafts.json";
export const WINDOWS_FILE = "windows.json";
export const WHO_FILE = "who.json";

/**
 * Whether `found` is what a write of `name` that never ended left: `<name>.tmp` from a store's disk (`desktop/link-node/disk.ts`,
 * `ios/Shell/Disk.swift`), `<name>.<random>.tmp` from the Mac's main process (`desktop/main/files.ts`).
 */
export const leftBy = (name: string, found: string): boolean =>
  found.startsWith(`${name}.`) && found.endsWith(".tmp");
