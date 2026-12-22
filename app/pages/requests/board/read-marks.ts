/**
 * What the owner has read of each session on this Mac (P6 plan 4, "Read marks, on disk"): the `lastReply` seen
 * per thread, under a floor, kept in this Mac's settings and never sent: thread keys and times, no text. A window writes what it holds, the
 * main process merges the writes (`desktop/main/prefs.ts`), and `prefs:changed` brings a window what the others marked.
 */
import { type HostApi, MAX_MARKS, type Prefs } from "../../../host-interface.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import type { Thread } from "../../shared/reading/thread.ts";

/** How long a mark is kept before the newest one. */
const KEEP = 30 * 86_400_000;

/** A thread of a channel, as the settings, a row's identity and the drawn thread name it. */
export const placeKey = (channel: Hex, thread: string): string => `${channel}/${thread}`;

type Read = NonNullable<Prefs["read"]>;

/** `time` as one the settings take, a whole safe number from 0: a header can name any number. */
const held = (time: number): number =>
  Math.min(Math.max(Math.ceil(time), 0), Number.MAX_SAFE_INTEGER);

export interface ReadMarks {
  /** Another object once the settings are read and at each mark or floor that rises: what a screen that draws the marks subscribes to. */
  get(): object;
  subscribe(listener: () => void): () => void;
  /** The thread has a reply later than the floor and than its mark; false until the settings are read. */
  isUnread(channel: Hex, thread: Thread): boolean;
  /** The owner has seen the thread's newest reply. Before the settings are read it is remembered and written then. */
  markRead(channel: Hex, thread: Thread): void;
}

/**
 * Reads the marks from this Mac's settings, then takes what is marked elsewhere from their changes. Nothing is written before they are
 * read, and never if they cannot be.
 */
export function startReadMarks(
  host: Pick<HostApi, "prefs" | "setPrefs" | "onPrefs">,
  now: () => number = Date.now,
): ReadMarks {
  const marks = new Map<string, number>();
  const listeners = new Set<() => void>();
  // Replies seen before the settings were read.
  const early = new Map<string, number>();
  let floor: number | undefined;
  let loaded = false;
  let snapshot: object = {};

  const write = (floor: number) => {
    const read: Read = { floor, marks: Object.fromEntries(marks) };
    // A write that fails leaves the marks of this window: the next one writes them all again.
    void host.setPrefs({ read }).catch(() => {});
  };

  /** Set to now at the first use and written at once, so that a quit moves it past no reply not seen. */
  const resolvedFloor = (): number => {
    if (floor !== undefined) return floor;
    floor = held(now());
    write(floor);
    return floor;
  };

  /**
   * Drops the marks older than 30 days before the earlier of the newest one and this Mac's clock (one clock far ahead then prunes nothing),
   * and the oldest past the cap; the floor takes their place, so that no dropped thread comes back unread. Answers the floor.
   */
  const prune = (floorNow: number): number => {
    let newest = 0;
    for (const time of marks.values()) newest = Math.max(newest, time);
    const cutoff = Math.min(newest, held(now())) - KEEP;
    for (const [place, time] of marks) if (time < cutoff) marks.delete(place);
    let raised = Math.max(floorNow, cutoff);
    if (marks.size > MAX_MARKS) {
      const oldest = [...marks].sort((a, b) => a[1] - b[1]).slice(0, marks.size - MAX_MARKS);
      for (const [place, time] of oldest) {
        marks.delete(place);
        raised = Math.max(raised, time);
      }
    }
    return raised;
  };

  /** Raises the marks of `seen` over what they were; answers whether one rose. */
  const raise = (seen: Iterable<readonly [string, number]>): boolean => {
    let rose = false;
    for (const [place, time] of seen) {
      if (time <= resolvedFloor() || time <= (marks.get(place) ?? -1)) continue;
      marks.set(place, time);
      rose = true;
    }
    if (rose) floor = prune(resolvedFloor());
    return rose;
  };

  const changed = () => {
    snapshot = {};
    for (const listener of listeners) listener();
  };

  /** Takes the stored marks over those held, the later floor and the later times winning; answers whether one rose. */
  const take = (read: Read | undefined): boolean => {
    if (read === undefined) return false;
    let rose = floor === undefined || read.floor > floor;
    floor = Math.max(read.floor, floor ?? 0);
    for (const [place, time] of Object.entries(read.marks)) {
      if (time <= floor || time <= (marks.get(place) ?? -1)) continue;
      marks.set(place, time);
      rose = true;
    }
    return rose;
  };

  // Listening before the read, so that no change falls between them. Before the read nothing is drawn, so nobody is told.
  host.onPrefs(({ read }) => {
    if (take(read) && loaded) changed();
  });
  void host
    .prefs()
    .then(({ read }) => {
      take(read);
      loaded = true;
      if (raise(early)) write(resolvedFloor());
      early.clear();
      changed();
    })
    .catch(() => {});

  return {
    get: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    isUnread(channel, { key, lastReply }) {
      if (!loaded || lastReply === undefined) return false;
      const reply = held(lastReply);
      return reply > resolvedFloor() && reply > (marks.get(placeKey(channel, key)) ?? -1);
    },
    markRead(channel, { key, lastReply }) {
      if (lastReply === undefined) return;
      const place = placeKey(channel, key);
      const reply = held(lastReply);
      if (!loaded) {
        early.set(place, Math.max(reply, early.get(place) ?? 0));
      } else if (raise([[place, reply]])) {
        write(resolvedFloor());
        changed();
      }
    },
  };
}
