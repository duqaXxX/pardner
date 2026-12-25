/**
 * The bot's usage and each channel's state (paged-history design 4.8): the usage, kind 18,
 * written into its person's space, and for each channel it is bound in (or whose folder it removed)
 * a kind 8, written into the channel. Both are written only when what they would say differs from
 * the newest item of the kind there and from the newest of its own run, one at a time per channel.
 * The usage also keeps the profile's minute (`profile.ts`): none while the run wrote one there in
 * the last minute, and a write the minute holds back is made when it ends, with the state of that
 * moment. A channel's state is what the owner sees of a working thread and has no interval. For
 * both, a store that rejects is asked again once at the next tick, then once a minute.
 * Nothing is stored: what to write follows from the sequence and the core, so a restart, or a store
 * gone back, writes one again at worst.
 */

import {
  type ChannelState,
  defaultsOf,
  encodeState,
  encodeUsage,
  readState,
  readUsage,
  type StateDefaults,
  type Usage,
  wireDefaults,
} from "../../protocol/bot-state.ts";
import { bytesEqual } from "../../protocol/bytes.ts";
import { idKey } from "../../protocol/device-log.ts";
import { KIND_STATE, KIND_USAGE } from "../../protocol/kinds.ts";
import { openMessage } from "../../protocol/messages.ts";
import type { Run } from "../../protocol/outbox.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import type { Out, Reading } from "../../protocol/reading.ts";
import { errorName } from "../../values.ts";
import type { BotChannelState, BotStateSink, BotStateSource, BotUsage } from "../seam.ts";
import { type Clock, realClock } from "./connection.ts";
import { fromHex, toHex } from "./hex.ts";
import type { Outbox } from "./outbox.ts";
import type { Store } from "./store.ts";

/** The most often a run writes its usage into one epoch, as the profile's (session settings design 3.9), and asks a store that keeps rejecting. */
export const STATE_INTERVAL_MS = 60_000;

export interface BotStateOptions {
  platform: Platform;
  self: Bytes;
  run: Run;
  reading: Reading;
  outbox: Outbox;
  store: Store;
  /** The time the one-minute interval of the usage, and of a store that rejects, is counted on. */
  clock?: Clock;
  log: (line: string) => void;
}

/** An item of the bot's own read in the sequence: what it says is compared, never its date. */
interface Own {
  position: number;
  said: string;
}

/** What the rule needs of one epoch's own items: the newest, and the newest of this run. */
interface OwnNewest {
  any?: Own;
  ofRun?: Own;
}

/** What one kind needs of the rule: which messages are its own, what makes two of them the same, and where a writer's refusals are kept. */
interface Rule {
  kind: number;
  /** Whether a run writes at most one of the kind a minute into one epoch. */
  interval: boolean;
  /** The item's content as it is compared, `undefined` when it does not read. */
  said: (content: string) => string | undefined;
  /** Whether a message of this kind in `channel` is one the writer counts as its own. */
  here: (channel: Bytes) => boolean;
  /** Whether the outbox dropped an item of this kind of the run in `channel`: no other is written. */
  dropped: (outbox: Outbox, channel: string) => boolean;
  /** What the log says when the store rejects the write. */
  words: string;
}

/**
 * One kind's writer: the profile's rule over channels. `write` is called with the content the
 * caller would write now and the way to ask again when a held write's minute ends; it queues in the
 * step it is called, so a caller that hands it a state read in the same step places nothing older
 * after a newer item of the channel.
 */
class KindWriter {
  readonly #o: BotStateOptions;
  readonly #rule: Rule;
  #own = new Map<string, Map<string, OwnNewest>>(); // by channel and epoch
  #wrote = new Map<string, number>(); // by channel and epoch: when this run last wrote there, on the clock
  #held = new Map<string, AbortController>(); // by channel: the wait for the end of the interval
  #queuing = new Set<string>();
  #unqueued = new Set<string>(); // the channels where the outbox refused a draft: none more in the run
  // By channel: the store's last rejection, when, and whether the retry at the next tick it earns was made.
  #rejected = new Map<string, { at: number; retried: boolean }>();
  #stopped = false;

  constructor(options: BotStateOptions, rule: Rule) {
    this.#o = options;
    this.#rule = rule;
  }

  stop(): void {
    this.#stopped = true;
    for (const wait of this.#held.values()) wait.abort();
    this.#held.clear();
  }

  /** Told of each `Out` of the connection, after the outbox. */
  take(out: Out): void {
    if (out.do === "incarnation" && out.changed) {
      // The reading starts again from the start: two sequences have no one order.
      this.#own.clear();
      return;
    }
    if (out.do !== "message" || out.message.header.kind !== this.#rule.kind) return;
    const { message, place, position } = out;
    const h = message.header;
    if (!bytesEqual(h.sender, this.#o.self) || h.blobs.length > 0 || !this.#rule.here(h.channel))
      return;
    // The key `place` gives is its current epoch's: an item of another epoch is not opened.
    if (!place.key || !bytesEqual(place.epoch, h.epoch)) return;
    const body = openMessage(this.#o.platform, place.key, message);
    if (!body.ok) return;
    const said = this.#rule.said(body.value.content);
    if (said === undefined) return;
    const key = toHex(h.channel);
    const epochs = this.#own.get(key) ?? new Map<string, OwnNewest>();
    this.#own.set(key, epochs);
    const epochKey = idKey(h.epoch);
    const kept = epochs.get(epochKey) ?? {};
    epochs.set(epochKey, kept);
    const own = { position, said };
    if (!kept.any || position > kept.any.position) kept.any = own;
    if (idKey(h.run) === idKey(this.#o.run.id) && (!kept.ofRun || position > kept.ofRun.position))
      kept.ofRun = own;
  }

  /** How many own items are kept: at most two for each channel and epoch, whatever was read. */
  kept(): number {
    let n = 0;
    for (const epochs of this.#own.values())
      for (const { any, ofRun } of epochs.values())
        n += (any ? 1 : 0) + (ofRun && ofRun !== any ? 1 : 0);
    return n;
  }

  /**
   * Writes `content` into `channel` when the rule allows; when the interval holds it back, `again`
   * is called when the interval ends. Never rejects.
   */
  async write(channel: Bytes, content: string, again: () => void): Promise<void> {
    const { reading, outbox, platform, store } = this.#o;
    const clock = this.#o.clock ?? realClock;
    const key = toHex(channel);
    const epoch = reading.channel(channel)?.epochs.at(-1);
    if (this.#stopped || !reading.channel(channel)?.key || !epoch || this.#queuing.has(key)) return;
    if (this.#rule.dropped(outbox, key) || this.#unqueued.has(key)) return;
    if ((store.saved.outboxes.get(key) ?? []).some((i) => i.kind === this.#rule.kind)) return;
    const want = this.#rule.said(content);
    if (want === undefined) return;
    const mine = this.#own.get(key)?.get(idKey(epoch.id));
    if (mine?.any?.said === want) return;
    // What the run's own newest item in this epoch says, never another copy's, so that two copies cannot answer each other.
    if (mine?.ofRun?.said === want) return;
    const slot = `${key}/${idKey(epoch.id)}`;
    const wrote = this.#wrote.get(slot);
    if (this.#rule.interval && wrote !== undefined && clock.now() - wrote < STATE_INTERVAL_MS) {
      this.#hold(key, wrote + STATE_INTERVAL_MS - clock.now(), again);
      return;
    }
    // A store that keeps rejecting is asked again once at the next tick, then once a minute (the profile's rule).
    const rejected = this.#rejected.get(key);
    if (rejected?.retried && clock.now() - rejected.at < STATE_INTERVAL_MS) {
      this.#hold(key, rejected.at + STATE_INTERVAL_MS - clock.now(), again);
      return;
    }
    this.#queuing.add(key);
    try {
      const draft = { kind: this.#rule.kind, name: platform.random(16), content };
      if (await outbox.queue(channel, draft)) this.#wrote.set(slot, clock.now());
      else this.#unqueued.add(key);
      this.#rejected.delete(key);
    } catch (error) {
      // A rejection means the store applied nothing: the minute's count stays as it was, so the next
      // tick queues the item again, once; after that the rejection's own minute holds it, and the
      // line is said for each attempt of the minutes, not for the retry.
      this.#rejected.set(key, { at: clock.now(), retried: rejected !== undefined });
      if (rejected === undefined || rejected.retried)
        this.#o.log(`relay: the store did not write ${this.#rule.words}: ${errorName(error)}`);
    } finally {
      this.#queuing.delete(key);
    }
  }

  #hold(key: string, ms: number, again: () => void): void {
    if (this.#stopped || this.#held.has(key)) return;
    const held = new AbortController();
    this.#held.set(key, held);
    void (this.#o.clock ?? realClock).wait(ms, held.signal).then((passed) => {
      this.#held.delete(key);
      if (passed) again();
    });
  }
}

/**
 * The two writers beside the profile's, and what asks them to decide: the connection's rest, the
 * core's word that something changed, and the minute's end.
 */
export class BotStateWriters implements BotStateSink {
  readonly #o: BotStateOptions;
  readonly #usage: KindWriter;
  readonly #state: KindWriter;
  #source: BotStateSource | undefined;
  #check = true; // the next decision of each channel checks its folder: a start, a relay restart
  #checking = new Set<string>(); // the channels whose next decision checks the folder: a bind's request stands until a decision takes it
  #refused = new Set<string>(); // the items (kind and channel) said to be refused by the codec, each once
  #stopped = false;

  constructor(options: BotStateOptions) {
    this.#o = options;
    const space = () => options.reading.space();
    this.#usage = new KindWriter(options, {
      kind: KIND_USAGE,
      interval: true,
      // Only the space's own: a spare is of the same class and is accepted as a message.
      here: (channel) => {
        const home = space();
        return home !== undefined && bytesEqual(channel, home);
      },
      // The date alone is no difference: what is compared is what the limits say.
      said: (content) => {
        const read = readUsage(content);
        return read.ok
          ? JSON.stringify([read.value.session, read.value.week, read.value.cost])
          : undefined;
      },
      dropped: (outbox) => outbox.usageDropped,
      words: "the bot's usage",
    });
    this.#state = new KindWriter(options, {
      kind: KIND_STATE,
      interval: false,
      here: () => true, // a class check keeps a kind 8 out of the space and the spares
      said: (content) => {
        const read = readState(content);
        return read.ok ? encodeState(read.value) : undefined;
      },
      dropped: (outbox, channel) => outbox.stateDropped.has(channel),
      words: "a channel's state",
    });
  }

  /** The core's source, given before the chat starts; a rest already read decides at once. */
  source(source: BotStateSource): void {
    this.#source = source;
    if (this.#o.reading.sendable) this.#decideAll();
  }

  /** The usage the source gives may have changed. */
  usageChanged(): void {
    this.#decideUsage();
  }

  /** `channel`'s state may have changed; `check` when its folder is to be checked again. */
  channelChanged(channel: string, check: boolean): void {
    this.#decideChannel(channel, check);
  }

  /** Nothing more is written: the waits for the interval's end are dropped, and none is held again. */
  stop(): void {
    this.#stopped = true;
    this.#usage.stop();
    this.#state.stop();
  }

  /** How many own items the writers keep, for the test of their bound. */
  kept(): number {
    return this.#usage.kept() + this.#state.kept();
  }

  /** Told of each `Out` of the connection, after the outbox. */
  take(out: Out): void {
    this.#usage.take(out);
    this.#state.take(out);
    if (out.do === "incarnation" && out.changed) this.#check = true;
    else if (out.do === "rest") this.#decideAll();
  }

  #decideAll(): void {
    if (this.#stopped || !this.#source || !this.#o.reading.sendable) return;
    const check = this.#check;
    this.#check = false;
    this.#decideUsage();
    for (const channel of this.#source.channels()) this.#decideChannel(channel, check);
  }

  #decideUsage(): void {
    const { reading } = this.#o;
    const space = reading.space();
    if (this.#stopped || !this.#source || !reading.sendable || !space) return;
    const usage = this.#source.usage();
    if (!usage) return;
    const content = usageContent(usage);
    if (content === undefined) {
      this.#refuse("usage", "the bot's usage is not written: its date does not read");
      return;
    }
    void this.#usage.write(space, content, () => this.#decideUsage());
  }

  #decideChannel(channel: string, check: boolean): void {
    const { reading } = this.#o;
    const id = fromHex(channel);
    const space = reading.space();
    if (check) this.#checking.add(channel);
    if (this.#stopped || !this.#source || !reading.sendable || !reading.channel(id)) return;
    if (space && bytesEqual(id, space)) return;
    // The request to check is kept until this decision: one told while the reading was not at rest is made at the next.
    const asked = this.#checking.delete(channel);
    // The source hands the state over in the step it read the stored folder in, and `write` queues in that step.
    void this.#source
      .channel(channel, asked, (state) => {
        const content = stateContent(state);
        if (content === undefined) {
          this.#refuse(
            `state ${channel}`,
            `a channel's state is not written: its folder does not read (${channel.slice(0, 8)})`,
          );
          return;
        }
        void this.#state.write(id, content, () => this.#decideChannel(channel, false));
      })
      .catch(() => {});
  }

  /** Says once for `item` that the codec refuses what the core gave. */
  #refuse(item: string, what: string): void {
    if (this.#refused.has(item)) return;
    this.#refused.add(item);
    this.#o.log(`relay: ${what}`);
  }
}

/**
 * Whether the codec writes `part` over `base`: the codec is the one judge of what it reads, so a
 * writer never repeats its bounds.
 */
function fits<T>(encode: (value: T) => string, base: T, part: Partial<T>): boolean {
  try {
    encode({ ...base, ...part });
    return true;
  } catch {
    return false;
  }
}

/** The usage's content with each field cut to what the codec reads: a limit or a cost that does not read is left out; `undefined` when the date does not. */
export function usageContent(usage: BotUsage): string | undefined {
  const base: Usage = { at: usage.at, session: null, week: null };
  if (!fits(encodeUsage, base, {})) return undefined;
  return encodeUsage({
    ...base,
    session: fits(encodeUsage, base, { session: usage.session }) ? usage.session : null,
    week: fits(encodeUsage, base, { week: usage.week }) ? usage.week : null,
    ...(usage.cost !== undefined && fits(encodeUsage, base, { cost: usage.cost })
      ? { cost: usage.cost }
      : {}),
  });
}

/** The defaults with each value cut to what `defaultsOf` reads: a model or an effort that does not read is `default`, an advisor that does not is left out (off). */
export function readableDefaults(defaults: StateDefaults): StateDefaults {
  const { model, effort, mode, plan, advisor } = defaults;
  const base: StateDefaults = {
    model: "default",
    effort: "default",
    mode,
    ...(plan && { plan }),
  };
  const reads = (part: Partial<StateDefaults>) => defaultsOf({ ...base, ...part }) !== undefined;
  return {
    ...base,
    ...(reads({ model }) && { model }),
    ...(reads({ effort }) && { effort }),
    ...(advisor !== undefined && reads({ advisor }) && { advisor }),
  };
}

/** The channel's content with each field cut to what the codec reads: a root that does not read is left out, the defaults are `readableDefaults`; `undefined` when the folder does not. */
function stateContent(state: BotChannelState): string | undefined {
  const defaults = readableDefaults(wireDefaults(state.defaults));
  const base: ChannelState = { folder: "/", state: state.state, defaults, working: [] };
  if (!fits(encodeState, base, { folder: state.folder })) return undefined;
  return encodeState({
    folder: state.folder,
    state: state.state,
    defaults,
    working: state.working.map(rootOf),
    ...(state.unbound && { unbound: true }),
    ...(state.github && { github: true }),
  });
}

/** A thread's id (the root's sender and name in hex) as the codec names it. */
const rootOf = (thread: string) => ({ sender: thread.slice(0, 64), name: thread.slice(64) });
