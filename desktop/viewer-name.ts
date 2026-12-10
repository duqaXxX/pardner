/**
 * The name a viewed file is previewed and saved under, and the web types Quick Look is never given.
 * Shared by the page and the main process: the page judges the name the main process writes.
 */
const encoder = new TextEncoder();
const size = (text: string) => encoder.encode(text).length;
/** The most UTF-8 bytes a file's name takes. */
const MAX = 255;
const none = (name: string) => name === "" || name === "." || name === "..";

/**
 * As the Swift app's `ViewerFile.fileName`: the last path part, at most 255 UTF-8 bytes with its
 * extension kept and no character cut in two; `file` when nothing is left. A NUL, which no file
 * name holds, is `_`.
 */
export function viewerName(name: string): string {
  const parts = name.replaceAll("\0", "_").split("/");
  const last = parts.findLast((part) => part !== "" && part !== ".") ?? "";
  if (none(last)) return "file";
  if (size(last) <= MAX) return last;
  const dot = last.lastIndexOf(".");
  let extension = dot > 0 ? last.slice(dot) : "";
  if (size(extension) >= MAX) extension = "";
  let room = MAX - size(extension);
  let stem = "";
  for (const { segment } of new Intl.Segmenter().segment(
    last.slice(0, last.length - extension.length),
  )) {
    room -= size(segment);
    if (room < 0) break;
    stem += segment;
  }
  const cut = stem + extension;
  return none(cut) ? "file" : cut;
}

/**
 * What macOS 27.2 maps to HTML, XHTML, SVG and web archives (measured 2026-12-09; neither Node nor
 * a page has the system's types): Quick Look would draw them outside every layer of design 4.1.
 */
const WEB = new Set("html htm shtml shtm xhtml xhtm xht svg svgz webarchive".split(" "));

/** Whether `name` (a `viewerName`) is of a web type, read without case as the volume reads it. */
export function isWebName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  // Upper case first, so that a letter such as the long s is the one it stands for.
  return (
    dot >= 0 &&
    WEB.has(
      name
        .slice(dot + 1)
        .toUpperCase()
        .toLowerCase(),
    )
  );
}
