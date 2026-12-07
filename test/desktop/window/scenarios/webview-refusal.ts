import { BrowserWindow } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { WEB_PREFERENCES } from "../../../../desktop/main/window.ts";

/**
 * The `webview` tag is off in the app's window; this window turns it on, as a defect or a later
 * change might, and the main process still refuses to attach one.
 */
export default async function (_running: Running) {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { ...WEB_PREFERENCES, webviewTag: true },
  });
  let attached = 0;
  window.webContents.on("did-attach-webview", () => attached++);
  await window.loadURL("app://main/webview.html");
  while ((await window.webContents.executeJavaScript("globalThis.__result")) === undefined) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    attached,
    tag: await window.webContents.executeJavaScript(
      "typeof document.querySelector('webview')?.loadURL",
    ),
  };
}
