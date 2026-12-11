import { BrowserWindow, session } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { pairWindows } from "../app-windows.ts";

/**
 * A window of a kind other than the main one, on a page that a real Vite build wrote with a script
 * and a chunk it shares with the main page: the page's script must have run in it.
 */
export default async function (running: Running) {
  await pairWindows(running);
  await running.windows.open({ kind: "settings", pane: "Relay" });
  const settings = BrowserWindow.getAllWindows().find(
    (window) => window.webContents.getURL() === "app://settings/",
  );
  const refused = await session.defaultSession.fetch("app://main/settings/index.html");
  return {
    mainTitle: running.window.getTitle(),
    settingsTitle: settings?.getTitle() ?? null,
    refused: refused.status,
  };
}
