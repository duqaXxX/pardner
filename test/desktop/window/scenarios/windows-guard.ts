import { app, BrowserWindow } from "electron";
import type { Phase } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

/**
 * What the phase does to the main window while the recovery key is shown or typed (P9 design 4.4). The phases are told as the link's
 * process tells them. Electron's secure keyboard entry is the whole Mac's, so it is replaced by a recorder.
 * What the app asks of content protection is recorded too: on macOS 27.3 `isContentProtected()` stays true once a window
 * was protected, although the window server shares it again (measured with an AppKit window, 2026-12-20).
 */
export default async function (running: Running) {
  let secured = false;
  app.setSecureKeyboardEntryEnabled = (on) => {
    secured = on;
  };
  // On the prototype, so that a window made later is recorded from its first call.
  const asked = new WeakMap<BrowserWindow, boolean>();
  const protect = BrowserWindow.prototype.setContentProtection;
  BrowserWindow.prototype.setContentProtection = function (on) {
    asked.set(this, on);
    protect.call(this, on);
  };
  const main = running.window;
  const page = (window: BrowserWindow, script: string) =>
    window.webContents.executeJavaScript(script);
  await page(
    main,
    "window.phases = []; host.onPhase((phase) => window.phases.push(phase.is)); true",
  );
  main.webContents.emit("did-finish-load");
  await waitFor("the link's first phase", async () =>
    ((await page(main, "window.phases")) as string[]).some((is) => is !== "starting"),
  );
  const says = (payload: Phase) =>
    running.linkProcess()?.emit("message", { is: "event", event: "link:phase", payload });

  /** A hidden window is never focused: the test says whether it is, with the event that tells it. */
  const focus = (window: BrowserWindow, on: boolean) => {
    window.isFocused = () => on;
    window.emit(on ? "focus" : "blur");
  };
  const state = (window: BrowserWindow) => ({
    // Asked and in force: a protection asked and not applied is caught as before.
    protected: asked.get(window) === true && window.isContentProtected(),
    closable: window.isClosable(),
    secured,
  });
  const SHEET: Phase = { is: "sheet", context: "c" };
  const ENTRY: Phase = { is: "recovering", step: { is: "type-key" } };

  main.isFocused = () => true;
  says({ is: "paired" });
  const open = state(main);
  says(SHEET);
  const sheet = state(main);
  // Neither the window's close nor the page's closes it under the sheet.
  main.close();
  await page(main, "host.closeWindow(); host.appInfo().then(() => true)");
  const stayed = !main.isDestroyed();
  focus(main, false);
  const blurred = state(main);
  focus(main, true);
  const focused = state(main);
  says(ENTRY);
  const entry = state(main);
  says({ is: "recovering", step: { is: "reading" } });
  const reading = state(main);
  focus(main, true);
  const readingFocused = state(main);

  // A window made while the phase holds has its protection before its page loads.
  says(SHEET);
  main.destroy();
  const destroyed = secured;
  const made = running.windows.showMain();
  const [next] = appWindows(running);
  if (next === undefined) return { error: "no main window" };
  const early = { ...state(next), loading: next.webContents.isLoading() };
  await made;
  focus(next, true);
  const again = state(next);
  app.emit("will-quit", { preventDefault: () => {} });
  const atQuit = secured;

  return {
    open,
    sheet,
    stayed,
    blurred,
    focused,
    entry,
    reading,
    readingFocused,
    destroyed,
    early,
    again,
    atQuit,
  };
}
