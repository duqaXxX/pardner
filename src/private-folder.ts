/**
 * Whether a folder the daemon keeps files or sockets in is its owner's alone, for the core and the
 * chat modules alike. Any layer imports this.
 */
import { lstatSync } from "node:fs";

/** The folder is a real directory of this user that no one else can open. */
export function isPrivate(folder: string): boolean {
  try {
    const info = lstatSync(folder);
    return info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0;
  } catch {
    return false;
  }
}
