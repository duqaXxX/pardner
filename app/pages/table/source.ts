/**
 * What the table window reads from its content: the table that is piece `piece` of a text, its
 * title, and the Markdown `Copy` rebuilds from its cells, since the reading keeps no range of the source. No DOM.
 */
import { longestBackticks } from "../../../src/text.ts";
import { autolinkReader } from "../shared/markdown/autolinks.ts";
import { parse } from "../shared/markdown/parse.ts";
import { FILE_BOUNDS, type Inline, type Table, textOf } from "../shared/markdown/tree.ts";

/**
 * The table and the addresses of its links, undefined where `piece` is no table of `text`. The window opens from a
 * message or from a file in the viewer, so the text is read up to a file's bounds, which read a message the same; a
 * `file`'s is read as its preview reads it, which numbers the pieces otherwise.
 */
export function tableOf(
  text: string,
  piece: number,
  file?: boolean,
): { table: Table; links: readonly string[] } | undefined {
  // A message and a file are both refused past the bound of addresses, so a text that opened this window is read again within it.
  const decision = parse(text, FILE_BOUNDS, file);
  if (decision.type !== "read") return undefined;
  const body = decision.pieces[piece]?.body;
  return body?.type === "table" ? { table: body.table, links: decision.links } : undefined;
}

/** The first three header cells, or "Table". */
export function titleOf(table: Table): string {
  const cells = (table.rows[0] ?? [])
    .slice(0, 3)
    .map(textOf)
    .filter((cell) => cell !== "");
  return cells.length === 0 ? "Table" : cells.join(", ");
}

/** An `&` that a reader would take for the start of a character reference (`&lt;`, `&#38;`). */
const REFERENCE = /&(?=#?\w+;)/g;

const plain = (text: string): string =>
  text.replace(/[\\`*_[\]<>~]/g, "\\$&").replace(REFERENCE, "\\&");

/**
 * Text outside a link, escaped except from a bare address up to the next blank: the reader may leave an address as
 * it stands (`localhost`, an IP), where nothing is read as Markdown and a backslash added would stay.
 */
function escaped(text: string): string {
  const autolinkAt = autolinkReader(text);
  let out = "";
  let done = 0;
  for (let pos = 0; pos < text.length; pos++) {
    if (text[pos] !== ":" && text[pos] !== "w") continue;
    const found = autolinkAt(pos);
    if (!found || found.start < done) continue;
    let end = found.end;
    while (end < text.length && !/[ \t\v\f\r\n]/.test(text[end] ?? "")) end++;
    out += plain(text.slice(done, found.start)) + text.slice(found.start, end);
    done = end;
    pos = end - 1;
  }
  return out + plain(text.slice(done));
}

/** A code span: its fence one backtick longer than the longest run inside, padded where the text begins or ends with a backtick. */
function codeSpan(text: string): string {
  const fence = "`".repeat(longestBackticks(text) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/**
 * A cell as it is written in a table row: a code span in backticks, a link as `[text](address)`, what Markdown
 * would read as something else escaped, a pipe too. Emphasis and strikethrough are not written back, so the runs they cut are
 * joined: a link is one link whatever it holds.
 */
function sourceOf(cell: readonly Inline[], links: readonly string[]): string {
  let out = "";
  for (let at = 0; at < cell.length; ) {
    const link = cell[at]?.link;
    let label = "";
    while (at < cell.length && cell[at]?.link === link) {
      const code = cell[at]?.code !== undefined;
      let text = "";
      for (
        ;
        at < cell.length && cell[at]?.link === link && (cell[at]?.code !== undefined) === code;
        at++
      )
        text += cell[at]?.text ?? "";
      const line = text.replaceAll("\n", " ");
      // No address is looked for inside a link's brackets: its label is escaped whole.
      label += code ? codeSpan(line) : link === undefined ? escaped(line) : plain(line);
    }
    const address = link === undefined ? undefined : links[link];
    if (address === undefined) {
      out += label;
      continue;
    }
    // A "!" right before a link would make it an image.
    if (out.endsWith("!")) out = `${out.slice(0, -1)}\\!`;
    const target = address
      .replace(REFERENCE, "&amp;")
      .replaceAll("(", "%28")
      .replaceAll(")", "%29");
    out += `[${label}](${target})`;
  }
  return out.replaceAll("|", "\\|");
}

/** The table as Markdown, rebuilt from its cells. */
export function markdownOf(table: Table, links: readonly string[]): string {
  const [head = "", ...body] = table.rows.map(
    (row) => `| ${row.map((cell) => sourceOf(cell, links)).join(" | ")} |`,
  );
  return [head, `|${"---|".repeat(table.columns)}`, ...body].join("\n");
}
