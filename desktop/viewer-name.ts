/**
 * The name a viewed file is previewed and saved under, and the names Quick Look is given.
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

/** The extensions of the files Quick Look is given; a file of any other has its name card alone. */
const QUICK_LOOK = new Set(
  "pdf doc docx xls xlsx ppt pptx pages numbers key zip png jpg jpeg gif webp bmp tif tiff heic heif mp3 m4a aac wav aif aiff mp4 m4v mov".split(
    " ",
  ),
);

/** Whether Quick Look is given `name` (a `viewerName`): its extension, in either case, is listed. A leading dot starts none. */
export function isQuickLookName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  // ASCII letters alone are lowered into the list: no letter of another alphabet becomes one of it.
  const extension = name.slice(dot + 1);
  return dot > 0 && /^[a-z0-9]+$/i.test(extension) && QUICK_LOOK.has(extension.toLowerCase());
}
