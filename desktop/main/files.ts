import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname } from "node:path";
import { MAX_FILE } from "../host-interface.ts";
import { Refusal } from "./router.ts";

/** Writes `data` whole to a file beside `file` and renames it into place: a reader sees the old file or the new one. */
export async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  // `rename(2)`, not a write in place: the new file takes no mode from the one it replaces.
  const staged = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(staged, data);
    await rename(staged, file);
  } catch (error) {
    await rm(staged, { force: true });
    throw error;
  }
}

/** The types the composer's attachments and the profile picture need named; the system's own table is not in Electron. */
const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
};

/**
 * A file the person chose in the open panel, as the page gets it: its name (no folder), its type by
 * extension, its bytes. A name that is no regular file, or a file over what the relay takes (by its
 * size, and again by what was read, which may have grown since), is refused; so is a file that
 * cannot be read, with no path in the answer. `read` is replaced by a test.
 */
export async function readChosen(
  path: string,
  read: (path: string) => Promise<Uint8Array> = readFile,
): Promise<{ name: string; type: string; bytes: Uint8Array }> {
  const name = basename(path);
  try {
    const info = await stat(path);
    if (!info.isFile()) throw new Refusal("dialog:open", "not a regular file");
    if (info.size > MAX_FILE) throw new Refusal("dialog:open", "file too large");
    const bytes = new Uint8Array(await read(path));
    if (bytes.byteLength > MAX_FILE) throw new Refusal("dialog:open", "file too large");
    return { name, type: TYPES[extname(name).toLowerCase()] ?? "application/octet-stream", bytes };
  } catch (error) {
    // The disk's own error names the folder the person chose: the page hears only that it failed.
    throw error instanceof Refusal ? error : new Refusal("dialog:open", "not read");
  }
}

/** The chosen files, one after another: the first failure stops the rest, and no two are in memory being read at once. */
export async function readChosenAll(
  paths: string[],
  read?: (path: string) => Promise<Uint8Array>,
): Promise<Awaited<ReturnType<typeof readChosen>>[]> {
  const files = [];
  for (const path of paths) files.push(await readChosen(path, read));
  return files;
}
