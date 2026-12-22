import { readFile } from "node:fs/promises";
import { type ArgOf, MAX_MARKS, type Prefs, REQUESTS } from "../../app/host-interface.ts";
import { text } from "../../app/shape.ts";
import { writeAtomic } from "./files.ts";

/** What a Mac with no file has: the defaults, and the appearance of the Mac. */
export const DEFAULT_PREFS: Prefs = {
  appearance: "System",
  githubPanel: true,
  menuBarItem: true,
  notifications: true,
  notifyWaiting: true,
  notifyDone: true,
  notifyUpdates: true,
  askBeside: true,
  columns: {},
};

/**
 * What the store takes: a page's change, and `updateNotified`, the versions the last update notification named, which the main process
 * writes and no page may (`main/versions.ts`).
 */
export type PrefsChange = ArgOf<"prefs:set"> & { updateNotified?: string };

const notified = text(1024);

export interface PrefsStore {
  get(): Promise<Prefs>;
  /** Merges the change into the settings (the columns one width at a time, the read marks thread by thread), writes the file and answers the result. */
  set(change: PrefsChange): Promise<Prefs>;
}

const defined = <T extends object>(value: T | undefined): Partial<T> =>
  Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;

type Read = NonNullable<Prefs["read"]>;

/**
 * The read marks held and those a window writes, since each window writes what it has seen (#115): each thread's later time under the
 * later floor, without the marks at or under it, and never more than `MAX_MARKS` (a file past it gives the defaults at the next start):
 * the oldest go and the floor takes their place, so that no dropped thread comes back unread.
 */
const mergedRead = (held: Read | undefined, change: Read): Read => {
  const marks = new Map(Object.entries(held?.marks ?? {}));
  for (const [place, time] of Object.entries(change.marks))
    marks.set(place, Math.max(time, marks.get(place) ?? 0));
  const newestFirst = [...marks].sort((a, b) => b[1] - a[1]);
  const floor = Math.max(held?.floor ?? 0, change.floor, newestFirst[MAX_MARKS]?.[1] ?? 0);
  return { floor, marks: Object.fromEntries(newestFirst.filter(([, time]) => time > floor)) };
};

const merge = (base: Prefs, change: PrefsChange): Prefs => ({
  ...base,
  ...defined(change),
  columns: { ...base.columns, ...defined(change.columns) },
  ...(change.read && { read: mergedRead(base.read, change.read) }),
  ...(change.stateFilters && { stateFilters: { ...base.stateFilters, ...change.stateFilters } }),
});

/**
 * This Mac's settings (design 4.3: the pages hold no storage of their own): the `Prefs` of the
 * contract in one file of the app's data folder and nothing else. A file that cannot be read, or
 * holds anything but those fields, is the defaults; writes are made one after another.
 */
export function createPrefs(file: string): PrefsStore {
  let loaded: Promise<Prefs> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const read = async (): Promise<Prefs> => {
    try {
      const stored: unknown = JSON.parse(await readFile(file, "utf8"));
      if (typeof stored !== "object" || stored === null || Array.isArray(stored))
        return DEFAULT_PREFS;
      // The page's fields are judged by the contract, the main process's own one by its own. An older app kept the folded sections
      // here (`folded`): no section's fold is a setting now.
      const { updateNotified, folded: _, ...page } = stored as Record<string, unknown>;
      if (
        !REQUESTS["prefs:set"].arg.is(page) ||
        (updateNotified !== undefined && !notified.is(updateNotified))
      )
        return DEFAULT_PREFS;
      return merge(DEFAULT_PREFS, {
        ...page,
        ...(updateNotified !== undefined && { updateNotified }),
      });
    } catch {
      return DEFAULT_PREFS;
    }
  };
  const get = () => {
    loaded ??= read();
    return loaded;
  };
  return {
    get,
    set(change) {
      const run = queue.then(async () => {
        const next = merge(await get(), change);
        // The channels' state filters are one launch's own: held for the windows, never written.
        const { stateFilters: _, ...kept } = next;
        await writeAtomic(file, `${JSON.stringify(kept)}\n`);
        loaded = Promise.resolve(next);
        return next;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
