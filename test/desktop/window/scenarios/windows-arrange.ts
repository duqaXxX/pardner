import { BrowserWindow, Menu, type MenuItem, screen } from "electron";
import type { Content } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { pairWindows } from "../app-windows.ts";
import { ID, opening } from "../contents.ts";
import { waitFor } from "../wait.ts";

const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
const KEYS = ["01", "02", "03", "04", "05"].map(keyOf);

/**
 * `Arrange Thread Windows` on a real app (#571, point 4): the item follows the count of open thread windows, and its press tiles the
 * windows that are on the screen of the window in front, not minimised, in full screen or zoomed. The screens are two fakes of a work
 * area each; the states a hidden window cannot be in are said.
 */
export default async function (running: Running) {
  await pairWindows(running);
  const main = running.window;
  const alive = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  const open = async (key: string) => {
    const had = new Set(alive());
    const asked: Content = { kind: "thread", channel: ID, thread: key };
    await main.webContents.executeJavaScript(`${opening(asked)}.then(() => true)`);
    await waitFor("the new window", () => alive().some((window) => !had.has(window)));
    return alive().find((window) => !had.has(window)) as BrowserWindow;
  };
  const find = (label: string): MenuItem => {
    const search = (list: MenuItem[]): MenuItem | undefined => {
      for (const item of list) {
        if (item.label === label) return item;
        const inner = item.submenu && search(item.submenu.items);
        if (inner) return inner;
      }
      return undefined;
    };
    const found = search(Menu.getApplicationMenu()?.items ?? []);
    if (!found) throw new Error(`no item ${label}`);
    return found;
  };
  // The menu is drawn again by `setApplicationMenu`: the item is read after the count has reached it.
  const arrangeIsOn = () => find("Arrange Thread Windows").enabled;
  /** A press as the menu makes it, with the window in front. */
  const press = (front: BrowserWindow | undefined) =>
    (find("Arrange Thread Windows").click as unknown as (...of: unknown[]) => void)(
      {},
      front,
      front?.isDestroyed() === false ? front.webContents : undefined,
    );

  // Two screens, side by side; a window is on the right one when its centre is.
  const left = { x: 0, y: 25, width: 1500, height: 875 };
  const right = { x: 1500, y: 0, width: 1920, height: 1080 };
  let small = false;
  screen.getDisplayMatching = (bounds) => {
    const onRight = bounds.x + bounds.width / 2 >= right.x;
    const workArea = onRight ? right : small ? { ...left, height: 700 } : left;
    return { id: onRight ? 2 : 1, workArea } as Electron.Display;
  };
  const rects = (list: BrowserWindow[]) => list.map((window) => window.getBounds());
  const at = (window: BrowserWindow, x: number, y = 100) =>
    window.setBounds({ x, y, width: 400, height: 500 });
  main.setBounds({ x: 50, y: 50, width: 1100, height: 700 });

  const counts: Record<number, boolean> = { 0: arrangeIsOn() };
  const made: BrowserWindow[] = [];
  for (const [i, key] of KEYS.entries()) {
    made.push(await open(key));
    const fits = i + 1 >= 2 && i + 1 <= 4;
    await waitFor(`the item for ${i + 1} windows`, () => arrangeIsOn() === fits);
    counts[i + 1] = arrangeIsOn();
  }
  const [a, b, c, d, e] = made as [
    BrowserWindow,
    BrowserWindow,
    BrowserWindow,
    BrowserWindow,
    BrowserWindow,
  ];
  // Two end, by any means, and the item follows.
  e.destroy();
  d.destroy();
  await waitFor("two windows to end", () => e.isDestroyed() && d.isDestroyed());
  await waitFor("the item for three windows", () => arrangeIsOn());
  counts[3] = arrangeIsOn();
  /** The three windows side by side on the first screen, none tiled. */
  const reset = () => {
    for (const [i, window] of [a, b, c].entries()) at(window, 100 + i * 10);
  };

  // Three windows, the main window in front: three columns on its screen.
  reset();
  press(main);
  const columns = rects([a, b, c]);

  // The tiles go by where the windows are, not by when they were opened: the first opened is on the right and takes the right tile.
  at(a, 300);
  at(b, 200);
  at(c, 100);
  press(main);
  const rightToLeft = rects([a, b, c]);
  // Two windows, the first opened on the right.
  reset();
  at(a, 300);
  b.isMinimized = () => true;
  press(main);
  const twoSwapped = rects([a, c]);
  b.isMinimized = () => false;
  // Two at the same x: the higher one goes first.
  reset();
  at(a, 100, 300);
  at(c, 100, 100);
  b.isMinimized = () => true;
  press(main);
  const sameX = rects([a, c]);
  b.isMinimized = () => false;

  // The press reads the set again: a minimised window stays where it is and the other two are halves.
  reset();
  b.isMinimized = () => true;
  press(main);
  const minimised = { tiled: rects([a, c]), left: b.getBounds() };
  b.isMinimized = () => false;
  // The same for one in full screen, and for a zoomed one.
  reset();
  b.isFullScreen = () => true;
  press(main);
  const fullScreen = { tiled: rects([a, c]), left: b.getBounds() };
  b.isFullScreen = () => false;
  reset();
  c.isMaximized = () => true;
  press(main);
  const zoomed = { tiled: rects([a, b]), left: c.getBounds() };
  c.isMaximized = () => false;

  // A window on the other screen is left alone, and those on the front window's screen are arranged.
  reset();
  at(c, 1600);
  press(a);
  const otherScreen = { tiled: rects([a, b]), left: c.getBounds() };
  // With the front window on the other screen its one thread window is no set: nothing moves.
  reset();
  at(c, 1600);
  const was = rects([a, b, c]);
  press(c);
  const alone = { was, now: rects([a, b, c]) };

  // Four windows on a screen where two by two is under 400 high: nothing moves, and on a taller one they are tiled.
  const f = await open(KEYS[3] as string);
  reset();
  at(f, 130);
  const four = [a, b, c, f];
  small = true;
  const unfitting = rects(four);
  press(main);
  const tooSmall = { was: unfitting, now: rects(four) };
  small = false;
  press(main);
  const fits = rects(four);

  // Four tiled two by two stay as they are: pressing again moves none of them.
  const tiled = rects(four);
  press(main);
  const retiled = rects(four);

  // Mixed: `a` and `f` are the two highest, left to right, and `c` and `b` the others, at one left edge top to bottom.
  at(a, 100, 100);
  at(f, 900, 150);
  at(c, 100, 300);
  at(b, 100, 500);
  press(main);
  const mixed = rects(four);

  // A tie on the top: `a` and `f` stand at 100 and take the top row, `b` and `c` at 500 the bottom one.
  at(a, 100, 100);
  at(b, 100, 500);
  at(c, 900, 500);
  at(f, 900, 100);
  press(main);
  const tied = rects(four);

  // No window in front, or one that has ended.
  reset();
  at(f, 130);
  const idle = rects(four);
  press(undefined);
  press(e);
  const nobody = { was: idle, now: rects(four) };
  return {
    counts,
    columns,
    rightToLeft,
    twoSwapped,
    sameX,
    minimised,
    fullScreen,
    zoomed,
    otherScreen,
    alone,
    tooSmall,
    fits,
    tiled,
    retiled,
    mixed,
    tied,
    nobody,
  };
}
