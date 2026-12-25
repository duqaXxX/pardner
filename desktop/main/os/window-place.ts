/**
 * Where a window that is not the main one opens (P10 design 4.10): on the screen of the window it is
 * placed by (the main one, or the thread's window that asked for it, #115), centred, the next of a
 * kind with one per value beside the one before it. On rectangles alone; the files that place the windows read the screens.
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

/** `at` moved into the run of `room` points from `from`; `from` where there is no room. */
export const kept = (at: number, from: number, room: number) =>
  Math.max(from, Math.min(at, from + room));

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

/** A window of `size` centred over `over` and kept whole on `area`: moved in, and cut where it is larger than the area. */
export function centredOver(
  over: Rectangle,
  [width, height]: [number, number],
  area: Rectangle,
): Rectangle {
  const fit = (from: number, size: number, start: number, room: number) => {
    const cut = Math.min(size, room);
    return [kept(from, start, room - cut), cut] as const;
  };
  const [x, w] = fit(Math.round(over.x + (over.width - width) / 2), width, area.x, area.width);
  const [y, h] = fit(Math.round(over.y + (over.height - height) / 2), height, area.y, area.height);
  return { x, y, width: w, height: h };
}

/** The top left of a window of `size` opened after the one at `prior`, kept on `area`. */
export function cascadeFrom(
  prior: { x: number; y: number },
  [width, height]: [number, number],
  area: Rectangle,
): { x: number; y: number } {
  return {
    x: kept(prior.x + CASCADE, area.x, area.width - width),
    y: kept(prior.y + CASCADE, area.y, area.height - height),
  };
}
