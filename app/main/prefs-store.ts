/** This machine's settings as the pages see them, and as a change merges into them. */
import { serial } from "../../src/serial.ts";
import { isRecord } from "../../src/values.ts";
import { type ArgOf, MAX_FOLDS, MAX_MARKS, type Prefs, REQUESTS } from "../host-interface.ts";
import { defined } from "../same-value.ts";
import { text } from "../shape.ts";
import { Refusal, type Router } from "./router.ts";

/** What a machine with no file has: the defaults, and its own appearance. */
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
  /**
   * Merges the change into the settings (the columns one width at a time, the read marks thread by thread, the board's folds channel by
   * channel), writes the file and answers the result.
   */
  set(change: PrefsChange): Promise<Prefs>;
}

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

type Folds = NonNullable<Prefs["folds"]>;

/**
 * The folds held with each channel of `change` put last, or removed when its entry is empty, so that the one pressed longest ago is
 * first: past `MAX_FOLDS` (a file past it gives the defaults at the next start) those go.
 */
const mergedFolds = (held: Folds | undefined, change: Folds): Folds => {
  const folds = new Map(Object.entries(held ?? {}));
  for (const [channel, fold] of Object.entries(change)) {
    folds.delete(channel);
    if (fold.folded || fold.openInActive) folds.set(channel, fold);
  }
  return Object.fromEntries([...folds].slice(-MAX_FOLDS));
};

const merge = (base: Prefs, change: PrefsChange): Prefs => ({
  ...base,
  ...defined(change),
  columns: { ...base.columns, ...defined(change.columns ?? {}) },
  ...(change.read && { read: mergedRead(base.read, change.read) }),
  ...(change.folds && { folds: mergedFolds(base.folds, change.folds) }),
  ...(change.stateFilters && { stateFilters: { ...base.stateFilters, ...change.stateFilters } }),
});

/** The one file of the settings, as each app reads and writes it. `read` throws when there is none. */
export interface PrefsFile {
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

/**
 * A machine's settings (design 4.3: the pages hold no storage of their own): the `Prefs` of the
 * contract in one file of the app's data folder and nothing else. A file that cannot be read, or
 * holds anything but those fields, is the defaults; writes are made one after another.
 */
export function createPrefsStore(file: PrefsFile): PrefsStore {
  let loaded: Promise<Prefs> | undefined;
  const inOrder = serial();
  const read = async (): Promise<Prefs> => {
    try {
      const stored: unknown = JSON.parse(await file.read());
      if (!isRecord(stored)) return DEFAULT_PREFS;
      // The page's fields are judged by the contract, the main process's own one by its own. An older app kept the folded sections
      // here (`folded`): no section's fold is a setting now.
      const { updateNotified, folded: _, ...page } = stored;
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
    set: (change) =>
      inOrder(async () => {
        const next = merge(await get(), change);
        // The channels' state filters are one launch's own: held for the windows, never written.
        const { stateFilters: _, ...kept } = next;
        await file.write(`${JSON.stringify(kept)}\n`);
        loaded = Promise.resolve(next);
        return next;
      }),
  };
}

/** `prefs:set`: the change stored, then told to the windows. */
export const storingPrefs =
  (prefs: PrefsStore, router: Pick<Router, "deliver">) =>
  async (change: PrefsChange): Promise<Prefs> => {
    // The error of the disk names the data folder: the page hears only that it failed.
    const next = await prefs.set(change).catch(() => {
      throw new Refusal("prefs:set", "not saved");
    });
    router.deliver("prefs:changed", next);
    return next;
  };
