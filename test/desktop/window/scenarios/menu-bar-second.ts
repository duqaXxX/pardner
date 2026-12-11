import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { waitFor } from "../wait.ts";

/** The main window closed, then a real second launch: a file in the data folder tells the test to make it. */
export default async function (running: Running) {
  await new Promise<void>((resolve) => {
    running.window.once("closed", () => resolve());
    running.window.close();
  });
  const before = running.windows.mainOnScreen();
  writeFileSync(join(app.getPath("userData"), "hold-ready"), "");
  await waitFor("the main window", () => running.windows.mainOnScreen());
  return { before, after: true };
}
