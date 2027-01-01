/**
 * The thread windows kept from one run to the next: `windows.json` of a person's folder, written by the main process alone at a quit and
 * read once at the next start, where the owner is asked whether they open again. It holds ids and numbers, never a message's content
 * (invariant 3), and is the app's own state on this Mac.
 */
import { readFile, rm } from "node:fs/promises";
import { placeKey } from "../../app/composer-rules.ts";
import { type DetachedThread, detachedThread } from "../../app/host-interface.ts";
import { int, list, object } from "../../src/protocol/shape.ts";
import { serial } from "../../src/serial.ts";
import { errorCode } from "../../src/values.ts";
import { writeAtomic } from "./files.ts";

/** The most hosts and tabs read back: a bound on a file the owner could edit by hand. */
export const MAX_HOSTS = 40;
export const MAX_TABS = 200;

/** A thread window as a quit left it: its normal bounds, the index of the tab shown, its tabs in order. */
export interface SavedHost {
  bounds: { x: number; y: number; width: number; height: number };
  shown: number;
  tabs: DetachedThread[];
}

const coordinate = int(-1_000_000, 1_000_000);
const length = int(1, 1_000_000);
const tab = object(detachedThread);
const host = object({
  bounds: object({ x: coordinate, y: coordinate, width: length, height: length }),
  shown: int(0, Number.MAX_SAFE_INTEGER),
  tabs: list(tab, Number.MAX_SAFE_INTEGER),
});

/**
 * `hosts` with the tabs `keep` answers true for, asked in order: a window left with none is dropped, and the shown thread stays
 * shown, or else the first.
 */
export function keptTabs(
  hosts: SavedHost[],
  keep: (tab: SavedHost["tabs"][number]) => boolean,
): SavedHost[] {
  return hosts.flatMap(({ bounds, shown, tabs }) => {
    const left = tabs.filter(keep);
    const at = left.indexOf(tabs[shown] as SavedHost["tabs"][number]);
    return left.length === 0 ? [] : [{ bounds, shown: Math.max(0, at), tabs: left }];
  });
}

/**
 * The first `MAX_HOSTS` hosts and `MAX_TABS` tabs of what was stored, each thread once, where it comes first, or undefined when it is not
 * a file of hosts.
 */
function parsed(stored: unknown): SavedHost[] | undefined {
  if (typeof stored !== "object" || stored === null) return undefined;
  const { hosts } = stored as { hosts?: unknown };
  if (!Array.isArray(hosts) || Object.keys(stored).length !== 1) return undefined;
  const first = hosts.slice(0, MAX_HOSTS);
  if (!first.every((one) => host.is(one))) return undefined;
  let left = MAX_TABS;
  const seen = new Set<string>();
  // A thread in two windows would be one thread in two views: the second is dropped.
  return keptTabs(first, (tab) => {
    const key = placeKey(tab);
    if (seen.has(key) || left === 0) return false;
    seen.add(key);
    left -= 1;
    return true;
  });
}

/** The file of the thread windows. */
export interface WindowsFile {
  /** The hosts stored, none for no file; a file that cannot be read is deleted, and logged without its content. */
  read(): Promise<SavedHost[]>;
  write(hosts: SavedHost[]): Promise<void>;
  remove(): Promise<void>;
}

/** `windows.json` at `file`, written whole and renamed into place. */
export function createWindowsFile(file: string): WindowsFile {
  const remove = () => rm(file, { force: true });
  return {
    async read() {
      let hosts: SavedHost[] | undefined;
      try {
        hosts = parsed(JSON.parse(await readFile(file, "utf8")));
      } catch (error) {
        if (errorCode(error) === "ENOENT") return [];
      }
      if (hosts !== undefined) return hosts;
      // Neither the path, which names the person's folder, nor what the file held.
      console.error("pardner: the saved thread windows could not be read and are dropped");
      await remove().catch(() => {});
      return [];
    },
    write: (hosts) => writeAtomic(file, `${JSON.stringify({ hosts })}\n`),
    remove,
  };
}

/**
 * What the app does with the file (#571): a quit while a pairing is held saves the thread windows `snapshot` gives, or deletes the file
 * when it gives none; at the start, once the main window has appeared and the link is paired, the owner is asked once whether the saved ones open
 * again, and the file goes at the answer, so that a crash later in the run never offers a list older than the crash. The end of a pairing
 * deletes it, and drops the question of a list. A quit with no pairing held leaves it for the start that is paired, and one while the
 * question is unanswered, for the next start; nothing is asked once a quit has begun. Each main window made again after the owner closed it
 * asks the same of the thread windows that close took, once a pairing is held; the answer drops that list, and a quit before it saves the
 * list.
 *
 * With several persons (persons design, P4) the file is one person's. A switch away saves as a quit does (`away`), and the return
 * opens what was saved with no question (`back`). The question at the start is for the person in use then, once: an answer that comes
 * after their person was left does nothing, and a quit or a switch before the saved windows were offered or opened leaves the file.
 */
export function keepThreadWindows(deps: {
  file: WindowsFile;
  windows: {
    /**
     * The thread windows a quit keeps, each with a tab at least: those open, or those the main window's close took, and those that wait
     * for the main window to leave full screen (`thread-windows.ts`).
     */
    snapshot(): SavedHost[];
    /** The thread windows the owner's last close of the main window with some open or waiting took, while they are kept for the quit; none else. */
    closed(): SavedHost[];
    /** Drops the list `closed` gave, unless a later close has taken another. */
    forget(hosts: SavedHost[]): void;
    /** Resolves once the windows it opened are up; nothing to wait for where it gives none. */
    restore(hosts: SavedHost[]): unknown;
  };
  /** Whether the `threads` saved open again: true for `Reopen`. */
  ask(threads: number): Promise<boolean>;
  /** Whether the person is the one in use as the app starts, who alone is asked about their file; true where not given. */
  start?: boolean;
}): {
  /** A pairing is held (each `paired` phase), or the one held in this run has ended. */
  pairing(held: boolean): void;
  /** A main window has appeared: the start's, and each made again after a close. */
  shown(): void;
  /** `before-quit`: the windows are all there still. No question is asked after it. */
  quitting(): void;
  /** The person is left by a switch: called with their windows all there still. */
  away(): void;
  /**
   * The person was switched back to: the saved windows open once a pairing is held. `after` runs once they are up, or at once where
   * they wait for the main window to leave full screen, and not at all when the person is left first.
   */
  back(after?: () => void): void;
  /** `will-quit`: no save after it in this quit, and the one asked is what the quit waits for. */
  leaving(): Promise<void>;
  /**
   * The person is being removed (persons design, P8): the file is neither written nor removed from here on, and this resolves
   * once what was asked before has ended.
   */
  end(): Promise<void>;
} {
  const { file, windows, ask } = deps;
  let held = false;
  let shown = false;
  let asked = deps.start === false;
  // From a switch back to the person until their saved windows are opened.
  let returning = false;
  let reading = false;
  let afterReturn: (() => void) | undefined;
  // How often the person was left: a question put before the last time is no longer theirs to answer.
  let departures = 0;
  // From the start of the offer to the answer: the owner has chosen neither, so a quit leaves the file as it is.
  let pending = false;
  // A main window has appeared whose list (`closed`) is not asked about yet. One question is up at a time, the file's or a list's.
  let due = false;
  let asking = false;
  let quit = false;
  let left = false;
  let ended = false;
  // The writes and the deletes one after another, so that the last one asked is what stays.
  const inOrder = serial();
  // The last one asked, which a quit waits on: it never rejects.
  let last: Promise<void> = Promise.resolve();
  const then = (work: () => Promise<void>) => {
    if (!ended)
      last = inOrder(work).catch((error) => {
        const code = errorCode(error) ?? "failed";
        console.error(`pardner: the thread windows were not saved: ${code}`);
      });
    return last;
  };

  /** Whether the `hosts` open again, or undefined when they hold no thread or a quit has begun, which is asked nothing. */
  const question = async (hosts: SavedHost[]) => {
    const threads = hosts.reduce((sum, { tabs }) => sum + tabs.length, 0);
    if (threads === 0 || quit) return undefined;
    return ask(threads);
  };

  // Each resolves true once it has had the turn, so that a question that waited for it comes next.
  const offer = async () => {
    if (asked || !held || !shown) return false;
    asked = true;
    pending = true;
    asking = true;
    const left = departures;
    let hosts: SavedHost[];
    let reopen: boolean | undefined;
    try {
      hosts = await file.read();
      // A quit may have begun before the offer or while the file was read, and so may a switch away.
      reopen = left === departures ? await question(hosts) : undefined;
    } finally {
      if (left === departures) pending = false;
      asking = false;
    }
    if (reopen === undefined || left !== departures) return true;
    // A pairing that ended while the question was up has closed every thread window: none opens. The windows first, in the same
    // turn as the check above: a switch that came while the file was deleted would find them opened for a person it had left.
    await Promise.all([
      reopen && held ? windows.restore(hosts) : undefined,
      then(() => file.remove()),
    ]);
    return true;
  };
  const offerClosed = async () => {
    if (!due || asking || !held) return false;
    due = false;
    const hosts = windows.closed();
    asking = true;
    const left = departures;
    let reopen: boolean | undefined;
    try {
      reopen = await question(hosts);
    } finally {
      asking = false;
    }
    if (reopen === undefined || left !== departures) return true;
    windows.forget(hosts);
    if (reopen && held) await windows.restore(hosts);
    return true;
  };
  const reopenSaved = async () => {
    if (!returning || reading || !held || quit) return false;
    reading = true;
    const left = departures;
    let hosts: SavedHost[] = [];
    try {
      // After the writes before it: the save of the switch that left them may still be on its way.
      await then(async () => {
        hosts = await file.read();
      });
    } finally {
      reading = false;
    }
    // Left, quit or unpaired while the file was read: it stays.
    if (left !== departures || quit || !held) return true;
    returning = false;
    const up = windows.restore(hosts);
    void then(() => file.remove());
    await up;
    if (left === departures && !quit) afterReturn?.();
    return true;
  };
  const offering = () => {
    for (const next of [offer, offerClosed, reopenSaved])
      next().then(
        (turn) => {
          if (turn) offering();
        },
        (error) => console.error(`pardner: the thread windows were not reopened: ${error}`),
      );
  };

  /** What a quit and a switch away keep: the open thread windows, or the list the main window's close took. */
  const save = () => {
    // Not while the file holds what the owner has not been offered or given back yet.
    if (left || !held || pending || returning) return;
    const hosts = windows.snapshot();
    void then(() => (hosts.length > 0 ? file.write(hosts) : file.remove()));
  };

  return {
    pairing(on) {
      held = on;
      if (on) offering();
      else {
        // The list of a main window shown before the end is not offered to the next pairing.
        due = false;
        returning = false;
        void then(() => file.remove());
      }
    },
    shown() {
      shown = true;
      due = true;
      offering();
    },
    quitting() {
      quit = true;
      save();
    },
    away() {
      departures++;
      // One left before their file was offered keeps it for the return.
      if (asked) save();
      asked = true;
      // Nothing opens for a person who is not in use: a return not finished starts over at the next one.
      returning = false;
      due = false;
    },
    back(after) {
      asked = true;
      pending = false;
      returning = true;
      afterReturn = after;
      offering();
    },
    leaving() {
      left = true;
      return last;
    },
    end() {
      ended = true;
      // Nothing is asked or opened for them any more either.
      quit = true;
      return last;
    },
  };
}
