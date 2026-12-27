/**
 * Where each thread ends, as the relay chat sees it (relay reply-last design 3.2): the reading brings every
 * message of every sender in one order, so a reply is last when no row the app draws at the bottom of the
 * thread was placed after its newest one. The bot's own rows count when they are queued, since they land
 * in queue order below whatever is read meanwhile; another sender's count when they are read.
 */

import { bytesEqual, isRecord, jsonObject } from "../../protocol/bytes.ts";
import { KIND_PROMPT, KIND_TEXT } from "../../protocol/kinds.ts";
import { type Message, openMessage } from "../../protocol/messages.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import type { Out, Reading } from "../../protocol/reading.ts";
import type { ThreadRef } from "../seam.ts";
import { fromHex, idOf, toHex } from "./hex.ts";
import type { Outbox } from "./outbox.ts";

export interface OrderOptions {
  self: Bytes;
  /** The body of a message of another sender, opened in its epoch's key: `undefined` when the key is not held. */
  open(message: Message): string | undefined;
  /** Whether the outbox dropped the message `name` without it being read back. */
  dropped(name: Bytes): boolean;
}

/** The newest counted row of a thread: who wrote it (a reply, or none), and whether it was read back. */
interface Tail {
  owner: object | undefined;
  name: string | undefined;
  read: boolean;
  /** The queue number of the newest row a reply queued in the thread (0: none did), for `overtaken`. */
  newest: number;
}

/**
 * The `say` words of a text the app draws as a row of its own; a text with none is drawn too.
 * `footer` is the word an older bot wrote for the turn-end message: another sender's may carry it.
 */
const DRAWN = new Set(["say", "tell", "notice", "file", "run", "footer", "turn-end"]);

const at = (ref: ThreadRef) => `${ref.channel}/${ref.thread}`;

export class Order {
  #o: OrderOptions;
  #tails = new Map<string, Tail>();
  /** The queue number of each reply's newest row, by the reply's token: a reply the core lets go of is collected. */
  #stamps = new WeakMap<object, number>();
  #clock = 0;
  /** The names of the bot's counted rows queued and not read back, by the thread each is in. */
  #pending = new Map<string, string>();

  constructor(options: OrderOptions) {
    this.#o = options;
  }

  /** A row of the bot's own is queued (before the queue's first wait): `owner` is a token of its reply (never the reply, which the tracker would keep alive), none for a row of the thread's own. */
  queued(ref: ThreadRef, name: Bytes, owner?: object): void {
    const key = at(ref);
    const tail = this.#tails.get(key) ?? { owner, name: undefined, read: false, newest: 0 };
    tail.owner = owner;
    tail.name = toHex(name);
    tail.read = false;
    if (owner) {
      this.#stamps.set(owner, ++this.#clock);
      tail.newest = this.#clock;
    }
    this.#tails.set(key, tail);
    this.#pending.set(tail.name, key);
  }

  /** The outbox did not take the row `name`: it is no longer the thread's tail, and nobody is last until the next row. */
  refused(ref: ThreadRef, name: Bytes): void {
    const hex = toHex(name);
    this.#pending.delete(hex);
    const tail = this.#tails.get(at(ref));
    if (tail?.name === hex) this.#nobody(at(ref), tail);
  }

  /** Records the row, runs `queue` (which must queue before its first wait) and forgets the row when it was not queued. */
  async row(ref: ThreadRef, name: Bytes, owner: object | undefined, queue: () => Promise<boolean>) {
    this.queued(ref, name, owner);
    let done = false;
    try {
      done = await queue();
      return done;
    } finally {
      if (!done) this.refused(ref, name);
    }
  }

  /** Whether `owner`'s newest row is the newest of the thread. */
  last(ref: ThreadRef, owner: object): boolean {
    return this.#live(at(ref))?.owner === owner;
  }

  /** Whether another reply queued a row after `owner`'s newest one. */
  overtaken(ref: ThreadRef, owner: object): boolean {
    const tail = this.#live(at(ref));
    const mine = this.#stamps.get(owner);
    return mine !== undefined && tail !== undefined && mine < tail.newest;
  }

  /** How many threads hold a tail. */
  get size(): number {
    return this.#tails.size;
  }

  /** The thread's chat closed. */
  forget(ref: ThreadRef): void {
    this.#tails.delete(at(ref));
  }

  /** Told of each `Out`, before anything can hold it back. */
  take(out: Out): void {
    if (out.do === "incarnation" && out.changed) {
      for (const [key, tail] of this.#tails) if (tail.read) this.#nobody(key, tail);
    } else if (out.do === "rest") {
      for (const [name, key] of [...this.#pending]) {
        if (!this.#o.dropped(fromHex(name))) continue;
        this.#pending.delete(name);
        const tail = this.#tails.get(key);
        if (tail?.name === name) this.#nobody(key, tail);
      }
    } else if (out.do === "message") this.#read(out.message);
  }

  #read(message: Message): void {
    const h = message.header;
    const name = toHex(h.name);
    if (bytesEqual(h.sender, this.#o.self)) {
      // The bot's own message counts only through `queued`: a row it never queued here is no row of the app's (a closing answer) or an old process's.
      const key = this.#pending.get(name);
      if (key === undefined) return;
      this.#pending.delete(name);
      const tail = this.#tails.get(key);
      if (tail?.name !== name) return;
      tail.read = true;
      // A thread no reply wrote in has nothing to rank: its tail goes once its last row is read.
      if (!tail.owner && tail.newest === 0) this.#tails.delete(key);
      return;
    }
    if (this.#tails.size === 0 || (h.kind !== KIND_TEXT && h.kind !== KIND_PROMPT)) return;
    const content = this.#o.open(message);
    const body = content === undefined ? undefined : jsonObject(content);
    if (!body) return;
    // A prompt with no thread opens one named by its own id.
    const thread = h.thread
      ? idOf(h.thread)
      : h.kind === KIND_PROMPT
        ? toHex(h.sender) + name
        : undefined;
    // The mark of a work's end (a turn-end with `done`) draws no row.
    const counted =
      h.kind === KIND_PROMPT
        ? body.open !== true
        : body.say === undefined ||
          (DRAWN.has(body.say as string) && !(body.say === "turn-end" && isRecord(body.done)));
    const key = `${toHex(h.channel)}/${thread}`;
    const tail = counted && thread !== undefined ? this.#tails.get(key) : undefined;
    // A pending tail stays: it lands below this row.
    if (tail?.read) this.#nobody(key, tail);
  }

  /** The thread's tail, made nobody's when its pending row was dropped by the outbox: that row never lands, and a drop during the drain has no rest after it to say so. */
  #live(key: string): Tail | undefined {
    const tail = this.#tails.get(key);
    if (tail && !tail.read && tail.name && this.#o.dropped(fromHex(tail.name))) {
      this.#pending.delete(tail.name);
      this.#nobody(key, tail);
    }
    return this.#tails.get(key);
  }

  /** Nobody is last in the thread; a thread no reply wrote in keeps no tail. */
  #nobody(key: string, tail: Tail): void {
    tail.owner = undefined;
    tail.name = undefined;
    tail.read = true;
    if (tail.newest === 0) this.#tails.delete(key);
  }
}

/** `message` opened under the key its header names; `undefined` while the reading holds none. */
export function openByHeader(platform: Platform, reading: Pick<Reading, "key">, message: Message) {
  const key = reading.key(message.header.channel, message.header.epoch);
  return key && openMessage(platform, key, message);
}

/** The tracker of a bot whose reading, outbox and platform are these. */
export function relayOrder(
  platform: Platform,
  self: Bytes,
  reading: Pick<Reading, "key">,
  outbox: Pick<Outbox, "dropped">,
): Order {
  return new Order({
    self,
    open: (message) => {
      const opened = openByHeader(platform, reading, message);
      return opened?.ok ? opened.value.content : undefined;
    },
    dropped: (name) => outbox.dropped(name),
  });
}
