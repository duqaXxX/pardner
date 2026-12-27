/**
 * The notification toggles every device of a person shares (push design 6), in the arrangement's carried `notify`: the one reader, for
 * the bot, the link and the app's pages. The app's reading model loads it (`test/desktop/reading/sources.test.ts` lists what it may),
 * so it stays a pure function of its argument: no state, no console, no storage.
 */

import { isRecord } from "./bytes.ts";

export const NOTIFY_TOGGLES = ["on", "waiting", "done", "checks"] as const;

/** What a bot rings for: a request that waits, or a work that ended. The Mac alone notifies the end of checks (`checks`). */
export type NotifyEvent = Exclude<(typeof NOTIFY_TOGGLES)[number], "on" | "checks">;

/** The toggles as written: `on` is the master switch, and one that is absent reads as on. */
export type NotifyToggles = Partial<Record<(typeof NOTIFY_TOGGLES)[number], boolean>>;

/** The toggles `v` holds as booleans; any other is absent. */
export function notifyToggles(v: unknown): NotifyToggles {
  const out: NotifyToggles = {};
  if (isRecord(v))
    for (const toggle of NOTIFY_TOGGLES) {
      const value = v[toggle];
      if (typeof value === "boolean") out[toggle] = value;
    }
  return out;
}
