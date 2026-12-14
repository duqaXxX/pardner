import { nativeTheme } from "electron";
import { WINDOWS } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { createWindow } from "../../../../desktop/main/window.ts";

/** The colour a window made by `createWindow` has under each theme and for each kind, before its page paints. */
export default async function (running: Running) {
  const made = (kind: "settings" | "form") => {
    const { window } = createWindow({
      kind,
      size: WINDOWS[kind].size as { width: number; height: number },
      hidden: true,
      router: running.router,
    });
    const ground = window.getBackgroundColor();
    window.destroy();
    return ground;
  };
  const result: Record<string, string> = {};
  for (const theme of ["light", "dark"] as const) {
    nativeTheme.themeSource = theme;
    result[`settings-${theme}`] = made("settings");
    result[`form-${theme}`] = made("form");
  }
  return result;
}
