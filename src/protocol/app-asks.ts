/**
 * The `get`s the app's link owes the relay (design 5.2, 5.3): in batches that complete together, within a window, and the messages heard
 * into a batch until it ends.
 */
import { type AppEffect, GET_WINDOW, type PartHost } from "./app-link-types.ts";
import { GET_MAX } from "./frames.ts";
import { type Held, withAgain } from "./gate.ts";
import type { Effect } from "./link.ts";
import type { MessageHeader } from "./messages.ts";

/** The `get`s that complete together (the start set's step, a page, a thread fetched whole): their messages are told at the last answer, then `done` runs. */
interface Batch {
  left: number;
  positions: number[]; // every position asked, held by `#batchOf` until the batch ends
  views: AppEffect[];
  heard: Map<number, Held>; // the positions heard, held by the screens once the batch is told: a `get` asked again does not tell them twice
  start: boolean;
  background?: true; // old threads' states and the threads that are not `done`: its `get`s wait for every other one, until another batch needs one of its positions
  refused?: true; // a `get` of it was answered with a code but 0
  done?: (answered: boolean) => void; // `answered`: every `get` of the batch was answered 0
}

/** One `get` owed: at most 256 positions; `request` is set while it is in flight. */
interface Ask {
  positions: number[];
  batch: Batch;
  request?: number;
}

/** Whether `e` tells the screens the message at `position`. */
const isViewAt = (e: AppEffect, position: number): boolean =>
  e.do === "deliver" && e.out.do === "message" && e.out.position === position;

/** What the asks need of the link that holds them. */
interface AsksLink extends Pick<PartHost, "get" | "note" | "onAnswer"> {
  /** A batch of the start set ended. */
  advance(): void;
  /** A message heard into a batch that ends. */
  hold(position: number, held: Held): void;
  /** A `get` answered 0 gave no message for `position`. */
  none(position: number): void;
  /** A `get` of `positions` was answered with a code but 0. */
  refused(positions: readonly number[]): void;
}

export class Asks {
  #get: AsksLink["get"];
  #note: AsksLink["note"];
  #onAnswer: AsksLink["onAnswer"];
  #advance: AsksLink["advance"];
  #hold: AsksLink["hold"];
  #none: AsksLink["none"];
  #refused: AsksLink["refused"];
  #asks: Ask[] = []; // the `get`s owed, in order; one lost with its connection is asked again at the next rest
  #batchOf = new Map<number, Batch>(); // position -> the batch asking it: a position is asked once

  constructor(o: AsksLink) {
    this.#get = o.get;
    this.#note = o.note;
    this.#onAnswer = o.onAnswer;
    this.#advance = o.advance;
    this.#hold = o.hold;
    this.#none = o.none;
    this.#refused = o.refused;
  }

  /** The `get`s of the asks in flight: each takes a slot of the window. */
  get flying(): number {
    return this.#asks.filter((a) => a.request !== undefined).length;
  }

  /** Whether a `get` of a batch of the start set is owed or in flight. */
  get starting(): boolean {
    return this.#asks.some((a) => a.batch.start);
  }

  /** Whether a batch that has not ended asks `position`. */
  asked(position: number): boolean {
    return this.#batchOf.has(position);
  }

  /** Takes out of the background the batches that ask any of `positions`. */
  hasten(positions: Iterable<number>): void {
    for (const p of positions) delete this.#batchOf.get(p)?.background;
  }

  /** Whether the batch asking `position` has heard it already. */
  wasHeard(position: number): boolean {
    return this.#hearing(position) !== undefined;
  }

  /** Keeps the message at `position` and its views for the end of the batch that asks it; `false` when none does. */
  hear(position: number, held: Held, views: readonly AppEffect[]): boolean {
    const batch = this.#batchOf.get(position);
    if (!batch) return false;
    batch.heard.set(position, held);
    batch.views.push(...views);
    return true;
  }

  /** A message that waited for its key, opened now: when a batch not told yet holds it, `opened` takes the place of its unopened view; `false` when none does. */
  reopen(position: number, opened: readonly AppEffect[]): boolean {
    const batch = this.#hearing(position);
    if (!batch) return false;
    const held = batch.heard.get(position);
    if (held) held.opened = true;
    const unopened = batch.views.find((e) => isViewAt(e, position));
    const again =
      unopened?.do === "deliver" && unopened.out.do === "message" ? unopened.out.again : true;
    batch.views = [
      ...batch.views.filter((e) => !isViewAt(e, position)),
      ...opened.map((e) => (isViewAt(e, position) ? withAgain(e, again) : e)),
    ];
    return true;
  }

  /** The messages heard into the batches that have not ended. */
  heard(): Held[] {
    return [...this.#batches()].flatMap((batch) => [...batch.heard.values()]);
  }

  /** Lets go of the messages `hit` takes that a batch heard: none of them is told at its end. */
  erase(hit: (h: MessageHeader) => boolean): void {
    for (const batch of this.#batches()) {
      const held = [...batch.heard].filter(([, { h }]) => hit(h)).map(([p]) => p);
      for (const p of held) batch.heard.delete(p);
      batch.views = batch.views.filter((e) => !held.some((p) => isViewAt(e, p)));
    }
  }

  /**
   * Asks `positions`, ascending, in `get`s of at most 256 that complete together (design 5.2); a position already asked is not asked again. `done` runs
   * after the batch's messages are told, and a start batch (4.3 points 4 and 5) takes the start set to its next step. A `background` batch is sent
   * after every other; a batch that is not takes out of the background the one that asks a position of its own.
   */
  ask(
    positions: Iterable<number>,
    start: boolean,
    done?: (answered: boolean) => void,
    background?: true,
  ): void {
    const all = [...new Set(positions)];
    if (!background) this.hasten(all);
    const list = all.filter((p) => !this.#batchOf.has(p)).sort((a, b) => a - b);
    const batch: Batch = {
      left: Math.ceil(list.length / GET_MAX),
      positions: list,
      views: [],
      heard: new Map(),
      start,
      ...(done && { done }),
      ...(background && { background }),
    };
    for (let i = 0; i < list.length; i += GET_MAX)
      this.#asks.push({ positions: list.slice(i, i + GET_MAX), batch });
    for (const p of list) this.#batchOf.set(p, batch);
    if (!batch.left) this.#finish(batch);
  }

  /**
   * Asks what of `positions` is not asked yet, and calls `done` once all of them are answered, those another batch is asking included:
   * `false` when the relay refused one of the gets.
   */
  askAll(positions: readonly number[], done: (answered: boolean) => void, background?: true): void {
    const others = new Set(positions.flatMap((p) => this.#batchOf.get(p) ?? []));
    let left = others.size + 1;
    let all = true;
    const one = (answered: boolean) => {
      all &&= answered;
      if (--left === 0) done(all);
    };
    for (const batch of others) {
      const before = batch.done;
      batch.done = (answered) => {
        before?.(answered);
        one(answered);
      };
    }
    this.ask(positions, false, one, background);
  }

  /**
   * Asks each of `lots` as a background batch of its own, so that a page waits for the ones it needs and no other, and calls `done`
   * once every one is answered: `false` when the relay refused one of the gets. With no lot, at once.
   */
  askLots(lots: readonly number[][], done: (answered: boolean) => void): void {
    let left = lots.length;
    let all = true;
    const one = (answered: boolean) => {
      all &&= answered;
      if (--left === 0) done(all);
    };
    if (!left) done(true);
    for (const lot of lots) this.askAll(lot, one, true);
  }

  /**
   * Sends the `get`s owed of the batches in the `background`, or of the others, while the window has a slot beside the `taken` ones: their
   * effects join `sent`, and the answer is how many went.
   */
  send(now: number, background: boolean, taken: number, sent: Effect[]): number {
    const before = taken;
    while (taken < GET_WINDOW) {
      const ask = this.#asks.find(
        (a) => a.request === undefined && !!a.batch.background === background,
      );
      if (!ask) break;
      const got = this.#get(ask.positions, now);
      if (got === "busy") break;
      if (got === "bad-input") {
        this.#answeredGet(ask, 1); // leaves the queue
        continue;
      }
      taken += 1;
      ask.request = got.request;
      sent.push(...got.effects);
      this.#onAnswer(got.request, (code) => this.#answeredGet(ask, code));
    }
    return taken - before;
  }

  /** Another incarnation: what was asked belongs to the old one, and every batch ends with `done(false)`. */
  rewind(): void {
    // A page whose batch the restart cuts ends undone (5.5).
    for (const batch of this.#batches()) batch.done?.(false);
    this.#asks = [];
    this.#batchOf.clear();
  }

  /** The batches that have not ended. */
  #batches(): Set<Batch> {
    return new Set(this.#asks.map((a) => a.batch));
  }

  /** The batch not ended that has heard the message at `position`. */
  #hearing(position: number): Batch | undefined {
    const batch = this.#batchOf.get(position);
    return batch?.heard.has(position) ? batch : undefined;
  }

  #finish(batch: Batch): void {
    for (const view of batch.views) this.#note(view);
    for (const [position, held] of batch.heard) this.#hold(position, held);
    for (const p of batch.positions) this.#batchOf.delete(p);
    batch.done?.(!batch.refused);
    if (batch.start) this.#advance();
  }

  /** A `get` answered, whatever the code: a list the relay does not take is not asked again; a connection that ended before the answer asks again at the next rest. */
  #answeredGet(ask: Ask, code: number | "unanswered"): void {
    ask.request = undefined;
    if (code === "unanswered") return;
    this.#asks.splice(this.#asks.indexOf(ask), 1);
    if (code !== 0) {
      ask.batch.refused = true;
      this.#refused(ask.positions);
    } else for (const p of ask.positions) if (!ask.batch.heard.has(p)) this.#none(p);
    if (--ask.batch.left === 0) this.#finish(ask.batch);
  }
}
