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
  const area = screen.getDisplayMatching(main.getBounds()).workArea;
  /** Opens the content's window and answers its bounds, once its page is in. */
  const open = async (content: Content) => {
    const before = new Set(appWindows(running));
    await windows.open(content);
    const made = appWindows(running).find((window) => !before.has(window)) as BrowserWindow;
    return { window: made, bounds: made.getBounds() };
  };
  const reply = (title: string): Content => ({ kind: "reply", title, output: "output" });

  const form = (await open(CONTENT.form as Content)).bounds;
  const issue = (await open(CONTENT.issue as Content)).bounds;
  const first = await open(reply("one"));
  const second = await open(reply("two"));
  const third = await open(reply("three"));
  const table = (await open(CONTENT.table as Content)).bounds;
  const nextTable = (await open({ kind: "table", text: "| b |", piece: 0, size: 12 })).bounds;
  const file = (await open(CONTENT.file as Content)).bounds;
  // The newest of the kind that is still open is the one the next follows.
  const closed = new Promise<void>((resolve) => third.window.once("closed", () => resolve()));
  third.window.close();
  await closed;
  const afterClose = (await open(reply("four"))).bounds;

  // With the main window closed the next of a kind still follows the one before it.
  const gone = new Promise<void>((resolve) => main.once("closed", () => resolve()));
  main.close();
  await gone;
  const alone = await open(reply("five"));

  // The main window opened again is where it was left, under its name once more.
  await windows.showMain();
  const again = appWindows(running).find(
    (window) => window.webContents.getURL() === "app://main/",
  ) as BrowserWindow;
  await waitFor("its load", () => !again.webContents.isLoading());

  return {
    area,
    main: params.move,
    again: again.getBounds(),
    form,
    issue,
    replies: [first.bounds, second.bounds, third.bounds, afterClose, alone.bounds],
    tables: [table, nextTable],
    file,
  };
}
