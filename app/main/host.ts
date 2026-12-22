/**
 * What the phone's main context asks of its shell (iPhone app design, M2; `ios/`), on the rules of
 * `../link/host.ts`. The Mac's main process does not implement it: it keeps its Electron code and
 * gives the shared files what their `deps` ask.
 */
import type { Disk, LinkHost } from "../link/host.ts";

export interface MainHost extends Pick<LinkHost, "monotonic" | "timer"> {
  readonly info: {
    /** The app's data folder: absolute, at most 4,096 units, made before the context starts. */
    readonly data: string;
    readonly set: "release" | "dev";
    readonly version: string;
    readonly build?: string;
    /** `ownName` of the link's `init`. */
    readonly deviceName: string;
  };
  readonly disk: Pick<Disk, "read" | "writeAtomic" | "remove">;
  /** A new link context. `exit` comes at most once, never after `kill`. */
  forkLink(events: { message(text: string): void; exit(): void }): {
    post(text: string): void;
    kill(): void;
  };
  readonly page: PageHost;
  /** Provisional until the phone's handlers fix what a page may ask (`phone.may`). */
  readonly system: {
    writeText(text: string, done: (ok: boolean) => void): void;
    openExternal(url: string, done: (ok: boolean) => void): void;
    share(text: string, done: () => void): void;
    scanCode(done: (text: string | null) => void): void;
  };
  /** The app is `.active` again after `.background` (design M7). */
  onReturn(listener: () => void): void;
  /** Protected data is readable, or the app became `.active` (design M10). */
  onReadable(listener: () => void): void;
}

export interface PageHost {
  listen(events: {
    /** Before the page loads: `router.add`. */
    opened(view: number): void;
    /** As `did-finish-load`. */
    loaded(view: number): void;
    /** As `destroyed`. */
    gone(view: number): void;
    request(
      from: { view: number; origin: string | undefined },
      channel: string,
      args: string,
      reply: (
        answer:
          | { readonly is: "ok"; readonly text: string }
          | { readonly is: "refused"; readonly message: string },
      ) => void,
    ): void;
  }): void;
  send(view: number, event: string, text: string): void;
}
