/**
 * The requests to a code host for the items of the threads' registers (code host design of
 * 2026-12-24, 5.3): after a command, every minute while checks may move, every ten minutes while
 * an open item was touched in the last thirty days or its repository is stale, and when the app
 * asks for a repository's lists. The reads of the states go one at a time for each host, with a
 * request for each `statesAtOnce` items, and so do the questions about the commits of its change
 * requests (5.1), one left unanswered being asked again by the ten minutes, which also try the
 * lookups by branch that the recorder still waits for. Every timer is on the injected clock: with
 * nothing to ask there is none. What a host says (titles, addresses, heads, checks, commits) stays
 * in memory; the register keeps only whether an item is open or merged, and the change request of
 * each commit.
 */
import type { ThreadRef } from "../../chat/seam.ts";
import type { Clock } from "../../clock.ts";
import {
  type BranchChange,
  type CodeHost,
  type Failure,
  type HostRun,
  type ItemRef,
  type ItemState,
  type ItemWrite,
  type Place,
  placeText,
  recognisedBy,
  stopsEveryRequest,
} from "../../code-host/seam.ts";
import { getLogger } from "../../log.ts";
import { serial, tracked } from "../../serial.ts";
import { errorName } from "../../values.ts";
import type { StateStore } from "../state.ts";
import { threadKey } from "../suggestions.ts";
import { RUN_SECONDS } from "../turn-end.ts";
import { addFound, addWrites, answered, askable, isAt, type RanIn, renewed } from "./items.ts";
import {
  capped,
  EMPTY_REGISTER,
  itemKey,
  type RecordedItem,
  type Register,
  type RepositoryWork,
  unplaced,
} from "./register.ts";
import type { Request, Unlisted } from "./requests.ts";

const logger = getLogger("pardner.core.work");

const FAST_SECONDS = 60;
const SLOW_SECONDS = 10 * 60;
/** How long after a push, or a request opened, reopened or made ready, it is read every minute. */
const FRESH_SECONDS = 5 * 60;
/** How long after that, while its checks are pending. */
const PENDING_SECONDS = 2 * 60 * 60;
/** An open item nobody touched for longer is not read on its own, unless its repository is stale. */
export const TOUCHED_SECONDS = 30 * 24 * 60 * 60;

export interface ReadsDeps {
  readonly state: StateStore;
  readonly hosts: readonly CodeHost[];
  /** The clock the timers and the time limits are on. */
  readonly clock: Clock;
  /** The time now, in seconds since the epoch. */
  readonly now: () => number;
  /** Where a host's program runs: one read is of several repositories, in none of their folders. */
  readonly folder: string;
  /** Has the repository of a folder read again, where a head moved or every ten minutes. */
  readonly reread: (folder: string) => void;
  /** A host answered about items these threads hold: what it says of them may have changed. */
  readonly heard: (threads: readonly ThreadRef[]) => void;
  /** Whether a lookup by branch is still to be tried: the ten minutes then go on. */
  readonly unanswered: () => boolean;
  /** Tries those lookups again. */
  readonly retry: () => void;
}

/** The items a read is for. */
type Wanted = (
  thread: ThreadRef,
  place: Place,
  item: RecordedItem,
  repository: RepositoryWork,
) => boolean;

interface Asked {
  readonly thread: ThreadRef;
  /** The folder of the item's repository. */
  readonly folder: string | null;
  readonly place: Place;
  readonly item: RecordedItem;
}

/** What is known of the commits a change request holds, at one head. */
interface Listed {
  readonly head: string;
  readonly holds: Request["holds"];
  /** The folders whose commits have a question about it still to be answered. */
  readonly owed: Set<string>;
}

/** A request under way, with the threads that wait for it. */
interface Out {
  readonly abort: AbortController;
  readonly threads: Set<string>;
}

export class HostReads {
  readonly #deps: ReadsDeps;
  /** Aborted at a stop: no timer and no request after it. */
  readonly #ended = new AbortController();
  readonly #queues = new Map<string, ReturnType<typeof serial>>();
  /** By host, what a read that has not started is for. */
  readonly #waiting = new Map<string, Wanted[]>();
  readonly #out = new Set<Out>();
  readonly #under = new Set<Promise<void>>();
  /** What a host last said of each item, by its name (`#named`) and kind. */
  readonly #items = new Map<string, ItemState>();
  /** By change request. */
  readonly #lists = new Map<string, Listed>();
  /** By thread and change request, the head, the base and the state its commits were last placed by. */
  readonly #heads = new Map<string, string>();
  /** By repository, the time of the last read that gave its items. */
  readonly #readAt = new Map<string, number>();
  /** The reads and the questions that fail now, by host: each is logged once. */
  readonly #failing = new Set<string>();
  /** By thread and item, how many writes were recorded when the last one of it was. */
  readonly #written = new Map<string, number>();
  #writes = 0;
  /** The timers running, by their period. */
  readonly #timers = new Set<number>();
  /** The items still to be asked for a title alone, by thread and item. */
  readonly #untitled = new Set<string>();

  constructor(deps: ReadsDeps) {
    this.#deps = deps;
  }

  /** The module that serves `place`; null for none. */
  hostOf(place: Place): CodeHost | null {
    return recognisedBy(this.#deps.hosts, `https://${placeText(place)}`)?.host ?? null;
  }

  /** One string for the repository `place`, whatever the spelling its host takes as it. */
  keyOf(place: Place): string {
    return this.hostOf(place)?.placeKey(place) ?? placeText(place);
  }

  /**
   * The change requests of `register` in the repository `place`: those with a head read, and those
   * the host has not answered for, whose commits are not known.
   */
  requests(register: Register, place: Place): Request[] {
    const host = this.hostOf(place);
    if (host === null) return [];
    return register.repositories
      .filter((repository) => isAt(host, repository, place))
      .flatMap(({ items }) => items)
      .flatMap(({ kind, number, open, merged }): Request[] => {
        if (kind !== "change") return [];
        const said = this.#said(place, number);
        if (said === undefined) {
          return [{ number, head: null, closed: !open && !merged, holds: new Map() }];
        }
        return said.head === undefined
          ? []
          : [this.request(place, number, said.head, said.state === "closed")];
      });
  }

  /** The change request `number` of `place` at `head`, with what is known of the commits it holds. */
  request(place: Place, number: number, head: string, closed = false): Request {
    const key = this.#named(place, number);
    let list = this.#lists.get(key);
    if (list?.head !== head) {
      list = { head, holds: new Map(), owed: new Set() };
      this.#lists.set(key, list);
    }
    return { number, head, closed, holds: list.holds };
  }

  /**
   * Asks the host which commits each request of `asked`, all of `place` and of the repository
   * `folder`, holds, for `threads`, and keeps what it says in their `holds`. Whether anything of
   * what was asked is told now.
   */
  async list(
    threads: readonly ThreadRef[],
    host: CodeHost,
    place: Place,
    asked: readonly Unlisted[],
    folder: string,
  ): Promise<boolean> {
    if (this.#ended.signal.aborted) return false;
    const queue = this.#queue(host, place.host);
    return queue(async () => {
      const looks = new Map<number, { holds: Request["holds"]; commits: Set<string> }>();
      for (const { request, commits } of asked) {
        const { number, holds } = request;
        const look = looks.get(number) ?? { holds, commits: new Set() };
        looks.set(number, look);
        // The question before this one may have told it.
        for (const commit of commits) if (!holds.has(commit)) look.commits.add(commit);
      }
      for (const [number, { holds, commits }] of looks) {
        if (commits.size === 0) this.#setOwed(place, number, holds, folder, false);
      }
      const sought = [...looks]
        .map(([number, { commits }]) => ({ number, commits: [...commits] }))
        .filter(({ commits }) => commits.length > 0);
      if (sought.length === 0) return true;
      const left = threads.filter((thread) => this.#kept(thread));
      if (left.length === 0 || this.#ended.signal.aborted) return false;
      return this.#request(left.map(threadKey), async (run) => {
        const outcome = await host.commitsHeld(place, sought, run);
        const failure = "failed" in outcome ? outcome.failed : (outcome.unread ?? null);
        if (!run.signal?.aborted) {
          const what = `the commits of a ${host.words.change} on ${host.words.name}`;
          this.#report(`${host.id} ${place.host} commits`, failure, what);
        }
        const answers = "failed" in outcome || run.signal?.aborted ? [] : outcome.ok;
        let told = false;
        for (const [number, { holds, commits }] of looks) {
          if (commits.size === 0) continue;
          const answer = answers.find((each) => each.number === number);
          if (answer !== undefined) {
            told = true;
            // One past the end of a cut list is not told, and is asked at another head or base alone.
            const absent = answer.cut ? null : false;
            for (const commit of commits) {
              holds.set(commit, answer.commits.includes(commit) || absent);
            }
          }
          this.#setOwed(place, number, holds, folder, answer === undefined);
        }
        this.arm();
        return told;
      });
    });
  }

  /**
   * The requests of `asked`, all of `place`, are still to be asked about the commits of the
   * repository `folder`: until the host answers for one, the ten minutes read that folder again.
   */
  owe(place: Place, asked: readonly Unlisted[], folder: string): void {
    for (const { request, commits } of asked) {
      // An answer may have told them while the caller placed the others.
      if (commits.every((commit) => request.holds.has(commit))) continue;
      this.#setOwed(place, request.number, request.holds, folder, true);
    }
    this.arm();
  }

  /** What the host last said of the item `number` of `place`; undefined before it answered. */
  said(place: Place, kind: ItemRef["kind"], number: number): ItemState | undefined {
    return this.#items.get(`${this.#named(place, number)} ${kind}`);
  }

  /**
   * Asks for the items `numbers` of `thread`, whose titles nobody holds, closed ones included (code
   * host design 5.4): no other read asks for those.
   */
  titles(thread: ThreadRef, place: Place, numbers: readonly number[]): void {
    for (const number of numbers) this.#untitled.add(this.#of(thread, place, number));
    this.#ask(this.#nameless);
  }

  /** Asks again for the titles of `thread` whose read failed. */
  retitle(thread: ThreadRef): void {
    const key = threadKey(thread);
    this.#ask(
      (of, at, item, repository) =>
        threadKey(of) === key && this.#nameless(of, at, item, repository),
    );
  }

  /** Records what a command of `thread` wrote on `host`, and reads the thread's items. */
  wrote(thread: ThreadRef, host: CodeHost, writes: readonly ItemWrite[], ran: RanIn): void {
    this.#writes += 1;
    for (const { place, number } of writes) {
      this.#written.set(this.#of(thread, place, number), this.#writes);
    }
    this.#update(thread, (register) => addWrites(register, host, writes, ran, this.#deps.now()));
    this.read(thread);
  }

  /** Records a change request found for a branch `thread` pushed, and reads the thread's items. */
  found(thread: ThreadRef, host: CodeHost, ref: ItemRef, ran: RanIn): void {
    this.#update(thread, (register) => addFound(register, host, ref, ran, this.#deps.now()));
    this.read(thread);
  }

  /** A command of `thread` pushed to `place`. */
  pushed(thread: ThreadRef, host: CodeHost, place: Place): void {
    this.#update(thread, (register) => renewed(register, host, place, this.#deps.now()));
    this.read(thread);
  }

  /** Reads the open items of `thread`. */
  read(thread: ThreadRef): void {
    const key = threadKey(thread);
    this.#ask((of) => threadKey(of) === key);
  }

  /**
   * The app has the open change requests and issues of `place`, by number (null for a list that
   * failed or that the repository lacks): reads the open items neither holds.
   */
  listed(
    place: Place,
    held: { readonly changes: readonly number[] | null; readonly issues: readonly number[] | null },
  ): void {
    const host = this.hostOf(place);
    if (host === null) return;
    const either = [...(held.changes ?? []), ...(held.issues ?? [])];
    this.#ask((_, at, item) => {
      const list = item.kind === "change" ? held.changes : held.issues;
      if (list === null || !host.samePlace(at, place)) return false;
      return !(host.sharedNumbers ? either : list).includes(item.number);
    });
  }

  /**
   * The change requests whose source is one of `branches`, for `thread`; null when not read. Asked
   * in the host's turn, since the ten minutes try every lookup that waits at once.
   */
  async changes(
    thread: ThreadRef,
    host: CodeHost,
    place: Place,
    branches: readonly string[],
  ): Promise<readonly BranchChange[] | null> {
    const queue = this.#queue(host, place.host);
    return queue(async () => {
      if (this.#ended.signal.aborted || !this.#kept(thread)) return null;
      return this.#request([threadKey(thread)], async (run) => {
        const outcome = await host.changesOf(place, branches, run);
        return "failed" in outcome || run.signal?.aborted ? null : outcome.ok;
      });
    });
  }

  /** Starts the timers the registers call for and that do not run. */
  arm(): void {
    this.#timer(FAST_SECONDS, this.#fast);
    this.#timer(SLOW_SECONDS, this.#slow);
  }

  /** Ends the requests that only these threads wait for, and drops what was kept for them. */
  forget(threads: readonly ThreadRef[]): void {
    const gone = new Set(threads.map(threadKey));
    for (const out of this.#out) {
      for (const key of gone) out.threads.delete(key);
      if (out.threads.size === 0) out.abort.abort();
    }
    this.#prune();
  }

  /** No timer and no request from now on, and those under way are ended. */
  stop(): void {
    this.#ended.abort();
    for (const { abort } of this.#out) abort.abort();
  }

  /** Whether a read is under way or waits its turn. */
  get busy(): boolean {
    return this.#under.size > 0;
  }

  /** Resolves once no read is under way. */
  async settled(): Promise<void> {
    while (this.busy) await Promise.all(this.#under);
  }

  /**
   * Whether a question about the commits of `folder` is owed about the request `number` of `place`,
   * asked with `holds`.
   */
  #setOwed(
    place: Place,
    number: number,
    holds: Request["holds"],
    folder: string,
    owed: boolean,
  ): void {
    const list = this.#lists.get(this.#named(place, number));
    // Another head has a list of its own, asked about by itself.
    if (list?.holds !== holds) return;
    if (owed) list.owed.add(folder);
    else list.owed.delete(folder);
  }

  /** The folders a question about the request `number` of `place` is owed for. */
  #owedFor(place: Place, number: number): readonly string[] {
    return [...(this.#lists.get(this.#named(place, number))?.owed ?? [])];
  }

  readonly #fast: Wanted = (_, place, { kind, number, open, eventAt }) => {
    if (kind !== "change" || !open || eventAt === undefined) return false;
    const age = this.#deps.now() - eventAt;
    if (age <= FRESH_SECONDS) return true;
    const read = this.#said(place, number);
    // One not read since the daemon started may have checks pending.
    return age <= PENDING_SECONDS && (read === undefined || (read.checks?.pending ?? 0) > 0);
  };

  /** What names the item `number` of `place`. */
  #named(place: Place, number: number): string {
    return itemKey(this.keyOf(place), number);
  }

  /** What names the item `number` of `place` as `thread` has it. */
  #of(thread: ThreadRef, place: Place, number: number): string {
    return `${threadKey(thread)} ${this.#named(place, number)}`;
  }

  /** What the host last said of the change request `number` of `place`. */
  #said(place: Place, number: number): ItemState | undefined {
    return this.said(place, "change", number);
  }

  /** Drops what is kept of an item, or of a thread's item, that no register names any more. */
  #prune(): void {
    const items = new Set<string>();
    const ofThreads = new Set<string>();
    for (const [channel, id, { register }] of this.#deps.state.threads()) {
      for (const repository of register?.repositories ?? []) {
        const { place } = repository;
        if (place === null) continue;
        for (const { number } of repository.items) {
          items.add(this.#named(place, number));
          ofThreads.add(this.#of({ channel, thread: id }, place, number));
        }
      }
    }
    for (const key of this.#items.keys()) {
      if (!items.has(key.slice(0, key.lastIndexOf(" ")))) this.#items.delete(key);
    }
    for (const key of this.#lists.keys()) if (!items.has(key)) this.#lists.delete(key);
    for (const kept of [this.#heads, this.#written, this.#untitled]) {
      for (const key of kept.keys()) if (!ofThreads.has(key)) kept.delete(key);
    }
  }

  /** Touched in the last thirty days. */
  #lately({ touched }: RecordedItem): boolean {
    return this.#deps.now() - touched <= TOUCHED_SECONDS;
  }

  /** What the ten minutes read: an item touched lately, and what a stale repository still asks. */
  readonly #slow: Wanted = (_, __, item, { stale }) =>
    this.#lately(item) || (stale !== undefined && askable(item));

  /** A change request with a question owed, touched lately enough to be read on its own. */
  readonly #owed: Wanted = (_, place, item) =>
    item.kind === "change" && this.#owedFor(place, item.number).length > 0 && this.#lately(item);

  /**
   * A merged request the host has not answered for since the daemon started, while a pushed commit
   * of the thread in its repository has no request: what it holds is still to be asked.
   */
  readonly #unplaced: Wanted = ({ channel, thread }, place, item) => {
    if (item.merged !== true || this.#said(place, item.number) !== undefined) return false;
    const host = this.hostOf(place);
    if (host === null) return false;
    const repositories = this.#deps.state.thread(channel, thread)?.register?.repositories ?? [];
    return repositories.some(
      (repository) => isAt(host, repository, place) && repository.commits.some(unplaced),
    );
  };

  /** An item still to be asked for its title: it stays one until its host answers a read of it. */
  readonly #nameless: Wanted = (thread, place, item) =>
    this.#untitled.has(this.#of(thread, place, item.number));

  /** The items of every register that `wanted` names and the host is still to be asked about. */
  #matching(wanted: Wanted): Asked[] {
    return this.#every(
      (thread, place, item, repository) =>
        (askable(item) ||
          this.#nameless(thread, place, item, repository) ||
          this.#unplaced(thread, place, item, repository)) &&
        wanted(thread, place, item, repository),
    );
  }

  /** The items of every register that `wanted` names, in a repository with a place. */
  #every(wanted: Wanted): Asked[] {
    return this.#deps.state.threads().flatMap(([channel, id, entry]) => {
      const thread = { channel, thread: id };
      return (entry.register?.repositories ?? []).flatMap((repository) => {
        const { folder, place, items } = repository;
        return items.flatMap((item) =>
          place !== null && wanted(thread, place, item, repository)
            ? [{ thread, folder, place, item }]
            : [],
        );
      });
    });
  }

  #timer(seconds: number, wanted: Wanted): void {
    if (this.#ended.signal.aborted || this.#timers.has(seconds)) return;
    // A question owed has its folder read again, which asks it, and a lookup by branch still waited
    // for is tried again: the ten minutes do both.
    const owed = seconds === SLOW_SECONDS ? this.#owed : null;
    const idle = owed === null || (this.#every(owed).length === 0 && !this.#deps.unanswered());
    if (idle && this.#matching(wanted).length === 0) return;
    this.#timers.add(seconds);
    this.#deps.clock.sleep(seconds, this.#ended.signal).then(
      () => {
        this.#timers.delete(seconds);
        this.#ask(wanted);
        // Every ten minutes git is read too: the owner may have pushed from a terminal.
        if (owed !== null) {
          const folders = new Set([
            ...this.#matching(wanted).map(({ folder }) => folder),
            ...this.#every(owed).flatMap(({ place, item }) => this.#owedFor(place, item.number)),
          ]);
          for (const folder of folders) if (folder !== null) this.#deps.reread(folder);
          this.#deps.retry();
        }
        this.#timer(seconds, wanted);
      },
      () => {},
    );
  }

  /** The queue of the requests to `host` at `name`. */
  #queue(host: CodeHost, name: string): ReturnType<typeof serial> {
    const key = `${host.id} ${name}`;
    let queue = this.#queues.get(key);
    if (queue === undefined) {
      queue = serial();
      this.#queues.set(key, queue);
    }
    return queue;
  }

  /** A read of what `wanted` names, one for each host: with that host's read not yet started, if any. */
  #ask(wanted: Wanted): void {
    if (this.#ended.signal.aborted) return;
    const hosts = new Map<string, [CodeHost, string]>();
    for (const { place } of this.#matching(wanted)) {
      const host = this.hostOf(place);
      if (host !== null) hosts.set(`${host.id} ${place.host}`, [host, place.host]);
    }
    for (const [key, [host, name]] of hosts) {
      const waiting = this.#waiting.get(key);
      if (waiting !== undefined) {
        waiting.push(wanted);
        continue;
      }
      const wants = [wanted];
      this.#waiting.set(key, wants);
      const queue = this.#queue(host, name);
      const read = queue(async () => {
        this.#waiting.delete(key);
        await this.#read(key, host, name, wants);
      });
      tracked(
        this.#under,
        read.catch((error) => {
          logger.warning(`could not read a code host's items: ${errorName(error)}`);
        }),
      );
    }
  }

  /** Whether `thread` was not deleted while a request waited: none is made for one that was. */
  #kept({ channel, thread }: ThreadRef): boolean {
    return this.#deps.state.thread(channel, thread) != null;
  }

  /** One request to a host's program, which `forget` and `stop` can end. */
  async #request<T>(threads: readonly string[], ask: (run: HostRun) => Promise<T>): Promise<T> {
    const out: Out = { abort: new AbortController(), threads: new Set(threads) };
    this.#out.add(out);
    const { folder, clock } = this.#deps;
    try {
      return await ask({ folder, clock, seconds: RUN_SECONDS, signal: out.abort.signal });
    } finally {
      this.#out.delete(out);
    }
  }

  /** `asked` in parts of `size` items, one that several threads have in one part alone. */
  #batches(asked: readonly Asked[], size: number): Asked[][] {
    const items = new Map<string, Asked[]>();
    for (const each of asked) {
      const key = `${this.#named(each.place, each.item.number)} ${each.item.kind}`;
      items.set(key, [...(items.get(key) ?? []), each]);
    }
    const groups = [...items.values()];
    return Array.from({ length: Math.ceil(groups.length / size) }, (_, at) =>
      groups.slice(at * size, (at + 1) * size).flat(),
    );
  }

  /**
   * One read of what `wants` names. A batch that fails leaves the answers of the others, and those
   * after it are asked for all the same, unless the failure is of every request.
   */
  async #read(key: string, host: CodeHost, name: string, wants: readonly Wanted[]): Promise<void> {
    if (this.#ended.signal.aborted) return;
    const asked = this.#matching((thread, place, item, repository) =>
      wants.some((wanted) => wanted(thread, place, item, repository)),
    ).filter(({ place }) => place.host === name && this.hostOf(place) === host);
    if (asked.length === 0) return;
    const given: Asked[] = [];
    const behind: Asked[] = [];
    let failure: Failure | null = null;
    for (const batch of this.#batches(asked, host.statesAtOnce)) {
      if (failure !== null && stopsEveryRequest(failure)) {
        behind.push(...batch);
        continue;
      }
      const left = batch.filter(({ thread }) => this.#kept(thread));
      if (left.length === 0) continue;
      const written = this.#writes;
      const threads = left.map(({ thread }) => threadKey(thread));
      const refs = left.map(({ place, item }) => ({ place, kind: item.kind, number: item.number }));
      const outcome = await this.#request(threads, async (run) => {
        const found = await host.states(refs, run);
        return run.signal?.aborted ? null : found;
      });
      if (this.#ended.signal.aborted) return;
      if (outcome === null) continue;
      if ("failed" in outcome) {
        failure ??= outcome.failed;
        behind.push(...left);
      } else {
        given.push(...left);
        this.#apply(host, outcome.ok, left, written);
      }
    }
    if (given.length > 0 || failure !== null) this.#settle(host, given, behind);
    this.#report(key, failure, `the items on ${host.words.name}`);
    // A repository that turned stale has the ten minutes read it, however old its items.
    if (given.length > 0 || behind.some(({ item }) => askable(item))) this.arm();
    if (given.length === 0) return;
    // The host answers: the titles whose read failed are asked with no wait for a timer.
    if (failure === null) this.#ask(this.#nameless);
  }

  /** Writes what a host answered about `asked` into the registers as they are now, in one write. */
  #apply(
    host: CodeHost,
    answers: readonly ItemState[],
    asked: readonly Asked[],
    written: number,
  ): void {
    for (const answer of answers) {
      const named = this.#named(answer.place, answer.number);
      const before = this.#items.get(`${named} ${answer.kind}`);
      // Another base makes another list of the same head.
      if (before !== undefined && before.base !== answer.base) this.#lists.delete(named);
      this.#items.set(`${named} ${answer.kind}`, answer);
    }
    const of = (thread: ThreadRef, place: Place, item: RecordedItem): string =>
      this.#of(thread, place, item.number);
    for (const { thread, place, item } of asked) this.#untitled.delete(of(thread, place, item));
    // At a head, a base or a state new to a thread's item, the commits of its repository are placed again.
    const moved = new Set<string>();
    for (const { thread, folder, place, item } of asked) {
      const each = of(thread, place, item);
      const said = this.#said(place, item.number);
      if (folder === null || said?.head === undefined) continue;
      const placedBy = `${said.head} ${said.state} ${said.base}`;
      if (this.#heads.get(each) === placedBy) continue;
      this.#heads.set(each, placedBy);
      moved.add(folder);
    }
    const read = new Set(asked.map(({ thread, place, item }) => of(thread, place, item)));
    this.#rewrite((register, thread) =>
      answered(register, host, answers, (place, item) => {
        const each = of(thread, place, item);
        // What a command wrote after the request left is judged by the read that follows it.
        return read.has(each) && (this.#written.get(each) ?? 0) <= written;
      }),
    );
    this.#prune();
    for (const folder of moved) this.#deps.reread(folder);
    // Every thread that holds one of the items, asked by this thread or not: the answer is shared.
    const named = new Set(asked.map(({ place, item }) => this.#named(place, item.number)));
    this.#deps.heard(
      this.#deps.state.threads().flatMap(([channel, id, { register }]) => {
        const holds = register?.repositories.some(({ place, items }) =>
          items.some((item) => place !== null && named.has(this.#named(place, item.number))),
        );
        return holds ? [{ channel, thread: id }] : [];
      }),
    );
  }

  /**
   * After a read: a repository of `behind`, whose items the host did not give, keeps the last state
   * with the time it was last read, written once until a read gives them. One of `given` alone is
   * stale no longer, and one the read did not ask about stays as it was.
   *
   * Only the items still to be asked count: one asked for its title alone, or for what it holds
   * once merged, has a state that is final and says nothing of the others.
   */
  #settle(host: CodeHost, given: readonly Asked[], behind: readonly Asked[]): void {
    const late = behind.filter(({ item }) => askable(item));
    const fresh = given.filter(({ item }) => askable(item));
    const missed = new Set(late.map(({ place }) => this.keyOf(place)));
    for (const { place } of fresh) {
      const key = this.keyOf(place);
      if (!missed.has(key)) this.#readAt.set(key, this.#deps.now());
    }
    this.#rewrite((register, thread) => ({
      ...register,
      repositories: register.repositories.map((repository) => {
        const own = (each: Asked): boolean =>
          threadKey(each.thread) === threadKey(thread) && isAt(host, repository, each.place);
        const { stale, ...rest } = repository;
        const hit = late.find(
          (each) => own(each) && repository.items.some((item) => item.number === each.item.number),
        );
        if (hit === undefined) return fresh.some(own) ? rest : repository;
        const since = this.#readAt.get(this.keyOf(hit.place)) ?? null;
        return { ...rest, stale: stale === undefined ? since : stale };
      }),
    }));
  }

  /** Logs `failure` to read `what` once, until a request of the same `key` gets an answer. */
  #report(key: string, failure: Failure | null, what: string): void {
    if (failure === null) this.#failing.delete(key);
    else if (!this.#failing.has(key)) {
      this.#failing.add(key);
      logger.warning(`could not read ${what}: ${failure}`);
    }
  }

  #rewrite(change: (register: Register, thread: ThreadRef) => Register): void {
    const changes = this.#deps.state
      .threads()
      .flatMap(([channel, id, { register }]): [string, string, Register][] =>
        register == null
          ? []
          : [[channel, id, this.#capped(change(register, { channel, thread: id }))]],
      );
    this.#deps.state.setRegisters(changes);
  }

  /** `register` within its limits, a repository with no item left to ask about stale no longer. */
  #capped(register: Register): Register {
    const kept = capped(register, (place) => this.keyOf(place));
    const repositories = kept.repositories.map((repository) => {
      const { stale, ...rest } = repository;
      return stale === undefined || repository.items.some(askable) ? repository : rest;
    });
    return { ...kept, repositories };
  }

  #update(thread: ThreadRef, change: (register: Register) => Register): void {
    const { channel, thread: id } = thread;
    const entry = this.#deps.state.thread(channel, id);
    if (entry === undefined || entry === null) return;
    this.#deps.state.setRegisters([
      [channel, id, this.#capped(change(entry.register ?? EMPTY_REGISTER))],
    ]);
    this.arm();
  }
}
