/**
 * Where a window that is not the main one opens (P10 design 4.10): on the main window's screen,
 * centred, the next of a kind with one per value beside the one
 * before it. On rectangles alone; `windows.ts` reads the screens.
 */
import type { Rectangle } from "electron";

/**
 * How far from the middle of its screen, in points, a window still counts as centred when its page sets its height: the screen's work area
 * moves by a point or two while an app starts (679 then 677 high on the CI runner), which moves the middle by up to a point and a half
 * with the rounding of a placement.
 */
export const CENTRED_WITHIN = 3;

/** The room left above a window placed at the top, which grows downward. */
const TOP_MARGIN = 40;
/** How far down and right of the one before it the next window of a kind opens. */
const CASCADE = 20;

/** The height a window opens at: the one it asks, cut to the area where it is taller, and never below its least. */
export const heightIn = (area: { height: number }, height: number, least: number): number =>
  Math.max(least, Math.min(height, area.height));

/** The top left of a window of `size` in `area`: centred, or under its top. One larger than the area keeps its top left in it. */
export function placeIn(
  area: Rectangle,
  [width, height]: [number, number],
  rule: "centred" | "top" = "centred",
): { x: number; y: number } {
  const x = Math.max(area.x, Math.round(area.x + (area.width - width) / 2));
  const y =
    rule === "top"
      ? area.y + TOP_MARGIN
      : Math.max(area.y, Math.round(area.y + (area.height - height) / 2));
  return { x, y };
}

/** The top left of a window of `size` opened after the one at `prior`, kept on `area`. */
export function cascadeFrom(
  prior: { x: number; y: number },
  [width, height]: [number, number],
  area: Rectangle,
): { x: number; y: number } {
  const kept = (at: number, from: number, room: number) =>
    Math.max(from, Math.min(at, from + room));
  return {
    x: kept(prior.x + CASCADE, area.x, area.width - width),
    y: kept(prior.y + CASCADE, area.y, area.height - height),
  };
}
