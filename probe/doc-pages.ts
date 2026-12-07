/**
 * How the probe reads a document that is split into pages: `docs/limits.md` links the pages of its
 * tables as `limits/<name>.md`, and a reader reads those pages, in the order the index links them.
 * The same helpers read a table's rows the way GitHub splits them, and cut the `[More](#...)` link
 * a long cell ends with. A table counts where it stands, also indented inside a list item.
 */
import { basename, dirname, resolve, sep } from "node:path";

/** A table of a document: its header cells and its data rows. */
export interface Table {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/** The cells of a table row: split at every `|` that is not escaped, trimmed, bars at the ends dropped. */
export function cellsOf(row: string): string[] {
  const parts = row.split(/(?<!\\)\|/);
  const last = parts.at(-1)?.trim() ?? "";
  // A row may lack its closing bar; the part before the first bar is empty.
  return parts.slice(1, last === "" ? -1 : undefined).map((cell) => cell.trim());
}

/**
 * The tables of a text: each run of lines that start with `|` (after any indent: a table may stand
 * inside a list item) outside a fenced block, its header, then its rows.
 */
export function tablesOf(text: string): Table[] {
  const tables: Table[] = [];
  let lines: string[] = [];
  const close = () => {
    const [header, , ...rows] = lines;
    if (header !== undefined) tables.push({ header: cellsOf(header), rows: rows.map(cellsOf) });
    lines = [];
  };
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const row = line.trimStart();
    if (!fenced && row.startsWith("|")) lines.push(row);
    else close();
  }
  close();
  return tables;
}

/** A cell without the ` [More](#anchor)` link that a long cell ends with. */
export function withoutMore(cell: string): string {
  return cell.replace(/ \[More\]\(#[^)\s]*\)$/, "");
}

/** The text without its fenced blocks and code spans, whose links are examples and not links. */
function withoutCode(text: string): string {
  return text
    .replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm, "")
    .replace(/(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g, "");
}

/**
 * The pages a document links in the folder named after it (`limits.md` links `limits/<name>.md`):
 * the absolute paths, once each, in the order of their first link in `text`. A target counts as the
 * file it names, resolved from the folder of `path` (`limits/a.md`, `./limits/a.md`,
 * `<limits/a.md>` and `../docs/limits/a.md` are one page); a link in a code span is an example.
 */
export function pagesOf(path: string, text: string): string[] {
  const folder = resolve(dirname(path), basename(path).replace(/\.md$/, ""));
  const found = new Set<string>();
  for (const [, angled, bare] of withoutCode(text).matchAll(
    /\[[^\]]*\]\(\s*(?:<([^>]+)>|([^)\s]+))[^)]*\)/g,
  )) {
    const target = (angled ?? bare ?? "").split("#")[0] ?? "";
    if (!target.endsWith(".md") || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    const page = resolve(dirname(path), target);
    if (page.startsWith(folder + sep) && !page.slice(folder.length + 1).includes(sep)) {
      found.add(page);
    }
  }
  return [...found];
}

/** The text of `## heading` up to the next `## ` heading, or null when the page has no such section. */
export function sectionOf(text: string, heading: string): string | null {
  const marker = `## ${heading}\n`;
  if (!text.includes(marker)) return null;
  return ((text.split(marker)[1] ?? "").split("\n## ")[0] ?? "").replace(/\r$/gm, "");
}
