/** This machine's settings as the pages see them, as a change merges into them, and as several persons of the app share them. */
import { serial } from "../../src/serial.ts";
import { isRecord } from "../../src/values.ts";
import { type ArgOf, MAX_FOLDS, MAX_MARKS, type Prefs, REQUESTS } from "../host-interface.ts";
import { defined } from "../same-value.ts";
import { text } from "../shape.ts";
import { FIRST } from "./persons.ts";
import { Refusal, type Router } from "./router.ts";

/** What a machine with no file has: the defaults, and its own appearance. */
export const DEFAULT_PREFS: Prefs = {
  appearance: "System",
  menuBarItem: true,
  notifications: true,
  notifyWaiting: true,
  notifyDone: true,
  notifyChecks: true,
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
  /**
   * Merges the change into the settings (the columns one width at a time, the read marks thread by thread, the board's folds channel by
   * channel), writes the file and answers the result.
   */
  set(change: PrefsChange): Promise<Prefs>;
}

/** What is common to every person of the app, held in the first one's file (persons design, P6). */
const COMMON = ["appearance", "columns", "menuBarItem"] as const;

const commonOf = (prefs: Prefs) =>
  Object.fromEntries(COMMON.map((field) => [field, prefs[field]])) as Pick<
    Prefs,
    (typeof COMMON)[number]
  >;

/** The store of one file, which the first person's is: its own settings can be dropped and the common ones kept. */
export interface FileStore extends PrefsStore {
  /** Drops every field that is a person's own, from memory and from the file, in one turn of the writes. */
  forgetOwn(): Promise<void>;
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
  /** Removes what a write that never ended left beside the file, where its writer can tell. */
  sweep?(): Promise<void>;
}

/**
 * One settings file (design 4.3: the pages hold no storage of their own): the `Prefs` of the
 * contract in one file of a person's folder and nothing else. A file that cannot be read, or
 * holds anything but those fields, is the defaults; writes are made one after another.
 */
export function createPrefsStore(file: PrefsFile): FileStore {
  let loaded: Promise<Prefs> | undefined;
  const inOrder = serial();
  const read = async (): Promise<Prefs> => {
    try {
      const stored: unknown = JSON.parse(await file.read());
      if (!isRecord(stored)) return DEFAULT_PREFS;
      // The page's fields are judged by the contract, the main process's own one by its own. An older app kept the folded sections
      // here (`folded`) and `askBeside`, which the person's arrangement holds now (#682), and the switch of the GitHub panel
      // (`githubPanel`), which the channel's own view replaced: none is a setting here.
      const { updateNotified, folded: _, askBeside: __, githubPanel: ___, ...page } = stored;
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
  const store = async (next: Prefs): Promise<Prefs> => {
    // The channels' state filters are one launch's own: held for the windows, never written.
    const { stateFilters: _, ...kept } = next;
    await file.write(`${JSON.stringify(kept)}\n`);
    loaded = Promise.resolve(next);
    return next;
  };
  return {
    get,
    set: (change) => inOrder(async () => store(merge(await get(), change))),
    forgetOwn: () =>
      inOrder(async () => {
        await store({ ...DEFAULT_PREFS, ...commonOf(await get()) });
        // In the same turn: no write of this store is on its way, and what one left holds what was just dropped.
        await file.sweep?.();
      }),
  };
}

/** A numbered person's settings: the common fields of the first person's store, every other from their own. */
function overBoth(first: PrefsStore, own: PrefsStore): PrefsStore {
  const get = async () => ({ ...(await own.get()), ...commonOf(await first.get()) });
  return {
    get,
    async set(change) {
      const fields = Object.entries(change);
      for (const [store, common] of [
        [first, true],
        [own, false],
      ] as const) {
        const part = fields.filter(
          ([field]) => (COMMON as readonly string[]).includes(field) === common,
        );
        if (part.length > 0) await store.set(Object.fromEntries(part));
      }
      return get();
    },
  };
}

/** One person's settings, as the app holds them: their removal ends them. */
export interface PersonPrefs extends PrefsStore {
  /** Takes no change from here on, and resolves once those asked have been written or have failed (persons design, P8). */
  end(): Promise<void>;
}

/**
 * The settings of the app's persons. `first` is the one store of the first person's file, where every person reads and writes the
 * common fields: a store holds its file in memory and writes it whole, so two over one file would undo each other's changes.
 * Answers the store of each person by their name: the first person's is `first`, and another's lies over the store of their own
 * file, which `own` makes. A common change one of them stores is told to the pages of the others, through their `router`.
 */
export function personsPrefs(first: PrefsStore) {
  const persons = new Set<{ store: PrefsStore; router: Pick<Router, "deliver"> }>();
  return (router: Pick<Router, "deliver">, name: string, own: () => PrefsStore): PersonPrefs => {
    const store = name === FIRST ? first : overBoth(first, own());
    const person = { store, router };
    persons.add(person);
    let ended = false;
    /** Settles once every change asked has: a change of common fields alone may end before an earlier one. */
    let asked: Promise<unknown> = Promise.resolve();
    const set = async (change: PrefsChange) => {
      const next = await store.set(change);
      if (COMMON.some((field) => change[field] !== undefined))
        for (const other of persons)
          if (other !== person) other.router.deliver("prefs:changed", await other.store.get());
      return next;
    };
    return {
      get: store.get,
      set(change) {
        if (ended) return Promise.reject(new Error("the person's settings have ended"));
        const done = set(change);
        asked = Promise.allSettled([asked, done]);
        return done;
      },
      async end() {
        ended = true;
        persons.delete(person);
        await asked;
      },
    };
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
