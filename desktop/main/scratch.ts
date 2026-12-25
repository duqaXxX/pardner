/**
 * A folder of the app's own, under `root`, for the files a system tool or panel reads: a folder for each
 * use, which the owner alone may open and which goes with its use; `sweep` removes what a run that ended
 * midway left.
 */
import { rmSync } from "node:fs";
import { chmod, mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";

export interface Scratch {
  /** A new folder under the root, whose name starts with the prefix, both of mode 0700. */
  make(): Promise<string>;
  /** Removes `folder` and what it holds; never throws. */
  remove(folder: string): void;
  /** Removes the root and every folder under it; never throws. */
  sweep(): void;
}

/** The folders under `root`, each named from `prefix`; nothing is made or removed until asked. */
export function createScratch(root: string, prefix: string): Scratch {
  // A removal can meet a file being written under it (ENOTEMPTY): it never fails its caller, and the
  // sweep takes what is left.
  const remove = (folder: string) => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {}
  };
  return {
    async make() {
      await mkdir(root, { recursive: true, mode: 0o700 });
      await chmod(root, 0o700);
      return mkdtemp(join(root, prefix));
    },
    remove,
    sweep: () => remove(root),
  };
}
