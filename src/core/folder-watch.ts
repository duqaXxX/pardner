/**
 * The folder list of the bot's profile, kept current (session settings design 3.8): a scan of the
 * allowed root at the start, then again after a change under it or in the agent's record of trust.
 *
 * Node's recursive `fs.watch` on macOS (FSEvents) reports a path under the root as `a/b`, and a
 * second watch on the directory that holds the record, filtered on its name, sees the record
 * replaced by a rename as often as the agent does it (a watch on the file itself goes quiet after
 * the first). A change starts a wait of `SETTLE_SECONDS`, and the events that come meanwhile fold
 * into the one scan that follows, so a burst is one scan. Events the list cannot show are dropped
 * before they start a wait: a folder deeper than the list reaches, a hidden one, one inside a git
 * repository, a file. A path that is gone, or is no folder now, counts only if the last scan saw a
 * folder there: an editor's temporary file, or a deleted file, starts nothing. A change of the
 * record starts a scan only when the agent's fingerprint of its trusted set differs from the one
 * the last scan began with: the agent rewrites the record for its own reasons, and a scan
 * re-checks the trust of every folder. A scan that cannot read
 * the root is told as `null` and tried again after `RETRY_SECONDS`, with the watch opened anew,
 * since the docs say a watch follows the inode it opened (Node 26 `fs.watch`, "Inodes"); so is a
 * watch that could not open.
 */
import { type FSWatcher, watch } from "node:fs";
import { lstat, stat } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { type Clock, monotonicClock } from "../clock.ts";
import { getLogger } from "../log.ts";
import { errorCode, errorName } from "../values.ts";
import { FOLDER_DEPTH, type FolderRules, listedFolders } from "./folders.ts";

export const logger = getLogger("pardner.core.folder-watch");

/** The quiet wait between a change and its scan. */
export const SETTLE_SECONDS = 5;
/** The wait before the scan that follows one that could not read the root. */
export const RETRY_SECONDS = 60;

export interface FolderWatchOptions extends FolderRules {
  /** The allowed root. */
  root: string;
  /** The file where the agent keeps its record of trust; null for an agent that keeps none. */
  record: string | null;
  trusted: (folder: string) => Promise<boolean>;
  /**
   * The agent's fingerprint of the set of folders it trusts: a change of the record that leaves
   * it as it was starts no scan. Absent, every change of the record does.
   */
  fingerprint?: () => Promise<string>;
  /** The scan's result, `null` when the root could not be read. Never after `stop`. */
  report: (folders: readonly string[] | null) => void;
  clock?: Clock;
}

export class FolderWatch {
  #o: FolderWatchOptions;
  #clock: Clock;
  #stopping = new AbortController();
  #rootWatch: FSWatcher | undefined;
  #recordWatch: FSWatcher | undefined;
  #dirty = false; // a change came since the scan began
  #rootChanged = true; // the root, or the watch, changed since the scan began: the first scan is owed
  #recordChanged = false; // the record changed since the scan began
  #trust: string | undefined; // the fingerprint the last scan began with
  #wake: (() => void) | undefined; // the loop waits for a change
  #retrying = false; // a retry wait is running
  #failing = false; // the last scan could not read the root: said once
  // Every folder within FOLDER_DEPTH levels the last scan's walk found: memory grows with the tree.
  #folders = new Set<string>();
  #rootId: string | undefined; // the root's device and inode when the last scan's walk began
  #recordGone = false; // the record's directory is not there, so its watch cannot open
  #notThere = false; // the last watch that failed to open failed for a path that is not there
  #repositories = new Map<string, Promise<boolean>>(); // by folder, for the events of one wait
  #loop: Promise<void> | undefined;

  constructor(options: FolderWatchOptions) {
    this.#o = options;
    this.#clock = options.clock ?? monotonicClock;
  }

  /** Scans at once and then after each change, until `stop`. */
  start(): void {
    this.#loop ??= this.#run();
  }

  /** Closes the watches and drops the waits; nothing is told after it. */
  async stop(): Promise<void> {
    this.#stopping.abort();
    this.#rootWatch?.close();
    this.#recordWatch?.close();
    this.#rootWatch = this.#recordWatch = undefined;
    this.#wake?.();
    await this.#loop;
  }

  get #stopped(): boolean {
    return this.#stopping.signal.aborted;
  }

  async #run(): Promise<void> {
    while (!this.#stopped) {
      this.#open();
      const [root, record] = [this.#rootChanged, this.#recordChanged];
      this.#dirty = this.#rootChanged = this.#recordChanged = false;
      const owed = root || (record && (await this.#trustChanged()));
      if (owed && !this.#stopped) await this.#scan();
      while (!this.#dirty && !this.#stopped) await new Promise<void>((r) => (this.#wake = r));
      if (this.#stopped || !(await this.#sleep(SETTLE_SECONDS))) return;
    }
  }

  /** Whether the wait ended, not the stop. */
  async #sleep(seconds: number): Promise<boolean> {
    try {
      await this.#clock.sleep(seconds, this.#stopping.signal);
      return true;
    } catch {
      return false;
    }
  }

  /** The agent's fingerprint of its trusted set; undefined when it has none or cannot tell. */
  async #print(): Promise<string | undefined> {
    try {
      return await this.#o.fingerprint?.();
    } catch {
      return undefined;
    }
  }

  /** Whether the record's rewrite changed what the agent trusts: unknown counts as changed. */
  async #trustChanged(): Promise<boolean> {
    // A record in a directory that is not there is empty, and the agent says so each time it is
    // read: the retry reads it once the directory is back.
    if (this.#recordGone) return false;
    const now = await this.#print();
    return now === undefined || now !== this.#trust;
  }

  async #scan(): Promise<void> {
    this.#repositories.clear();
    let folders: readonly string[] | null = null;
    try {
      // Before the listing: a rewrite of the record during it is compared with this one.
      this.#trust = await this.#print();
      this.#rootId = await this.#identity();
      folders = await listedFolders(
        this.#o.root,
        this.#o.trusted,
        this.#o,
        this.#stopping.signal,
        (walk) => {
          this.#folders = new Set(walk);
        },
      );
      this.#failing = false;
    } catch (error) {
      if (this.#stopped) return;
      // The root could not be read, or the record could not: the list is unknown, and the next try
      // opens the watch again.
      if (!this.#failing) logger.warning(`could not list the folders: ${errorName(error)}`);
      this.#failing = true;
      this.#rootWatch?.close();
      this.#rootWatch = undefined;
      this.#retry();
    }
    if (!this.#stopped) this.#o.report(folders);
  }

  #retry(): void {
    if (this.#retrying) return;
    this.#retrying = true;
    void this.#sleep(RETRY_SECONDS).then((waited) => {
      this.#retrying = false;
      // A watch of the root that is not open means the tree may have changed unseen. Otherwise
      // only the record's watch was missing, and the fingerprint tells whether trust changed.
      if (waited) this.#touch(this.#rootWatch !== undefined);
    });
  }

  /** A change came: of the record alone (`record`), or of the root or the watch. */
  #touch(record = false): void {
    if (record) this.#recordChanged = true;
    else this.#rootChanged = true;
    this.#dirty = true;
    this.#wake?.();
    this.#wake = undefined;
  }

  #open(): void {
    const { root, record } = this.#o;
    if (this.#rootWatch === undefined) {
      this.#rootWatch = this.#watch(root, true, (name) => {
        if (name === null) this.#touch();
        else void this.#relevant(name).then((yes) => yes && this.#touch());
      });
      // Changes made while it was not open went unseen, whatever a record rewrite says since.
      if (this.#rootWatch !== undefined) this.#rootChanged = true;
    }
    if (record !== null) {
      this.#recordWatch ??= this.#watch(dirname(record), false, (name) => {
        if (name === null || name === basename(record)) this.#touch(true);
      });
      this.#recordGone = this.#recordWatch === undefined && this.#notThere;
    }
    // A watch that could not open is tried again, as a failed scan is: nothing else would.
    if (this.#rootWatch === undefined || (record !== null && this.#recordWatch === undefined)) {
      this.#retry();
    }
  }

  #watch(
    path: string,
    recursive: boolean,
    on: (name: string | null) => void,
  ): FSWatcher | undefined {
    try {
      const watcher = watch(path, { persistent: false, recursive }, (_event, name) => {
        if (!this.#stopped) on(name === null ? null : String(name));
      });
      watcher.on("error", (error) => {
        // The watch is gone (the folder was removed, or the system gave it up): a scan finds out.
        logger.debug(`a watch ended: ${errorName(error)}`);
        watcher.close();
        if (this.#rootWatch === watcher) this.#rootWatch = undefined;
        if (this.#recordWatch === watcher) this.#recordWatch = undefined;
        this.#touch();
      });
      return watcher;
    } catch (error) {
      logger.debug(`could not watch a folder: ${errorName(error)}`);
      this.#notThere = errorCode(error) === "ENOENT";
      return undefined;
    }
  }

  /** Whether a change at `name`, relative to the root, can change the list. */
  async #relevant(name: string): Promise<boolean> {
    let parts = name.split(sep);
    // A `.git` that appears or goes changes whether the folder holding it is descended into, and
    // whether the folder needs a record of trust of its own: it matters for a folder the list
    // can hold, up to FOLDER_DEPTH.
    const git = parts.at(-1) === ".git";
    if (git) parts = parts.slice(0, -1);
    if (parts.length > FOLDER_DEPTH) return false;
    if (parts.some((part) => part.startsWith("."))) return false;
    // A `.git` is a file in a worktree: what matters is the folder that holds it, and whether the
    // last scan saw one there when the `.git` is gone. Otherwise a path that is a folder now is
    // new, and one that is gone, a file or a link counts only if it was a folder.
    const path = join(this.#o.root, ...parts);
    // The root replaced by another folder (a rename away and a new one in its place) is reported
    // under names the old list may hold: the list is the old root's.
    if (this.#rootId !== undefined && (await this.#identity()) !== this.#rootId) return true;
    if (git ? !(await this.#exists(join(path, ".git"))) : !(await this.#isFolder(path))) {
      // The root itself removed is reported under its own name, and no folder is there.
      if (!this.#folders.has(path) && (await this.#identity()) !== undefined) return false;
    }
    for (let up = 1; up < parts.length; up += 1) {
      if (await this.#repository(join(this.#o.root, ...parts.slice(0, up)))) return false;
    }
    return true;
  }

  /** The root's device and inode, following a link as the walk does; undefined if no folder. */
  async #identity(): Promise<string | undefined> {
    try {
      const found = await stat(this.#o.root);
      return found.isDirectory() ? `${found.dev}:${found.ino}` : undefined;
    } catch {
      return undefined;
    }
  }

  async #isFolder(path: string): Promise<boolean> {
    try {
      return (await lstat(path)).isDirectory();
    } catch {
      return false;
    }
  }

  async #exists(path: string): Promise<boolean> {
    try {
      await lstat(path);
      return true;
    } catch {
      return false;
    }
  }

  #repository(folder: string): Promise<boolean> {
    let found = this.#repositories.get(folder);
    if (found === undefined) {
      found = stat(join(folder, ".git")).then(
        () => true,
        () => false,
      );
      this.#repositories.set(folder, found);
    }
    return found;
  }
}
