/**
 * A quit the system asks for (SIGTERM, which takes the way of Cmd-Q) while no link process runs:
 * the link is killed and the signal sent before its next fork. `params.seen` says what `will-quit`
 * found. The scenario never returns, so that nothing but that one quit can end the app.
 */
import { writeFileSync } from "node:fs";
import { app } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";

export default async function (running: Running, params: { seen: string }) {
  // Answered only once the link opened its stores.
  await running.window.webContents.executeJavaScript("host.sync()");
  const link = running.linkProcess();
  if (!link) throw new Error("the app forked no link");
  const gone = new Promise((resolve) => link.once("exit", resolve));
  process.kill(link.pid as number, "SIGKILL");
  await gone;
  app.once("will-quit", () => {
    writeFileSync(params.seen, JSON.stringify({ down: running.linkProcess() === link }));
  });
  process.kill(process.pid, "SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, 60_000));
}
