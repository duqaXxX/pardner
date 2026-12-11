/**
 * A data folder for a run of the product itself, which has Electron's notifications: with the switch off at its start the
 * app does not touch them (P10 design 4.4), so the run shows nothing on this Mac and macOS is asked for no permission.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function quietData(folder: string): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "prefs.json"), '{"notifications":false}\n');
}
