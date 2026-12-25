/** The write that a store of appended records rests on, on `node:fs`: the app's (`Disk.writeAt`) and the bot's. */
import { closeSync, constants, fstatSync, fsyncSync, ftruncateSync, openSync } from "node:fs";
import { writeAll } from "./write-all.ts";

/** What stopped a write: the file could not be opened, or not written whole. */
export class WriteAtFailed extends Error {
  readonly step: "open" | "write";
  constructor(step: "open" | "write", path: string, cause: unknown) {
    const done = step === "open" ? "opened" : "written";
    super(`${path} cannot be ${done}: ${(cause as Error).message}`, { cause });
    this.step = step;
  }
}

/**
 * `bytes` into the file at `path` from `offset`, flushed, then the file cut to their end, flushed. An absent file is
 * made first, 0600. `past-end`: the file is shorter than `offset`, and nothing is written to it. Throws `WriteAtFailed`.
 */
export function writeAt(path: string, offset: number, bytes: Uint8Array): "ok" | "past-end" {
  let fd: number;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    throw new WriteAtFailed("open", path, error);
  }
  try {
    try {
      if (fstatSync(fd).size < offset) return "past-end";
      writeAll(fd, bytes, offset);
      fsyncSync(fd);
      const end = offset + bytes.length;
      if (fstatSync(fd).size > end) {
        ftruncateSync(fd, end);
        fsyncSync(fd);
      }
      return "ok";
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    throw new WriteAtFailed("write", path, error);
  }
}
