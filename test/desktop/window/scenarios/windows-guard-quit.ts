import { app } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { waitFor } from "../wait.ts";

/**
 * Leaves the sheet up and returns: the run's `app.quit()` must still end the app, as Command-Q does. A `before-quit` comes first, as
 * of a quit that was then put off, and the sheet holds the window again: the real quit is the second one asked.
 */
export default async function (running: Running) {
  app.setSecureKeyboardEntryEnabled = () => {};
  const main = running.window;
  await main.webContents.executeJavaScript(
    "window.phases = []; host.onPhase((phase) => window.phases.push(phase.is)); true",
  );
  main.webContents.emit("did-finish-load");
  const heard = async () => (await main.webContents.executeJavaScript("window.phases")) as string[];
  await waitFor("the link's first phase", async () =>
    (await heard()).some((is) => is !== "starting"),
  );
  const sheet = async (times: number) => {
    running.linkProcess()?.emit("message", {
      is: "event",
      event: "link:phase",
      payload: { is: "sheet", context: "c" },
    });
    await waitFor("the page to hear the sheet", async () => {
      return (await heard()).filter((is) => is === "sheet").length === times;
    });
  };
  await sheet(1);
  app.emit("before-quit", { preventDefault: () => {} });
  const asked = main.isClosable();
  await sheet(2);
  return { asked, closable: main.isClosable() };
}
