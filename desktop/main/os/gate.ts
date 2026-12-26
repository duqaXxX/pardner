/**
 * The gate on a notification's buttons (P10 design 4.5 and 4.6, D5): they answer from the notification only on a Mac
 * known to be unlocked, with the link connected. At any other time a button opens the app.
 */
import type { Events } from "../../../app/host-interface.ts";

/** What is known of the Mac's lock. At the start nothing is: no call of Electron's reads it in time (design 4.6). */
export type Lock = "unknown" | "locked" | "unlocked";

export const mayAnswer = (lock: Lock, light: Events["link:light"] | undefined): boolean =>
  lock === "unlocked" && light === "connected";

/**
 * The types of a page's input that take an unlocked Mac: a button of the mouse and a key. Electron tells what macOS or
 * the main process sends to a page, and a DOM event that a script makes never reaches it.
 */
const SIGNS: ReadonlySet<string> = new Set(["mouseDown", "rawKeyDown", "keyDown"]);

/** The lock as the app has heard it: `lock-screen`, `unlock-screen` and the input of its pages. */
export function createLock() {
  let lock: Lock = "unknown";
  const watchers: (() => void)[] = [];
  const heard = (next: Lock) => {
    if (next === lock) return;
    lock = next;
    for (const changed of watchers) changed();
  };
  return {
    get: () => lock,
    /** Calls `changed` when what is known of the lock changes. */
    watch: (changed: () => void) => {
      watchers.push(changed);
    },
    locked: () => heard("locked"),
    unlocked: () => heard("unlocked"),
    input: (type: string) => {
      if (SIGNS.has(type)) heard("unlocked");
    },
  };
}
