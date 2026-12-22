/** The write of a whole buffer on `node:fs`. */
import { writeSync } from "node:fs";

/**
 * `bytes` whole into `fd`, at `position` or, when `null`, at the file's own: `writeSync` may write less
 * than asked (a full disk, a size limit), so the rest is written, or it throws.
 */
export function writeAll(fd: number, bytes: Uint8Array, position: number | null = null): void {
  for (let done = 0; done < bytes.length; ) {
    const at = position === null ? null : position + done;
    const written = writeSync(fd, bytes, done, bytes.length - done, at);
    if (written === 0) throw new Error("the write made no progress");
    done += written;
  }
}
