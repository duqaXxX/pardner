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

/** A file name for the save panel: a slash or a NUL would name a folder, and `.` or `..` is no name. */
export function safeName(name: string): string {
  return /^\.\.?$/.test(name) ? "_" : name.replace(/[/\0]/g, "_");
}
