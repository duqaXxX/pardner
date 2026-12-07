import { BrowserWindow } from "electron";
import { WEB_PREFERENCES } from "../../../../desktop/main/window.ts";

/**
 * A window of the app's own preferences on a page that is not the app's (`about:blank`, whose
 * origin is opaque): its page calls the one message the app answers, and the main process refuses.
 */
export default async function () {
  const stranger = new BrowserWindow({ show: false, webPreferences: WEB_PREFERENCES });
  await stranger.loadURL("about:blank");
  const answer = await stranger.webContents.executeJavaScript(
    `window.host.appInfo().then((value) => ({ ok: value }), (error) => ({ refused: String(error.message) }))`,
  );
  return { answer, hasHost: await stranger.webContents.executeJavaScript("typeof window.host") };
}
