import { BrowserWindow } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";

/**
 * The real app's main window: its title bar, and its page loaded again after the main process told the four state events. The main
 * process tells them once, when the page has loaded, and the preload keeps none, so the page shows them only if it listened from its start.
 * A form window beside it keeps the system's title bar.
 */
export default async function ({ router, window, windows }: Running) {
  /** The height the system's title bar takes of a window: none when the page is as high as the window. */
  const titleBar = (of: BrowserWindow) => (of.getSize()[1] ?? 0) - (of.getContentSize()[1] ?? 0);
  const seen = (expression: string) =>
    window.webContents.executeJavaScript(
      `new Promise((resolve) => { const end = Date.now() + 60_000;
        const poll = () => { const value = ${expression};
          value || Date.now() > end ? resolve(value || null) : setTimeout(poll, 5); };
        poll(); })`,
    );
  // The link says its own phase first (a Mac that is not paired), so that nothing of it comes after what is told below.
  const first = await seen(
    `document.querySelector('.pd-gate[data-phase="unpaired"]') && "unpaired"`,
  );
  const bar = {
    position: window.getWindowButtonPosition(),
    frame: titleBar(window),
  };
  router.publishPhase({ is: "paired" });
  router.deliver("link:light", "other-key");
  router.deliver("link:relay", { reachable: false });
  router.deliver("link:devices", {
    rows: [],
    pendingEntry: false,
    removing: [],
    seenTogether: false,
    notes: {},
    avatars: {},
  });
  const loaded = new Promise<void>((resolve) =>
    window.webContents.once("did-finish-load", () => resolve()),
  );
  window.webContents.reload();
  await loaded;
  const late = await seen(
    `document.querySelector(".pd-otherkey") && { dot: document.querySelector(".pd-side-dot").ariaLabel }`,
  );
  await windows.open({ kind: "form", form: { is: "create" } });
  const form = BrowserWindow.getAllWindows().find((other) => other !== window);
  return {
    first,
    bar,
    late,
    form: form && {
      position: form.getWindowButtonPosition(),
      frame: titleBar(form),
    },
  };
}
