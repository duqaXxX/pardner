/**
 * The measuring of the tables' columns, all those that ask at once in one pass. Reading a width after a write lays
 * the whole document out again, so tables measured one by one cost the square of their number: a file of 2,500
 * froze the viewer for 27 s (measured 2026-12-11, Electron 45.6.1).
 */

/** A table that asks: its card, and what takes the card's width and each column's text width unwrapped. */
export interface Asked {
  card: HTMLElement;
  measured(width: number, columns: number[]): void;
}

/** One pass: every card's width, then every table laid out unwrapped for the reading, then as it was. */
export function measure(asked: readonly Asked[]): void {
  const found = asked.flatMap(({ card, measured }) => {
    const width = card.clientWidth;
    const grid = card.querySelector("table");
    // A card that is not displayed has no width to fit.
    return width === 0 || grid === null ? [] : [{ width, grid, measured }];
  });
  for (const { grid } of found) grid.classList.add("pd-md-measure");
  const columns = found.map(({ grid }) =>
    [...(grid.tHead?.rows[0]?.cells ?? [])].map((cell) => {
      const { paddingLeft, paddingRight } = getComputedStyle(cell);
      return (
        cell.getBoundingClientRect().width -
        Number.parseFloat(paddingLeft) -
        Number.parseFloat(paddingRight)
      );
    }),
  );
  for (const { grid } of found) grid.classList.remove("pd-md-measure");
  for (const [at, { width, measured }] of found.entries()) measured(width, columns[at] ?? []);
}
