import { BrowserWindow } from "electron";
import { WEB_PREFERENCES } from "../../../../desktop/main/window.ts";
import { anyChannel } from "../any-channel.ts";

/**
 * A window of the app's own preferences on a page that is not the app's (`about:blank`, whose
 * origin is opaque): it sends the one message the app answers, and the main process refuses.
 */
export default async function () {
  await anyChannel();
  const stranger = new BrowserWindow({ show: false, webPreferences: WEB_PREFERENCES });
  await stranger.loadURL("about:blank");
  const answer = await stranger.webContents.executeJavaScript(
    `anyChannel.invoke("app:info").then((value) => ({ ok: value }), (error) => ({ refused: String(error.message) }))`,
  );
  return { answer, hasHost: await stranger.webContents.executeJavaScript("typeof window.host") };
}
