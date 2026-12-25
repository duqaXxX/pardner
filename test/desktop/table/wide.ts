/** The synthetic tables of the window tests, among them one too wide for any column a message has. */

/** One row of a table's source. */
export const row = (cells: string[]) => `| ${cells.join(" | ")} |`;

/** A table of `columns` columns of `cell`, a header and `rows - 1` body rows. */
export function grid(columns: number, cell: string, rows = 3): string {
  const header = Array.from({ length: columns }, (_, n) => `h${n}`);
  const body = Array.from({ length: rows - 1 }, () => row(Array(columns).fill(cell)));
  return [row(header), row(Array(columns).fill("---")), ...body].join("\n");
}

export const WORD = "abcdefghijklmnopqrst";
export const WIDE = grid(20, WORD);
