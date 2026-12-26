/**
 * The app over a data folder that holds two persons, with the first in use: the second's link runs, and what it says reaches no
 * window of the first, opens none, and changes nothing the app has one of. Their phases are said on their link's process, as
 * the link says them.
 */

import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, Menu } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { tick } from "../../../support/tick.ts";
import { appWindows, pairWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

export default async function (running: Running) {
  const { persons } = running;
  const [first, second] = [...persons.all()];
  if (!first || !second || persons.current() !== first)
    throw new Error(`not two persons with the first in use: ${[...persons.all()].length}`);
  // Forked once the first's link told its first phase, and then heard.
  await second.phased;
  await waitFor("the second's process", () => second.linkProcess() !== undefined);
  await pairWindows(running);
  const main = running.window;
  await main.webContents.executeJavaScript(
    "window.heard = []; host.onPhase((phase) => window.heard.push(phase.is)); true",
  );
  const say = (is: "paired" | "unpaired") =>
    second.linkProcess()?.emit("message", { is: "event", event: "link:phase", payload: { is } });
  const settingsOn = () =>
    Menu.getApplicationMenu()?.items[0]?.submenu?.items.find((item) => item.label === "Settings…")
      ?.enabled;

  const kept = join(app.getPath("userData"), "persons", "2", "windows.json");
  /** The second's pairing ends, and with it their saved windows go: waited for, so that no removal of theirs is still queued. */
  const leave = async () => {
    writeFileSync(kept, "theirs\n");
    say("unpaired");
    await waitFor("the removal of their saved windows", () => !existsSync(kept));
  };

  const before = settingsOn();
  say("paired");
  await leave();
  const after = settingsOn();
  const heard = await main.webContents.executeJavaScript("window.heard");

  const closed = once(main, "closed");
  main.close();
  await closed;
  // A closed main window holds its name for one more turn of the event loop: a window made before it would be refused.
  await tick();
  say("paired");
  await leave();
  // A window is made at the call that asks for it.
  const opened = appWindows(running).length;

  // Held at the quit: the quit's save is for the person in use alone, and a save of none would delete this.
  say("paired");
  writeFileSync(kept, "theirs\n");
  app.once("quit", () =>
    writeFileSync(
      join(app.getPath("userData"), "after-quit"),
      existsSync(kept) ? readFileSync(kept, "utf8") : "deleted",
    ),
  );
  return { before, after, heard, opened, first: first === persons.current() };
}
