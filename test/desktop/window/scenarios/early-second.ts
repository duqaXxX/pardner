import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";

/** What the app held when a second instance came before its window, and what it has after. */
export default function (running: Running, _params: unknown, held: unknown) {
  return {
    held,
    windows: appWindows(running).length,
    url: running.window.webContents.getURL(),
  };
}
