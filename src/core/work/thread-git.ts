/**
 * What a thread did on git and on a code host, as its chat is told it (code host design of 2026-12-24, 5.4): composed from the
 * thread's register, what the hosts last said of its items, git's subjects and which repositories the channel's panel serves.
 * Titles and subjects are held in memory, or taken back from what was told before: none reaches `state.json`.
 */
import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { AgentBackend } from "../../agent/seam.ts";
import type {
  ChatProvider,
  GitCommit,
  GitItem,
  GitRepository,
  ThreadGit,
  ThreadRef,
} from "../../chat/seam.ts";
import type { Clock } from "../../clock.ts";
import { type CodeHost, type Place, toldWords } from "../../code-host/seam.ts";
import { getLogger } from "../../log.ts";
import { serial, tracked } from "../../serial.ts";
import { errorName } from "../../values.ts";
import { realpathLoose } from "../files/read.ts";
import { type PanelRepository, panelRepositories } from "../flows/host-panel.ts";
import { cutAt, oneLine } from "../reply/words.ts";
import type { StateStore } from "../state.ts";
import { threadKey } from "../suggestions.ts";
import { type Run, subjects } from "./git.ts";
import { ownChange } from "./items.ts";
import type { HostReads } from "./reads.ts";
import {
  EMPTY_REGISTER,
  newest,
  type RecordedCommit,
  type RecordedItem,
  type Register,
  type RepositoryWork,
  shownCommits,
} from "./register.ts";

const logger = getLogger("pardner.core.work");

/** The most commits and the most items told, the newest of each. */
const COMMITS_TOLD = 30;
const ITEMS_TOLD = 30;
/** The most code points of a subject, a title or a branch told. */
const TEXT_LIMIT = 200;

export interface GitTellerDeps {
  readonly state: StateStore;
  readonly hosts: readonly CodeHost[];
  readonly chat: ChatProvider;
  readonly agent: AgentBackend;
  readonly clock: Clock;
  /** git in the repository whose main checkout is `folder`; null for none the agent trusts. */
  readonly git: (folder: string) => Promise<Run | null>;
  readonly reads: Pick<HostReads, "said" | "titles" | "hostOf" | "keyOf">;
}

interface Waiting {
  readonly thread: ThreadRef;
  readonly titles: boolean;
}

/** A repository the channel's panel serves, with its main checkout as a register names it. */
type Served = PanelRepository & { readonly key: string };

/** The repositories the panel of a channel serves, as a walk of its folder found them. */
interface Serving {
  readonly repositories: readonly Served[];
  /** The walk failed for this folder, or for one not read whole yet: what was told before stands. */
  readonly keeps: boolean;
}

/** The walk of a channel's folder, `unread` once it has failed. */
interface Walk {
  readonly folder: string;
  readonly found: Promise<Serving>;
  unread?: true;
}

export class GitTeller {
  readonly #deps: GitTellerDeps;
  /** The threads still to be told, by key: one asked twice before its turn is composed once. */
  readonly #waiting = new Map<string, Waiting>();
  /** By channel, the walk of the folder it was then bound to; a failed one is dropped once all are told. */
  readonly #serving = new Map<string, Walk>();
  /** By channel, the folder of the last walk that read all of it. */
  readonly #walked = new Map<string, string>();
  readonly #queue = serial();
  readonly #under = new Set<Promise<void>>();
  /** By hash, the subjects git gave. */
  readonly #subjects = new Map<string, string>();
  #stopped = false;

  constructor(deps: GitTellerDeps) {
    this.#deps = deps;
  }

  /**
   * Tells the chat what each of `threads` did, as it stands when its turn comes. With `titles` the titles nobody holds are
   * asked of the hosts: at a start, since no read is queued for an item recorded before it.
   */
  tell(threads: readonly ThreadRef[], { titles = false }: { titles?: boolean } = {}): void {
    if (this.#deps.chat.threadWork === undefined || this.#stopped) return;
    for (const thread of threads) {
      const key = threadKey(thread);
      const waiting = this.#waiting.get(key);
      this.#waiting.set(key, { thread, titles: titles || waiting?.titles === true });
      if (waiting !== undefined) continue;
      tracked(
        this.#under,
        this.#queue(() => this.#one(key).finally(() => this.#dropUnread())).catch((error) => {
          logger.warning(`could not tell what a thread did: ${errorName(error)}`);
        }),
      );
    }
  }

  /** The threads of one pass share a walk that failed; a later telling walks again. */
  #dropUnread(): void {
    if (this.#waiting.size > 0) return;
    for (const [channel, walk] of this.#serving) if (walk.unread) this.#serving.delete(channel);
  }

  /** The repositories the panel of `channel` serves are looked for again at its next telling. */
  recheck(channel: string): void {
    this.#serving.delete(channel);
  }

  get busy(): boolean {
    return this.#under.size > 0;
  }

  async settled(): Promise<void> {
    while (this.busy) await Promise.all(this.#under);
  }

  /** Nothing is told from now on. */
  stop(): void {
    this.#stopped = true;
  }

  async #one(key: string): Promise<void> {
    const { thread, titles } = this.#waiting.get(key) as Waiting;
    this.#waiting.delete(key);
    const { state, chat } = this.#deps;
    const sink = chat.threadWork;
    const entry = state.thread(thread.channel, thread.thread);
    if (sink === undefined || entry === null || this.#stopped) return;
    const before = sink.told(thread);
    const register = entry.register ?? EMPTY_REGISTER;
    // A thread with nothing recorded and nothing told has no word to take back.
    if (register.repositories.length === 0 && before === undefined) return;
    const threadGit = await this.#compose(thread, register, before, titles);
    // Deleted while it was composed.
    if (state.thread(thread.channel, thread.thread) === null || this.#stopped) return;
    // What was told changed meanwhile, as when the chat's read-back ends: composed again over it.
    if (!isDeepStrictEqual(sink.told(thread), before)) return this.tell([thread], { titles });
    await sink.tell(thread, threadGit, state.openedThisRun(thread.channel, thread.thread));
  }

  /** `register` as it is told: the newest commits and items over all its repositories, and the counts of all. */
  async #compose(
    thread: ThreadRef,
    register: Register,
    before: ThreadGit | undefined,
    titles: boolean,
  ): Promise<ThreadGit> {
    const { repositories } = register;
    const visible = shownCommits(repositories, (place) => this.#deps.reads.keyOf(place));
    // Each set holds the newest first, the one recorded later first of two of one time.
    const commits = newest(
      repositories.flatMap((repository) => repository.commits.filter((each) => visible.has(each))),
      (a, b) => b.time - a.time,
      COMMITS_TOLD,
    );
    const all = repositories.flatMap((repository) => repository.items);
    const items = newest(all, (a, b) => b.touched - a.touched, ITEMS_TOLD);
    // Any repository of the register may be one of the panel's: with none, the folder is not walked.
    const serving =
      repositories.length > 0
        ? await this.#served(thread.channel)
        : { repositories: [], keeps: false };
    const told: GitRepository[] = [];
    for (const repository of repositories) {
      const kept = new Set(repository.commits);
      const worked = new Set(repository.items);
      const mine = [...commits].filter((commit) => kept.has(commit));
      const theirs = [...items].filter((item) => worked.has(item));
      if (mine.length === 0 && theirs.length === 0) continue;
      const { place } = repository;
      // Cut as it is told: what was told before is matched by it, and by the host.
      const name = cutAt(place?.path ?? basename(repository.folder ?? ""), TEXT_LIMIT);
      const earlier =
        before?.repositories.filter((each) => each.name === name && each.domain === place?.host) ??
        [];
      const listed = this.#items(place, theirs, register, visible, earlier);
      told.push({
        ...this.#repository(name, repository, serving, earlier),
        commits: await this.#commits(repository.folder, mine, earlier),
        items: listed.items,
      });
      if (titles && place !== null && listed.untitled.length > 0) {
        this.#deps.reads.titles(thread, place, listed.untitled);
      }
    }
    const recorded = repositories.reduce((count, each) => count + each.commits.length, 0);
    const issues = all.filter((item) => item.kind === "issue").length;
    return {
      // Those recorded, the ones the limit dropped included, less the kept ones that are not shown.
      commits: register.total - (recorded - visible.size),
      items: register.itemsTotal,
      issues: issues + (register.issuesDropped ?? 0),
      repositories: told,
    };
  }

  /** What is told of a repository itself; `earlier` is what was told of the ones of its name and host. */
  #repository(
    name: string,
    { folder, place, commits, stale }: RepositoryWork,
    { repositories, keeps }: Serving,
    earlier: readonly GitRepository[],
  ): Omit<GitRepository, "commits" | "items"> {
    const { reads } = this.#deps;
    const words = place === null ? undefined : reads.hostOf(place)?.words;
    // An item is asked by number, so of the same repository whichever its clone; a commit is read
    // from the channel's own clone, which with no code host is all there is to read.
    const found = repositories.find((each) =>
      place === null || words === undefined
        ? each.key === folder
        : each.host !== null &&
          reads.keyOf(each.place) === reads.keyOf(place) &&
          (each.key === folder || commits.length === 0),
    );
    // Of two clones, the one that was told with one of these commits.
    const was =
      earlier.length === 1
        ? earlier[0]
        : earlier.find((each) =>
            each.commits.some(({ sha }) => commits.some((c) => c.hash === sha)),
          );
    const served =
      found === undefined ? (keeps ? was : undefined) : { panel: true, subfolder: found.subfolder };
    return {
      name,
      ...(place !== null && { domain: place.host }),
      ...(words !== undefined && { host: toldWords(words) }),
      ...(served?.panel && { panel: true as const }),
      ...(served?.subfolder !== undefined && { subfolder: served.subfolder }),
      ...(stale !== undefined && { stale: stale === null ? {} : { at: stale * 1000 } }),
    };
  }

  #served(channel: string): Promise<Serving> {
    const folder = this.#deps.state.channel(channel)?.directory;
    if (folder === undefined || folder === null) {
      return Promise.resolve({ repositories: [], keeps: false });
    }
    const known = this.#serving.get(channel);
    if (known?.folder === folder) return known.found;
    const walk: Walk = {
      folder,
      found: panelRepositories(this.#deps, folder, logger).then(
        async ({ repositories, unread }) => {
          if (unread) walk.unread = true;
          else this.#walked.set(channel, folder);
          return {
            repositories: await Promise.all(
              repositories.map(async (each) => ({
                ...each,
                key: await realpathLoose(each.repository.key),
              })),
            ),
            // What was told of a folder the channel has left says nothing of this one.
            keeps: unread && (this.#walked.get(channel) ?? folder) === folder,
          };
        },
      ),
    };
    this.#serving.set(channel, walk);
    return walk.found;
  }

  async #commits(
    folder: string | null,
    commits: readonly RecordedCommit[],
    earlier: readonly GitRepository[],
  ): Promise<GitCommit[]> {
    await this.#readSubjects(folder, commits);
    const told = new Map(
      earlier.flatMap((each) => each.commits).map((commit) => [commit.sha, commit.subject]),
    );
    return commits.map(({ hash, branch, time, pushed, change }) => {
      const subject = this.#subjects.get(hash) ?? told.get(hash);
      return {
        sha: hash,
        ...(subject !== undefined && { subject }),
        ...(branch !== null && { branch: cutAt(branch, TEXT_LIMIT) }),
        time: time * 1000,
        ...(pushed && { pushed: true as const }),
        ...(change !== undefined && { change }),
      };
    });
  }

  async #readSubjects(folder: string | null, commits: readonly RecordedCommit[]): Promise<void> {
    const missing = commits.map(({ hash }) => hash).filter((hash) => !this.#subjects.has(hash));
    if (folder === null || missing.length === 0) return;
    try {
      const run = await this.#deps.git(folder);
      if (run === null) return;
      for (const [hash, subject] of await subjects(run, missing)) {
        this.#subjects.set(hash, oneLine(subject, TEXT_LIMIT));
      }
    } catch (error) {
      // The class alone: nothing of a commit is logged.
      logger.warning(`could not read commits' subjects: ${errorName(error)}`);
    }
  }

  /**
   * The items `items` of the repository at `place`, in their order: each as the host last said, with what was told before where
   * it has not answered since the daemon started; and the numbers of those whose title neither holds.
   */
  #items(
    place: Place | null,
    items: readonly RecordedItem[],
    register: Register,
    visible: ReadonlySet<RecordedCommit>,
    earlier: readonly GitRepository[],
  ): { items: GitItem[]; untitled: number[] } {
    // A register holds items only where it has a place.
    if (place === null) return { items: [], untitled: [] };
    const { reads } = this.#deps;
    const at = reads.keyOf(place);
    // Its own by a commit the view shows: one no branch holds is none the thread's account holds.
    const own = ownChange(
      register.repositories.flatMap((repository) =>
        repository.place !== null && reads.keyOf(repository.place) === at
          ? repository.commits.filter((commit) => visible.has(commit))
          : [],
      ),
    );
    const untitled: number[] = [];
    const told = items.map((item) => {
      const { kind, number, did, open, merged } = item;
      const said = reads.said(place, kind, number);
      const before = earlier
        .flatMap((each) => each.items)
        .find((each) => each.kind === kind && each.number === number);
      // A host's answer is the whole of what it knows; with none since the start, what was told stays.
      const known = said === undefined ? before : { ...said, review: said.reviewDecision };
      const title = said === undefined ? before?.title : oneLine(said.title, TEXT_LIMIT);
      if (title === undefined && !did.includes("deleted") && reads.hostOf(place) !== null) {
        untitled.push(number);
      }
      return {
        kind,
        number,
        did: [...did],
        state: merged ? "merged" : open ? "open" : "closed",
        ...(title !== undefined && { title }),
        ...(known?.url !== undefined && { url: known.url }),
        ...(own(item) && { own: true as const }),
        ...(known?.head !== undefined && { head: known.head }),
        ...(known?.checks !== undefined && known.checks.all > 0 && { checks: known.checks }),
        ...(!!known?.review && { review: known.review }),
        ...(known?.approvals !== undefined && { approvals: known.approvals }),
      };
    });
    return { items: told, untitled };
  }
}
