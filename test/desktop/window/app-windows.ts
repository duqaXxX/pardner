/** What a scenario needs to know of the app's windows beside the one it opens. */
import { BrowserWindow } from "electron";
import type { Running } from "../../../desktop/main/app.ts";
import type { Watch } from "../../../desktop/main/windows.ts";
import { waitFor } from "./wait.ts";

/** What windows of a scenario's own (`createWindows`) tell, all of it unheard but each window's end, when `ended` follows it. */
export const watchStub = (ended: Watch["ended"] = () => {}): Watch => ({
  composer: () => {},
  threadEnded: () => {},
  setupClosed: () => {},
  startClosed: () => {},
  ended,
});

/** Every window but the menu bar's hidden panel, which is there from the start. */
export const appWindows = (running: Running): BrowserWindow[] => {
  const panel = running.windows.panel();
  return BrowserWindow.getAllWindows().filter((window) => window !== panel);
};

/** Called before an act: answers the windows made since, in the system's order. */
export const newWindows = (): (() => BrowserWindow[]) => {
  const had = new Set(BrowserWindow.getAllWindows());
  return () => BrowserWindow.getAllWindows().filter((window) => !had.has(window));
};

/**
 * Tells the windows the Mac is paired, without which no Settings opens. The link says its own phase
 * once at its launch: nothing is told before it, or it would come after.
 */
export async function pairWindows(running: Running): Promise<void> {
  const main = running.window.webContents;
  await main.executeJavaScript(
    "window.firstPhases = []; host.onPhase((phase) => window.firstPhases.push(phase.is)); true",
  );
  main.emit("did-finish-load");
  await waitFor("the link's first phase", async () =>
    ((await main.executeJavaScript("window.firstPhases")) as string[]).some(
      (is) => is !== "starting",
    ),
  );
  running.windows.phase({ is: "paired" });
}
