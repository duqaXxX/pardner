import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname } from "node:path";
import { type KeyFiles, RenamedOnly, type StoredKey } from "../platform-js/key-files.ts";
import { writeAll } from "./write-all.ts";

/** The key file at `path`, as the composition takes it. */
export const keyFileAt = (path: string): KeyFiles => ({
  read: () => readKeyFile(path),
  write: (keys) => writeFileAtomic(path, JSON.stringify(keys)),
});

/** The keys of `path`, none when the file does not exist; refuses a file others can read or parse. */
export function readKeyFile(path: string): Record<string, StoredKey> {
  let text: string;
  try {
    if ((statSync(path).mode & 0o077) !== 0) {
      throw new Error("the key file is readable by other users: remove it or set its mode to 0600");
    }
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  try {
    return JSON.parse(text) as Record<string, StoredKey>;
  } catch {
    throw new Error("the key file does not parse; its content is not shown");
  }
}

/**
 * Replaces `path` with `content`: a temporary file created exclusively with mode 0600 (a leftover is
 * removed first, so its mode is never inherited), flushed, renamed over `path`, then the directory
 * flushed. A failure before the rename removes the temporary file and leaves `path` as it was;
 * one after it throws `RenamedOnly`, and `path` holds `content`. With `flush` false nothing is flushed: after a power cut
 * `path` may hold neither what it held nor `content`.
 */
export function writeFileAtomic(
  path: string,
  content: string | Uint8Array,
  { flush = true } = {},
): void {
  const temporary = `${path}.tmp`;
  rmSync(temporary, { force: true });
  try {
    const fd = openSync(temporary, "wx", 0o600);
    try {
      // A copy, which may be a slice of Node's shared pool: zeroed once written.
      const bytes = typeof content === "string" ? Buffer.from(content) : Buffer.from(content);
      try {
        writeAll(fd, bytes);
      } finally {
        bytes.fill(0);
      }
      if (flush) fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  if (!flush) return;
  try {
    const directory = openSync(dirname(path), "r");
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  } catch {
    throw new RenamedOnly();
  }
}

/** Replaces `path` with `content`, whole. A file renamed whose directory could not be flushed holds it: that is written too. */
export function writeWhole(path: string, content: string): void {
  try {
    writeFileAtomic(path, content);
  } catch (error) {
    if (!(error instanceof RenamedOnly)) throw error;
  }
}
