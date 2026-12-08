/**
 * The app held open with its link ready, for a test that ends the main process: the link's pid and
 * whether its output is piped are left in `params.ready`.
 */
import { renameSync, writeFileSync } from "node:fs";
import type { Running } from "../../../../desktop/main/app.ts";

export default async function (running: Running, params: { ready: string }) {
  // Answered only once the link opened its stores.
  await running.window.webContents.executeJavaScript("host.sync()");
  const link = running.linkProcess();
  const held = { pid: link?.pid, piped: link?.stdout !== null };
  writeFileSync(`${params.ready}.tmp`, JSON.stringify(held));
  renameSync(`${params.ready}.tmp`, params.ready);
  await new Promise((resolve) => setTimeout(resolve, 60_000));
}
