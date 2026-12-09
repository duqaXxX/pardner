import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { tooLarge } from "../composer-rules.ts";
import { MAX_FILE } from "../host-interface.ts";
import { typeOfFile } from "../pages/composer/attachments/kinds.ts";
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

/** Why a chosen file was not read: the words `readChosen` refuses with. */
type Cause = "not a regular file" | "file too large" | "not read";
type Chosen = { name: string; type: string; bytes: Uint8Array };

/** What `stat` says of a chosen file, or why it is not one to read. */
type Looked = { name: string; type: string; size: number } | { name: string; cause: Cause };

/** The disk's own error names the folder the person chose, so only a cause of ours leaves. */
async function look(path: string): Promise<Looked> {
  const name = basename(path);
  try {
    const info = await stat(path);
    if (!info.isFile()) return { name, cause: "not a regular file" };
    if (info.size > MAX_FILE) return { name, cause: "file too large" };
    return {
      name,
      type: typeOfFile(name),
      size: info.size,
    };
  } catch {
    return { name, cause: "not read" };
  }
}

/** The bytes of a file `look` found, or why not: the file may have grown since the stat. */
async function load(
  path: string,
  { name, type }: { name: string; type: string },
  read: (path: string) => Promise<Uint8Array>,
): Promise<{ file: Chosen } | { name: string; cause: Cause }> {
  try {
    const bytes = new Uint8Array(await read(path));
    if (bytes.byteLength > MAX_FILE) return { name, cause: "file too large" };
    return { file: { name, type, bytes } };
  } catch {
    return { name, cause: "not read" };
  }
}

/** The file read, or why not. */
async function attempt(
  path: string,
  read: (path: string) => Promise<Uint8Array>,
): Promise<{ file: Chosen } | { name: string; cause: Cause }> {
  const looked = await look(path);
  return "cause" in looked ? looked : load(path, looked, read);
}

/**
 * A file the person chose in the open panel, as the page gets it: its name (no folder), its type by
 * extension, its bytes. A name that is no regular file, or a file over what the relay takes (by its
 * size, and again by what was read, which may have grown since), is refused; so is a file that
 * cannot be read, with no path in the answer. `read` is replaced by a test.
 */
export async function readChosen(
  path: string,
  read: (path: string) => Promise<Uint8Array> = readFile,
): Promise<Chosen> {
  const result = await attempt(path, read);
  if ("file" in result) return result.file;
  throw new Refusal("dialog:open", result.cause);
}

/** The chosen files, one after another: the first failure stops the rest, and no two are in memory being read at once. */
export async function readChosenAll(
  paths: string[],
  read?: (path: string) => Promise<Uint8Array>,
): Promise<Chosen[]> {
  const files = [];
  for (const path of paths) files.push(await readChosen(path, read));
  return files;
}

/** A file of a pick for a composer: read, or refused with the words of the notice (the frozen app's `Attachment.read`), which name the file and no folder. */
export type ChosenOrRefused =
  | ({ is: "read" } & Chosen)
  | { is: "refused"; name: string; line: string };

/** The words of the notice for a file that was not read, which name the file and no folder. */
const refusedLine = ({ name, cause }: { name: string; cause: Cause }) =>
  cause === "file too large" ? tooLarge(name) : `Pardner could not read \u201C${name}\u201D.`;

/**
 * A file of a pick before its bytes are read: its name, type and size by `stat`, and the read that makes it a `ChosenOrRefused`. The pick
 * judges the size first, so a file past a limit is refused unread, and calls `read` for one file at a time.
 */
export type Offered =
  | { is: "offered"; name: string; type: string; size: number; read(): Promise<ChosenOrRefused> }
  | { is: "refused"; name: string; line: string };

/**
 * The chosen files looked at, one after another, each offered or refused by its own name: a refusal stops no other file, and no
 * bytes are read until the pick asks for them.
 */
export async function offerChosen(
  paths: string[],
  read: (path: string) => Promise<Uint8Array> = readFile,
): Promise<Offered[]> {
  const files: Offered[] = [];
  for (const path of paths) {
    const looked = await look(path);
    if ("cause" in looked) {
      files.push({ is: "refused", name: looked.name, line: refusedLine(looked) });
      continue;
    }
    files.push({
      is: "offered",
      ...looked,
      read: async () => {
        const result = await load(path, looked, read);
        return "file" in result
          ? { is: "read", ...result.file }
          : { is: "refused", name: result.name, line: refusedLine(result) };
      },
    });
  }
  return files;
}
