import { readFile } from "node:fs/promises";
import { type ArgOf, type Prefs, REQUESTS } from "../host-interface.ts";
import { text } from "../shape.ts";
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
  /** Merges the change into the settings (the columns one width at a time, the read marks whole), writes the file and answers the result. */
  set(change: PrefsChange): Promise<Prefs>;
}

const defined = <T extends object>(value: T | undefined): Partial<T> =>
  Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;

const merge = (base: Prefs, change: PrefsChange): Prefs => ({
  ...base,
  ...defined(change),
  columns: { ...base.columns, ...defined(change.columns) },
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
        await writeAtomic(file, `${JSON.stringify(next)}\n`);
        loaded = Promise.resolve(next);
        return next;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
