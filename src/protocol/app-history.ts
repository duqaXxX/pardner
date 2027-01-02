/**
 * The app's history (design 4.3 points 3 to 5, 5.2 to 5.5; local copy design 7 and 13): the one way of a thread to the screens, whole,
 * from memory, the copy or the relay (`#give`), and what is read of the threads' records: the floors and pages, the threads' states and the
 * start set. The public calls with their contracts are `AppLink`'s.
 */
import { type Asks, lastOf, lotsOf, type ThreadAsk } from "./app-asks.ts";
import type { AppEffect, MessageView, PageAnswer, PartHost } from "./app-link-types.ts";
import { bytesEqual, fromHex, toHex } from "./bytes.ts";
import { foldLog, idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { fieldSlot } from "./fields.ts";
import { ofNoThread, readItem, rowOf } from "./items.ts";
import { Latest } from "./latest.ts";
import type { MessageHeader, Reference } from "./messages.ts";
import { fallbacks, startSet } from "./paging.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Reading } from "./reading.ts";
import type { Content, RowName } from "./table.ts";
import { keyOf, recordKey, rootedAt, type ThreadRecord } from "./thread-records.ts";

/** A page brings the newest threads until their messages are this many (local copy design 7). */
export const PAGE = 100;

/** What the screens hold of a message: what names it and its thread, its files, and how it was told. */
interface Told
  extends Pick<
    MessageView,
    "channel" | "sender" | "name" | "re" | "thread" | "blobs" | "alone" | "stepped"
  > {
  opened: boolean;
}

/** A thread that is not given, with the place of its newest message, by which the floors and the pages go. */
interface Lacking {
  record: ThreadRecord;
  at: number;
}
const newestFirst = (a: Lacking, b: Lacking): number => b.at - a.at;
/** What names a reading of `channel` by pages: of all of it, without its `Done` threads (`open`), or of its thread `root`. */
const pagesOf = (channel: Bytes, root?: Reference, open?: boolean): string =>
  `${idKey(channel)}${root ? ` ${refKey(root)}` : open ? " open" : ""}`;

/**
 * Whether a thread has a state, which its owner sets: one a prompt began. A turn no prompt opened roots one of its bot, which
 * the channel read without its `Done` threads brings by pages, as a text between people. A bot's own root is never a prompt: the table
 * lets an app alone write what has a `to`.
 */
const stated = ({ bot, thread }: ThreadRecord): boolean => !!bot && !thread.startsWith(idKey(bot));

/** `view` as the screens take it of a thread they have `whole`, or less what the copy lacks, where a step says no state (local copy design 7). */
const ofCopy = (view: MessageView, whole: boolean): MessageView =>
  whole || rowOf(view) !== "line" ? view : { ...view, alone: true };

/** What `History` receives of the link. */
interface HistoryLink extends Pick<PartHost, "guard" | "heads" | "note" | "readable"> {
  platform: Platform;
  reading: Pick<
    Reading,
    | "channel"
    | "channels"
    | "copies"
    | "devices"
    | "erased"
    | "hides"
    | "holdsLive"
    | "lastPosition"
    | "listed"
    | "own"
    | "passed"
    | "pointStub"
    | "record"
    | "records"
    | "state"
    | "unjudged"
    | "written"
  >;
  /** Whether the outbox waits to read back the own message of a name. */
  owed(name: Bytes): boolean;
  asks: Pick<Asks, "ask" | "askLots" | "askThread" | "asking" | "hasten" | "quiet" | "starting">;
  /** What the copy holds of the thread of the record `key`, as the screens take it; `undefined`: to be asked of the relay. */
  copied(key: string): { views: MessageView[]; whole: boolean } | undefined;
  /** Whether the thread of `record` has a record alone (local copy design 3): with a copy, one that holds controls and no talk. */
  alone(record: ThreadRecord): boolean;
  /** Whether a page may wait for the relay's answer: with no copy always, and else while the relay is connected and read to its end. */
  waits(): boolean;
  /** Whether `channel` is the Panels one, whose pages are of the controls themselves. */
  panels(channel: Bytes): boolean;
  /** The positions the device wants and was not given (`Reading.point`), ascending. */
  toFetch(): readonly number[];
  /** Whether the profile, or the usage, held of the bot `sender` reads; of `channel-name`, whether `channel` has a name. */
  reads(channel: Bytes, sender: Bytes, row: RowName): boolean;
  /** Every channel is read again, until its analysis throws once more. */
  readAgain(): void;
  /** What a rest settles. */
  atRest(): void;
  /** The start's round has ended: what else the copy wants may be asked. */
  started(): void;
}

/** What the screens are told of the history, and what is asked of the relay for them. */
export class History {
  #platform: Platform;
  #reading: HistoryLink["reading"];
  #owed: HistoryLink["owed"];
  #asks: HistoryLink["asks"];
  #note: HistoryLink["note"];
  #guard: HistoryLink["guard"];
  #heads: HistoryLink["heads"];
  #readable: HistoryLink["readable"];
  #copied: HistoryLink["copied"];
  #alone: HistoryLink["alone"];
  #waits: HistoryLink["waits"];
  #panels: HistoryLink["panels"];
  #toFetch: HistoryLink["toFetch"];
  #itemReads: HistoryLink["reads"];
  #readAgain: HistoryLink["readAgain"];
  #atRest: HistoryLink["atRest"];
  #roundEnded: HistoryLink["started"];
  #told = new Map<number, Told>(); // what the screens hold, by position: it outlives a relay restart
  #waiting = new Map<number, MessageView>(); // heard, and not told before its thread is given
  // The threads given, by record key: what comes of one is told at once. `false`: from the copy, which lacks some of it.
  #given = new Map<string, boolean>();
  // The last floor of each reading of a channel (`pagesOf`): a live message of a thread below it, on its way to the screens, moves it up no more
  #floors = new Map<string, number>();
  // The threads not given that a page passed: they hold no floor, and it says 1, not 0, until each is given
  #passedOver = new Set<string>();
  // What the relay refused, asked again by a restart; a thread by a page or a message of it too. By channel.
  #refusedThreads = new Map<string, Bytes>();
  #refused = new Map<number, Bytes>();
  #passed: ReadonlyMap<string, number> = new Map(); // each channel's newest header where the pass ended
  #started = false; // the start's asks are all answered since the last read from 0
  #paging = new Set<string>(); // `channel` and `channel thread` with a page in flight
  #pages = 0; // the pages asked: their numbers
  #states = new Map<string, Latest<Content<"channel">>>(); // channel -> the newest state each bot wrote in it that reads (4.8)
  // Thread state (design 5): after `loaded` the states are asked, then the threads not `done`, whole.
  #stateStep = 0; // 0 not asked yet, 1 the states asked, 2 the open threads asked, 3 both answered, 4 answered with a get refused, so `states` is not told
  #retried = false; // a retry came while the round was in flight: one that ends untold is made again
  #done = new Set<number>(); // the positions of the `state` fields that read `done`
  #loaded = false; // what the screens show at the start is complete: the start set is answered, or the copy gave it
  #settled = false; // the start set is answered, and the rest duties run at each rest from here (4.3 point 5)
  #phase = 0; // the start set's steps: 0 not chosen yet, 1 asked, 2 the states before an unreadable newest asked, 3 the threads a state names working asked; `#settled` follows
  // The threads from the copy that the start set found over and with more than the copy keeps, and what of it was lacking of one that was whole
  #ended = new Map<string, number[]>();
  #from: number | undefined; // the saved point this start goes on from: what is at it and above is new

  constructor(o: HistoryLink) {
    this.#platform = o.platform;
    this.#reading = o.reading;
    this.#owed = o.owed;
    this.#asks = o.asks;
    this.#note = o.note;
    this.#guard = o.guard;
    this.#heads = o.heads;
    this.#readable = o.readable;
    this.#copied = o.copied;
    this.#alone = o.alone;
    this.#waits = o.waits;
    this.#panels = o.panels;
    this.#toFetch = o.toFetch;
    this.#itemReads = o.reads;
    this.#readAgain = o.readAgain;
    this.#atRest = o.atRest;
    this.#roundEnded = o.started;
  }

  /** Whether the screens have what the start shows (`AppLink.loaded`). */
  get loaded(): boolean {
    return this.#loaded;
  }

  /** Whether the start set is answered, so that the relay's word on what it holds of this device has come. */
  get settled(): boolean {
    return this.#settled;
  }

  /** Whether the thread of the record `key` is `Done`. */
  done(key: string): boolean {
    const record = this.#reading.record(key);
    return !!record && this.#isDone(record);
  }

  /** Whether the thread of the record `key` is given. */
  given(key: string): boolean {
    return this.#given.has(key);
  }

  /**
   * Whether the thread of the record `key`, which a rest lists to be asked whole, is asked for the copy alone: at the launch, one the
   * screens do not have, which is given as any other when its turn comes; after it, one being asked so, or one they neither have nor
   * were refused, of which no live message is held: that one is theirs.
   */
  forCopy(key: string): boolean {
    if (this.#phase === 0) return !this.#given.has(key);
    if (this.#asks.asking(key)) return this.#asks.quiet(key);
    return !this.#given.has(key) && !this.#refusedThreads.has(key) && !this.#reading.holdsLive(key);
  }

  /** What the screens are told of `view`, asked for the copy alone: a message of a thread given, or of none, and a state that opens its thread again, which then asks for it. */
  tells(view: AppEffect): AppEffect[] {
    if (view.do !== "deliver" || view.out.do !== "message" || ofNoThread(view.out)) return [view];
    const key = keyOf(view.out);
    const whole = this.#given.get(key);
    if (whole !== undefined) return [{ do: "deliver", out: ofCopy(view.out, whole) }];
    return view.out.field && this.#opens(key, view.out) ? [view] : [];
  }

  /**
   * The reading goes on from the point `from` of the copy, whose states were `opened` (local copy design 6, point 1): the screens have the
   * threads open to the owner from it before any relay answers, `loaded`, and `states` when it lacks none of them.
   */
  launched(from: number): void {
    this.#from = from;
    this.#passed = this.#newestHeads();
    const keys = this.#reading.channels().flatMap((c) =>
      this.#guard(c, [], () => {
        const isOpen = this.#openIn(c);
        return this.#lacking(c)
          .filter(({ record }) => !this.#alone(record) && isOpen(record))
          .map(({ record }) => recordKey(record));
      }),
    );
    const lacking = keys.filter((key) => !this.#draw(key));
    this.#tellLoaded();
    if (lacking.length) return;
    this.#started = true;
    this.#note({ do: "states" });
  }

  #tellLoaded(): void {
    this.#loaded = true;
    this.#note({ do: "loaded", heads: this.#newestHeads(), passed: this.#passed });
  }

  /** The floor of `channel`, or of its thread `root`, as `AppLink.floor` says. */
  floor(channel: Bytes, root?: Reference, open?: boolean): number {
    return this.#guard(channel, 0, () => this.#floorOf(channel, root, open));
  }

  /** `AppLink.page` but for the list: the number of the page asked, or why none is. */
  page(channel: Bytes, root?: Reference, open?: boolean): number | Extract<PageAnswer, string> {
    if (!this.#loaded) return "not-ready";
    if (!this.#paged(channel)) return "bad-input";
    const id = pagesOf(channel, root, open);
    // The guard ends before the ask: a later throw is not blamed on the channel.
    const plan = this.#guard(channel, "bad-input" as const, () => {
      const thread = root && this.#reading.record(rootedAt(channel, root));
      if (root && !(thread && this.#remains(thread))) return "bad-input" as const;
      if (this.#paging.has(id)) return "busy" as const;
      const lacking = thread ? [] : this.#lacking(channel, open);
      return { thread: thread && recordKey(thread), lacking };
    });
    if (typeof plan === "string") return plan;
    const page = ++this.#pages;
    this.#paging.add(id);
    const end = (done: boolean) => {
      this.#paging.delete(id);
      // A page the relay refused, or one that passed a thread still to come, says nothing is left to ask of it.
      this.#note({
        do: "page",
        page,
        channel,
        ...(root && { root }),
        ...(open && { open: true as const }),
        done,
      });
    };
    const { thread, lacking } = plan;
    if (thread !== undefined) {
      // A thread opened is drawn from the copy at once, then asked whole of the relay for the steps the copy lacks.
      if (!this.#given.has(thread)) this.#draw(thread);
      this.#ask(this.#given.get(thread) ? [] : [thread], end);
    } else this.#nextPage(channel, open, lacking, end);
    return page;
  }

  /**
   * The next page of `channel`, `lacking` being its threads not given (local copy design 5, 7 and 11). The copy ends at the first thread the relay
   * alone has, which left it or is of controls alone: a page stops above that one, and is the relay's and waits for its answer when it is the
   * newest. Above it those the copy can draw fill the page, at once. One the copy should hold and lacks is asked of the relay beside them,
   * takes no place in the page, and is passed: the floor goes below it, and no page says that nothing older is left before it is given. With
   * none to draw the page waits for the relay too; but where that cannot be waited for and the screens hold something below, a page of those
   * the copy lacks is passed to uncover it.
   */
  #nextPage(
    channel: Bytes,
    open: boolean | undefined,
    lacking: readonly Lacking[],
    end: (done: boolean) => void,
  ): void {
    const isPassed = ({ record }: Lacking) => this.#passedOver.has(recordKey(record));
    const [passed, rest] = [lacking.filter(isPassed), lacking.filter((x) => !isPassed(x))];
    const ends = rest.findIndex(({ record }) => record.left || this.#alone(record));
    if (ends === 0) {
      const taken = rest.slice(0, this.#pageful(rest));
      const keys = [...passed, ...taken].map(({ record }) => recordKey(record));
      this.#give(keys, (answered) => end(answered && taken.length === rest.length));
      return;
    }
    for (const { record } of passed) this.#draw(recordKey(record));
    const above = ends < 0 ? rest : rest.slice(0, ends);
    const reached = this.#drawn(above);
    const taken = above.slice(0, reached || this.#pageful(above));
    const asks = [...passed, ...taken]
      .map(({ record }) => recordKey(record))
      .filter((key) => !this.#given.has(key));
    const all = taken.length === rest.length;
    if (!reached && ((this.#settled && this.#waits()) || !this.#uncovers(channel, open))) {
      this.#ask(asks, (answered) => end(answered && all));
      return;
    }
    for (const key of asks) this.#passedOver.add(key);
    if (asks.length)
      this.#guard(channel, undefined, () => {
        const id = pagesOf(channel, undefined, open);
        const next = this.#lacking(channel, open, this.#lastFloor(id)).find((x) => !isPassed(x));
        this.#floors.set(id, next ? next.at + 1 : 1);
      });
    this.#ask(asks);
    end(!asks.length && all);
  }

  /** How many of `lacking`, the newest first, make a page: until their messages are `PAGE`. */
  #pageful(lacking: readonly Lacking[]): number {
    let messages = 0;
    const end = lacking.findIndex(({ record }) => {
      const full = messages >= PAGE;
      messages += this.#messages(record);
      return full;
    });
    return end < 0 ? lacking.length : end;
  }

  /**
   * Gives from the copy those of `lacking` it can draw, the newest first, until their messages are a page; what answers is how many of `lacking`
   * end with the last one drawn, 0 with none. It looks for one past those the copy lacks as far as their messages are a page too.
   */
  #drawn(lacking: readonly Lacking[]): number {
    let [drawn, lacks, reached] = [0, 0, 0];
    for (const [i, { record }] of lacking.entries()) {
      if (drawn >= PAGE) break;
      if (this.#draw(recordKey(record))) {
        drawn += this.#messages(record);
        reached = i + 1;
      } else if (lacks >= PAGE) break;
      else lacks += this.#messages(record);
    }
    return reached;
  }

  /** Whether the screens hold a message of `channel` that stands below its floor. */
  #uncovers(channel: Bytes, open?: boolean): boolean {
    return this.#guard(channel, false, () => {
      const floor = this.#floorOf(channel, undefined, open);
      return this.#reading
        .records(channel)
        .some(
          (record) =>
            this.#given.has(recordKey(record)) &&
            record.positions.some((p) => p < floor && this.#isMessage(record, p)),
        );
    });
  }

  /**
   * Lets go of the threads of `channel` that end below `upTo` and may go (`AppLink.drop`), and gives what was told of them by position,
   * with the record keys of those of them that may hold a header to let go; `undefined` when nothing may be dropped. A thread let go is given
   * no more: the floor and the pages count it again.
   */
  drop(
    channel: Bytes,
    upTo: number | undefined,
    keep: readonly Reference[],
  ): { gone: ReadonlyMap<number, Reference>; threads: ReadonlySet<string> } | undefined {
    if (!this.#loaded) return undefined; // the start is still giving the screens what they hold
    if (!this.#paged(channel)) return undefined;
    const to = upTo ?? Number.POSITIVE_INFINITY;
    const keys = this.#guard(channel, undefined, () => {
      const isOpen = this.#openIn(channel);
      const kept = new Set(keep.map((r) => rootedAt(channel, r)));
      const reached = this.#floorOf(channel, undefined, true);
      // A field keeps its thread, as any item of it does.
      const stays = (r: ThreadRecord) =>
        isOpen(r) ||
        (r.positions.at(-1) as number) >= (stated(r) ? to : Math.min(to, reached)) ||
        kept.has(recordKey(r)) ||
        this.#asks.asking(recordKey(r));
      return new Set(
        this.#reading
          .records(channel)
          .filter((r) => !stays(r))
          .map(recordKey),
      );
    });
    if (!keys) return undefined;
    const gone = new Map<number, Reference>();
    for (const [position, h] of this.#told) {
      if (!bytesEqual(h.channel, channel)) continue;
      // With no record it is a channel's name or a bot's state.
      const key = keyOf(h);
      if (this.#reading.record(key) ? !keys.has(key) : position >= to) continue;
      this.#told.delete(position);
      gone.set(position, { device: h.sender, name: h.name });
    }
    // Not every one of `keys`: of thousands of threads the screens never had, each header the copy keeps would be judged again.
    const threads = new Set(
      [...keys].filter((key) => this.#given.delete(key) || this.#reading.unjudged(key)),
    );
    this.#guard(channel, undefined, () =>
      this.#raise(channel, (record) => keys.has(recordKey(record))),
    );
    return { gone, threads };
  }

  /** The messages of `channel` the screens hold, or wait for. */
  holds(channel: Bytes): Pick<MessageView, "channel" | "blobs">[] {
    const of = [...this.#told.values(), ...this.#waiting.values()];
    return of.filter((h) => bytesEqual(h.channel, channel));
  }

  /** A rest while not settled: the start set is chosen from the stubs and asked, once. */
  rested(): void {
    if (this.#phase === 0) this.#startSet();
  }

  /** The start set's next step once the asks of the one before are answered (4.3 points 4 and 5): the states before a newest that does not read, the threads a state names working, then `loaded`. */
  advance(): void {
    while (!this.#settled && this.#phase > 0 && !this.#asks.starting) {
      const r = this.#reading;
      const step = this.#phase++;
      if (step === 1) {
        const positions = r.channels().flatMap((c) =>
          this.#guard(c, [], () => {
            const space = r.channel(c)?.space === true;
            return fallbacks(this.#heads(c), space, this.#written, (sender, row) =>
              this.#reads(c, sender, row),
            ).filter(this.#lacks);
          }),
        );
        this.#asks.ask(positions, true);
      } else if (step === 2) {
        const keys = r.channels().flatMap((c) => this.#guard(c, [], () => this.#working(c)));
        this.#give(
          keys.filter((key) => !this.#given.has(key)),
          undefined,
          { start: true },
        );
      } else {
        this.#settled = true;
        this.#caughtUp();
        if (!this.#loaded) this.#tellLoaded();
        this.#note({ do: "settled" });
        // A push may have put the reading back to `reading` while the start set was asked: its next rest settles what a rest does.
        if (this.#reading.state === "rest") this.#atRest();
        this.#askStates();
      }
    }
  }

  /**
   * The list as the screens get it: each message of a conversation once its thread is given, ahead of any `page`, `loaded`, `settled` or
   * `states` of the list; `asked` says that a thread of which one waits is asked now. A field that leaves its thread closed asks for nothing, and is let
   * go: it comes with its thread.
   */
  pass(effects: readonly AppEffect[]): { effects: AppEffect[]; asked: boolean } {
    const out: AppEffect[] = [];
    let at: number | undefined; // where the views go
    for (const e of effects) {
      if (e.do === "deliver" && e.out.do === "message") {
        at ??= out.length;
        // One a deletion of this same call takes is told no more.
        const hidden = this.#reading.hides({ h: e.out });
        if (!hidden && this.#readable(e.out.channel)) this.#waiting.set(e.out.position, e.out);
        continue;
      }
      if (["page", "loaded", "settled", "states"].includes(e.do)) at ??= out.length;
      out.push(e);
    }
    const threads = new Map<string, MessageView[]>();
    for (const view of this.#waiting.values())
      if (!ofNoThread(view)) {
        const key = keyOf(view);
        const views = threads.get(key);
        if (views) views.push(view);
        else threads.set(key, [view]);
      }
    const wanted: { key: string; channel: Bytes }[] = [];
    for (const [key, views] of threads) {
      const { channel } = views[0] as MessageView;
      if (this.#guard(channel, false, () => this.#wants(key, channel, views)))
        wanted.push({ key, channel });
    }
    // Nothing is asked of a channel whose analysis threw at a later thread.
    const keys = wanted.filter((w) => this.#readable(w.channel)).map((w) => w.key);
    this.#give(keys);
    out.splice(at ?? out.length, 0, ...this.#release());
    return { effects: out, asked: keys.some((key) => this.#asks.asking(key)) };
  }

  /** What `coming` says (whole-threads design 4): whether the start has ended, and the channels in which a message waits, or of which the relay refused something, in a stable order. */
  waiting(): { started: boolean; channels: Bytes[] } {
    const refused = [...this.#refused.values()].filter((c) => !this.#reading.channel(c)?.space);
    const views = [...this.#waiting.values()].map((view) => view.channel);
    const found = new Map(
      [...views, ...this.#refusedThreads.values(), ...refused].map((c) => [toHex(c), c]),
    );
    return {
      started: this.#started,
      channels: [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, c]) => c),
    };
  }

  /** A message of `h` arrived live: its thread is asked again if the relay refused it, whatever the message is, unless it is `Done` now. */
  arrived(h: MessageHeader): void {
    const key = keyOf(h);
    if (!this.#refusedThreads.delete(key)) return;
    const done = this.#guard(h.channel, true, () => {
      const record = this.#settledRecord(key, h.channel);
      return !!record && this.#isDone(record);
    });
    if (!done) this.#ask([key]);
  }

  /** The thread of the record `key` was answered whole. */
  gave(key: string): void {
    this.#nowGiven(key, true);
  }

  /**
   * The thread of the record `key` was refused: a page asks it again, as a message of it does. One drawn from the copy stays given, and is
   * asked again when it is opened. Nobody waits for one asked `quiet`ly, for the copy alone, which the next rest lists again.
   */
  refusedThread(key: string, quiet: boolean): void {
    if (quiet) return;
    const record = this.#reading.record(key);
    if (this.#given.get(key)) this.#given.delete(key);
    if (record) this.#refusedThreads.set(key, record.channel);
  }

  /** A `get` of `positions` was refused. */
  refused(positions: readonly number[]): void {
    for (const p of positions) {
      const stub = this.#reading.pointStub(p);
      if (stub) this.#refused.set(p, stub.h.channel);
    }
  }

  /** The relay started again: what it refused is asked again. */
  retry(): void {
    const [positions, threads] = [[...this.#refused.keys()], [...this.#refusedThreads.keys()]];
    this.#refused.clear();
    this.#refusedThreads.clear();
    // What a start from the copy asked of a thread the screens do not have stays so.
    const quiet = this.#from === undefined ? undefined : true;
    this.#asks.ask(positions, false, undefined, undefined, quiet);
    this.#ask(threads);
    // The start is made once: a round that told no `states` is made again here.
    if (this.#stateStep === 4) this.#askStates();
    else if (this.#stateStep === 1 || this.#stateStep === 2) this.#retried = true;
  }

  /** A deletion: what the screens hold, or waits for them, of the messages `hit` takes is forgotten. */
  erase(hit: (h: Pick<MessageView, "channel" | "sender" | "name">) => boolean): void {
    for (const held of [this.#told, this.#waiting])
      for (const [position, h] of held) if (hit(h)) held.delete(position);
  }

  /**
   * A deletion the relay refused hides nothing in `channel` once `release` has ended its hold: the threads of what passed and was hidden
   * are asked again (messages design 10), one being asked once that ends.
   */
  restore(channel: Bytes, release: () => void): void {
    const r = this.#reading;
    const hidden = (position: number) => {
      const stub = r.passed(position) ? r.pointStub(position) : undefined;
      return !!stub && r.hides(stub);
    };
    const keys = this.#guard(channel, [], () =>
      r
        .records(channel)
        .filter((record) => record.positions.some(hidden))
        .map(recordKey),
    );
    release();
    for (const key of keys)
      this.#asks.askThread(
        key,
        this.#asks.asking(key) ? { lacks: true, done: () => this.#ask([key]) } : {},
      );
  }

  /** The analysis of `channel` threw: what waits of it, and what the relay refused of it, is forgotten, so that no count of the screens waits for it for ever. */
  forgetChannel(channel: Bytes): void {
    for (const [position, view] of this.#waiting)
      if (bytesEqual(view.channel, channel)) this.#waiting.delete(position);
    for (const refused of [this.#refused, this.#refusedThreads] as Map<unknown, Bytes>[])
      for (const [of, c] of refused) if (bytesEqual(c, channel)) refused.delete(of);
  }

  /** A message opened, with its content: a thread's `done` and a channel's state are read from it. */
  opened(position: number, h: MessageHeader, content: string): void {
    // A thread's state that reads `done` closes it for what the link holds (thread state design 5).
    if (fieldSlot(h) === "state") {
      const read = readItem("state", content, "app");
      if (read.is === "read" && read.value.state === "done") this.#done.add(position);
    }
    // A channel's state is a conversation channel's: the newest of each bot that reads names the threads at work (4.8).
    if (rowOf(h) === "channel" && !this.#reading.channel(h.channel)?.space) {
      const k = idKey(h.channel);
      const states =
        this.#states.get(k) ??
        new Latest("channel", (c: string) => {
          const got = readItem("channel", c, "app");
          return got.is === "read" ? got.value : undefined;
        });
      this.#states.set(k, states);
      states.take(position, h, content);
    }
  }

  /** Whether the thread `key`, of which `views` wait, is to be given now: not one memory holds all of, which is given here. */
  #wants(key: string, channel: Bytes, views: readonly MessageView[]): boolean {
    if (this.#given.has(key) || !this.#readable(channel)) return false;
    const record = this.#reading.record(key);
    const inMemory = (p: number) => this.#waiting.has(p) || this.#reading.erased(p);
    if (record?.positions.every(inMemory)) {
      this.#nowGiven(key, true);
      return false;
    }
    if (this.#asks.asking(key)) {
      // What is on its way in the background goes before the rest of it once a message waits for it.
      if (views.some((view) => !view.field)) this.#asks.hasten(key);
      return false;
    }
    // Nothing is asked before the start set is chosen, which takes it in; nor of what the relay refused, before more of it comes.
    if (this.#phase === 0 || this.#refusedThreads.has(key)) return false;
    const wants = views.some((view) => this.#opens(key, view));
    if (!wants) for (const { position } of views) this.#waiting.delete(position);
    return wants;
  }

  /** Gives each thread of `keys`, from the copy, else from the relay, then runs `done`. */
  #give(keys: readonly string[], done?: (answered: boolean) => void, how?: ThreadAsk): void {
    this.#ask(
      keys.filter((key) => !this.#draw(key)),
      done,
      how,
    );
  }

  /** Gives the thread of the record `key` from the copy; `false` when it is the relay's to give. */
  #draw(key: string): boolean {
    const copied = this.#copied(key);
    if (!copied) return false;
    // What the relay gave of a step says more than the copy does.
    for (const view of copied.views)
      if (!this.#waiting.has(view.position))
        this.#waiting.set(view.position, ofCopy(view, copied.whole));
    this.#nowGiven(key, copied.whole);
    return true;
  }

  /**
   * What came since the saved point is known. The threads the start set found over are given from the copy again: their steps say no state, and
   * the time of the last one moves. One open again since asks for what it lacks instead, for a step at work has a state. A floor kept
   * before counts the threads that are not on their way to the screens.
   */
  #caughtUp(): void {
    if (this.#from === undefined) return;
    for (const channel of this.#reading.channels()) {
      for (const record of this.#guard(channel, [], () => this.#reading.records(channel))) {
        const key = recordKey(record);
        const lacks = this.#ended.get(key);
        // One given whole meanwhile, or let go, lacks nothing on the screens.
        if (!lacks || this.#given.get(key) !== false) continue;
        if (!record.open.length) this.#draw(key);
        else if (lacks.length) {
          this.#given.set(key, true);
          this.#asks.ask(
            lacks.filter((p) => !this.#reading.erased(p)),
            false,
          );
        }
      }
      this.#guard(channel, undefined, () =>
        this.#raise(channel, (record) => {
          const key = recordKey(record);
          const coming = this.#asks.asking(key) && !this.#asks.quiet(key);
          return !coming && !this.#refusedThreads.has(key);
        }),
      );
    }
    this.#ended.clear();
  }

  /** The thread of the record `key` is given, `whole` or less what the copy lacks: what the relay refused of it is waited for no more. */
  #nowGiven(key: string, whole: boolean): void {
    this.#given.set(key, whole);
    this.#passedOver.delete(key);
    this.#refusedThreads.delete(key);
    for (const p of this.#reading.record(key)?.positions ?? []) this.#refused.delete(p);
  }

  /** Asks the relay for each thread of `keys`, then runs `done`: `false` when one was refused. With none, at once. */
  #ask(keys: readonly string[], done?: (answered: boolean) => void, how: ThreadAsk = {}): void {
    const one = lastOf(keys.length, (answered) => done?.(answered));
    for (const key of keys) this.#asks.askThread(key, { ...how, done: one });
  }

  /** What waits of the threads given, and of no thread, in position order. A message the screens hold is told again only when it now opens, or no longer does, or comes from the relay after the copy, and a thread's first when it says another time of the last step, or none. */
  #release(): AppEffect[] {
    const out: AppEffect[] = [];
    for (const [position, view] of [...this.#waiting].sort(([a], [b]) => a - b)) {
      if (!ofNoThread(view) && !this.#given.has(keyOf(view))) continue;
      this.#waiting.delete(position);
      const { channel, sender, name, re, thread, blobs, alone, stepped } = view;
      const opened = view.text !== undefined;
      const before = this.#told.get(position);
      const again = !!before && bytesEqual(before.sender, sender) && bytesEqual(before.name, name);
      const same = before?.alone === alone && before?.stepped === stepped;
      if (again && before.opened === opened && same) continue;
      const told = { channel, sender, name, re, thread, blobs, alone, stepped, opened };
      this.#told.set(position, told);
      out.push({ do: "deliver", out: { ...view, again } });
    }
    return out;
  }

  /** Whether `view`, which waits, asks for its thread `key`: any but a field, and a state that leaves it open. None before the open threads are asked, which follows the states. */
  #opens(key: string, { field, position, channel }: MessageView): boolean {
    if (!field) return true;
    if (field.slot !== "state" || this.#stateStep === 1 || this.#done.has(position)) return false;
    const record = this.#settledRecord(key, channel);
    return !!record && stated(record) && !this.#isDone(record);
  }

  /** Whether `channel` is read by pages and has a floor: the space is held whole, and one in the set shows nothing. */
  #paged(channel: Bytes): boolean {
    const view = this.#reading.channel(channel);
    return !!view && !view.space && this.#readable(channel);
  }

  /**
   * The place after the newest message, below the last floor of this reading, of the threads not given. A message above it is a live one
   * of a thread on its way, and the screens keep what they drew. Before the start set is answered no floor is kept but where a page passed a
   * thread the copy lacks, since the records may say less than the channel holds, and of a start from the copy none goes above the saved
   * point: what came since is on its way. With a thread a page passed still to come it is 1 and not 0, which says that none is.
   */
  #floorOf(channel: Bytes, root?: Reference, open?: boolean): number {
    const key = root && rootedAt(channel, root);
    const id = pagesOf(channel, root, open);
    const newest = this.#lacking(channel, open, this.#lastFloor(id)).find(
      ({ record }) => !key || recordKey(record) === key,
    );
    const awaited =
      !root &&
      this.#passedOver.size > 0 &&
      this.#lacking(channel, open).some(({ record }) => this.#passedOver.has(recordKey(record)));
    const floor = newest ? newest.at + 1 : awaited ? 1 : 0;
    if (this.#settled && !root) this.#floors.set(id, floor);
    return floor;
  }

  /** What the floor of the reading `id` goes no higher than, as `#floorOf` says. */
  #lastFloor(id: string): number | undefined {
    return this.#floors.get(id) ?? (this.#settled ? undefined : this.#from);
  }

  /** Moves each kept floor of `channel` up to just after the newest message of the threads not given that `of` takes, if that is above it. */
  #raise(channel: Bytes, of: (record: ThreadRecord) => boolean): void {
    for (const open of [false, true]) {
      const id = pagesOf(channel, undefined, open);
      const kept = this.#floors.get(id);
      const newest = this.#lacking(channel, open).find(({ record }) => of(record));
      if (kept !== undefined && newest && newest.at >= kept) this.#floors.set(id, newest.at + 1);
    }
  }

  /**
   * The threads of `channel` that are not given, by their newest message below `below`, the newest first: with `open`, of those with no state
   * alone. None of a thread with no message left there, nor of one with a record alone, which the Panels' pages do read.
   */
  #lacking(channel: Bytes, open?: boolean, below = Number.POSITIVE_INFINITY): Lacking[] {
    if (!this.#paged(channel)) return [];
    return this.#reading
      .records(channel)
      .flatMap((record) => {
        if (this.#given.has(recordKey(record)) || (open && stated(record))) return [];
        if (this.#alone(record) && !this.#panels(channel)) return [];
        const at = record.positions.findLast((p) => p < below && this.#isMessage(record, p));
        return at === undefined ? [] : [{ record, at }];
      })
      .sort(newestFirst);
  }

  /** Whether the item of `record` at `position` is a message of the pages: no field, which comes with its thread, nor erased. */
  #isMessage(record: ThreadRecord, position: number): boolean {
    return !record.fields.includes(position) && !this.#reading.erased(position);
  }

  /** How many messages of the pages `record` has. */
  #messages(record: ThreadRecord): number {
    return record.positions.filter((p) => this.#isMessage(record, p)).length;
  }

  /** Whether the deletions read leave anything of `record`'s thread. */
  #remains(record: ThreadRecord): boolean {
    return record.positions.some((p) => !this.#reading.erased(p));
  }

  /**
   * What the first rest of a read from 0 asks (design 4.3 points 3 and 4, 5.5), chosen from the stubs: the space, each channel's newest name and each bot's
   * newest state; and, whole, the open threads, those of the own stubs the outbox holds (read back), of what came meanwhile and of what the
   * screens hold already. Of a start from the copy, what of these it lacks, and all that is new for it (local copy design 6, point 3),
   * with all that is new of an open thread, its steps too. A thread that is over and gained what the copy does not keep is whole no more.
   */
  #startSet(): void {
    const r = this.#reading;
    this.#readAgain(); // found again below: a message deleted since, or a relay that answers differently, clears a channel
    this.#passed = this.#newestHeads();
    if (this.#loaded) this.#tellLoaded();
    const held = [...this.#told.values(), ...this.#waiting.values()].map(keyOf);
    const from = this.#from;
    const positions: number[] = [];
    const threads = new Set<string>();
    const awaited = r.own(this.#owed);
    // Each channel's work is merged when its analysis ends: a throw leaves nothing of it.
    for (const channel of r.channels()) {
      const mine = this.#guard(channel, undefined, () => {
        const heads = this.#heads(channel);
        const space = r.channel(channel)?.space === true;
        const own = awaited.filter((s) => bytesEqual(s.h.channel, channel));
        const records = space ? [] : r.records(channel);
        const open = records.filter((record) => record.open.length > 0).map(recordKey);
        const keys = [...open, ...own.map((s) => keyOf(s.h)), ...held];
        const known = new Set(records.map(recordKey));
        const steps = records.flatMap((record) => {
          const key = recordKey(record);
          const whole = this.#given.get(key);
          if (from === undefined || whole === undefined) return [];
          const lacks = record.positions.filter((p) => p >= from && !r.erased(p));
          if (record.open.length > 0) return whole ? lacks : [];
          if (lacks.every((p) => r.copies(p))) return [];
          this.#given.set(key, false);
          this.#ended.set(key, whole ? lacks : []);
          return [];
        });
        return {
          positions: [
            ...steps,
            ...startSet(heads, space, this.#written),
            ...own.filter((s) => space || ofNoThread(s.h)).map((s) => s.position),
          ].filter(this.#lacks),
          threads: keys.filter((key) => known.has(key) && !this.#given.has(key)),
        };
      });
      positions.push(...(mine?.positions ?? []));
      for (const key of mine?.threads ?? []) threads.add(key);
    }
    this.#phase = 1;
    this.#give([...threads], undefined, { start: true });
    if (from === undefined) {
      this.#asks.ask(positions, true);
      return;
    }
    const fresh = this.#toFetch().filter((p) => p >= from); // one of a thread asked whole waits for it
    this.#asks.ask([...positions, ...fresh], true, undefined, undefined, true);
  }

  // Of a start from the copy, whether it did not give the message at a position.
  #lacks = (position: number): boolean =>
    this.#from === undefined || !this.#reading.passed(position);

  /** Each channel's newest position, of a thread that is over too, whose headers may not be held. */
  #newestHeads(): Map<string, number> {
    return new Map(
      this.#reading.channels().flatMap((c) => {
        const last = this.#reading.lastPosition(c);
        return last === undefined ? [] : [[toHex(c), last] as const];
      }),
    );
  }

  /** Whether the newest item of `row` that was asked reads (a bot's profile, usage or state of the channel, or the channel's name). */
  #reads(channel: Bytes, sender: Bytes, row: RowName): boolean {
    if (row !== "channel") return this.#itemReads(channel, sender, row);
    return !!this.#states.get(idKey(channel))?.of(sender);
  }

  /** The threads the newest state of an active bot names working in `channel`: only one of that bot counts (4.8). */
  #working(channel: Bytes): string[] {
    const states = this.#states.get(idKey(channel));
    if (!states) return [];
    const { active } = foldLog(this.#platform, this.#reading.devices);
    const ofBot = (bot: Bytes) =>
      (states.of(bot)?.working ?? []).map((w) =>
        refKey({ device: fromHex(w.sender), name: fromHex(w.name) }),
      );
    return this.#reading
      .records(channel)
      .filter(({ bot, thread }) => bot && active.has(idKey(bot)) && ofBot(bot).includes(thread))
      .map(recordKey);
  }

  /** What tells the threads of `channel` that are open to the owner: something is open in it, a bot names it working, or it is not `Done`. */
  #openIn(channel: Bytes): (record: ThreadRecord) => boolean {
    const working = new Set(this.#working(channel));
    return (record) =>
      record.open.length > 0 ||
      (stated(record) && !this.#isDone(record)) ||
      working.has(recordKey(record));
  }

  /**
   * Whether the newest state of `record`'s thread read `done` (thread state design 2 and 5 point 5), which it had when it left the copy. With
   * none, or one not read, it is open.
   */
  #isDone(record: ThreadRecord): boolean {
    return record.left || this.#done.has(record.state);
  }

  /** The record `key` of `channel`, from `records`, which works out what is open in it and the state a deletion leaves. */
  #settledRecord(key: string, channel: Bytes): ThreadRecord | undefined {
    return this.#reading.records(channel).find((record) => recordKey(record) === key);
  }

  /** The threads of `channel` that have a state, which is not known to be `done`, and are not given, but for those with a record alone. */
  #openLacking(channel: Bytes): Lacking[] {
    return this.#guard(channel, [], () =>
      this.#lacking(channel).filter(
        ({ record }) => stated(record) && !this.#isDone(record) && !this.#alone(record),
      ),
    );
  }

  // What the start set is read from (messages design 8).
  #written = (s: Parameters<Reading["written"]>[0]): boolean => this.#reading.written(s);

  /** Thread state design 5 points 1 and 2: the newest state of every thread that is not given, then the threads not `done`. */
  #askStates(): void {
    this.#stateStep = 1;
    this.#retried = false;
    const lacking = () =>
      this.#reading.channels().flatMap((c) => this.#openLacking(c).map(({ record }) => record));
    // A thread asked whole for the copy brings its state.
    const quiet = lacking()
      .map(recordKey)
      .filter((key) => this.#asks.quiet(key));
    const ask = () => {
      // One no `get` takes by itself comes with its thread, asked next.
      const positions = lacking()
        .map((record) => record.state)
        .filter((p) => p > 0 && this.#lacks(p) && this.#reading.listed([p]));
      positions.sort((a, b) => b - a);
      this.#asks.askLots(lotsOf(positions), (answered) => this.#askOpen(answered));
    };
    this.#ask(quiet, ask, { quiet: true });
  }

  /**
   * Thread state design 5 point 2: every thread open to the owner, whole, the newest first and behind what anything else asks, so that the
   * screens fill as they are answered; then `states`, unless the relay refused one of the gets, `statesAnswered` for those before.
   */
  #askOpen(statesAnswered: boolean): void {
    this.#stateStep = 2;
    const threads = this.#reading
      .channels()
      .flatMap((c) => this.#openLacking(c))
      .sort(newestFirst);
    const end = (answered: boolean) => {
      const told = statesAnswered && answered;
      this.#stateStep = told ? 3 : 4;
      this.#started = true;
      if (told) this.#note({ do: "states" });
      else if (this.#retried) return this.#askStates();
      this.#roundEnded();
    };
    const keys = threads.map(({ record }) => recordKey(record));
    this.#give(keys, end, { background: true });
  }
}
