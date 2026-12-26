/** What a scenario needs to know of the app's windows beside the one it opens. */
import { BrowserWindow } from "electron";
import type { Running } from "../../../desktop/main/app.ts";
import type { Watch } from "../../../desktop/main/windows.ts";
import { opening } from "./contents.ts";
import { waitFor } from "./wait.ts";

/** What windows of a scenario's own (`createWindows`) tell, all of it unheard but each window's end, when `ended` follows it. */
export const watchStub = (ended: Watch["ended"] = () => {}): Watch => ({
  composer: () => {},
  threadEnded: () => {},
  setupClosed: () => {},
  startClosed: () => {},
  ended,
});

/** Every window but the menu bar's hidden panels, one for each person, which are there from the start. */
export const appWindows = (running: Running): BrowserWindow[] => {
  const panels = new Set([...running.persons.all()].map((person) => person.windows.panel()));
  return BrowserWindow.getAllWindows().filter((window) => !panels.has(window));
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

/** The window the main page `main` opens for the thread `key` of `channel`. */
export async function openThreadWindow(
  main: BrowserWindow,
  channel: string,
  key: string,
): Promise<BrowserWindow> {
  const since = newWindows();
  const content = { kind: "thread" as const, channel, thread: key };
  await main.webContents.executeJavaScript(`${opening(content)}.then(() => true)`);
  const [host] = since();
  if (host === undefined) throw new Error("no thread window");
  return host;
}

/** The main window `main` closed by the owner: the thread windows go with it. */
export async function closeMain({ windows }: Running, main: BrowserWindow): Promise<void> {
  const closed = new Promise<void>((resolve) => main.once("closed", () => resolve()));
  main.close();
  await closed;
  await waitFor("no thread window", () => windows.detached().length === 0);
  // A closed main window holds its name for one more turn (`window.ts`): made again in the same one, it throws. The wait above takes no
  // turn when the thread windows are already gone.
  await new Promise((resolve) => setImmediate(resolve));
}

/** The main window made again, once its page has loaded. */
export async function mainAgain({ windows }: Running): Promise<BrowserWindow> {
  const shown = await windows.showMain();
  await waitFor("the main window's page", () => !shown.webContents.isLoading());
  return shown;
}
