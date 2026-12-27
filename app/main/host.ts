/**
 * What the phone's main context asks of its shell (iPhone app design, M2; `ios/`), on the rules of
 * `../link/host.ts`. The Mac's main process does not implement it: it keeps its Electron code and
 * gives the shared files what their `deps` ask.
 */
import type { Scanned } from "../host-interface.ts";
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
    /** The camera can scan a QR code (`qr:scan`). */
    readonly scans?: boolean;
  };
  readonly disk: Pick<Disk, "read" | "writeAtomic" | "remove" | "list" | "removeTree">;
  /**
   * A new link context. A message is the codec's text of it and the arrays of bytes beside that
   * text, which `post` copies before it returns. `exit` comes at most once, never after `kill`.
   */
  forkLink(events: { message(text: string, beside: Uint8Array[]): void; exit(): void }): {
    post(text: string, beside: readonly Uint8Array[]): void;
    kill(): void;
  };
  readonly page: PageHost;
  /** What the phone's handlers ask of the system. A `done` comes later, never during its call. */
  readonly system: {
    writeText(text: string, done: (ok: boolean) => void): void;
    /** Opens an address `checkedLink` answered. */
    openExternal(url: string, done: (ok: boolean) => void): void;
    /** The address a link opens, as the platform's parser writes it: `http:` and `https:` alone, else undefined. */
    checkedLink(url: string): string | undefined;
    /** Shows the system's share sheet with `text`; `done` once it closed. */
    share(text: string, done: () => void): void;
    /** Shows the camera's QR code scanner; `done` once it closed, with the text of the code it read. */
    scanCode(done: (scanned: Scanned) => void): void;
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
      /** The arrays of bytes beside `args`, which the page handed over. */
      beside: Uint8Array[],
    ): void;
  }): void;
  send(view: number, event: string, text: string): void;
  /**
   * Ends the view on screen and makes another (persons design, P3): `gone` for it, then `opened` with the next number,
   * both after the call. With no view yet it does nothing.
   */
  renew(): void;
}
