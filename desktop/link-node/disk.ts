/**
 * The link's files on this Mac (`LinkHost.disk`), with `node:fs`. A write's `protection` and
 * `excludeFromBackup` are the phone's; every whole write is flushed, `durable: false` included.
 */
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { dirname } from "node:path";
import type { Disk } from "../../app/link/host.ts";
import { RenamedOnly } from "../../src/platform-js/key-files.ts";
import { writeFileAtomic } from "../../src/platform-node/key-file.ts";
import { writeAll } from "../../src/platform-node/write-all.ts";

// `O_EXLOCK` of macOS's `open(2)`, as `src/core/lock.ts` takes it: `flock(LOCK_EX | LOCK_NB)` on the
// descriptor, which the kernel drops when the process dies. Node has no `flock`.
const O_EXLOCK = 0x20;

const code = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "unknown";
const failed = (error: unknown) => ({ is: "failed" as const, code: code(error) });
const unlinkQuietly = (path: string) => {
  try {
    unlinkSync(path);
  } catch {}
};

/** The disk; a folder is taken when `owner` (the process's user; a test passes another) owns it. */
export function nodeDisk(owner: number | undefined = process.getuid?.()): Disk {
  return {
    takeFolder(path) {
      try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        try {
          mkdirSync(path, { mode: 0o700 });
        } catch (error) {
          if (code(error) !== "EEXIST") throw error;
        }
      } catch (error) {
        return { is: "not-made", code: code(error) };
      }
      let fd: number;
      try {
        fd = openSync(
          path,
          constants.O_RDONLY |
            constants.O_DIRECTORY |
            constants.O_NOFOLLOW |
            constants.O_NONBLOCK |
            O_EXLOCK,
        );
      } catch (error) {
        if (code(error) === "EAGAIN" || code(error) === "EWOULDBLOCK") return { is: "busy" };
        if (code(error) === "ELOOP" || code(error) === "ENOTDIR") return { is: "not-private" };
        return { is: "not-opened", code: code(error) };
      }
      try {
        const info = fstatSync(fd);
        if (info.uid !== owner || (info.mode & 0o777) !== 0o700) {
          closeSync(fd);
          return { is: "not-private" };
        }
      } catch (error) {
        closeSync(fd);
        return { is: "not-opened", code: code(error) };
      }
      let open = true;
      return {
        is: "ok",
        folder: {
          sync() {
            // The number of a closed descriptor may be another file's by now.
            if (!open) return { is: "failed", code: "EBADF" };
            try {
              fsyncSync(fd);
            } catch (error) {
              return failed(error);
            }
            return { is: "ok" };
          },
          release() {
            // A second close would close whatever descriptor the number was handed to since.
            if (!open) return;
            open = false;
            closeSync(fd);
          },
        },
      };
    },
    list(folder) {
      try {
        return { is: "ok", names: readdirSync(folder) };
      } catch (error) {
        return code(error) === "ENOENT" ? { is: "absent" } : failed(error);
      }
    },
    exists: (path) => existsSync(path),
    lstat(path) {
      try {
        return {
          is: lstatSync(path, { throwIfNoEntry: false }) === undefined ? "absent" : "present",
        };
      } catch (error) {
        return failed(error);
      }
    },
    read(path, upTo = Number.POSITIVE_INFINITY) {
      let fd: number;
      try {
        fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      } catch (error) {
        if (code(error) === "ENOENT") return { is: "absent" };
        return { ...failed(error), step: "open" };
      }
      try {
        const out = new Uint8Array(Math.min(fstatSync(fd).size, upTo));
        let done = 0;
        while (done < out.length) {
          const read = readSync(fd, out, done, out.length - done, done);
          if (read === 0) break; // shorter than its size said
          done += read;
        }
        return { is: "ok", bytes: out.subarray(0, done) };
      } catch (error) {
        return { ...failed(error), step: "read" };
      } finally {
        closeSync(fd);
      }
    },
    writeAtomic(path, bytes) {
      try {
        writeFileAtomic(path, bytes);
      } catch (error) {
        return error instanceof RenamedOnly ? { is: "not-flushed" } : failed(error);
      }
      return { is: "ok" };
    },
    createExclusive(path, temporary, bytes) {
      let fd: number;
      try {
        fd = openSync(temporary, "wx", 0o600);
      } catch (error) {
        return { ...failed(error), step: "write" };
      }
      try {
        writeAll(fd, bytes, null);
        fsyncSync(fd); // F_FULLFSYNC on macOS (libuv v1.51.0 `src/unix/fs.c`)
      } catch (error) {
        closeSync(fd);
        unlinkQuietly(temporary);
        return { ...failed(error), step: "write" };
      }
      closeSync(fd);
      try {
        linkSync(temporary, path);
      } catch (error) {
        unlinkQuietly(temporary);
        if (code(error) === "EEXIST") return { is: "exists" };
        return { ...failed(error), step: "place" };
      }
      unlinkQuietly(temporary);
      return { is: "ok" };
    },
    writeAt(path, offset, bytes) {
      let fd: number;
      try {
        fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
      } catch (error) {
        return { ...failed(error), step: "open" };
      }
      try {
        if (fstatSync(fd).size < offset) return { is: "past-end" };
        writeAll(fd, bytes, offset);
        fsyncSync(fd);
        const end = offset + bytes.length;
        if (fstatSync(fd).size > end) {
          ftruncateSync(fd, end);
          fsyncSync(fd);
        }
        return { is: "ok" };
      } catch (error) {
        return { ...failed(error), step: "write" };
      } finally {
        closeSync(fd);
      }
    },
    remove(path) {
      try {
        unlinkSync(path);
      } catch (error) {
        return code(error) === "ENOENT" ? { is: "absent" } : failed(error);
      }
      return { is: "ok" };
    },
    removeTree(path) {
      try {
        rmSync(path, { recursive: true, force: true });
      } catch (error) {
        return failed(error);
      }
      return { is: "ok" };
    },
  };
}
