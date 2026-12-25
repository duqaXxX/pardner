/**
 * The page's host, as its preload puts it on `window` (design 3.5), declared here alone. Each entry names the kind of its window
 * and holds that kind's methods, so a call the window may not make does not compile (#696). A call with no kind, where the code around
 * it expects none either, holds none; `test/desktop/window-rights.test.ts` asks each entry to name its own.
 */
import type { HostApi, HostOf, WindowKind } from "../../host-interface.ts";

declare const window: { host: unknown };

export const hostOf = <K extends WindowKind = never>(): HostOf<K> => window.host as HostOf<K>;

/** Asks `host` to close its window. A window the system no longer has closes nothing. */
export const closeWindow = (host: Pick<HostApi, "closeWindow">): void =>
  void host.closeWindow().catch(() => {});
