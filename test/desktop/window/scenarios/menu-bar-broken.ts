import { session } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { createWindows } from "../../../../desktop/main/windows.ts";
import { waitFor } from "../wait.ts";

/** The panel's page fails to load: when its window is made, and when it is loaded again after its process is gone. */
export default async function ({ windows, router }: Running) {
  const panel = windows.panel();
  await waitFor("the panel's load", () => !panel.webContents.isLoading());
  // The app's own lines: Electron writes a warning of its own beside each.
  const said: string[] = [];
  console.error = (line: unknown) => {
    if (String(line).startsWith("pardner:")) said.push(String(line));
  };
  // From here every load of a page fails.
  session.defaultSession.protocol.unhandle("app");
  session.defaultSession.protocol.handle("app", () => Response.error());
  // The load at the making, in windows of their own.
  const made = createWindows({
    hidden: true,
    router,
    secureInput: () => {},
    watch: {
      composer: () => {},
      threadEnded: () => {},
      setupClosed: () => {},
      startClosed: () => {},
      ended: () => {},
    },
  }).panel();
  await waitFor("the first failure's line", () => said.length === 1);
  const kept = !made.isDestroyed();
  panel.webContents.forcefullyCrashRenderer();
  await waitFor("the second failure's line", () => said.length === 2);
  return { kept, said };
}
