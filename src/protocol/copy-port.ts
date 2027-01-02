/**
 * What the app's link asks of a device's copy (local copy design 4, 6 and 7). `app-copy.ts` is the one kept in files.
 */
import type { MessageBody } from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Point, PointStub, Reading, Stub } from "./reading.ts";

/** A message the copy holds or is given: its place, its id, its header and its body, once the device could open it. */
export type CopyItem = PointStub & { body?: MessageBody | undefined };

/** What a copy is made of by the link, whose reading it follows, and what it asks of it. */
export interface CopyLink {
  platform: Platform;
  /** A light reading: the copy's `launch` is given to its `restore`. */
  reading: Reading;
  /** This device's id and the relay's, which the copy's key is sealed under. */
  device: Bytes;
  relay: Bytes;
  /** Whether the thread of the record `key` is `Done`. */
  done: (key: string) => boolean;
  /** Whether the outbox waits to read back the own message named `name`. */
  owed: (name: Bytes) => boolean;
  /** Whether a header is still needed of what the copy does not keep: the screens have its thread, an ask names it, or it is owed. */
  needs: (stub: Stub) => boolean;
}

/** The copy as the app's link takes it. */
export interface CopyPort {
  /** What `Reading.restore` takes: the saved point and what every file holds, the newest items included; `undefined` with no copy. */
  launch(): { point: Point; held: CopyItem[] } | undefined;
  /** What the copy holds of the thread of the record `key`, what is not saved yet included; `undefined`: to be fetched. */
  thread(key: string): CopyItem[] | undefined;
  /** What the relay gave of the thread of the record `key`, live or fetched; a newest item of a channel or the space too. */
  took(key: string, items: CopyItem[]): void;
  /** Writes what changed, at a rest once enough did or a save is owed (`filled`), or when `force`d; with no copy yet, only once the start set is `settled`. */
  save(now: number, force?: boolean, settled?: boolean): void;
  /** The first fill was answered: with no copy at the launch, the next rest saves, however little came. */
  filled(): void;
  /** Takes what the deletions read cover of `channel` out of what is written, at once. */
  scrub(channel: Bytes): void;
  /** Lets the threads that are over and old leave, and the headers nothing `needs` go; `false` while the reading has no point, when nothing is judged, and when nothing is kept in this run. */
  leave(now: number): boolean;
  /** The screens let go of threads: of `threads`, by record key, the headers that the copy does not keep and nothing `needs` go. */
  dropped(threads: Iterable<string>): void;
  /** Erases the copy; `false` when not all of it could be. */
  reset(): boolean;
}
