import { BrowserWindow } from "electron";
import type { Prefs } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { WEB_PREFERENCES } from "../../../../desktop/main/window.ts";

/**
 * A window opened after the events: the router has the real preload's page told the state it
 * missed, once the page has loaded, and the page's listener (set by its own script) gets it.
 */
export default async function ({ router, window }: Running) {
  const prefs: Prefs = {
    appearance: "Dark",
    githubPanel: false,
    menuBarItem: true,
    notifications: true,
    notifyWaiting: true,
    notifyDone: false,
    notifyUpdates: true,
    askBeside: true,
    columns: {},
  };
  router.deliver("prefs:changed", prefs);
  router.deliver("link:light", "connected");
  const late = new BrowserWindow({
    show: false,
    webPreferences: { ...WEB_PREFERENCES, backgroundThrottling: false },
  });
  router.add(late.webContents, "main");
  await late.loadURL("app://main/sample.html");
  const heard = await late.webContents.executeJavaScript(
    `new Promise((resolve) => { const end = Date.now() + 60_000;
      const poll = () => document.body.dataset.appearance || Date.now() > end
        ? resolve(document.body.dataset.appearance ?? null) : setTimeout(poll, 5);
      poll(); })`,
  );
  // The page is loaded again: it is told again, with the state as it is by then.
  router.deliver("prefs:changed", { ...prefs, appearance: "Light" });
  await late.webContents.executeJavaScript("document.body.dataset.appearance = ''");
  const reloaded = new Promise<void>((resolve) =>
    late.webContents.once("did-finish-load", () => resolve()),
  );
  late.webContents.reload();
  await reloaded;
  const again = await late.webContents.executeJavaScript(
    `new Promise((resolve) => { const end = Date.now() + 60_000;
      const poll = () => document.body.dataset.appearance || Date.now() > end
        ? resolve(document.body.dataset.appearance ?? null) : setTimeout(poll, 5);
      poll(); })`,
  );
  window.destroy();
  return { heard, again };
}
