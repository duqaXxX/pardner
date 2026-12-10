import { type CSSProperties, useId, useLayoutEffect, useRef, useState } from "react";
import { WINDOWS } from "../../../host-interface.ts";
import { Runs } from "./inline.tsx";
import { type Fit, fitOf, previewLabel } from "./table-fit.ts";
import { isNumeric, type Table as TableData } from "./tree.ts";

/** The room beside a cell's text at the card's two ends (`TableCard.pad`), as `view.css` pads it. */
const END = 12;

/** Whether this page's window may open another: where it may not, no preview stands for columns nothing could show. */
const opensWindows = (): boolean =>
  Object.values(WINDOWS).some(
    (kind) =>
      kind.origin === location.origin && (kind.may as readonly string[]).includes("window:open"),
  );

/** Each column's text width unwrapped: the table is laid out so for the reading, then as it was. */
function naturalWidths(table: HTMLTableElement): number[] {
  table.classList.add("pd-md-measure");
  const widths = [...(table.tHead?.rows[0]?.cells ?? [])].map((cell) => {
    const { paddingLeft, paddingRight } = getComputedStyle(cell);
    return (
      cell.getBoundingClientRect().width -
      Number.parseFloat(paddingLeft) -
      Number.parseFloat(paddingRight)
    );
  });
  table.classList.remove("pd-md-measure");
  return widths;
}

const WHOLE: Fit = { is: "whole" };

/** How the card's table fits the width it has, read before it is painted and again when the width or a font changes. */
function useFit(table: TableData, whole: boolean) {
  const card = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(WHOLE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another table in the same card is read again
  useLayoutEffect(() => {
    const element = card.current;
    if (whole || element === null || !opensWindows()) return;
    let read = 0;
    let frame = 0;
    const measure = () => {
      const width = element.clientWidth;
      const grid = element.querySelector("table");
      // A card that is not displayed has no width to fit.
      if (width === 0 || grid === null) return;
      read = width;
      setFit(fitOf(naturalWidths(grid), width - 2 * END));
    };
    measure();
    const observer = new ResizeObserver(() => {
      // On the next frame: the layout it chooses changes the card's height, which an observer may not do in its own turn.
      cancelAnimationFrame(frame);
      if (element.clientWidth !== read) frame = requestAnimationFrame(measure);
    });
    observer.observe(element);
    // A face that arrives after the first reading widens the columns.
    document.fonts.addEventListener("loadingdone", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [table, whole]);
  return { card, fit };
}

/**
 * A table as a card (`TableCard`): the header row on a faint ground across the card, a rule under each row but the
 * last, a column of numbers aligned right with its digits at one width. It takes the column's width and its cells
 * wrap, no column under its floor. A table whose columns cannot all fit is a preview: the columns that fit, a fade
 * and a footer, and a click anywhere on it opens the whole table in a window of its own (`openWhole`). The columns
 * it leaves out stay in the table past the card's edge, unseen, so that a copy of a selection holds them. In a
 * window that may open no other it scrolls inside its card by the shared `.scroll` class. `whole` is the table's
 * own window, which draws it at its natural widths with its cells at `size`.
 */
export function Table({
  table,
  links,
  openWhole,
  whole = false,
  size,
}: {
  table: TableData;
  links: readonly string[];
  openWhole?: () => void;
  whole?: boolean;
  size?: number;
}) {
  const numeric = Array.from({ length: table.columns }, (_, column) => isNumeric(table, column));
  const [head = [], ...body] = table.rows;
  const { card, fit } = useFit(table, whole);
  const hint = useId();
  const drawn = fit.is === "preview" ? fit.drawn : undefined;
  const preview = drawn !== undefined;
  /** A column's cells by what the fit does to them: wrapped no narrower than the floor or not at all, or left out of a preview. */
  const classOf = (column: number): string | undefined =>
    [
      numeric[column] ? "pd-md-numeric" : "",
      fit.is === "squeezed" ? (fit.floored[column] ? "pd-md-floored" : "pd-md-unwrapped") : "",
      drawn !== undefined && column >= drawn ? "pd-md-cut" : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const cells = (row: typeof head, Cell: "th" | "td") =>
    row.map((inlines, column) => (
      <Cell
        // biome-ignore lint/suspicious/noArrayIndexKey: a table's columns are fixed by its header
        key={column}
        scope={Cell === "th" ? "col" : undefined}
        className={classOf(column)}
      >
        <Runs inlines={inlines} links={links} inert={preview} />
      </Cell>
    ));
  const kind = whole
    ? " pd-md-table-whole"
    : preview
      ? " pd-md-table-preview"
      : fit.is === "squeezed"
        ? " pd-md-table-squeezed scroll"
        : " scroll";
  return (
    <div
      ref={card}
      className={`pd-md-table${kind}`}
      style={
        size === undefined ? undefined : ({ "--md-table-size": `${size - 1}px` } as CSSProperties)
      }
    >
      <div className="pd-md-table-view">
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
      {drawn !== undefined && (
        <>
          {/* Its box is stretched over the card (`view.css`): the whole preview is the button. */}
          <button
            type="button"
            className="pd-md-table-open"
            aria-describedby={hint}
            onClick={openWhole}
          >
            {previewLabel(table.columns - drawn)}
          </button>
          <span id={hint} className="pd-md-table-hint" hidden>
            Opens the whole table in a window
          </span>
        </>
      )}
    </div>
  );
}
