/**
 * How the viewer draws a file: the bytes decide, whatever the file was named or its sender said,
 * and the name only tells Markdown from other text. The words of a type come from the extension, since a page has no system type names.
 */
import { isQuickLookName, viewerName } from "../../../viewer-name.ts";
import { imageType } from "../../shared/files/rules.ts";
import { parse } from "../../shared/markdown/parse.ts";
import { type Decision, FILE_BOUNDS } from "../../shared/markdown/tree.ts";

export type Content =
  | { readonly is: "image"; readonly type: string }
  /** `read` is the text read as Markdown, once: the card draws it from this. */
  | {
      readonly is: "markdown";
      readonly text: string;
      readonly read: Extract<Decision, { type: "read" }>;
    }
  | { readonly is: "text"; readonly text: string }
  /** The name card; `quickLook` where macOS's Quick Look may be given the file. */
  | { readonly is: "other"; readonly quickLook: boolean };

/** `bytes` as UTF-8, undefined where they are not. */
export function utf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** What `bytes` are drawn as; `image` false for bytes whose image the engine could not decode. */
export function contentOf(bytes: Uint8Array, name: string, image = true): Content {
  const type = image ? imageType(bytes) : undefined;
  if (type !== undefined) return { is: "image", type };
  const text = bytes.includes(0) ? undefined : utf8(bytes);
  if (text !== undefined) {
    // A file past either bound of the reading is drawn as text, never in the Markdown view's refused form.
    if (bytes.length <= FILE_BOUNDS.characters && /\.(?:md|markdown)$/i.test(name)) {
      // The viewer has no error boundary: a reader that fails leaves the file readable as text.
      try {
        const read = parse(text, FILE_BOUNDS, true);
        if (read.type === "read") return { is: "markdown", text, read };
      } catch {}
    }
    return { is: "text", text };
  }
  // The name the file would be written under is the one judged.
  return { is: "other", quickLook: isQuickLookName(viewerName(name)) };
}

/** The size of a piece of a long text, in UTF-16 units. */
const PIECE = 32_000;

/**
 * `text` in pieces that the page lays out one by one, each cut at a line feed that the end of its block stands for: joined by line feeds they
 * are `text`. A line longer than a piece is not cut.
 */
export function textChunks(text: string): string[] {
  const chunks: string[] = [];
  let from = 0;
  // A piece never ends on a line feed, whose empty line the end of a block would not draw.
  const before = (cut: number) => {
    while (cut > from && text[cut - 1] === "\n") cut--;
    return cut;
  };
  while (text.length - from > PIECE) {
    let cut = before(text.lastIndexOf("\n", from + PIECE));
    if (cut <= from) cut = before(text.indexOf("\n", from + PIECE));
    if (cut <= from) break;
    chunks.push(text.slice(from, cut));
    from = cut + 1;
  }
  chunks.push(text.slice(from));
  return chunks;
}

/** By extension, lower case. A `Map`: a name's extension is another device's text. */
const KINDS = new Map(
  Object.entries({
    png: "PNG image",
    jpg: "JPEG image",
    jpeg: "JPEG image",
    gif: "GIF image",
    webp: "WebP image",
    heic: "HEIC image",
    tif: "TIFF image",
    tiff: "TIFF image",
    svg: "SVG image",
    pdf: "PDF document",
    doc: "Word document",
    docx: "Word document",
    xls: "Excel spreadsheet",
    xlsx: "Excel spreadsheet",
    ppt: "PowerPoint presentation",
    pptx: "PowerPoint presentation",
    odt: "OpenDocument text",
    rtf: "RTF document",
    zip: "ZIP archive",
    gz: "GZip archive",
    tar: "Tar archive",
    txt: "Plain text",
    log: "Log file",
    md: "Markdown",
    markdown: "Markdown",
    csv: "CSV table",
    json: "JSON file",
    xml: "XML file",
    html: "HTML document",
    htm: "HTML document",
    mp3: "MP3 audio",
    mp4: "MP4 video",
    mov: "QuickTime movie",
  }),
);

/** The words of the type of `name`, or the type as sent for an extension with none. */
export function typeWords(name: string, type: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? KINDS.get(name.slice(dot + 1).toLowerCase()) : undefined) ?? type;
}
