import { isAbsolute, normalize } from "node:path/posix";

/**
 * The address a link opens: `https:` and `http:` alone (design 4.1, layer 6), as the parser
 * normalises it, never the string the page sent. Undefined for anything else, `file:`,
 * `javascript:` and `data:` included.
 */
export function checkedLink(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether `path` is what a `file` window may name: absolute, already normalised (which leaves no
 * `..` segment: normalising collapses each), no NUL, at most 4096 units. The main process reads no
 * such file (the bot's host does, through the link): this only guarantees what the window will name.
 */
export function checkedPath(path: string): boolean {
  return (
    path.length >= 1 &&
    path.length <= 4096 &&
    !path.includes("\0") &&
    isAbsolute(path) &&
    normalize(path) === path
  );
}

/** A file name for the save panel: a slash or a NUL would name a folder, and `.` or `..` is no name. */
export function safeName(name: string): string {
  return /^\.\.?$/.test(name) ? "_" : name.replace(/[/\0]/g, "_");
}
