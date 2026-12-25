import { BrowserWindow } from "electron";
import { WINDOWS } from "../../../../app/host-interface.ts";
import { WEB_PREFERENCES } from "../../../../desktop/main/window.ts";

/** The names each kind's page finds in `window.host`, in a window of the app's own preferences on that kind's origin. */
export default async function () {
  const names: Record<string, string[]> = {};
  for (const [kind, { origin }] of Object.entries(WINDOWS)) {
    const window = new BrowserWindow({ show: false, webPreferences: WEB_PREFERENCES });
    await window.loadURL(`${origin}/`);
    names[kind] = await window.webContents.executeJavaScript("Object.keys(window.host ?? {})");
    window.destroy();
  }
  return names;
}
