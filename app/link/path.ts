import { hex, object, only } from "../../src/protocol/shape.ts";
import { fromJson } from "../utf8.ts";

const id = hex(32);
/** A device or a bot's id as it names a folder or a file: 32 bytes in lowercase hex. */
export const isId: (name: unknown) => name is string = id.is;

/** The one path join of the link, which has no `node:path`: `name` is fixed or a checked id. */
export const join = (folder: string, name: string): string =>
  `${folder.replace(/\/+$/, "")}/${name}`;

/** The folders of a person's stores under their data folder: the link makes them, and the app knows a person by them. */
export const KEYS_FOLDER = "keys";
export const PAIRING_FOLDER = "pairing";
export const LINK_FOLDER = "link";
export const COPY_FOLDER = "copy";

/** The files of a person's folder that the app writes itself, beside the stores': their writers and a removal name them alike. */
export const PREFS_FILE = "prefs.json";
export const DRAFTS_FILE = "drafts.json";
export const WINDOWS_FILE = "windows.json";
export const WHO_FILE = "who.json";
/** Names this person's device folder under the push folder of the app group: the iPhone's alone (iPhone push design 5.3). */
export const PUSH_FILE = "push.json";
/** The names the iPhone's notification extension draws (`app/push/entry.ts`), beside the note keys in the device's folder. */
export const ENTRY_FILE = "entry.json";
/** The name, in a key store over the device's folder, of the enclave key that seals the note keys: its file is the one the extension reads. */
export const PUSH_KEY = "push";
/** The note keys sealed to that key (`app/push/open.ts`), in the same folder. */
export const NOTE_KEYS_FILE = "note-keys";

const marker = object({ version: only(1), device: id });

/**
 * The device whose folder `push.json` of a person's `folder` names, for the link and for a removal; none where there is no such
 * file or it does not read. `read` gives a file's bytes, none where there is no file: one it cannot read is the caller's to judge.
 */
export function namedDevice(
  folder: string,
  read: (path: string) => Uint8Array | undefined,
): string | undefined {
  const data = read(join(folder, PUSH_FILE));
  return data && fromJson(data, marker)?.device;
}

/**
 * Whether `found` is what a write of `name` that never ended left: `<name>.tmp` from a store's disk (`desktop/link-node/disk.ts`,
 * `ios/Shell/Disk.swift`), `<name>.<random>.tmp` from the Mac's main process (`desktop/main/files.ts`).
 */
export const leftBy = (name: string, found: string): boolean =>
  found.startsWith(`${name}.`) && found.endsWith(".tmp");
