/**
 * The persons of one app (persons design, P1 and P2): a main half each, over a folder of its own with its link, and one of them
 * in use, which is the one on screen. The first person is the data folder itself, under the name `1`; every other is a numbered
 * folder under `persons/`. The list is those folders and the names `person.json` holds, so that a `persons/` that cannot be listed
 * takes no one out. No phase takes a person out of the list, and nothing here deletes a file of theirs but a removal the owner
 * asked for (P8).
 */
import { list, object, only } from "../../src/protocol/shape.ts";
import { serial } from "../../src/serial.ts";
import { type AppUpdate, holds, localPerson } from "../host-interface.ts";
import { eraseCopyKey } from "../link/copy-store.ts";
import type { Disk } from "../link/host.ts";
import {
  COPY_FOLDER,
  DRAFTS_FILE,
  join,
  KEYS_FOLDER,
  LINK_FOLDER,
  leftBy,
  namedDevice,
  PAIRING_FOLDER,
  PREFS_FILE,
  PUSH_FILE,
  WHO_FILE,
  WINDOWS_FILE,
} from "../link/path.ts";
import { fromJson, utf8Encode } from "../utf8.ts";
import type { LinkClient } from "./link-client.ts";
import type { Router } from "./router.ts";

/** The first person's name, whose folder is the data folder. */
export const FIRST = "1";

/** `person.json`: who is in use, every person, and those whose removal is not finished. */
const personFile = object({
  version: only(1),
  current: localPerson,
  persons: list(localPerson, Number.MAX_SAFE_INTEGER),
  removing: list(localPerson, Number.MAX_SAFE_INTEGER),
});

/** A person's files, beside their stores' folders, in the order a removal takes them (persons design, P8). */
const PERSON_FILES = [DRAFTS_FILE, WINDOWS_FILE, WHO_FILE, PUSH_FILE];

/**
 * What `push.json` of a person's `folder` names: their device, whose push folder in the app group is theirs, or none where
 * there is no such file or it does not read. Undefined while the file is there and cannot be read: it is not an absent one.
 */
export function pushDevice(
  disk: Pick<Disk, "read">,
  folder: string,
): { device: string | undefined } | undefined {
  let unread = false;
  const device = namedDevice(folder, (path) => {
    const marker = disk.read(path);
    unread = marker.is === "failed" || marker.is === "protected";
    return marker.is === "ok" ? marker.bytes : undefined;
  });
  return unread ? undefined : { device };
}

/** What the set asks of a person's half. */
export interface PersonHalf {
  /** For the phase it last told: at `sheet` a switch is refused. */
  router: Pick<Router, "latest">;
  /** Resolves at the first phase the person's link tells that says something. */
  phased: Promise<void>;
  /** Forks the person's link; the set calls it once. */
  fork(): Pick<LinkClient, "networkUp" | "stop">;
  /**
   * Ends the half for a removal (persons design, P8, step 2): its windows, its drafts, its writes and its link. Resolves once
   * nothing of it writes any more, and is asked again where it rejected.
   */
  end(): Promise<void>;
  /**
   * Takes back what notifies this device of the person, before their removal is written down (iPhone push design 11.1):
   * their link's push registration, on the iPhone alone. It never rejects: the person is removed whatever becomes of it.
   * It answers what puts it back when the removal could not be written.
   */
  leave?(): Promise<() => void>;
  /** The app's own update, for the person's Settings; none where the app does not update itself. */
  appUpdate?(state: AppUpdate): void;
}

/** The set of persons over the folders of `data`: who is listed, who is in use, their links, a switch, an add and the quit. */
export function createPersons<H extends PersonHalf>(deps: {
  disk: Pick<Disk, "list" | "read" | "writeAtomic" | "remove" | "removeTree" | "takeFolder">;
  /** The app's data folder, which is the first person's. */
  data: string;
  /** The push folder of the app group, with a folder for each device id in it: the iPhone's alone. */
  pushFolder?: string | undefined;
  /** Drops the first person's own settings, whose file stays for the common ones (persons design, P8, step 4). */
  forgetFirst(): Promise<void>;
  /** Takes away every notification of a person, where a notification outlasts its app's windows (P8, step 3). */
  unnotify?(person: string): Promise<void>;
  /** The list, the person in use or a removal changed: the persons' menu reads `list` again. */
  changed?(): void;
  /** A person's half over their `folder`, with no link yet. `inUse` says whether they are the person in use. */
  half(name: string, folder: string, inUse: () => boolean): H;
  /**
   * A half made after the start, for a person the file named once it could be read: the app gives it what it gave each half
   * at its start.
   */
  late?(half: H): void;
  /**
   * Puts `to` on screen in place of `from`. It makes ready what it needs, then calls `take` once, which makes `to` the person
   * in use and answers true; false means that no switch may be made any more (a quit, a recovery key to write down), and the
   * swap drops what it made ready. What it then opens is `to`'s. It resolves once `to` is on screen, and only then is `to`
   * written; a swap that rejects writes nothing, and one that rejects after `take` leaves `to` in use. With no swap, the set
   * takes at once.
   */
  swap?(from: H, to: H, take: () => boolean): Promise<void>;
  /** Every link starts at once: where each has a process of its own (the Mac). Else the person in use starts alone first. */
  together?: boolean;
}) {
  const { disk, data } = deps;
  const others = join(data, "persons");
  const file = join(data, "person.json");

  /** The numbered folders; undefined when `persons/` is there and cannot be listed. */
  const numbered = (): string[] | undefined => {
    const listed = disk.list(others);
    if (listed.is === "failed") return undefined;
    return listed.is === "ok"
      ? listed.names.filter((one) => one !== FIRST && localPerson.is(one))
      : [];
  };
  /** The file as it reads now; undefined while it is there and cannot be read. One that is missing or malformed holds nothing. */
  const stored = (): { current?: string; persons: string[]; removing: string[] } | undefined => {
    const read = disk.read(file);
    if (read.is === "failed" || read.is === "protected") return undefined;
    const held = read.is === "ok" ? fromJson(read.bytes, personFile) : undefined;
    return held ?? { persons: [], removing: [] };
  };

  const found = stored();
  const { current: last, persons: kept, removing } = found ?? { persons: [], removing: [] };
  /** Whether the file's `removing` is still not known: it could not be read at the start, and not since. */
  let unread = found === undefined;
  const folders = numbered();
  const numbers = [...new Set([...(folders ?? []), ...kept.filter((one) => one !== FIRST)])].sort(
    (a, b) => Number(a) - Number(b),
  );
  const own = disk.list(data);
  // The data folder is a person once it holds a person's stores, while it is the only one, or once the file has named it. A
  // listing that fails says nothing of what it holds, and takes no one out of the list.
  const first =
    numbers.length === 0 ||
    kept.includes(FIRST) ||
    own.is === "failed" ||
    (own.is === "ok" && own.names.some((one) => one === KEYS_FOLDER || one === PAIRING_FOLDER));

  const halves = new Map<string, H>();
  const links = new Map<string, ReturnType<PersonHalf["fork"]>>();
  const inTurn = serial();
  /** The names added in this run: no removal of an earlier one holds them any more, their folder having been gone. */
  const added = new Set<string>();
  /** The names whose removal is running: the others of `removing` were left unfinished. */
  const running = new Set<string>();
  let current = "";
  /** Whether every person's link has been started, the ones after the person in use included. */
  let linking = false;
  let asked = 0;
  /** The switches and adds asked: `asked` orders the switches alone. */
  let choices = 0;
  let stopped = false;
  let quitting = false;
  let update: AppUpdate | undefined;

  /** One past the highest number taken: by a folder, by a person not yet in one, or by one being removed. */
  const next = (listed: string[]): string =>
    String(Math.max(1, ...[...listed, ...halves.keys(), ...removing].map(Number)) + 1);
  const make = (person: string): H => {
    const half = deps.half(person, folderOf(person), () => current === person);
    halves.set(person, half);
    if (update) half.appUpdate?.(update);
    return half;
  };
  const inUse = (): H => halves.get(current) as H;
  const folderOf = (person: string): string => (person === FIRST ? data : join(others, person));
  /** The answer of the last `switchTo` asked, which one asked before it waits for. */
  let lastSwitch: Promise<void> = Promise.resolve();
  const fork = (person: string): void => {
    if (stopped || links.has(person) || removing.includes(person)) return;
    links.set(person, (halves.get(person) as H).fork());
  };

  // A name being removed gets no half: it is never forked nor switched to. A removal needs a second person, so a file that
  // leaves no one was not written by the app, and a new person is made in place of starting one that is being removed.
  const names = [...(first ? [FIRST] : []), ...numbers].filter((one) => !removing.includes(one));
  if (names.length === 0) names.push(next(numbers));
  current = last !== undefined && names.includes(last) ? last : (names[0] as string);
  for (const person of names) make(person);

  /**
   * Reads the file again while what it holds is not known, and answers whether it can be read at all: a write over one that
   * cannot would lose the removals it holds, and the persons it names whose folder is not made yet.
   */
  const readable = (): boolean => {
    const held = stored();
    if (held === undefined) return false;
    if (!unread) return true;
    unread = false;
    removing.push(...held.removing.filter((one) => !added.has(one) && !removing.includes(one)));
    for (const one of held.persons) {
      if (halves.has(one) || removing.includes(one)) continue;
      const half = make(one);
      // Where the others have their links, this one gets its own now: nothing else would fork it before a switch.
      if (linking) fork(one);
      deps.late?.(half);
    }
    deps.changed?.();
    return true;
  };
  /**
   * Called in the queue's turn, and only by an app that has or had a second person: one person's has no such file. Answers whether
   * the file was written. A removal's end asks for a flush, and so does every write while one is unfinished: it is finished from
   * this file, and a damaged one says no removal (design P1).
   */
  const write = (durable = false): boolean => {
    if (!readable()) return false;
    const value = { version: 1, current, persons: [...halves.keys()], removing };
    const bytes = utf8Encode(JSON.stringify(value));
    const flushed = durable || removing.length > 0;
    return disk.writeAtomic(file, bytes, { durable: flushed }).is !== "failed";
  };
  /** The persons who may be switched to: a name in `removing` is none. */
  const staying = (): string[] => [...halves.keys()].filter((one) => !removing.includes(one));

  // At `sheet` a recovery key is on screen to be written down, and the window holds it.
  const held = (): boolean => holds(inUse().router.latest("link:phase")) === "sheet";

  async function change(person: string): Promise<void> {
    readable();
    const to = halves.get(person);
    if (stopped || to === undefined || removing.includes(person) || person === current || held())
      return;
    fork(person);
    const take = (): boolean => {
      // Asked again: a quit or a recovery key may have come while the swap made ready.
      if (stopped || quitting || held()) return false;
      current = person;
      return true;
    };
    if (deps.swap) await deps.swap(inUse(), to, take);
    else take();
    if (current !== person) return;
    // Only now: a crash halfway returns to the person before. A write that fails does the same at the next start.
    write();
    deps.changed?.();
  }

  /**
   * Step 4 of a removal: their device's folder in the app group, what is a person's in their folder, then that folder, or for
   * the first person their own settings.
   */
  async function erase(person: string): Promise<void> {
    const folder = folderOf(person);
    // The store's words, and the disk's, name no person.
    const undeleted = () => new Error(`person ${person}: a file could not be deleted`);
    const done = (answer: { is: string }): void => {
      if (answer.is === "failed") throw undeleted();
    };
    // Before `push.json` goes, which names that folder (iPhone push design 11.1).
    if (deps.pushFolder !== undefined) {
      const marked = pushDevice(disk, folder);
      // A file that cannot be read is not an absent one: nothing of theirs goes until it reads.
      if (marked === undefined) throw new Error(`person ${person}: a file could not be read`);
      if (marked.device !== undefined) done(disk.removeTree(join(deps.pushFolder, marked.device)));
    }
    // The key of their copy goes before anything else of it (local copy design 9). With no folder there is no key, and
    // taking it would make one, which a full disk refuses.
    const copy = join(folder, COPY_FOLDER);
    if (disk.list(copy).is !== "absent")
      try {
        // The folder goes a few lines down: there is nothing to keep out of backups.
        eraseCopyKey(disk, copy, () => {});
      } catch {
        throw undeleted();
      }
    for (const name of [KEYS_FOLDER, PAIRING_FOLDER, LINK_FOLDER, COPY_FOLDER])
      done(disk.removeTree(join(folder, name)));
    for (const name of PERSON_FILES) done(disk.remove(join(folder, name)));
    if (person !== FIRST) return done(disk.removeTree(folder));
    // The data folder stays: what a write that never ended left in it goes by its name.
    const listed = disk.list(folder);
    done(listed);
    // The settings file stays: a store's temporary of it goes here, the Mac main process's with `forgetFirst`.
    for (const found of listed.is === "ok" ? listed.names : [])
      if (found === `${PREFS_FILE}.tmp` || PERSON_FILES.some((name) => leftBy(name, found)))
        done(disk.remove(join(folder, found)));
    // The error of the disk names the data folder, and this one reaches a page.
    await deps.forgetFirst().catch(() => {
      throw new Error(`person ${person}: their settings could not be dropped`);
    });
  }

  /**
   * Steps 2 to 5 of a removal, for a name that is written in `removing` and is not in use. It rejects where a step fails, and the
   * name stays in `removing`: asked again, or at the next start, it goes on from what is left.
   */
  async function finish(person: string): Promise<void> {
    running.add(person);
    // A row left "not removed" is running again.
    deps.changed?.();
    try {
      const half = halves.get(person);
      if (half) {
        await half.end();
        halves.delete(person);
        links.delete(person);
      }
      await deps.unnotify?.(person);
      await erase(person);
      removing.splice(removing.indexOf(person), 1);
      if (write(true)) return;
      removing.push(person);
      throw new Error(`person ${person}: the end of the removal could not be written down`);
    } finally {
      running.delete(person);
      deps.changed?.();
    }
  }

  return {
    /** The person in use. */
    current: inUse,
    /** Every person, the one in use included. */
    all: (): IterableIterator<H> => halves.values(),
    /** The person of this name, if they are one of the app's and not being removed. */
    get: (person: string): H | undefined =>
      removing.includes(person) ? undefined : halves.get(person),
    /** How many persons there are, those being removed left out. */
    size: (): number => staying().length,
    /** The halves of the persons who may be switched to. */
    staying: (): H[] => staying().map((one) => halves.get(one) as H),
    /** Whether the person in use stays: a recovery key is on their screen to be written down. */
    held,
    /** How many switches and adds were asked so far: one that moved says that a person was chosen meanwhile. */
    chosen: (): number => choices,
    /** Whether the persons' folders could be listed at the start: else a person of the app may be in none of `all()`. */
    whole: folders !== undefined,
    /**
     * Every person the menu lists, by number: those with a half, and those whose removal is not finished. `removing` marks one
     * that was left unfinished, never one that is running.
     */
    list(): { person: string; folder: string; current: boolean; removing: boolean }[] {
      return [...new Set([...halves.keys(), ...removing])]
        .sort((a, b) => Number(a) - Number(b))
        .map((person) => ({
          person,
          folder: folderOf(person),
          current: person === current,
          removing: removing.includes(person) && !running.has(person),
        }));
    },
    /** The app was asked to quit: no switch takes from here. */
    quitting(): void {
      quitting = true;
    },
    /**
     * Forks the links, once the app can hear them: the person in use first. The others start at once where `together`, else
     * after that one's first phase, so that the first screen waits for one link. A person the file does not name is kept in it,
     * and a removal that was left is finished before any link starts.
     */
    start(): void {
      if (halves.size > 1 && [...halves.keys()].some((one) => !kept.includes(one)))
        void inTurn(async () => void write());
      const forking = () => {
        fork(current);
        const rest = () => {
          linking = true;
          for (const person of halves.keys()) fork(person);
        };
        if (deps.together) rest();
        else void inUse().phased.then(rest);
      };
      if (removing.length === 0) {
        forking();
        return;
      }
      for (const person of removing) running.add(person);
      void inTurn(async () => {
        // One that fails again is kept for the next ask, and holds no other back.
        for (const person of [...removing]) await finish(person).catch(() => {});
        forking();
      });
    },
    /**
     * Puts `person` on screen. Of the switches asked while one is made, only the last is made, and each of those it takes the
     * place of resolves once it has been.
     */
    switchTo(person: string): Promise<void> {
      choices++;
      const turn = ++asked;
      let taken = true;
      lastSwitch = inTurn(async () => {
        if (turn === asked) await change(person);
        else taken = false;
      }).then(() => (taken ? undefined : lastSwitch));
      return lastSwitch;
    },
    /**
     * Makes the next person and switches to them, in one turn. One whose swap fails or does not take stays in the list with
     * their link running: a row to switch to again. Makes none while `persons/` cannot be listed, since a number could be
     * taken twice, and answers whether it made one.
     */
    add(): Promise<boolean> {
      choices++;
      return inTurn(async () => {
        // First, so that the number is past those of the removals the file holds.
        readable();
        const listed = numbered();
        if (stopped || held() || listed === undefined) return false;
        const person = next(listed);
        added.add(person);
        make(person);
        // Before the switch: their row stays also when it fails, and their folder is made by the link alone.
        write();
        deps.changed?.();
        await change(person);
        return true;
      });
    },
    /**
     * Removes `person` from this device (persons design, P8), in turn with the switches and the adds: their link, their
     * notifications and their files. It does nothing for the only person, during a quit and, for the person in use, where no
     * switch may be made (`switchTo`). It rejects where a step fails, or where the removal cannot be written down; a removal
     * left unfinished is finished when asked again and at the next start.
     */
    remove(person: string): Promise<void> {
      return inTurn(async () => {
        if (stopped || quitting) return;
        if (!readable())
          throw new Error(`person ${person}: not removed while person.json cannot be read`);
        const others = staying().filter((one) => one !== person);
        const left = removing.includes(person);
        if (!left && (!halves.has(person) || others[0] === undefined)) return;
        if (person === current) {
          if (others[0] === undefined) return;
          await change(others[0]);
          if (current === person) return;
        }
        if (!left) {
          // First, while their link still runs: nothing reaches this device once they are gone.
          const stay = await halves.get(person)?.leave?.();
          // Written before anything of theirs ends, so that a cut is finished at the next start.
          removing.push(person);
          if (!write(true)) {
            removing.splice(removing.indexOf(person), 1);
            stay?.();
            throw new Error(`person ${person}: the removal could not be written down`);
          }
        }
        await finish(person);
      });
    },
    /** The app's own update, told to every person and to each made later. */
    appUpdate(state: AppUpdate): void {
      update = state;
      for (const half of halves.values()) half.appUpdate?.(state);
    },
    /** The machine woke, or the app came back: every link dials at once. */
    networkUp(): void {
      for (const link of links.values()) link.networkUp();
    },
    /** Stops every link together, each with its own patience; resolves once all have ended. No link starts after it. */
    async stop(): Promise<void> {
      stopped = true;
      await Promise.all([...links.values()].map((link) => link.stop()));
    },
  };
}
