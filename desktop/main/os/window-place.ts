/**
 * Where a window that is not the main one opens (P10 design 4.10): on the main window's screen,
 * centred, as Swift's (`Placement.swift`), the next of a kind with one per value beside the one
 * before it. On rectangles alone; `windows.ts` reads the screens.
 */
import type { Rectangle } from "electron";

/** The room left above a window placed at the top, which grows downward (Swift's `MainScreen.topMargin`). */
const TOP_MARGIN = 40;
/** How far down and right of the one before it the next window of a kind opens. */
const CASCADE = 20;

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
