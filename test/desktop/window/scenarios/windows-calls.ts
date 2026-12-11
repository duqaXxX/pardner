import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserWindow } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows, pairWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

/**
 * P9's requests through the real preload, router and main process: a print answered when its job ends (the job is replaced, so that no
 * panel opens), the user's name of `app:info`, and a picture converted from a settings window.
 */
export default async function (running: Running, params: { root: string; tiff: number[] }) {
  const swept = !existsSync(join(params.root, "stale"));
  const main = running.window;
  const page = (window: BrowserWindow, script: string) =>
    window.webContents.executeJavaScript(script);

  const jobs: ((success: boolean, reason: string) => void)[] = [];
  main.webContents.print = (_options, callback) => {
    if (callback) jobs.push(callback);
  };
  await page(main, "window.printed = 0; host.printWindow().then(() => window.printed++); true");
  await waitFor("the print job to start", () => jobs.length === 1);
  // A round trip after the job started: the print has still no answer.
  await page(main, "host.appInfo().then(() => true)");
  const pending = await page(main, "window.printed");
  // A job the owner cancelled ends as any other.
  jobs[0]?.(false, "Print job canceled");
  await waitFor("the print's answer", async () => (await page(main, "window.printed")) === 1);

  // The name itself is the person's: only its kind and length leave the page.
  const user = await page(
    main,
    "host.appInfo().then(({ userName }) => ({ type: typeof userName, bytes: new TextEncoder().encode(userName).length }))",
  );

  await pairWindows(running);
  await page(main, 'host.openWindow({ content: { kind: "settings" } }).then(() => true)');
  const settings = appWindows(running).find((window) => window !== main);
  if (settings === undefined) return { error: "no settings window" };
  const convert = (bytes: number[]) =>
    page(
      settings,
      `host.convertPicture({ bytes: new Uint8Array(${JSON.stringify(bytes)}) }).then((answer) =>
        answer.is === "png" ? { is: answer.is, start: Array.from(answer.bytes.slice(1, 4)) } : answer)`,
    );
  const converted = await convert(params.tiff);
  const refused = await convert([1, 2, 3]);
  // Left for the quit to sweep, as a run that ends midway would.
  writeFileSync(join(params.root, "left"), "x");
  return { swept, pending, user, converted, refused };
}
