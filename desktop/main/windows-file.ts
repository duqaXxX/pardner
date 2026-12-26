/**
 * The thread windows kept from one run to the next: `windows.json` of a person's folder, written by the main process alone at a quit and
 * read once at the next start, where the owner is asked whether they open again. It holds ids and numbers, never a message's content
 * (invariant 3), and is the app's own state on this Mac.
 */
import { readFile, rm } from "node:fs/promises";
import { placeKey } from "../../app/composer-rules.ts";
import { type DetachedThread, detachedThread } from "../../app/host-interface.ts";
import { int, list, object } from "../../app/shape.ts";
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
  const kept: SavedHost[] = [];
  for (const { bounds, shown, tabs } of first) {
    // A thread in two windows would be one thread in two views: the second is dropped.
    const once = tabs.filter((tab) => {
      const key = placeKey(tab);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const cut = once.slice(0, left);
    left -= cut.length;
    // A shown tab that was cut or dropped leaves the first one shown.
    const target = tabs[shown];
    const at = target === undefined ? -1 : cut.indexOf(target);
    if (cut.length > 0) kept.push({ bounds, shown: Math.max(0, at), tabs: cut });
  }
  return kept;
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
 */
export function keepThreadWindows(deps: {
  file: WindowsFile;
  windows: {
    /**
     * The thread windows a quit keeps, each with a tab at least: those open, or those the main window's close took
     * (`thread-windows.ts`).
     */
    snapshot(): SavedHost[];
    /** The thread windows the owner's last close of the main window with some open took, while they are kept for the quit; none else. */
    closed(): SavedHost[];
    /** Drops the list `closed` gave, unless a later close has taken another. */
    forget(hosts: SavedHost[]): void;
    restore(hosts: SavedHost[]): void;
  };
  /** Whether the `threads` saved open again: true for `Reopen`. */
  ask(threads: number): Promise<boolean>;
}): {
  /** A pairing is held (each `paired` phase), or the one held in this run has ended. */
  pairing(held: boolean): void;
  /** A main window has appeared: the start's, and each made again after a close. */
  shown(): void;
  /** `before-quit`: the windows are all there still. No question is asked after it. */
  quitting(): void;
  /** `will-quit`: no save after it in this quit, and the one asked is what the quit waits for. */
  leaving(): Promise<void>;
} {
  const { file, windows, ask } = deps;
  let held = false;
  let shown = false;
  let asked = false;
  // From the start of the offer to the answer: the owner has chosen neither, so a quit leaves the file as it is.
  let pending = false;
  // A main window has appeared whose list (`closed`) is not asked about yet. One question is up at a time, the file's or a list's.
  let due = false;
  let asking = false;
  let quit = false;
  let left = false;
  // The writes and the deletes one after another, so that the last one asked is what stays.
  const inOrder = serial();
  // The last one asked, which a quit waits on: it never rejects.
  let last: Promise<void> = Promise.resolve();
  const then = (work: () => Promise<void>) => {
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
    let hosts: SavedHost[];
    let reopen: boolean | undefined;
    try {
      hosts = await file.read();
      // A quit may have begun before the offer or while the file was read.
      reopen = await question(hosts);
    } finally {
      pending = false;
      asking = false;
    }
    if (reopen === undefined) return true;
    await then(() => file.remove());
    // A pairing that ended while the question was up has closed every thread window: none opens.
    if (reopen && held) windows.restore(hosts);
    return true;
  };
  const offerClosed = async () => {
    if (!due || asking || !held) return false;
    due = false;
    const hosts = windows.closed();
    asking = true;
    let reopen: boolean | undefined;
    try {
      reopen = await question(hosts);
    } finally {
      asking = false;
    }
    if (reopen === undefined) return true;
    windows.forget(hosts);
    if (reopen && held) windows.restore(hosts);
    return true;
  };
  const offering = () => {
    for (const next of [offer, offerClosed])
      next().then(
        (turn) => {
          if (turn) offering();
        },
        (error) => console.error(`pardner: the thread windows were not reopened: ${error}`),
      );
  };

  return {
    pairing(on) {
      held = on;
      if (on) offering();
      else {
        // The list of a main window shown before the end is not offered to the next pairing.
        due = false;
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
      if (left || !held || pending) return;
      const hosts = windows.snapshot();
      void then(() => (hosts.length > 0 ? file.write(hosts) : file.remove()));
    },
    leaving() {
      left = true;
      return last;
    },
  };
}
