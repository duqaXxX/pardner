/**
 * The Mac's lock as the app has heard it (P10 design 4.6), for the menu bar item's arc, which stands still on a locked
 * Mac.
 */

/** What is known of the Mac's lock. At the start nothing is: no call of Electron's reads it in time (design 4.6). */
export type Lock = "unknown" | "locked" | "unlocked";

/**
 * The types of a page's input that take an unlocked Mac, so that the arc turns again where no unlock was heard: a button
 * of the mouse and a key. Electron tells what macOS or the main process sends to a page, and a DOM event that a script
 * makes never reaches it.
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
