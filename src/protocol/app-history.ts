/**
 * The app's paged history (design 4.3 points 3 to 5, 5.2 to 5.5): what the screens are told, the floors and pages, the threads' states
 * and the start set. The messages held are `AppLink`'s, as are the public calls with their contracts.
 */
import type { Asks } from "./app-asks.ts";
import type { AppEffect, PageAnswer, PartHost } from "./app-link-types.ts";
import type { Outbox } from "./app-outbox.ts";
import { bytesEqual, toHex } from "./bytes.ts";
import type { Deleted } from "./deleted.ts";
import { foldLog, idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { type FieldSlot, fieldSlot } from "./fields.ts";
import { GET_MAX } from "./frames.ts";
import { Gate, type GateLink, type Held } from "./gate.ts";
import { readItem, rowOf, rowRule } from "./items.ts";
import { Latest } from "./latest.ts";
import { type MessageHeader, type Reference, senderKind } from "./messages.ts";
import {
  fallbacks,
  inPages,
  membersOf,
  newest,
  newestFields,
  openThreads,
  pageOf,
  rootKey,
  startSet,
  type Thread,
  threadsOf,
} from "./paging.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Reading, Stub } from "./reading.ts";
import type { Content, RowName } from "./table.ts";

/** What `History` receives of the link. */
interface HistoryLink extends Pick<PartHost, "guard" | "heads" | "note" | "readable"> {
  platform: Platform;
  self: Bytes;
  reading: Pick<Reading, "channel" | "channels" | "cursor" | "devices" | "passed" | "state"> & {
    deleted: Pick<Deleted, "hides">;
  };
  outbox: Pick<Outbox, "boxes">;
  asks: Pick<Asks, "ask" | "askAll" | "askLots" | "asked" | "starting">;
  /** The message held at `position`, and letting go of it. */
  held(position: number): Held | undefined;
  forget(position: number): void;
  /** Whether the profile, or the usage, held of the bot `sender` reads. */
  reads(sender: Bytes, row: RowName): boolean;
  /** Every channel is read again, until its analysis throws once more. */
  readAgain(): void;
  /** What a rest settles. */
  atRest(): void;
}

/** What the screens are told of the history, and what is asked of the relay for them. */
export class History {
  #platform: Platform;
  #self: Bytes;
  #reading: HistoryLink["reading"];
  #outbox: HistoryLink["outbox"];
  #asks: HistoryLink["asks"];
  #note: HistoryLink["note"];
  #guard: HistoryLink["guard"];
  #heads: HistoryLink["heads"];
  #readable: HistoryLink["readable"];
  #held: HistoryLink["held"];
  #forget: HistoryLink["forget"];
  #botReads: HistoryLink["reads"];
  #readAgain: HistoryLink["readAgain"];
  #atRest: HistoryLink["atRest"];
  #gate = new Gate(this.#gateLink()); // what of the messages held the screens are told, and when (whole-threads design)
  #passed: ReadonlyMap<string, number> = new Map(); // each channel's newest header where the pass ended
  #started = false; // the start's asks are all answered under this incarnation
  #floors = new Map<string, number>(); // `channel` and `channel thread` -> the floor: every message of it at or above is held, field messages and states apart (5.2, 5.3)
  #start = 0; // the head at the first rest: the floor of a channel no page moved
  #paging = new Set<string>(); // `channel` and `channel thread` with a page in flight
  #pages = 0; // the pages asked: their numbers
  #states = new Map<string, Latest<Content<"channel">>>(); // channel -> the newest state each bot wrote in it that reads (4.8)
  #slots = new WeakMap<Stub, FieldSlot | null>(); // the slot of a field message, read from its header once (thread fields design 6)
  // Thread state (design 5): after `loaded` the states are asked, then the threads not `done`, whole.
  #stateStep = 0; // 0 not asked yet under this incarnation, 1 the states asked, 2 the open threads asked, 3 both answered
  #done = new Set<number>(); // the positions of the `state` fields that read `done`
  #mayWrite = new WeakMap<Stub, boolean>(); // whether a message's writer may send its row, once the log says who wrote it
  #loaded = false; // the start set under this incarnation is answered, and the rest duties run at each rest from here (4.3 point 5)
  #phase = 0; // the start set's steps: 0 not chosen yet, 1 asked, 2 the states before an unreadable newest asked, 3 the threads a state names working asked; `#loaded` follows

  constructor(o: HistoryLink) {
    this.#platform = o.platform;
    this.#self = o.self;
    this.#reading = o.reading;
    this.#outbox = o.outbox;
    this.#asks = o.asks;
    this.#note = o.note;
    this.#guard = o.guard;
    this.#heads = o.heads;
    this.#readable = o.readable;
    this.#held = o.held;
    this.#forget = o.forget;
    this.#botReads = o.reads;
    this.#readAgain = o.readAgain;
    this.#atRest = o.atRest;
  }

  /** Whether the start set is answered (`AppLink.loaded`). */
  get loaded(): boolean {
    return this.#loaded;
  }

  /** The floor of `channel`, or of its thread `root`, as `AppLink.floor` says. */
  floor(channel: Bytes, root?: Reference, open?: boolean): number {
    // 0 is "nothing older" to the history code: a channel in the set has no stub to ask.
    if (!this.#readable(channel)) return 0;
    return this.#guard(channel, 0, () => this.#floorOf(channel, root, open));
  }

  /** `AppLink.page` but for the list: the number of the page asked, or why none is. */
  page(channel: Bytes, root?: Reference, open?: boolean): number | Extract<PageAnswer, string> {
    if (!this.#loaded) return "not-ready";
    if (!this.#paged(channel)) return "bad-input";
    const key = `${idKey(channel)}${root ? ` ${refKey(root)}` : open ? " open" : ""}`;
    // The guard ends before the ask: a later throw is not blamed on the channel.
    const plan = this.#guard(channel, "bad-input" as const, () => {
      const heads = open ? this.#loose(channel) : this.#heads(channel);
      if (root && !membersOf(heads, root).length) return "bad-input" as const;
      if (this.#paging.has(key)) return "busy" as const;
      const floor = this.#floorOf(channel, root, open);
      // What another batch asks is not held yet: the page takes it for its own and ends after that batch.
      const page = pageOf(
        heads,
        floor,
        (p) => this.#gate.answered(p),
        (s) => this.#isField(s),
        root,
      );
      return { floor, page, owing: this.#gate.owing(channel, page.positions) };
    });
    if (typeof plan === "string") return plan;
    const { floor, page, owing } = plan;
    const id = ++this.#pages;
    this.#paging.add(key);
    this.#asks.askAll(owing, (answered) => {
      this.#paging.delete(key);
      // A page the relay refused moves nothing and says nothing is left to ask of it.
      // With nothing older left, everything is held: a floor left higher would let a drop take what no page asks again.
      const moves = answered && !open; // the floor without `Done` is read from the headers
      if (moves && page.done) this.#floors.set(key, 0);
      else if (moves && page.lowest !== undefined)
        this.#floors.set(key, Math.min(floor, page.lowest));
      this.#note({
        do: "page",
        page: id,
        channel,
        ...(root && { root }),
        ...(open && { open: true as const }),
        done: answered && page.done,
      });
    });
    return id;
  }

  /**
   * What a drop of `channel` below `upTo` goes by (`AppLink.drop`): where it goes up to and the positions that stay. `undefined`
   * when nothing may be dropped. It changes nothing.
   */
  staying(
    channel: Bytes,
    upTo: number | undefined,
    keep: readonly Reference[],
  ): { to: number; stays: ReadonlySet<number> } | undefined {
    if (!this.#loaded) return undefined; // a relay restart's asking again has not given back what the screens hold
    if (!this.#paged(channel)) return undefined;
    // What stays is read from the stubs and nothing is changed before it is known: a throw leaves the held messages as they are.
    return this.#guard(channel, undefined, () => {
      const heads = this.#heads(channel);
      const to = upTo ?? (heads.at(-1)?.position ?? 0) + 1;
      const roots = new Set([...openThreads(heads, this.#written).keys(), ...keep.map(refKey)]);
      for (const { root } of this.#workingRoots(channel)) roots.add(rootKey(root));
      const seeds = heads.filter(
        (s) =>
          [{ device: s.h.sender, name: s.h.name }, s.h.thread, s.h.re].some(
            (x) => x && roots.has(refKey(x)),
          ) ||
          this.#asks.asked(s.position) ||
          (s.position >= to && this.#held(s.position)),
      );
      const loose = this.#loose(channel);
      const reached = this.#floorOf(channel, undefined, true);
      seeds.push(...loose.filter((s) => s.position >= reached));
      for (const thread of this.#statedThreads(channel))
        if (this.#openToOwner(thread)) seeds.push(...thread.members);
      const stays = new Set<number>();
      for (const s of seeds)
        if (!stays.has(s.position))
          for (const p of this.#gate.thread(channel, s.position)) stays.add(p);
      return { to, stays };
    });
  }

  /** A drop of `channel` up to `to` let go of its messages: `to` is its floor, unless the floor is higher, and its threads have none. */
  dropped(channel: Bytes, to: number): void {
    const k = idKey(channel);
    for (const key of this.#floors.keys()) if (key.startsWith(`${k} `)) this.#floors.delete(key);
    this.#floors.set(k, Math.max(to, this.floor(channel))); // never down: the messages between were not all held
  }

  /** A rest of an incarnation that is not loaded: the start set is chosen from the stubs and asked, once. */
  rested(): void {
    if (this.#phase === 0) this.#startSet();
  }

  /** The start set's next step once the asks of the one before are answered (4.3 points 4 and 5): the states before a newest that does not read, the threads a state names working, then `loaded`. */
  advance(): void {
    while (!this.#loaded && this.#phase > 0 && !this.#asks.starting) {
      const r = this.#reading;
      const step = this.#phase++;
      if (step === 1) {
        const positions = r.channels().flatMap((c) =>
          this.#guard(c, [], () => {
            const rows: RowName[] = r.channel(c)?.space ? ["profile", "usage"] : ["channel"];
            return fallbacks(this.#heads(c), rows, (sender, row) => this.#reads(c, sender, row));
          }),
        );
        this.#asks.ask(positions, true);
      } else if (step === 2) {
        const positions = new Set<number>();
        for (const c of r.channels())
          if (!r.channel(c)?.space)
            for (const p of this.#guard(c, [], () => {
              const local = new Set<number>();
              this.#whole(c, this.#workingThreads(c), local);
              return [...local];
            }))
              positions.add(p);
        this.#asks.ask(positions, true);
      } else {
        this.#loaded = true;
        this.#note({ do: "loaded", heads: this.#newestHeads(), passed: this.#passed });
        // A push may have put the reading back to `reading` while the start set was asked: its next rest settles what a rest does.
        if (this.#reading.state === "rest") this.#atRest();
        this.#askStates();
      }
    }
  }

  /** `Gate.pass` over the list of a call; `lacks` is empty until the start set is chosen, since nothing is asked for a thread before. */
  pass(effects: AppEffect[]): ReturnType<Gate["pass"]> {
    const passed = this.#gate.pass(effects, this.#stateStep === 1);
    return this.#phase > 0 ? passed : { ...passed, lacks: [] };
  }

  /** What `coming` says (whole-threads design 4): whether the start has ended, and the channels in which a message waits. */
  waiting(): { started: boolean; channels: Bytes[] } {
    return { started: this.#started, channels: this.#gate.waitingIn };
  }

  /** `Gate.arrived`: a live message of `channel`. */
  arrived(channel: Bytes, position: number): void {
    this.#gate.arrived(channel, position);
  }

  /** `Gate.remove`: the message at `position` is held no more. */
  remove(position: number): void {
    this.#gate.remove(position);
  }

  /** `Gate.none`: `position` is answered with no message. */
  none(position: number): void {
    this.#gate.none(position);
  }

  /** `Gate.refused`: a `get` of `positions` was refused. */
  refused(positions: readonly number[]): void {
    this.#gate.refused(positions);
  }

  /** `Gate.erase`: a deletion takes the messages `hit` answers for. */
  erase(hit: (h: MessageHeader) => boolean): void {
    this.#gate.erase(hit);
  }

  /**
   * A deletion the relay refused hides nothing in `channel` once `release` has ended its hold: what was answered with
   * no message, and what passed while it was hidden, is asked again (messages design 10). What a batch still open asks
   * is asked once that batch ends.
   */
  restore(channel: Bytes, release: () => void): void {
    const r = this.#reading;
    const hidden = this.#heads(channel).filter(
      ({ position, h }) =>
        r.passed(position) &&
        r.deleted.hides(channel, { sender: h.sender, name: h.name, re: h.re }, h.thread),
    );
    release();
    const positions = [
      ...this.#gate.reopen(this.#heads(channel).map((s) => s.position)),
      ...hidden.map((s) => s.position),
    ];
    const ask = () => {
      const unanswered = positions.filter((p) => !this.#gate.answered(p));
      if (unanswered.length) this.#asks.ask(unanswered, false);
    };
    ask();
    const open = positions.filter((p) => this.#asks.asked(p));
    // A `got` read under the hold leaves its position answered "no message" when that batch ends.
    if (open.length)
      this.#asks.askAll(open, () => {
        this.#gate.reopen(open);
        ask();
      });
  }

  /** `Gate.forgetChannel`: the analysis of `channel` threw. */
  forgetChannel(channel: Bytes): void {
    this.#gate.forgetChannel(channel);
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

  /** Another incarnation: what was asked and read belongs to the old one, and the start set is chosen again. */
  rewind(): void {
    this.#states.clear();
    this.#gate.rewind();
    this.#started = false;
    // What was asked belongs to the old incarnation: the start set chooses again from the new stubs.
    // The states too: a batch the rewind of the asks cuts next moves them no further.
    this.#stateStep = 0;
    this.#done.clear();
    this.#paging.clear();
    this.#loaded = false; // the start set is chosen again at the rest of the pass, and the rest duties wait for it (5.5)
    this.#phase = 0;
  }

  #gateLink(): GateLink {
    return {
      channels: () => this.#reading.channels(),
      heads: (channel) => this.#heads(channel),
      guard: (channel, neutral, work) => this.#guard(channel, neutral, work),
      readable: (channel) => this.#readable(channel),
      held: (position) => this.#held(position),
      forget: (position) => this.#forget(position),
      asked: (position) => this.#asks.asked(position),
      conversation: (channel) => !this.#reading.channel(channel)?.space,
      isField: (h) => fieldSlot(h) !== undefined,
      opens: (position, h) => this.#opens(position, h),
    };
  }

  /** Whether the message at `position` asks for its thread: any but a field, and a state of a thread it leaves open. */
  #opens(position: number, h: MessageHeader): boolean {
    const slot = fieldSlot(h);
    if (slot === undefined) return true;
    if (slot !== "state" || !h.thread || this.#done.has(position)) return false;
    const key = refKey(h.thread);
    const thread = this.#statedThreads(h.channel).find((t) => refKey(t.root) === key);
    return !!thread && this.#openToOwner(thread);
  }

  /** Whether `channel` is read by pages and has a floor: the space is held whole, and one in the set shows nothing. */
  #paged(channel: Bytes): boolean {
    const view = this.#reading.channel(channel);
    return !!view && !view.space && this.#readable(channel);
  }

  #floorOf(channel: Bytes, root?: Reference, open?: boolean): number {
    if (open) {
      const lacks = this.#loose(channel).findLast((s) => !this.#gate.answered(s.position));
      return lacks ? lacks.position + 1 : 0;
    }
    const k = idKey(channel);
    return (root && this.#floors.get(`${k} ${refKey(root)}`)) ?? this.#floors.get(k) ?? this.#start;
  }

  #isField(s: Stub): boolean {
    return this.#slotOf(s) !== undefined;
  }

  #slotOf(s: Stub): FieldSlot | undefined {
    let slot = this.#slots.get(s);
    if (slot === undefined) {
      slot = fieldSlot(s.h) ?? null;
      this.#slots.set(s, slot);
    }
    return slot ?? undefined;
  }

  /**
   * What the first rest under an incarnation asks (design 4.3 points 3 and 4, 5.5), chosen from the stubs: the space, each channel's newest name and each bot's
   * newest state, the open threads, the own stubs the outbox holds (read back), and what the screens hold already; each with the whole of its
   * thread (whole-threads design 4).
   */
  #startSet(): void {
    const r = this.#reading;
    this.#readAgain(); // found again below: a message deleted since, or a relay that answers differently, clears a channel
    this.#start = r.cursor;
    this.#passed = this.#newestHeads();
    this.#floors.clear();
    const owed = new Set(
      [
        ...this.#outbox.boxes.channels().flatMap((c) => this.#outbox.boxes.items(c)),
        ...this.#outbox.boxes.names,
      ].map((i) => idKey(i.name)),
    );
    const positions = new Set<number>();
    // Each channel's work is collected in locals and merged when its analysis ends: a throw leaves nothing of it.
    for (const channel of r.channels()) {
      const mine = this.#guard(channel, [], () => {
        const local = new Set<number>();
        const heads = this.#heads(channel);
        const space = r.channel(channel)?.space === true;
        for (const p of startSet(heads, space, this.#written)) local.add(p);
        if (!space) this.#whole(channel, openThreads(heads, this.#written), local);
        for (const s of heads)
          if (bytesEqual(s.h.sender, this.#self) && owed.has(idKey(s.h.name)))
            local.add(s.position);
        return [...local];
      });
      for (const p of mine) positions.add(p);
    }
    // Only a position the reading holds as a stub can be asked: a message the relay erased since is a tombstone now. After the loop above, so that
    // a channel it put in the set gives no stub and none of its held positions is asked.
    const stubs = new Set(r.channels().flatMap((c) => this.#heads(c).map((s) => s.position)));
    for (const p of this.#gate.told) if (stubs.has(p) && !this.#held(p)) positions.add(p);
    for (const channel of r.channels())
      if (!r.channel(channel)?.space)
        for (const p of this.#guard(channel, [], () => this.#gate.owing(channel, [...positions])))
          positions.add(p);
    // The screens hold what they held once the relay answered it: a channel's floor is where the run of held messages below its head begins (5.2), the head when the newest is not held.
    // A field stub or a state not asked is no message of a page and does not end the run (thread fields design 6 point 6).
    const floors = new Map<string, number>();
    for (const channel of r.channels()) {
      const floor = this.#guard(channel, this.#start, () => {
        let floor = this.#start;
        for (const s of this.#heads(channel).toReversed()) {
          if (positions.has(s.position)) floor = s.position;
          else if (inPages(s, (one) => this.#isField(one))) break;
        }
        return floor;
      });
      if (floor !== this.#start) floors.set(idKey(channel), floor);
    }
    this.#phase = 1;
    // A start batch the relay refused holds nothing: no floor moves (row 7's rule).
    this.#asks.ask(positions, true, (answered) => {
      if (answered) for (const [k, floor] of floors) this.#floors.set(k, floor);
    });
  }

  /** What the threads `threads` of `channel` lack joins `positions`. */
  #whole(
    channel: Bytes,
    threads: ReadonlyMap<string, readonly Stub[]>,
    positions: Set<number>,
  ): void {
    for (const members of threads.values())
      for (const p of this.#gate.owing(
        channel,
        members.map((s) => s.position),
      ))
        positions.add(p);
  }

  #newestHeads(): Map<string, number> {
    const r = this.#reading;
    return new Map(
      r.channels().flatMap((c) => {
        const last = this.#heads(c).at(-1);
        return last ? [[toHex(c), last.position] as const] : [];
      }),
    );
  }

  /** Whether a bot's newest item of `row` that was asked reads (profile, usage, or a channel's state). */
  #reads(channel: Bytes, sender: Bytes, row: RowName): boolean {
    if (row !== "channel") return this.#botReads(sender, row);
    return !!this.#states.get(idKey(channel))?.of(sender);
  }

  /** The roots of the threads the newest state of an active bot names working in `channel`, with their members: only a root whose `to` is that bot counts (4.8). */
  #workingThreads(channel: Bytes): Map<string, readonly Stub[]> {
    const found = new Map<string, readonly Stub[]>();
    for (const { root, members } of this.#workingRoots(channel)) found.set(rootKey(root), members);
    return found;
  }

  #workingRoots(channel: Bytes): Thread[] {
    const states = this.#states.get(idKey(channel));
    if (!states) return [];
    const heads = this.#heads(channel);
    const { active } = foldLog(this.#platform, this.#reading.devices);
    // A state names a thread by the hex of its root's sender and name; `threadsOf` keys by `refKey`.
    const threads = new Map(
      [...threadsOf(heads).values()].map((t) => [toHex(t.root.h.sender) + toHex(t.root.h.name), t]),
    );
    const found: Thread[] = [];
    for (const [first] of newest(heads, ["channel"]).values()) {
      const bot = (first as Stub).h.sender;
      if (!active.has(idKey(bot))) continue;
      for (const w of states.of(bot)?.working ?? []) {
        const thread = threads.get(w.sender + w.name);
        if (thread?.root.h.to && bytesEqual(thread.root.h.to, bot)) found.push(thread);
      }
    }
    return found;
  }

  /**
   * The threads of `channel` whose state is read (thread state design 5): each root with a `to` and no `thread`, with its messages. None
   * in a space, and none whose root a deletion covers once its message passed (point 6): a stub's header is the relay's word, and its
   * thread is asked like any other (stub headers design 2.2).
   */
  #statedThreads(channel: Bytes): StatedThread[] {
    const r = this.#reading;
    if (r.channel(channel)?.space) return [];
    return [...threadsOf(this.#heads(channel)).values()].flatMap(({ root: stub, members }) => {
      const { h, position } = stub;
      const root = { device: h.sender, name: h.name };
      const gone =
        r.passed(position) &&
        r.deleted.hides(channel, { sender: h.sender, name: h.name, re: h.re }, h.thread);
      return gone ? [] : [{ root, members }];
    });
  }

  /** The newest `state` field message of each sender of `thread`. */
  #stateFields({ root, members }: StatedThread): Stub[] {
    return newestFields(members, new Set([refKey(root)]), (s) => {
      const slot = this.#slotOf(s);
      return slot === "state" ? slot : undefined;
    });
  }

  /**
   * Whether `thread` is open to the owner (thread state design 2 and 5 point 5): the newest `state` field by position that an app
   * device wrote is not one that read `done`. With none, or one not read, it is open.
   */
  #openToOwner({ root, members }: StatedThread): boolean {
    const key = refKey(root);
    const state = members.findLast(
      (s) =>
        s.h.thread && refKey(s.h.thread) === key && this.#slotOf(s) === "state" && this.#written(s),
    );
    return !state || !this.#done.has(state.position);
  }

  /**
   * The loose messages of `channel` (channel view paging design, V1): of no thread (no root with a `to` among the messages linked to them), and
   * neither a thread's field nor what the start set asks by its row. No thread's state decides whether they are read.
   */
  #loose(channel: Bytes): Stub[] {
    const heads = this.#heads(channel);
    const threaded = new Set<number>();
    for (const { root } of threadsOf(heads).values())
      for (const p of this.#gate.thread(channel, root.position)) threaded.add(p);
    return heads.filter(
      (s) =>
        !threaded.has(s.position) &&
        inPages(s, (one) => this.#isField(one)) &&
        rowOf(s.h) !== "channel-name",
    );
  }

  // What the start set, what stays and a thread's state are read from (messages design 8).
  #written = (s: Stub): boolean => {
    let may = this.#mayWrite.get(s);
    if (may === undefined) {
      const r = this.#reading;
      const channel = r.channel(s.h.channel);
      const epoch = channel?.epochs.find((e) => bytesEqual(e.id, s.h.epoch));
      const kind = epoch && senderKind(this.#platform, epoch, [r.devices], s.h.sender);
      if (!kind) return false; // the log may name its sender later
      may = !rowRule(s.h, kind, channel?.space === true);
      this.#mayWrite.set(s, may);
    }
    return may;
  };

  /** Thread state design 5 points 1 and 2: the newest state of each sender of every thread, then the threads not `done`. */
  #askStates(): void {
    this.#stateStep = 1;
    const positions = this.#reading
      .channels()
      .flatMap((c) =>
        this.#guard(c, [], () => this.#statedThreads(c).flatMap((t) => this.#stateFields(t))),
      )
      .map((s) => s.position)
      .filter((p) => !this.#held(p));
    positions.sort((a, b) => b - a);
    const lots: number[][] = [];
    for (let i = 0; i < positions.length; i += GET_MAX) lots.push(positions.slice(i, i + GET_MAX));
    this.#asks.askLots(lots, (answered) => {
      // A batch a relay restart cut ends here too, and moves nothing.
      if (this.#stateStep === 1) this.#askOpen(answered);
    });
  }

  /**
   * Thread state design 5 point 2: every thread open to the owner, whole, the newest threads first and some at a time, so that the screens
   * fill as they are answered; then `states`, unless the relay refused one of the gets, `statesAnswered` for those before.
   */
  #askOpen(statesAnswered: boolean): void {
    this.#stateStep = 2;
    const threads = this.#reading
      .channels()
      .flatMap((c) =>
        this.#guard(c, [], () =>
          this.#statedThreads(c)
            .filter((t) => this.#openToOwner(t))
            .map((t) =>
              this.#gate
                .owing(
                  c,
                  t.members.map((s) => s.position),
                )
                .sort((a, b) => a - b),
            ),
        ),
      )
      .filter((t) => t.length)
      .sort((a, b) => (b.at(-1) as number) - (a.at(-1) as number));
    const lots: number[][] = [];
    for (const thread of threads) {
      const lot = lots.at(-1);
      if (lot && lot.length < GET_MAX) lot.push(...thread);
      else lots.push([...thread]);
    }
    this.#asks.askLots(lots, (answered) => {
      if (this.#stateStep !== 2) return;
      this.#stateStep = 3;
      this.#started = true;
      if (statesAnswered && answered) this.#note({ do: "states" });
    });
  }
}

/** A thread whose state the link reads: its root, and the messages that are its own (`threadsOf`). */
interface StatedThread {
  root: Reference;
  members: readonly Stub[];
}
