/**
 * The `get`s the app's link owes the relay (design 5.2, 5.3): in batches that complete together, within a window, and the messages heard
 * into a batch until it ends. A thread asked whole is a batch of its own (local copy design 7), and shares its `get`s with others.
 */
import { type AppEffect, GET_WINDOW, type PartHost } from "./app-link-types.ts";
import { GET_MAX } from "./frames.ts";
import type { Effect } from "./link.ts";
import type { MessageHeader } from "./messages.ts";

/** The `get`s that complete together (the start set's step, a page, a thread fetched whole): their messages are told at the last answer, then `done` runs. */
interface Batch {
  left: number;
  positions: number[]; // every position asked, held by `#batchOf` until the batch ends; none of a thread's, which only its `get`s name
  views: AppEffect[];
  heard: Map<number, MessageHeader>; // the messages heard, by position: a `get` asked again does not tell them twice
  start: boolean;
  background?: true; // old threads' states and the threads that are not `done`: its `get`s wait for every other one, until something else needs it
  ahead?: true; // a search's, before the rest of the background
  quiet?: true; // asked for the copy: the screens are told of it only where they have its thread, until something else needs it
  items?: number; // of a thread asked quietly, how many items it had then
  refused?: true; // a `get` of it was answered with a code but 0
  thread?: string; // a thread asked whole, by its record's key: its messages come with the last `got` of its last `get`
  fetched?: ReadonlySet<number>; // the positions of its thread, as they were taken
  failed?: "refused" | "lost"; // what ended a `get` of the thread short, and its fetch with it
  again?: true; // its fetch was refused, and made once more
  lacks?: true; // what it brought may lack a message: a deletion hid it as it came, and was refused since
  done?: Done;
}

/** What runs as a batch ends, once it is told: whether every `get` of it was answered 0, what it brought, and how many items its thread had as they were taken, 0 when it may lack one it was given. */
type Done = (answered: boolean, views: readonly AppEffect[], items: number) => void;

/** What one `get` takes of a batch: at most 256 positions once sent; `request` is set while it is in flight. */
interface Ask {
  positions: number[]; // of a thread, all that no `get` took; none: they are not taken yet
  batch: Batch;
  request?: number;
  waits?: string; // positions the reading holds for the thread of this key: nothing is sent before that thread is asked
}

/**
 * What a thread is asked for: the start set, which waits for it; the background; the copy alone; a search, `ahead` of the rest of the
 * background and told to the screens as what the copy asks; what runs once it is told (`false`: refused). `lacks`: what a fetch on its way
 * brought may lack a message, for whoever asked it.
 */
export interface ThreadAsk {
  start?: boolean | undefined;
  background?: true | undefined;
  quiet?: true | undefined;
  ahead?: true | undefined;
  lacks?: true | undefined;
  done?: Done | undefined;
}

// `done` runs once `batch` ends, after what ran then before it.
function after(batch: Batch, done: Done): void {
  const before = batch.done;
  batch.done = (...ended) => {
    before?.(...ended);
    done(...ended);
  };
}

/** What each of `left` asks calls as it ends: the last runs `done`, with `false` when one of them was refused. With none, `done` runs at once. */
export function lastOf(
  left: number,
  done: (answered: boolean) => void,
): (answered: boolean) => void {
  let all = true;
  if (!left) done(true);
  return (answered) => {
    all &&= answered;
    if (--left === 0) done(all);
  };
}

/** `positions` in lots of what one `get` takes. */
export const lotsOf = (positions: readonly number[]): number[][] =>
  Array.from({ length: Math.ceil(positions.length / GET_MAX) }, (_, i) =>
    positions.slice(i * GET_MAX, (i + 1) * GET_MAX),
  );

/** Whether `e` tells the screens the message at `position`. */
const isViewAt = (e: AppEffect, position: number): boolean =>
  e.do === "deliver" && e.out.do === "message" && e.out.position === position;

/** What the asks need of the link that holds them. */
interface AsksLink extends Pick<PartHost, "get" | "note" | "onAnswer"> {
  /** A batch of the start set ended. */
  advance(): void;
  /** The thread of the record `key` was given whole: its messages are in the notes. */
  gave(key: string): void;
  /** A `get` of `positions`, asked by themselves, was answered with a code but 0. */
  refused(positions: readonly number[]): void;
  /** The thread of the record `key` was refused twice, `quiet` when it was asked for the copy alone. */
  refusedThread(key: string, quiet: boolean): void;
  /** What the screens are told of `view`, which a quiet batch brought. */
  tells(view: AppEffect): AppEffect[];
  /** Whether the screens have the thread of the record `key`. */
  given(key: string): boolean;
  /** `Reading.fetchThread`: the positions of the thread of the record `key`, none with no record, `undefined` while no `get` is taken. */
  positionsOf(key: string): readonly number[] | undefined;
  /** How many items the thread of the record `key` has. */
  itemsOf(key: string): number | undefined;
  /** `Reading.heldFor`. */
  heldFor(position: number): string | undefined;
  /** Whether a `get` can ask the message at `position` by itself (`Reading.listed`). */
  listed(position: number): boolean;
}

export class Asks {
  #get: AsksLink["get"];
  #note: AsksLink["note"];
  #onAnswer: AsksLink["onAnswer"];
  #advance: AsksLink["advance"];
  #gave: AsksLink["gave"];
  #refused: AsksLink["refused"];
  #refusedThread: AsksLink["refusedThread"];
  #tells: AsksLink["tells"];
  #given: AsksLink["given"];
  #positionsOf: AsksLink["positionsOf"];
  #itemsOf: AsksLink["itemsOf"];
  #heldFor: AsksLink["heldFor"];
  #listed: AsksLink["listed"];
  #asks: Ask[] = []; // the `get`s owed, in order; one lost with its connection is asked again at the next rest
  #batchOf = new Map<number, Batch>(); // position -> the batch asking it by itself: a position is asked once
  #flights = new Map<number, Ask[]>(); // request -> what the `get` in flight asks, more than one only of threads

  constructor(o: AsksLink) {
    this.#get = o.get;
    this.#note = o.note;
    this.#onAnswer = o.onAnswer;
    this.#advance = o.advance;
    this.#gave = o.gave;
    this.#refused = o.refused;
    this.#refusedThread = o.refusedThread;
    this.#tells = o.tells;
    this.#given = o.given;
    this.#positionsOf = o.positionsOf;
    this.#itemsOf = o.itemsOf;
    this.#heldFor = o.heldFor;
    this.#listed = o.listed;
  }

  /** The `get`s of the asks in flight: each takes a slot of the window. */
  get flying(): number {
    return this.#flights.size;
  }

  /** Whether a `get` of a batch the start set waits for is owed or in flight. */
  get starting(): boolean {
    return this.#asks.some((a) => a.batch.start);
  }

  /** Whether the message at `position` is asked by itself, its `get` sent or not. */
  holds(position: number): boolean {
    return this.#batchOf.has(position);
  }

  /** Whether the thread of the record `key` is being asked whole. */
  asking(key: string): boolean {
    return this.#ofThread(key) !== undefined;
  }

  /** Whether the thread of the record `key` is being asked for the copy alone, with nothing new of it since: what a cut kept from coming live is the screens' too. */
  quiet(key: string): boolean {
    const asking = this.#ofThread(key);
    return asking?.quiet === true && asking.items === this.#itemsOf(key);
  }

  /** Takes the thread of the record `key`, being asked, out of the background, for the screens. */
  hasten(key: string): void {
    const asking = this.#ofThread(key);
    delete asking?.background;
    delete asking?.quiet;
  }

  /** Whether the batch that `request` asks for has heard the message at `position` already. */
  wasHeard(position: number, request: number | undefined): boolean {
    return this.#batchAt(position, request)?.heard.has(position) === true;
  }

  /** Keeps the message at `position`, which `request` brought if any did, and its views for the end of the batch that asks it; `false` when none does. */
  hear(
    position: number,
    request: number | undefined,
    h: MessageHeader,
    views: readonly AppEffect[],
  ): boolean {
    const batch = this.#batchAt(position, request);
    if (!batch) return false;
    batch.heard.set(position, h);
    batch.views.push(...views);
    return true;
  }

  /** A message that waited for its key, opened now: when a batch not told yet holds it, `opened` takes the place of its unopened view; `false` when none does. */
  reopen(position: number, opened: readonly AppEffect[]): boolean {
    const holding = [...this.#batches()].filter((batch) => batch.heard.has(position));
    for (const batch of holding)
      batch.views = [...batch.views.filter((e) => !isViewAt(e, position)), ...opened];
    return holding.length > 0;
  }

  /** The messages heard into the batches that have not ended. */
  heard(): MessageHeader[] {
    return [...this.#batches()].flatMap((batch) => [...batch.heard.values()]);
  }

  /** Lets go of the messages `hit` takes that a batch heard: none of them is told at its end. */
  erase(hit: (h: MessageHeader) => boolean): void {
    for (const batch of this.#batches()) {
      const held = [...batch.heard].filter(([, h]) => hit(h)).map(([p]) => p);
      for (const p of held) batch.heard.delete(p);
      batch.views = batch.views.filter((e) => !held.some((p) => isViewAt(e, p)));
    }
  }

  /** Asks whole the thread of the record `key`. One being asked is not asked again, since a second fetch would replace the first: it takes what `ask` says too. */
  askThread(key: string, ask: ThreadAsk = {}): void {
    const { start = false, ahead, background = ahead, quiet = ahead, lacks, done } = ask;
    const asking = this.#ofThread(key);
    if (asking) {
      if (start) asking.start = true;
      if (!background) delete asking.background;
      if (!quiet) delete asking.quiet;
      if (lacks) asking.lacks = true;
      if (done) after(asking, done);
      if (ahead && asking.background && !asking.ahead) {
        asking.ahead = true;
        const own = this.#asks.filter((a) => a.batch === asking);
        this.#asks = this.#asks.filter((a) => a.batch !== asking);
        this.#asks.splice(this.#behindAhead(), 0, ...own);
      }
      return;
    }
    this.#queueThread(
      {
        left: 1,
        positions: [],
        views: [],
        heard: new Map(),
        start,
        thread: key,
        ...(background && { background }),
        ...(ahead && { ahead }),
        ...(quiet && { quiet, items: this.#itemsOf(key) }),
        ...(done && { done }),
      },
      ahead && this.#behindAhead(),
    );
  }

  /** The place in the queue of a thread a search asks: after those it asked before, ahead of the rest of the background. */
  #behindAhead(): number {
    const at = this.#asks.findIndex((a) => a.batch.background && !a.batch.ahead);
    return at < 0 ? this.#asks.length : at;
  }

  /** Queues the thread of `batch`, its positions not taken, at the place `at`. */
  #queueThread(batch: Batch, at = this.#asks.length): void {
    batch.left = 1;
    this.#asks.splice(at, 0, { positions: [], batch });
  }

  /**
   * Asks `positions`, ascending, in `get`s of at most 256 that complete together (design 5.2); a position already asked is not asked again. `done` runs
   * after the batch's messages are told, and a start batch (4.3 points 4 and 5) takes the start set to its next step. A `background` batch is sent
   * after every other; a batch that is not takes out of the background the one that asks a position of its own. A `quiet` one is for the copy:
   * the screens are told of it only where they have its thread, and what is refused of one the start does not wait for is not counted.
   */
  ask(
    positions: Iterable<number>,
    start: boolean,
    done?: (answered: boolean) => void,
    background?: true,
    quiet?: true,
  ): void {
    const all = [...new Set(positions)];
    if (!background) for (const p of all) delete this.#batchOf.get(p)?.background;
    // The start waits for what another batch is asking of it too.
    if (start)
      for (const p of all) {
        const other = this.#batchOf.get(p);
        if (other) other.start = true;
      }
    const list = all.filter((p) => !this.#batchOf.has(p)).sort((a, b) => a - b);
    const lots = lotsOf(list);
    const batch: Batch = {
      left: lots.length,
      positions: list,
      views: [],
      heard: new Map(),
      start,
      ...(done && { done }),
      ...(background && { background }),
      ...(quiet && { quiet }),
    };
    for (const lot of lots) this.#asks.push({ positions: lot, batch });
    for (const p of list) this.#batchOf.set(p, batch);
    if (!batch.left) this.#finish(batch);
  }

  /**
   * Asks what of `positions` is not asked yet, and calls `done` once all of them are answered, those another batch is asking included:
   * `false` when the relay refused one of the gets.
   */
  askAll(
    positions: readonly number[],
    done: (answered: boolean) => void,
    background?: true,
    quiet?: true,
  ): void {
    const others = new Set(positions.flatMap((p) => this.#batchOf.get(p) ?? []));
    const one = lastOf(others.size + 1, done);
    for (const batch of others) after(batch, one);
    this.ask(positions, false, one, background, quiet);
  }

  /**
   * Asks each of `lots` as a background batch of its own, so that a page waits for the ones it needs and no other, and calls `done`
   * once every one is answered: `false` when the relay refused one of the gets. With no lot, at once.
   */
  askLots(lots: readonly number[][], done: (answered: boolean) => void, quiet?: true): void {
    const one = lastOf(lots.length, done);
    for (const lot of lots) this.askAll(lot, one, true, quiet);
  }

  /**
   * Sends the `get`s owed of the batches not in the background, and with `background` those too, while the window has a slot beside the `taken`
   * ones: their effects join `sent`, and the answer is how many went.
   */
  send(now: number, background: boolean, taken: number, sent: Effect[]): number {
    const before = taken;
    // The background's pass takes the others too: a thread one of its asks has just asked is not left for the next call.
    const ready = (a: Ask) =>
      a.request === undefined && a.waits === undefined && (background || !a.batch.background);
    while (taken < GET_WINDOW) {
      const ask = this.#asks.find(ready);
      if (!ask) break;
      const alone = ask.batch.thread === undefined;
      if (alone && this.#withThread(ask)) continue;
      const asks = alone ? [ask] : this.#together(ready);
      if (!asks) break;
      if (!asks.length) continue; // threads with no record, which ended
      const positions = asks.flatMap((a) => a.positions).sort((a, b) => a - b);
      const threads = alone ? undefined : asks.map((a) => a.batch.thread as string);
      const got = this.#get(positions, now, threads);
      if (got === "busy") break;
      if (got === "bad-input") {
        // A message whose header went since it was queued is wanted no more: it does not take the others with it, and a list of such alone is answered.
        const left = alone ? ask.positions.filter((p) => this.#listed(p)) : [];
        if (left.length && left.length < ask.positions.length) {
          ask.positions = left;
          continue;
        }
        // A thread's fetch went with its connection, or with a deletion: no refusal of the relay's. A list of no thread leaves the queue.
        const code = left.length ? 1 : 0;
        this.#answered(asks, alone ? code : "unanswered");
        continue;
      }
      taken += 1;
      for (const a of asks) a.request = got.request;
      this.#flights.set(got.request, asks);
      sent.push(...got.effects);
      this.#onAnswer(got.request, (code) => {
        this.#flights.delete(got.request);
        this.#answered(asks, code);
      });
    }
    return taken - before;
  }

  /**
   * What one `get` asks of the threads `ready` takes, in their order: all it has room for, the last one cut where the room ends.
   * The positions of a thread are taken as its first `get` goes (local copy design 7). `undefined` while no `get` is taken.
   */
  #together(ready: (ask: Ask) => boolean): Ask[] | undefined {
    const asks: Ask[] = [];
    let room = GET_MAX;
    for (const ask of this.#asks.filter((a) => a.batch.thread !== undefined && ready(a))) {
      if (!room) break;
      if (!ask.positions.length) {
        const positions = this.#positionsOf(ask.batch.thread as string);
        if (!positions) return undefined;
        ask.batch.fetched = new Set(positions);
        ask.positions = [...positions];
      }
      if (!ask.positions.length) {
        this.#answered([ask], 0);
        continue;
      }
      if (ask.positions.length > room) {
        const rest = { positions: ask.positions.splice(room), batch: ask.batch };
        this.#asks.splice(this.#asks.indexOf(ask) + 1, 0, rest);
        ask.batch.left += 1;
      }
      asks.push(ask);
      room -= ask.positions.length;
    }
    return asks;
  }

  #ofThread(key: string): Batch | undefined {
    return this.#asks.find((a) => a.batch.thread === key)?.batch;
  }

  // The batch the message at `position` is heard into: a thread's for what its `get` brought, else the one asking the position.
  #batchAt(position: number, request: number | undefined): Batch | undefined {
    // A thread's messages come with its last `get`, each under the request that brought it: an earlier one is in flight no more.
    const asks = request === undefined ? [] : (this.#flights.get(request) ?? this.#asks);
    const ask = asks.find((a) => a.batch.fetched?.has(position));
    return ask ? ask.batch : this.#batchOf.get(position);
  }

  /** The batches that have not ended. */
  #batches(): Set<Batch> {
    return new Set(this.#asks.map((a) => a.batch));
  }

  /**
   * The positions of `ask` the reading holds for a thread are asked with that thread, which is asked if it is not yet: they wait
   * for it in an ask of their own. Whether `ask` held one.
   */
  #withThread(ask: Ask): boolean {
    const held = new Map<string, number[]>();
    const rest: number[] = [];
    for (const p of ask.positions) {
      const key = this.#heldFor(p);
      if (key === undefined) rest.push(p);
      else held.set(key, [...(held.get(key) ?? []), p]);
    }
    if (!held.size) return false;
    const parts: Ask[] = [...held].map(([key, positions]) => {
      const { background, quiet } = ask.batch;
      this.askThread(key, quiet && { background, quiet });
      return { positions, batch: ask.batch, waits: key };
    });
    if (rest.length) parts.unshift({ positions: rest, batch: ask.batch });
    this.#asks.splice(this.#asks.indexOf(ask), 1, ...parts);
    ask.batch.left += parts.length - 1;
    return true;
  }

  /**
   * A `get` of a thread ended. One that is not answered 0 ends the fetch: what is not sent goes with it, and once the ones in flight are
   * back the thread is asked again, after a refusal only once (the next rest lists it again). Gives the batch when the thread ended.
   */
  #answeredLot(ask: Ask, code: number | "unanswered"): Batch | undefined {
    const { batch } = ask;
    const at = this.#asks.indexOf(ask);
    this.#asks.splice(at, 1);
    batch.left -= 1;
    if (code !== 0) {
      // A refusal stays one, whatever the lots after it say.
      if (batch.failed !== "refused") batch.failed = code === "unanswered" ? "lost" : "refused";
      const unsent = this.#asks.filter((a) => a.batch === batch && a.request === undefined);
      for (const lot of unsent) this.#asks.splice(this.#asks.indexOf(lot), 1);
      batch.left -= unsent.length;
    }
    if (batch.left) return;
    const { failed } = batch;
    delete batch.failed;
    if (failed === "lost" || (failed === "refused" && !batch.again)) {
      if (failed === "refused") batch.again = true;
      this.#queueThread(batch, at); // where it was: the newest threads stay first
      return;
    }
    if (failed) {
      batch.refused = true;
      this.#refusedThread(batch.thread as string, batch.quiet === true);
    }
    this.#finish(batch);
    return batch;
  }

  #finish(batch: Batch): void {
    const { thread, quiet } = batch;
    if (thread !== undefined && !batch.refused && (!quiet || this.#given(thread)))
      this.#gave(thread);
    for (const view of batch.views.flatMap((e) => (quiet ? this.#tells(e) : [e]))) this.#note(view);
    for (const p of batch.positions) this.#batchOf.delete(p);
    batch.done?.(!batch.refused, batch.views, batch.lacks ? 0 : (batch.fetched?.size ?? 0));
    if (batch.start) this.#advance();
  }

  /**
   * One `get` ended, of all that `asks` took of it. What waited for a thread of it ends once all its threads are given: a list ending before
   * would have its messages of the later ones told to nobody.
   */
  #answered(asks: readonly Ask[], code: number | "unanswered"): void {
    const ended = asks.flatMap((ask) => this.#answeredGet(ask, code) ?? []);
    for (const batch of ended) this.#threadEnded(batch);
  }

  /**
   * What other asks owe and have not sent, once the thread of `batch` ended: nothing is asked again of what the fetch answered.
   * What waited for a thread refused is refused with it.
   */
  #threadEnded({ thread, fetched, refused }: Batch): void {
    const unsent = this.#asks.filter(
      (a) => a.batch.thread === undefined && a.request === undefined,
    );
    for (const ask of unsent) {
      const waited = ask.waits === thread;
      if (waited) delete ask.waits;
      ask.positions = ask.positions.filter(
        (p) => !ask.batch.heard.has(p) && (refused || !fetched?.has(p)),
      );
      if (!ask.positions.length) this.#answeredGet(ask, 0);
      else if (waited && refused) this.#answeredGet(ask, 1);
    }
  }

  /** A `get` answered, whatever the code: a list the relay does not take is not asked again; a connection that ended before the answer asks again at the next rest. Gives the batch of a thread that ended with it. */
  #answeredGet(ask: Ask, code: number | "unanswered"): Batch | undefined {
    if (!this.#asks.includes(ask)) return; // gone with the other part of its thread
    ask.request = undefined;
    if (ask.batch.thread !== undefined) return this.#answeredLot(ask, code);
    if (code === "unanswered") return;
    this.#asks.splice(this.#asks.indexOf(ask), 1);
    if (code !== 0) {
      ask.batch.refused = true;
      if (!ask.batch.quiet || ask.batch.start) this.#refused(ask.positions);
    }
    if (--ask.batch.left === 0) this.#finish(ask.batch);
  }
}
