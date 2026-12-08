/** The marker check of P1 design 3.4: where under a data folder a text, or bytes, can be found. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The files under `folder` that hold `marker`, a text in UTF-8 or UTF-16, by their path from it. A
 * running app renames and removes files: a scan that meets one gone since it was listed starts again,
 * so that the answer is always of a listing read whole.
 */
export function marked(folder: string, marker: string | Uint8Array): string[] {
  for (let left = 100; ; left--) {
    try {
      return scan(folder, marker);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || left === 0) throw error;
    }
  }
}

function scan(folder: string, marker: string | Uint8Array): string[] {
  const forms =
    typeof marker === "string"
      ? [Buffer.from(marker), Buffer.from(marker, "utf16le")]
      : [Buffer.from(marker)];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => {
      const bytes = readFileSync(file);
      return forms.some((form) => bytes.includes(form));
    })
    .map((file) => file.slice(folder.length + 1));
}
