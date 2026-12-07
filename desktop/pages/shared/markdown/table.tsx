import { Runs } from "./inline.tsx";
import { isNumeric, type Table as TableData } from "./tree.ts";

/**
 * A table as a card (`TableCard`): the header row on a faint ground across the card, a rule under each row but the
 * last, a column of numbers aligned right with its digits at one width. It takes the column's width and its cells
 * wrap; a table whose columns cannot fit scrolls inside its card by the shared `.scroll` class, where the Swift
 * view shows a preview that opens the table in a window of its own.
 */
export function Table({ table, links }: { table: TableData; links: readonly string[] }) {
  const numeric = Array.from({ length: table.columns }, (_, column) => isNumeric(table, column));
  const [head = [], ...body] = table.rows;
  const cells = (row: typeof head, Cell: "th" | "td") =>
    row.map((inlines, column) => (
      <Cell
        // biome-ignore lint/suspicious/noArrayIndexKey: a table's columns are fixed by its header
        key={column}
        scope={Cell === "th" ? "col" : undefined}
        className={numeric[column] ? "pd-md-numeric" : undefined}
      >
        <Runs inlines={inlines} links={links} />
      </Cell>
    ));
  return (
    <div className="pd-md-table scroll">
      <table>
        <thead>
          <tr>{cells(head, "th")}</tr>
        </thead>
        <tbody>
          {body.map((row, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are replaced with their text
            <tr key={at}>{cells(row, "td")}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
