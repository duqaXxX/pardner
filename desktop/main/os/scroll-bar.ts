/**
 * The scroll bar's setting in the app's own preferences, and the one restart of a first launch that found
 * another value there (issue #616): AppKit reads it as the process starts.
 */

export const SCROLL_BAR_KEY = "AppleShowScrollBars";
export const SCROLL_BAR_VALUE = "WhenScrolling";

/** What the launch needs of the system: a test gives fakes, so none writes a preference or starts a process. */
export interface ScrollBarLaunch {
  platform: NodeJS.Platform;
  /** A run from source would restart without its app path, into Electron's error dialog. */
  packaged: boolean;
  /** An app run from a translocated download is not there, and its path may not survive the exit. */
  inApplications(): boolean;
  /** A value of the app's preferences: `""` on a Mac that never set it. */
  read(key: string): string;
  write(key: string, value: string): void;
  relaunch(args: string[]): void;
  exit(): void;
}

/**
 * Writes the setting and, when AppKit started without it, restarts the app: true when it does, and the
 * caller starts nothing more. Off macOS it calls nothing.
 */
export function restartForScrollBar(launch: ScrollBarLaunch): boolean {
  if (launch.platform !== "darwin") return false;
  const before = launch.read(SCROLL_BAR_KEY);
  launch.write(SCROLL_BAR_KEY, SCROLL_BAR_VALUE);
  // Read back: a managed preference wins over the app's, and would have it restart at every launch.
  if (before === SCROLL_BAR_VALUE || launch.read(SCROLL_BAR_KEY) !== SCROLL_BAR_VALUE) return false;
  if (!launch.packaged || !launch.inApplications()) return false;
  // What stops a second restart, whether or not the write persists: macOS reads `-key value` arguments over the
  // stored preferences for as long as the process lasts, so the new one finds the value before its own write.
  launch.relaunch([`-${SCROLL_BAR_KEY}`, SCROLL_BAR_VALUE]);
  launch.exit();
  return true;
}
