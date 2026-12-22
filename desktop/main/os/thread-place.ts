/**
 * Where thread windows go (#571): a new one opens at the size and on the screen of the thread window the owner focused last, or of the
 * one that closed last (point 2); a zoomed or near-full-size one used last gives its screen alone and one closed last gives nothing, and `Arrange Thread Windows` tiles the open ones (point 4). On rectangles alone; `windows.ts` reads
 * the windows and the screens.
 */
import type { Rectangle } from "electron";
import { WINDOWS } from "../../../app/host-interface.ts";
import { cascadeFrom } from "./window-place.ts";

const LEAST = WINDOWS.thread.least;
/** A rectangle that covers this much of its screen's work area is a zoomed window's, not one the owner placed. */
const ZOOMED = { of: 9, over: 10 };
/** Less than this much of a remembered rectangle inside a work area counts as off every screen. */
const REACHABLE = { width: 64, height: 32 };

const overlap = (rect: Rectangle, area: Rectangle) => ({
  width: Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x),
  height: Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y),
});
const covered = (rect: Rectangle, area: Rectangle) => {
  const { width, height } = overlap(rect, area);
  return width > 0 && height > 0 ? width * height : 0;
};

/** The work area that holds most of `rect`, or undefined when none holds any of it. */
const screenOf = (rect: Rectangle, areas: Rectangle[]): Rectangle | undefined => {
  let best: Rectangle | undefined;
  for (const area of areas)
    if (covered(rect, area) > (best === undefined ? 0 : covered(rect, best))) best = area;
  return best;
};

/** Whether `rect` covers so much of `area` that it is a zoomed window's, not one the owner placed. */
const zoomed = (rect: Rectangle, area: Rectangle) =>
  covered(rect, area) * ZOOMED.over >= ZOOMED.of * area.width * area.height;

/** Where a new thread window goes: `bounds` when a size and a place are followed, else the work area `screen` alone, at the default size. */
export type ThreadPlace = { screen: Rectangle; bounds?: Rectangle };

/**
 * Where a new thread's window opens, or undefined when there is nothing to follow and it opens as any window does. `reference` is the
 * normal bounds of the open thread window focused last; `remembered` those of the last one closed; `areas` the work areas of the screens.
 * With a reference the window has its size and cascades from it. A reference that covers 90% of its work area is a zoomed window's
 * (`getNormalBounds` gives the zoomed rectangle for one zoomed then minimised): its size is dropped but not its screen, the window opens
 * there at the default size, and the remembered rectangle is not used. A reference on no screen at all is dropped whole. With only a
 * remembered rectangle the window takes its size and place, moved into the screen where it hangs over an edge; one that covers 90% of its
 * screen gives nothing. A remembered rectangle with less than 64 by 32 points inside any screen is off them all (a screen unplugged):
 * `getDisplayMatching` would name the nearest one instead.
 */
export function threadBounds(from: {
  reference?: Rectangle;
  remembered?: Rectangle;
  areas: Rectangle[];
}): ThreadPlace | undefined {
  const { reference, remembered, areas } = from;
  const area = reference === undefined ? undefined : screenOf(reference, areas);
  if (reference !== undefined && area !== undefined)
    return zoomed(reference, area)
      ? { screen: area }
      : { screen: area, bounds: fitted(reference, area, true) };
  if (remembered === undefined) return undefined;
  const on = areas.filter((one) => {
    const { width, height } = overlap(remembered, one);
    return width >= REACHABLE.width && height >= REACHABLE.height;
  });
  const home = screenOf(remembered, on);
  return home === undefined || zoomed(remembered, home)
    ? undefined
    : { screen: home, bounds: fitted(remembered, home, false) };
}

/** `rect`'s size cut to `area` and kept above the least, at its place or cascaded from it, kept whole on `area`. */
function fitted(rect: Rectangle, area: Rectangle, cascade: boolean): Rectangle {
  const width = Math.max(LEAST.width, Math.min(rect.width, area.width));
  const height = Math.max(LEAST.height, Math.min(rect.height, area.height));
  if (cascade) return { ...cascadeFrom(rect, [width, height], area), width, height };
  const kept = (at: number, from: number, room: number) =>
    Math.max(from, Math.min(at, from + room));
  return {
    x: kept(rect.x, area.x, area.width - width),
    y: kept(rect.y, area.y, area.height - height),
    width,
    height,
  };
}

/**
 * The tiles of `count` thread windows that fill `area`, left to right and top to bottom: two halves, three columns, or two by two.
 * Undefined for any other count, or when a tile would be below the least size of a thread window.
 */
export function tileFor(count: number, area: Rectangle): Rectangle[] | undefined {
  const [columns, rows] =
    count === 2 ? [2, 1] : count === 3 ? [3, 1] : count === 4 ? [2, 2] : [0, 0];
  if (columns === 0) return undefined;
  // The remainder of a division is spread, so that the tiles meet and cover the area to its last point.
  const cut = (start: number, room: number, parts: number, at: number) => {
    const from = start + Math.floor((room * at) / parts);
    return [from, start + Math.floor((room * (at + 1)) / parts) - from] as const;
  };
  const tiles: Rectangle[] = [];
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const [x, width] = cut(area.x, area.width, columns, column);
      const [y, height] = cut(area.y, area.height, rows, row);
      tiles.push({ x, y, width, height });
    }
  return tiles.some((tile) => tile.width < LEAST.width || tile.height < LEAST.height)
    ? undefined
    : tiles;
}

/**
 * `items` in the order they take the tiles of `tileFor`, by where each stands: left to right then top to bottom for two or three,
 * and for four the two highest are the top row and the others the bottom row, each row left to right, so that a grid already tiled stays.
 */
export function inTileOrder<T>(items: T[], boundsOf: (item: T) => Rectangle): T[] {
  const byX = (a: T, b: T) => boundsOf(a).x - boundsOf(b).x || boundsOf(a).y - boundsOf(b).y;
  if (items.length !== 4) return [...items].sort(byX);
  const byY = [...items].sort(
    (a, b) => boundsOf(a).y - boundsOf(b).y || boundsOf(a).x - boundsOf(b).x,
  );
  return [...byY.slice(0, 2).sort(byX), ...byY.slice(2).sort(byX)];
}
