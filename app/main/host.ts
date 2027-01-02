/**
 * What the phone's main context asks of its shell (iPhone app design, M2; `ios/`), on the rules of
 * `../link/host.ts`. The Mac's main process does not implement it: it keeps its Electron code and
 * gives the shared files what their `deps` ask.
 */
import type { PushEnvironment } from "../../src/protocol/push.ts";
import type { Scanned } from "../host-interface.ts";
import type { Disk, LinkHost } from "../link/host.ts";

/**
 * What iOS says of the app's notifications (iPhone push design 4). `allowed` has no `token` until iOS gave this run one;
 * `environment` and `topic` say where the bots send to.
 */
export type AppNotifications =
  | { readonly is: "not-asked" }
  | { readonly is: "refused" }
  | {
      readonly is: "allowed";
      readonly token?: Uint8Array;
      readonly environment: PushEnvironment;
      readonly topic: string;
    };

/** A notification iOS still shows: iOS's identifier for it, and the envelope its push carried. */
export interface Delivered {
  readonly identifier: string;
  readonly envelope: Uint8Array;
}

export interface MainHost extends Pick<LinkHost, "monotonic" | "timer"> {
  readonly info: {
    /** The app's data folder: absolute, at most 4,096 units, made before the context starts. */
    readonly data: string;
    readonly set: "release" | "dev";
    readonly version: string;
    readonly build?: string;
    /** `ownName` of the link's `init`. */
    readonly deviceName: string;
    /** `pushFolder` of the link's `init`: `<app group>/<app>/push`; none without the group. */
    readonly pushFolder?: string;
    /** The camera can scan a QR code (`qr:scan`). */
    readonly scans?: boolean;
  };
  readonly disk: Pick<
    Disk,
    "read" | "writeAtomic" | "remove" | "list" | "removeTree" | "takeFolder"
  >;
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
    /** Shows the camera's QR code scanner; `done` once it closed, with the text of the code it read. */
    scanCode(done: (scanned: Scanned) => void): void;
    /** iOS's request for alerts and sounds, while it has not been answered; `onNotifications` says the answer. */
    askNotifications(): void;
    /** The notifications iOS still shows that carry an envelope (iPhone push design 10). */
    delivered(done: (shown: readonly Delivered[]) => void): void;
    /** Takes them away, by iOS's identifiers. */
    removeDelivered(identifiers: readonly string[]): void;
  };
  /** A tap on a notification: the envelope it carried (design 9). */
  onTap(listener: (envelope: Uint8Array) => void): void;
  /**
   * iOS is about to show a notification while the app is on screen: whether `thread`, its thread identifier, is the one
   * the app shows, so that nothing is shown (design 10).
   */
  onPresent(listener: (thread: string) => boolean): void;
  /**
   * What iOS says, at each `.active` of the app and once a token came. Never told without the app group, which the
   * notification extension reads through (`info.pushFolder`).
   */
  onNotifications(listener: (told: AppNotifications) => void): void;
  /** The app is `.active` again after `.background` (design M7). */
  onReturn(listener: () => void): void;
  /** The app is in `.background`, where iOS soon suspends it: `done` once what had to be written is (local copy design 6). */
  onLeave(listener: (done: () => void) => void): void;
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
