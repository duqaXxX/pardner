import { readFileSync } from "node:fs";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows, pairWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

/** Runs the picture pipeline on each file, in a Settings window with the real preload and main process. */
export default async function (
  running: Running,
  params: { files: Record<string, { kind: "bot" | "person"; path: string; limit?: number }> },
) {
  await pairWindows(running);
  await running.windows.open({ kind: "settings" });
  const window = appWindows(running).find((other) => other !== running.window);
  if (window === undefined) return { error: "no settings window" };
  await window.webContents.loadURL("app://settings/picture.html");
  const page = (script: string) => window.webContents.executeJavaScript(script);
  await waitFor("the page's script", () => page("typeof picture === 'function'"));
  const made: Record<string, unknown> = {};
  for (const [name, { kind, path, limit }] of Object.entries(params.files)) {
    const data = JSON.stringify(readFileSync(path).toString("base64"));
    made[name] = await page(`picture(${JSON.stringify(kind)}, ${data}, ${limit ?? "undefined"})`);
  }
  return made;
}
