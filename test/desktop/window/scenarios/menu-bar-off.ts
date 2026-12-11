import { nativeTheme } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { trays } from "../tray.ts";
import { waitFor } from "../wait.ts";

/** A start with `menuBarItem` off: no item, and the panel's window all the same. And the stored Dark is the app's theme. */
export default async function (running: Running) {
  const { webContents } = running.windows.panel();
  await waitFor("the panel's load", () => !webContents.isLoading());
  return { items: trays.length, panel: webContents.getURL(), theme: nativeTheme.themeSource };
}
