/**
 * Which way a table is drawn in its column (`TableFit`, and the `ViewThatFits` of `TableCard`), with no DOM and
 * no React so that Node tests it. Every width is a column's text, without the room around it.
 */

/** Between two columns' text (`TableFit.spacing`): the 8 at each side of a cell in `view.css`. */
const SPACING = 16;
/** A column that wraps is not made narrower than this, about 12 characters (`TableFit.floorWidth`). */
const FLOOR = 90;
/** A preview's last column stays clear of the fade (24) where it reaches past the card's padding (12). */
const RESERVE = 12;
/** Half a point of slack: a width the engine measured can be a rounding wider than the room it came from. */
const SLACK = 0.5;

const sum = (widths: readonly number[]): number =>
  widths.reduce((total, width) => total + width, 0);
/** `widths` side by side with the gaps between them. */
const extent = (widths: readonly number[]): number =>
  sum(widths) + SPACING * Math.max(widths.length - 1, 0);

/** How many columns a preview draws in `width`: the first, then each next one while it fits whole at its natural width with `reserve` kept free. */
export function columnsDrawn(natural: readonly number[], width: number, reserve = 0): number {
  let count = 1;
  while (count < natural.length && extent(natural.slice(0, count + 1)) <= width - reserve + SLACK)
    count++;
  return count;
}

/** A preview's footer for `hidden` columns left out. */
export function previewLabel(hidden: number): string {
  if (hidden === 0) return "Open table";
  return `+${hidden} ${hidden === 1 ? "column" : "columns"} · Open table`;
}

/** `whole`: as the engine lays it out. `squeezed`: wrapped, the `floored` columns no narrower than the floor and the others unwrapped. `preview`: the first `drawn` columns and a footer. */
export type Fit =
  | { is: "whole" }
  | { is: "squeezed"; floored: boolean[] }
  | { is: "preview"; drawn: number };

/** How a table of columns this wide, unwrapped, is drawn in `width`. A column's floor is the lesser of `FLOOR` and its natural width. */
export function fitOf(natural: readonly number[], width: number): Fit {
  const floors = natural.map((one) => Math.min(one, FLOOR));
  if (extent(floors) > width + SLACK)
    return { is: "preview", drawn: columnsDrawn(natural, width, RESERVE) };
  if (extent(natural) <= width + SLACK) return { is: "whole" };
  return { is: "squeezed", floored: natural.map((one) => one > FLOOR) };
}
