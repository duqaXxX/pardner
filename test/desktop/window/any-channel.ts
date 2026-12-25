import { join } from "node:path";
import { type BrowserWindow, session } from "electron";

/**
 * Gives every document loaded from now on a second preload, `window.anyChannel`, so that a scenario can send what a window's
 * `window.host` does not hold and see the main process's own refusal. A window whose page is `loaded` already is loaded again.
 * The app packs nothing of `test/`.
 */
export async function anyChannel(loaded?: BrowserWindow): Promise<void> {
  session.defaultSession.registerPreloadScript({
    type: "frame",
    filePath: join(import.meta.dirname, "any-channel.cjs"),
  });
  if (loaded === undefined) return;
  const done = new Promise<void>((resolve) => loaded.webContents.once("did-finish-load", resolve));
  loaded.webContents.reload();
  await done;
}
