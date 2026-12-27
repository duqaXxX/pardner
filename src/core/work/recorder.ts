/**
 * Records in each thread's register the commits its shell commands made (code host design of
 * 2026-12-24, 5.1): git's own trace says which of the thread's git processes ended and where
 * (`marks.ts`), and git's log of `HEAD` which commits that process made. It also asks for the
 * channel's repository to be checked again after one that changes the remotes (4.6). Nothing is
 * installed, configured or written in a repository. git runs only in a repository the agent trusts,
 * contacting no remote, one queue for each repository, no more than `GIT_CHAINS` runs at once over
 * all of them, every run with a time limit. The processes that end while a repository is being read
 * are read in one more pass. Which branches hold the recorded commits is asked again only for what
 * a move of a branch can have changed.
 *
 * A process not read yet is kept in memory: a restart loses it, and a stop whatever it does not
 * read within `STOP_SECONDS`.
 *
 * It records the change requests and issues too (5.2): the writes of a command on a code host,
 * from its text and what it printed, and the requests found for the branches the thread pushed.
 * When the host is asked about them is `reads.ts`; what the chat is told of a register is `done.ts`.
 */
import { basename, isAbsolute } from "node:path";
import type { AgentBackend, Repository, SessionEvent } from "../../agent/seam.ts";
import type { ChatProvider, ThreadRef } from "../../chat/seam.ts";
import type { Clock } from "../../clock.ts";
import { type CodeHost, type Place, recognisedBy } from "../../code-host/seam.ts";
import { getLogger } from "../../log.ts";
import { remotePlace } from "../../remote-url.ts";
import { serial, tracked } from "../../serial.ts";
import { shellCalls } from "../../shell-commands.ts";
import { strip } from "../../text.ts";
import { errorName } from "../../values.ts";
import { TIMED_OUT, within } from "../../waiting.ts";
import { GIT_CHAINS, repositoriesOf, usable } from "../files/listing.ts";
import { realpathLoose } from "../files/read.ts";
import { repositoryBy } from "../sessions/directory.ts";
import { Semaphore } from "../sessions/tasks.ts";
import type { StateStore } from "../state.ts";
import { threadKey } from "../suggestions.ts";
import { NO_FETCH, RUN_SECONDS, runGit } from "../turn-end.ts";
import { DoneTeller } from "./done.ts";
import {
  ANY_BRANCH,
  branchesOf,
  branchTips,
  commitsSince,
  currentBranch,
  holdingBranches,
  type LogEntry,
  localBranch,
  ORIGIN_URL,
  REMOTE_BRANCHES,
  type Run,
} from "./git.ts";
import { atFolder } from "./items.ts";
import type { ThreadMark, ThreadMarks } from "./marks.ts";
import { HostReads, TOUCHED_SECONDS } from "./reads.ts";
import {
  capped,
  EMPTY_REGISTER,
  type RecordedCommit,
  type Register,
  unplaced,
} from "./register.ts";
import { linksOf, pushedBranches, type Request, type Unlisted, unlisted } from "./requests.ts";
import { COMMIT_COMMANDS, type GitProcess, REPOSITORY_COMMANDS } from "./trace-events.ts";

const logger = getLogger("pardner.core.work");

/** What one run of git may print before it is cut. */
const OUTPUT_BYTES = 4 * 1024 * 1024;
/** The most processes kept for another reading: one of a repository that never answers would be kept for good. */
const PROCESSES_KEPT = 50;
/** The most a stop waits for the readings under way: below the daemon's `SHUTDOWN_LIMIT_SECONDS`. */
const STOP_SECONDS = 20;
/** The most commands kept until they end: a call can end with no word of it. */
const CALLS_KEPT = 200;

export interface RecorderDeps {
  readonly agent: AgentBackend;
  readonly chat: ChatProvider;
  readonly state: StateStore;
  /** The clock the time limits are on. */
  readonly clock: Clock;
  readonly hosts: readonly CodeHost[];
  /** The threads' sockets; null where no thread is marked, and then nothing is recorded. */
  readonly marks: ThreadMarks | null;
  /** The daemon's state directory, where a host's program reads from. */
  readonly stateDir?: string | undefined;
  /** Milliseconds since the epoch; `Date.now` when absent. */
  readonly now?: (() => number) | undefined;
}

class GitTimedOut extends Error {
  override name = "GitTimedOut";
}

class OriginUnread extends Error {
  override name = "OriginUnread";
}

/** A git process of a thread that has ended. */
interface Ended {
  readonly thread: ThreadRef;
  readonly process: GitProcess;
}

/** A work tree the agent trusts: its repository as seen from there, and that folder. */
interface WorkTree {
  readonly here: Repository;
  readonly root: string;
}

/** An `Ended` in one. */
type Located = Ended & WorkTree;

/** A commit a reading attributes to a thread. */
interface Attributed extends RecordedCommit {
  readonly thread: ThreadRef;
}

/** The branches of a repository when its commits were last placed, and the commits their own branch held. */
interface Placed {
  readonly tips: ReadonlyMap<string, string>;
  readonly onBranch: ReadonlySet<string>;
}

type Standing = Partial<Pick<RecordedCommit, "branch" | "held" | "pushed">>;

/** Commits a thread pushed, whose change request is still looked for. */
interface Sought {
  readonly thread: ThreadRef;
  readonly folder: string;
  readonly hashes: ReadonlySet<string>;
  /** When they were last seen as newly pushed, in seconds since the epoch. */
  readonly since: number;
  /** The turn ends left at which they are looked for again. */
  turns: number;
  /** The lookups started, and those under way. */
  tries: number;
  out: number;
  /** The host gave the latest started of them no answer. */
  silent: boolean;
}

// The log counts in seconds: a process's ends are cut to the second.
const second = (milliseconds: number): number => Math.floor(milliseconds / 1000);

/**
 * Of `entries`, made while `process` ran and recorded by nobody, the ones it made (design 5.1).
 * A `commit` takes one, the first: git refuses a commit whose `HEAD` moved after it began, so a
 * later entry is a hook's or the owner's. One that was never written takes none. Every other
 * command takes the entries of its own action.
 */
function madeBy(process: GitProcess, entries: readonly LogEntry[]): LogEntry[] {
  const above = process.hierarchy.split("/");
  // `git merge --continue` commits inside its own process.
  if (process.command === "merge") above.push("commit (merge)");
  const own = ({ action, form }: LogEntry) => above.includes(action) || above.includes(form);
  if (process.command !== "commit") return entries.filter(own);
  if (process.interrupted || (process.code !== null && process.code !== 0)) return [];
  const first =
    entries.find(
      ({ action, form }) => action === "commit" || / \((continue|reword)\)$/.test(form),
    ) ?? entries.find(own);
  return first === undefined ? [] : [first];
}

export class WorkRecorder {
  readonly #deps: RecorderDeps;
  readonly #queues = new Map<string, ReturnType<typeof serial>>();
  /** By repository, the processes of a reading of it that has not started. */
  readonly #passes = new Map<string, Located[]>();
  readonly #placed = new Map<string, Placed>();
  readonly #readings = new Set<Promise<void>>();
  readonly #gate = new Semaphore(GIT_CHAINS);
  /** The processes a reading could not read: the next one takes them along. */
  #again: Ended[] = [];
  /** Repositories are found side by side and read in the order their processes ended. */
  #found: Promise<void> = Promise.resolve();
  /** A stop has given up waiting: nothing is read or written any more. */
  #stopped = false;
  readonly #reads: HostReads;
  readonly #done: DoneTeller;
  /** The commands of the calls that have not ended. */
  readonly #calls = new Map<string, { command: string; folder: string }>();
  /** Commands' writes are recorded one after another, in the order the commands ended. */
  #written: Promise<void> = Promise.resolve();
  /** By thread and repository. */
  readonly #sought = new Map<string, Sought>();
  /** The repositories whose commits the host is being asked about. */
  readonly #listing = new Set<string>();
  /** Apart from `#readings`, which a search waits for. */
  readonly #searches = new Set<Promise<void>>();

  constructor(deps: RecorderDeps) {
    this.#deps = deps;
    this.#reads = new HostReads({
      state: deps.state,
      hosts: deps.hosts,
      clock: deps.clock,
      now: () => this.#now(),
      folder: deps.stateDir ?? "/",
      reread: (folder) => this.#pass(folder),
      heard: (threads) => this.#done.tell(threads),
      unanswered: () => [...this.#sought.values()].some((sought) => this.#waits(sought)),
      retry: () => this.#retry(),
    });
    this.#done = new DoneTeller({
      ...deps,
      reads: this.#reads,
      git: async (folder) => {
        const tree = await this.#workTree(folder);
        return tree === null ? null : this.#git(tree.here);
      },
    });
    deps.state.onRegisters((threads) => this.#done.tell(threads));
    deps.state.onThreadsRemoved((threads) => this.#forget(threads));
    if (deps.marks === null) {
      this.#reads.stop();
      return;
    }
    deps.marks.onProcess = (thread, process) => this.#take({ thread, process });
    this.#reads.arm();
  }

  /**
   * An event of the session of `thread`, whose commands run in `folder`: what a command wrote on a
   * code host is recorded when it ends, and at a turn's end the pushed commits are looked up again.
   */
  note(thread: ThreadRef, event: SessionEvent, folder: string): void {
    if (this.#deps.marks === null || this.#stopped) return;
    if (event.type === "call_started") {
      const { commanded } = this.#deps.agent.tools;
      const key = Object.hasOwn(commanded, event.toolName) ? commanded[event.toolName] : undefined;
      const command = key === undefined ? undefined : event.input[key];
      if (typeof command !== "string") return;
      this.#calls.set(`${threadKey(thread)} ${event.callId}`, { command, folder });
      const [oldest] = this.#calls.keys();
      if (this.#calls.size > CALLS_KEPT) this.#calls.delete(oldest as string);
    } else if (event.type === "call_ended") {
      const id = `${threadKey(thread)} ${event.callId}`;
      const call = this.#calls.get(id);
      this.#calls.delete(id);
      // A command in the background goes on: its output here is the launch's text, and nothing
      // tells what it printed when it ended.
      if (call === undefined || event.background === true) return;
      const partly = event.isError || event.cut === true;
      this.ran(thread, call.command, event.output ?? "", partly, call.folder);
    } else if (event.type === "turn_ended") {
      // Trust or a remote may have changed with no command seen: looked for again once a turn.
      this.#done.recheck(thread.channel);
      this.#done.tell([thread]);
      this.#reads.retitle(thread);
      this.#turnEnded(thread);
    }
  }

  /**
   * Records what a command of `thread` that ran in `folder` wrote on a code host, from `output`,
   * what it printed; `failed` when the command did, or `output` is not all of that.
   */
  ran(thread: ThreadRef, command: string, output: string, failed: boolean, folder: string): void {
    if (this.#deps.marks === null || this.#stopped) return;
    const programs = new Set(
      shellCalls(command, []).flatMap(({ program }) =>
        program.literal ? [basename(program.value)] : [],
      ),
    );
    const hosts = this.#deps.hosts.filter(({ words }) => programs.has(words.program));
    if (hosts.length === 0) return;
    const recorded = this.#written.then(async () => {
      // With no answer of git the command ran in no repository that is known.
      const ran = await this.#origin(folder).catch(() => ({ key: null, url: null }));
      if (this.#stopped) return;
      for (const host of hosts) {
        const place = ran.url === null ? null : host.recognise(ran.url);
        const writes = host.writesIn(command, output, failed, place);
        if (writes.length > 0) {
          this.#reads.wrote(thread, host, writes, { folder: ran.key, place });
        }
      }
    });
    this.#written = recorded.catch(() => {});
    this.#track(recorded);
  }

  /**
   * The repositories of `channel` may have changed (code host design 4.6): the chat checks its
   * state again, and each thread of the channel with a register is told what its panel serves now.
   * With no `check` the state carries the change itself, and its folder is not looked at.
   */
  repositoriesChanged(channel: string, check = true): void {
    this.#deps.chat.botState?.channelChanged(channel, check);
    this.#done.recheck(channel);
    this.#done.tell(
      this.#deps.state
        .threads()
        .flatMap(([of, thread, { register }]) =>
          of === channel && register !== null ? [{ channel: of, thread }] : [],
        ),
    );
  }

  /** The app has the lists of the repository `place`: reads the open items they do not hold. */
  listed(place: Place, held: Parameters<HostReads["listed"]>[1]): void {
    this.#reads.listed(place, held);
  }

  /**
   * Tells the chat what every thread did: at a start, once it has read back what it was told before.
   */
  tellAll(): void {
    const threads = this.#deps.state.threads();
    this.#done.tell(
      threads.map(([channel, thread]) => ({ channel, thread })),
      { titles: true },
    );
  }

  /** What the shell commands of `thread` get so that their git is its own; null when it has no mark. */
  async mark(thread: ThreadRef): Promise<ThreadMark | null> {
    return this.#stopped ? null : ((await this.#deps.marks?.mark(thread)) ?? null);
  }

  /** Resolves once every process that has ended has been read, no request to a host is out and every thread is told. */
  async settled(): Promise<void> {
    do {
      await this.#read();
      await Promise.all(this.#searches);
      await this.#reads.settled();
      // A telling may ask a host for a title, and the answer has the thread told again.
      await this.#done.settled();
    } while (this.#readings.size > 0 || this.#searches.size > 0 || this.#reads.busy);
  }

  /**
   * A stop's wait for the readings under way, `STOP_SECONDS` at most in all; a request to a host is
   * ended and not waited for. What is not read by then is not recorded, as at a restart, and
   * nothing is written afterwards.
   */
  async stop(): Promise<void> {
    this.#reads.stop();
    // Nothing more is told: the next start tells every thread. A telling under way ends its git.
    this.#done.stop();
    await within(this.#deps.clock, STOP_SECONDS, async () => {
      await this.#read();
      await this.#done.settled();
    });
    this.#stopped = true;
    await this.#deps.marks?.close();
  }

  async #read(): Promise<void> {
    await this.#deps.marks?.drain();
    while (this.#readings.size > 0) await Promise.all(this.#readings);
  }

  #now(): number {
    return second((this.#deps.now ?? Date.now)());
  }

  #forget(threads: readonly ThreadRef[]): void {
    this.#reads.forget(threads);
    const gone = new Set(threads.map(threadKey));
    for (const [key, { thread }] of this.#sought) {
      if (gone.has(threadKey(thread))) this.#sought.delete(key);
    }
  }

  #take(ended: Ended): void {
    if (this.#stopped) return;
    if (REPOSITORY_COMMANDS.has(ended.process.command)) {
      this.repositoriesChanged(ended.thread.channel);
      return;
    }
    const lookups = new Map<string, Promise<WorkTree | null>>();
    const located = Promise.all(
      [...this.#again.splice(0), ended].map((each) => this.#locate(each, lookups)),
    );
    const found = this.#found.then(async () => {
      for (const each of await located) if (each !== null) this.#pass(...each);
    });
    this.#found = found;
    this.#track(found);
  }

  #track(work: Promise<void>): void {
    tracked(
      this.#readings,
      work.catch((error) => {
        logger.warning(`could not read what a command did: ${errorName(error)}`);
      }),
    );
  }

  #keep(items: readonly Ended[]): void {
    this.#again = [...this.#again, ...items].slice(-PROCESSES_KEPT);
  }

  async #timed<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const done = await within(this.#deps.clock, RUN_SECONDS, work);
    if (done === TIMED_OUT) throw new GitTimedOut();
    return done;
  }

  /** A run of git in its turn, `GIT_CHAINS` at once, and then within its time limit. */
  #gated<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return this.#gate.run(() => this.#timed(work));
  }

  /** git there, contacting no remote: the repository is one a shell command of the agent named. */
  #git(repository: Repository): Run {
    return (args) =>
      this.#gated((signal) => runGit(repository, args, signal, OUTPUT_BYTES, NO_FETCH));
  }

  /** The repository holding `folder`; null when it is none the agent trusts. */
  async #holding(folder: string): Promise<Repository | null> {
    return usable(await this.#gated(() => repositoryBy(this.#deps.agent)(folder)));
  }

  /** The key folder and the `origin` of the repository a command in `folder` ran in. */
  async #origin(folder: string): Promise<{ key: string | null; url: string | null }> {
    const here = await this.#holding(folder);
    if (here === null) return { key: null, url: null };
    const url = await this.#git(here)(ORIGIN_URL);
    return { key: await realpathLoose(here.key), url: url === null ? null : strip(url) };
  }

  /** The work tree `folder` is; null when it is none the agent trusts. */
  async #workTree(folder: string): Promise<WorkTree | null> {
    const here = await this.#holding(folder);
    if (here === null) return null;
    const root = await realpathLoose(here.root);
    // A work tree of its own right, never a folder the lookup only climbed up from.
    return root === (await realpathLoose(folder)) ? { here, root } : null;
  }

  /**
   * The work tree `ended` named, with its repository's key, the folder of its main checkout; null
   * when there is none the agent trusts.
   */
  async #locate(
    ended: Ended,
    lookups: Map<string, Promise<WorkTree | null>>,
  ): Promise<[key: string, Located] | null> {
    const { worktree } = ended.process;
    if (worktree === null || !isAbsolute(worktree)) return null;
    try {
      let lookup = lookups.get(worktree);
      if (lookup === undefined) {
        lookup = this.#workTree(worktree);
        lookups.set(worktree, lookup);
      }
      const found = await lookup;
      if (found === null) return null;
      return [await realpathLoose(found.here.key), { ...ended, ...found }];
    } catch (error) {
      logger.warning(`could not read a repository's commits: ${errorName(error)}`);
      this.#keep([ended]);
      return null;
    }
  }

  /**
   * Reads the repository `key`, for `item` when a process ended in it: with the reading of it that
   * has not started, when there is one, else in a new one, in the repository's queue.
   */
  #pass(key: string, item?: Located): void {
    const waiting = this.#passes.get(key);
    if (waiting !== undefined) {
      if (item !== undefined) waiting.push(item);
      return;
    }
    let queue = this.#queues.get(key);
    if (queue === undefined) {
      queue = serial();
      this.#queues.set(key, queue);
    }
    const items = item === undefined ? [] : [item];
    this.#passes.set(key, items);
    this.#track(
      queue(async () => {
        this.#passes.delete(key);
        if (this.#stopped) return;
        await this.#readRepository(key, items);
      }).catch((error: unknown) => {
        this.#keep(items);
        throw error;
      }),
    );
  }

  /**
   * One repository after the processes `items`, or with none when the reads of a host ask for it:
   * the commits they made, and then, for every register with commits in it, which branches hold
   * them, which are pushed and which change request each belongs to. A repository with no `origin`
   * is read only for the threads of a channel it is the own one of. What is asked of the repository
   * as a whole is asked of its main checkout: a linked worktree a process ran in may be gone by
   * now, and then its own commits alone are lost.
   */
  async #readRepository(key: string, items: readonly Located[]): Promise<void> {
    const main = items.find(({ root }) => root === key) ?? (await this.#workTree(key));
    if (main === null) return;
    const git = this.#git(main.here);
    const url = await git(ORIGIN_URL);
    // A read that failed is no origin that is gone, which would drop the stored place.
    if (url === null) {
      // The repository's own config, by which git takes a remote as its own: `git remote` also
      // lists an `origin` the global config says something of, in a repository that has none.
      const keys = await git(["config", "--local", "--includes", "--name-only", "--list"]);
      if (keys === null || keys.split("\n").includes("remote.origin.url")) throw new OriginUnread();
    }
    const read = url === null ? await this.#ofTheirChannel(key, items) : items;
    if (items.length > 0 && read.length === 0) return;
    const added = await this.#attributed(read);
    const recorded = this.#commits(key);
    const served = url === null ? null : recognisedBy(this.#deps.hosts, strip(url));
    let pushed: ReadonlyMap<string, [ThreadRef, string[]]> = new Map();
    if (added.length > 0 || recorded.length > 0) {
      const before = this.#placed.get(key);
      const { standing, placed } = await this.#standing(git, recorded, added, before);
      const place = served?.place ?? (url === null ? null : remotePlace(strip(url)));
      pushed = this.#record(key, place, added, standing);
      if (placed === null) this.#placed.delete(key);
      else this.#placed.set(key, placed);
      await this.#link(git, key);
    }
    if (served === null || this.#stopped) return;
    for (const { thread, process } of read) {
      if (process.command === "push" && process.code === 0) {
        this.#reads.pushed(thread, served.host, served.place);
      }
    }
    for (const [thread, hashes] of pushed.values()) {
      this.#reads.read(thread);
      this.#seek(thread, key, hashes);
    }
  }

  /** Of `items`, those of a thread whose channel holds the repository `key`: its own one. */
  async #ofTheirChannel(key: string, items: readonly Located[]): Promise<Located[]> {
    const { state, agent } = this.#deps;
    const lookup = repositoryBy(agent);
    const own = new Map<string, boolean>();
    const holds = async (folder: string): Promise<boolean> => {
      let known = own.get(folder);
      if (known === undefined) {
        const found = await this.#timed(() => repositoriesOf(folder, lookup));
        const keys = await Promise.all(found.map((each) => realpathLoose(each.key)));
        known = keys.includes(key);
        own.set(folder, known);
      }
      return known;
    };
    const kept: Located[] = [];
    for (const item of items) {
      const { channel, thread } = item.thread;
      // The one the thread's folder is in, and the channel's folder's now.
      const folders = [state.thread(channel, thread)?.directory, state.channel(channel)?.directory];
      for (const folder of folders) {
        if (folder != null && (await holds(folder))) {
          kept.push(item);
          break;
        }
      }
    }
    return kept;
  }

  /**
   * The commits the processes `items` made, each with its thread: of the entries of the log of
   * `HEAD` of the process's work tree, those of the time it ran that are its own.
   */
  async #attributed(items: readonly Located[]): Promise<Attributed[]> {
    const ran = items
      .filter(({ process }) => COMMIT_COMMANDS.has(process.command))
      .toSorted((a, b) => a.process.end - b.process.end);
    const trees = new Map<string, { entries: LogEntry[]; branch: string | null }>();
    for (const { root, here } of ran) {
      if (trees.has(root)) continue;
      const git = this.#git(here);
      const since = Math.min(
        ...ran.filter((each) => each.root === root).map(({ process }) => second(process.start)),
      );
      const entries = await commitsSince(git, since);
      const branch = entries.length === 0 ? null : await currentBranch(git);
      trees.set(root, { entries, branch });
    }
    const found = new Map<string, Attributed>();
    const known = new Set(this.#commits().map((commit) => commit.hash));
    for (const { thread, process, root } of ran) {
      const { entries, branch } = trees.get(root) as { entries: LogEntry[]; branch: string | null };
      const during = entries.filter(
        ({ hash, time }) =>
          !known.has(hash) &&
          !found.has(hash) &&
          second(process.start) <= time &&
          time <= second(process.end),
      );
      for (const { hash, time } of madeBy(process, during)) {
        found.set(hash, { thread, hash, time, branch, pushed: false, held: true });
      }
    }
    return [...found.values()];
  }

  /**
   * How the commits `added`, and those of `recorded` that a move of a branch since `before` can
   * have changed, stand: every one with no `before`. A commit keeps its branch while that branch
   * holds it, else takes the nearest that does; one no branch holds is not held. Pushed stays
   * pushed. `placed` is what the next reading compares with, null when git listed no branches.
   */
  async #standing(
    git: Run,
    recorded: readonly RecordedCommit[],
    added: readonly RecordedCommit[],
    before: Placed | undefined,
  ): Promise<{ standing: Map<string, Standing>; placed: Placed | null }> {
    const tips = await branchTips(git);
    const old = tips === null ? undefined : before;
    const moved = (ref: string): boolean =>
      old === undefined || old.tips.get(ref) !== tips?.get(ref);
    const refs = [...(tips?.keys() ?? [])];
    const anyMoved = old === undefined || old.tips.size !== refs.length || refs.some(moved);
    const remoteMoved =
      old === undefined || refs.some((ref) => ref.startsWith("refs/remotes/") && moved(ref));
    // A commit its own branch holds stays as it is until that branch moves.
    const stays = ({ hash, branch }: RecordedCommit): boolean =>
      old?.onBranch.has(hash) === true && !moved(`refs/heads/${branch}`);
    const placing = [...added, ...(anyMoved ? recorded.filter((commit) => !stays(commit)) : [])];
    const { own: kept, nearest } = await branchesOf(
      git,
      placing,
      // A branch the repository no longer has holds nothing.
      (branch) => (tips?.has(`refs/heads/${branch}`) === false ? null : localBranch(branch)),
      ANY_BRANCH,
    );
    const unpushed = [...added, ...(remoteMoved ? recorded.filter(({ pushed }) => !pushed) : [])];
    const pushed = await holdingBranches(
      git,
      REMOTE_BRANCHES,
      unpushed.map(({ hash }) => hash),
    );
    const standing = new Map<string, Standing>(
      placing.map(({ hash, branch }) => {
        const holder = kept.get(hash) ?? nearest.get(hash);
        return [hash, { branch: holder ?? branch, held: holder !== undefined }];
      }),
    );
    for (const hash of pushed.keys()) standing.set(hash, { ...standing.get(hash), pushed: true });
    if (tips === null) return { standing, placed: null };
    const rechecked = new Set(placing.map(({ hash }) => hash));
    const onBranch = new Set(
      [...recorded, ...added]
        .map(({ hash }) => hash)
        .filter(
          (hash) => kept.has(hash) || (!rechecked.has(hash) && old?.onBranch.has(hash) === true),
        ),
    );
    return { standing, placed: { tips, onBranch } };
  }

  /**
   * Writes which change request each commit of the repository `folder` belongs to, as far as the host
   * has said which commits its requests hold, and asks it of the rest. A thread whose commits git
   * fails to place keeps its links until the next reading.
   */
  async #link(git: Run, folder: string): Promise<void> {
    const links = new Map<string, Map<string, number | undefined>>();
    const asked: { thread: ThreadRef; place: Place; open: Unlisted[] }[] = [];
    for (const [channel, thread, { register }] of this.#deps.state.threads()) {
      const entry = register?.repositories.find((repository) => repository.folder === folder);
      if (register === null || !entry?.place) continue;
      const requests = this.#reads.requests(register, entry.place);
      if (requests.length === 0) continue;
      try {
        const open = await unlisted(git, entry.commits, requests);
        if (open.length > 0) asked.push({ thread: { channel, thread }, place: entry.place, open });
        links.set(threadKey({ channel, thread }), await linksOf(git, entry.commits, requests));
      } catch (error) {
        logger.warning(`could not link commits to their change requests: ${errorName(error)}`);
      }
    }
    if (this.#stopped || links.size === 0) return;
    // Into the registers as they are now.
    const changes = this.#deps.state
      .threads()
      .flatMap(([channel, thread, { register }]): [string, string, Register][] => {
        const found = links.get(threadKey({ channel, thread }));
        if (found === undefined || register === null) return [];
        const repositories = register.repositories.map((repository) =>
          repository.folder !== folder
            ? repository
            : {
                ...repository,
                commits: repository.commits.map((commit) => {
                  if (!found.has(commit.hash)) return commit;
                  const { change: _, ...rest } = commit;
                  const change = found.get(commit.hash);
                  return change === undefined ? rest : { ...rest, change };
                }),
              },
        );
        return [[channel, thread, { ...register, repositories }]];
      });
    this.#deps.state.setRegisters(changes);
    const [first] = asked;
    if (first === undefined) return;
    const open = asked.flatMap(({ open }) => open);
    // The question that is out may not be of these: they are asked by the reading its answer
    // starts, or else by the one of the ten minutes.
    if (this.#listing.has(folder)) return this.#reads.owe(first.place, open, folder);
    // Out of the repository's queue: a host that does not answer holds up no reading of git.
    this.#listing.add(folder);
    this.#search(
      this.#list(
        asked.map(({ thread }) => thread),
        first.place,
        open,
        folder,
      )
        .finally(() => this.#listing.delete(folder))
        // Placed again by the next reading, which asks for what is still open: one with no answer
        // starts none.
        .then((answered) => {
          if (answered) this.#pass(folder);
        }),
    );
  }

  /**
   * Asks the host of `place` which commits of the repository `folder` the requests of `asked` hold;
   * whether it told of any.
   */
  async #list(
    threads: readonly ThreadRef[],
    place: Place,
    asked: readonly Unlisted[],
    folder: string,
  ): Promise<boolean> {
    const host = this.#reads.hostOf(place);
    return host !== null && this.#reads.list(threads, host, place, asked, folder);
  }

  /**
   * Looks for the change request of the commits `hashes` that `thread` pushed, now and at the end
   * of this turn and of the next: a script may open it in a later command. While the host gives no
   * answer, also at later turn ends and every ten minutes, for thirty days.
   */
  #seek(thread: ThreadRef, folder: string, hashes: readonly string[]): void {
    const key = `${threadKey(thread)} ${folder}`;
    const all = new Set([...(this.#sought.get(key)?.hashes ?? []), ...hashes]);
    const since = this.#now();
    const counts = { turns: 2, tries: 0, out: 0, silent: false };
    const sought: Sought = { thread, folder, hashes: all, since, ...counts };
    this.#sought.set(key, sought);
    this.#search(this.#try(key, sought));
  }

  #turnEnded(thread: ThreadRef): void {
    this.#search(
      (async () => {
        // The command that pushed may have ended and not be read yet.
        await this.#read();
        // The map is live, so nothing is awaited in this walk: each lookup runs and fails alone.
        for (const [key, sought] of this.#sought) {
          if (threadKey(sought.thread) !== threadKey(thread)) continue;
          sought.turns -= 1;
          if (sought.turns >= 0 || this.#waits(sought)) this.#search(this.#try(key, sought));
          else if (sought.out === 0) this.#sought.delete(key);
        }
      })(),
    );
  }

  /** Whether the host's silence has `sought` tried again. */
  #waits({ silent, since }: Sought): boolean {
    return silent && this.#now() - since <= TOUCHED_SECONDS;
  }

  /** The ten minutes: tries again the lookups the host left unanswered. */
  #retry(): void {
    for (const [key, sought] of this.#sought) {
      if (!sought.silent || sought.out > 0) continue;
      if (this.#waits(sought)) this.#search(this.#try(key, sought));
      else if (sought.turns <= 0) this.#sought.delete(key);
    }
  }

  /**
   * One lookup of `sought`. It is dropped once its turn ends have had theirs, unless the host gave
   * the latest started no answer.
   */
  async #try(key: string, sought: Sought): Promise<void> {
    sought.out += 1;
    sought.tries += 1;
    const started = sought.tries;
    try {
      const silent = await this.#find(sought);
      // An older lookup can end later, its questions waiting their turn at the host.
      if (started === sought.tries) sought.silent = silent;
      // The ten minutes may not be running: no register calls for them.
      if (sought.silent) this.#reads.arm();
    } finally {
      sought.out -= 1;
      const spent = sought.turns <= 0 && sought.out === 0 && !this.#waits(sought);
      if (spent && this.#sought.get(key) === sought) this.#sought.delete(key);
    }
  }

  #search(work: Promise<void>): void {
    tracked(
      this.#searches,
      work.catch((error) => {
        logger.warning(`could not look for a change request: ${errorName(error)}`);
      }),
    );
  }

  /**
   * Records the change requests of the branches that hold the commits of `sought` with none;
   * whether the host left a question of it with no answer.
   */
  async #find({ thread, folder, hashes }: Sought): Promise<boolean> {
    const register = this.#deps.state.thread(thread.channel, thread.thread)?.register;
    const entry = register?.repositories.find((repository) => repository.folder === folder);
    const place = entry?.place;
    const host = place ? this.#reads.hostOf(place) : null;
    const commits = entry?.commits.filter((commit) => hashes.has(commit.hash) && unplaced(commit));
    if (!place || host === null || !entry || !commits?.length || this.#stopped) return false;
    const tree = await this.#workTree(folder);
    if (tree === null) return false;
    const git = this.#git(tree.here);
    const branches = await pushedBranches(git, commits);
    if (branches.size === 0) return false;
    const looked: { request: Request; commits: readonly RecordedCommit[] }[] = [];
    const asked: Unlisted[] = [];
    const changes = await this.#reads.changes(thread, host, place, [...branches.keys()]);
    if (changes === null) return true;
    for (const change of changes) {
      const sought = change.fork ? undefined : branches.get(change.branch);
      // A branch's name alone would match an old request, and so would a commit of the thread
      // on another branch that the request happens to hold.
      if (sought === undefined) continue;
      const request = this.#reads.request(place, change.number, change.head);
      asked.push(...(await unlisted(git, sought, [request])));
      looked.push({ request, commits: sought });
    }
    const answered = asked.length > 0 && (await this.#list([thread], place, asked, folder));
    for (const { request, commits: sought } of looked) {
      if (this.#stopped) return false;
      if (!sought.some(({ hash }) => request.holds.get(hash) === true)) continue;
      const ref = { place, kind: "change" as const, number: request.number };
      this.#reads.found(thread, host, ref, { folder, place });
    }
    // The answer may be of a request whose head has not moved since: its commits are placed now.
    if (answered) this.#pass(folder);
    return asked.some(({ request, commits }) => commits.some((hash) => !request.holds.has(hash)));
  }

  /** Every commit of every register, of the repository `folder` alone when it is given. */
  #commits(folder?: string): RecordedCommit[] {
    return this.#deps.state
      .threads()
      .flatMap(([, , thread]) => thread.register?.repositories ?? [])
      .filter((repository) => folder === undefined || repository.folder === folder)
      .flatMap((repository) => repository.commits);
  }

  /** Whether both are one place, as the module that serves it compares names. */
  #samePlace(one: Place | null, other: Place | null): boolean {
    if (one === null || other === null) return one === other;
    return this.#reads.keyOf(one) === this.#reads.keyOf(other);
  }

  /**
   * Writes what a reading of the repository `folder` found into the registers as they are now, in
   * one write: the new commits of each thread, and how each recorded one stands. Answers, by
   * thread, the commits that are now pushed and were not.
   */
  #record(
    folder: string,
    place: Place | null,
    added: readonly Attributed[],
    standing: ReadonlyMap<string, Standing>,
  ): Map<string, [ThreadRef, string[]]> {
    const pushed = new Map<string, [ThreadRef, string[]]>();
    if (this.#stopped) return pushed;
    const { state } = this.#deps;
    // Another repository's reading cannot have recorded these, but a commit counts once all the same.
    const known = new Set(this.#commits().map((commit) => commit.hash));
    const changes: [string, string, Register][] = [];
    for (const [channelId, threadId, thread] of state.threads()) {
      const key = threadKey({ channel: channelId, thread: threadId });
      const fresh = added
        .filter((commit) => threadKey(commit.thread) === key && !known.has(commit.hash))
        .map(({ thread: _, ...commit }) => commit);
      const register = thread.register ?? EMPTY_REGISTER;
      const existing = register.repositories.find((repository) => repository.folder === folder);
      if (existing === undefined && fresh.length === 0) continue;
      const commits = [...(existing?.commits ?? []), ...fresh].map((commit) => ({
        ...commit,
        ...standing.get(commit.hash),
      }));
      const was = new Set(existing?.commits.filter((commit) => commit.pushed).map((c) => c.hash));
      const now = commits.filter((commit) => commit.pushed && !was.has(commit.hash));
      if (now.length > 0) {
        const ref = { channel: channelId, thread: threadId };
        pushed.set(key, [ref, now.map(({ hash }) => hash)]);
      }
      const repositories = atFolder(register.repositories, folder, place, commits, (one, other) =>
        this.#samePlace(one, other),
      );
      const total = register.total + fresh.length;
      const next = { ...register, total, repositories };
      changes.push([channelId, threadId, capped(next, (of) => this.#reads.keyOf(of))]);
    }
    state.setRegisters(changes);
    return pushed;
  }
}
