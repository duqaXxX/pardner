import { rmSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Results } from "../../app/host-interface.ts";
import { Refusal } from "../../app/main/router.ts";
import { runWithin } from "./computer-name.ts";

const SIPS = "/usr/bin/sips"; // by its path, and run with no shell
const LIMIT_MS = 30_000; // for each run: the input is at most 32 MB
const MIN_SIDE = 16;
const MAX_SIDE = 1024; // more than the page keeps of a picture

type Answer = Results["picture:convert"];
const UNREADABLE: Answer = { is: "refused", why: "unreadable" };

/**
 * The pictures Chromium cannot decode, HEIC and TIFF among them (P9 design 4.5): `sips`, part of
 * macOS, reads the owner's picked file in a program of its own and writes it as a PNG. The two files
 * are in a folder of the conversion's own under `root`, gone with the answer; `sweep` removes what a
 * run that ended midway left, at launch and quit.
 */
export function createPictures(
  root: string,
  run: typeof runWithin = runWithin,
): { convert(bytes: Uint8Array): Promise<Answer>; sweep(): void } {
  // A removal can meet the file `sips` is writing under it (ENOTEMPTY): it never fails its caller,
  // and the sweep takes what is left.
  const remove = (folder: string) => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {}
  };

  /** The picture of the file `input`, which `sips` may fail to read, as a PNG at `output`. */
  const converted = async (input: string, output: string): Promise<Answer> => {
    const printed = await run(SIPS, ["-g", "pixelWidth", "-g", "pixelHeight", input], LIMIT_MS);
    // `sips` ends with 0 for a file it cannot read: it prints `<nil>` for a size, or no size at all.
    const side = (name: string) => Number(printed.match(new RegExp(`${name}: (\\d+)`))?.[1]);
    const sides = [side("pixelWidth"), side("pixelHeight")];
    if (sides.some(Number.isNaN)) return UNREADABLE;
    if (Math.min(...sides) < MIN_SIDE) return { is: "refused", why: "too-small" };
    // `-Z` also enlarges, so it is given for a larger picture alone.
    const shrink = Math.max(...sides) > MAX_SIDE ? ["-Z", String(MAX_SIDE)] : [];
    await run(SIPS, ["-s", "format", "png", ...shrink, input, "--out", output], LIMIT_MS);
    // A skipped file also ends with 0 and leaves no output: the read then fails.
    return { is: "png", bytes: new Uint8Array(await readFile(output)) };
  };

  return {
    async convert(bytes) {
      let folder: string | undefined;
      try {
        let input: string;
        try {
          await mkdir(root, { recursive: true, mode: 0o700 });
          await chmod(root, 0o700);
          folder = await mkdtemp(join(root, "c-"));
          input = join(folder, "in");
          await writeFile(input, bytes, { flag: "wx", mode: 0o600 });
        } catch {
          // The error of the disk names the folder: the page hears only that it failed.
          throw new Refusal("picture:convert", "not converted");
        }
        return await converted(input, join(folder, "out.png")).catch(() => UNREADABLE);
      } finally {
        if (folder !== undefined) remove(folder);
      }
    },
    sweep: () => remove(root),
  };
}
