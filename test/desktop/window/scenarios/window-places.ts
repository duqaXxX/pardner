/**
 * Where real windows open (P10 design 4.10): on the main window's screen, New issue under its top,
 * the next window of a reply, a table or a file beside the one before it, and the main window where
 * it was left.
 */
import { type BrowserWindow, type Rectangle, screen } from "electron";
import type { Content } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows, pairWindows } from "../app-windows.ts";
import { CONTENT } from "../contents.ts";
import { waitFor } from "../wait.ts";

export default async function (running: Running, params?: { move: Rectangle }) {
  const { windows } = running;
  const main = running.window;
  // The second run of a pair says where the main window came up, and no more.
  if (params === undefined) return { main: main.getBounds() };

  await pairWindows(running);
  main.setBounds(params.move);
  const placed = main.getBounds();
  const workArea = () => screen.getDisplayMatching(placed).workArea;
  const area = workArea();
  // For a red run's message (issue #458): each window's size and bounds as `open` answered and again at the end, with the area
  // read at both times, so that a place one point off says whether the size, the area or the position moved.
  // The app places a window in the area as it is when the window opens, and a hosted runner's area moved by 2 points during
  // a run (681 to 679 points high, CI of 2026-12-12), so the area is read before and after each open too.
  const kept: Array<{ name: string; window: BrowserWindow; atOpen: Look; areas: Rectangle[] }> = [];
  type Look = { size: number[] | null; bounds: Rectangle | null };
  const look = (window: BrowserWindow): Look =>
    window.isDestroyed()
      ? { size: null, bounds: null }
      : { size: window.getSize(), bounds: window.getBounds() };
  /** Opens the content's window and answers its bounds, once its page is in. */
  const open = async (name: string, content: Content) => {
    const before = new Set(appWindows(running));
    const areaBefore = workArea();
    await windows.open(content);
    const areaAfter = workArea();
    const made = appWindows(running).find((window) => !before.has(window)) as BrowserWindow;
    const atOpen = look(made);
    kept.push({ name, window: made, atOpen, areas: [areaBefore, areaAfter] });
    return { window: made, bounds: made.getBounds() };
  };
  const reply = (title: string): Content => ({ kind: "reply", title, output: "output" });

  const form = (await open("form", CONTENT.form as Content)).bounds;
  const issue = (await open("issue", CONTENT.issue as Content)).bounds;
  const first = await open("reply", reply("one"));
  const second = await open("reply two", reply("two"));
  const third = await open("reply three", reply("three"));
  const table = (await open("table", CONTENT.table as Content)).bounds;
  const nextTable = (await open("table two", { kind: "table", text: "| b |", piece: 0, size: 12 }))
    .bounds;
  const file = (await open("file", CONTENT.file as Content)).bounds;
  // The newest of the kind that is still open is the one the next follows.
  const closed = new Promise<void>((resolve) => third.window.once("closed", () => resolve()));
  third.window.close();
  await closed;
  const afterClose = (await open("reply four", reply("four"))).bounds;

  // With the main window closed the next of a kind still follows the one before it.
  const gone = new Promise<void>((resolve) => main.once("closed", () => resolve()));
  main.close();
  await gone;
  const alone = await open("reply five", reply("five"));

  // The main window opened again is where it was left, under its name once more.
  await windows.showMain();
  const again = appWindows(running).find(
    (window) => window.webContents.getURL() === "app://main/",
  ) as BrowserWindow;
  await waitFor("its load", () => !again.webContents.isLoading());

  const detail = {
    area,
    areaAtEnd: workArea(),
    windows: Object.fromEntries(
      kept.map(({ name, window, atOpen }) => [name, { atOpen, atEnd: look(window) }]),
    ),
  };
  return {
    detail,
    area,
    areas: Object.fromEntries(kept.map(({ name, areas }) => [name, areas])),
    main: params.move,
    again: again.getBounds(),
    form,
    issue,
    replies: [first.bounds, second.bounds, third.bounds, afterClose, alone.bounds],
    tables: [table, nextTable],
    file,
  };
}
