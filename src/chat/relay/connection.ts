/**
 * The bot's connection to the relay (design 3.5): the driver of `Link` (`src/protocol/link.ts`), which
 * holds the policy: the hello, the exporter binding (crypto.md 10), `prove active`, the reading of 3.4,
 * the back-off, the refusals, the give-back on a connection of its own, and the request `submit` sends.
 * This file holds what only Node can do: TLS 1.3 to the relay, which proves its key in its `hello` (the dial of
 * `src/relay-link/tls.ts`, which the app's link makes too), one timer, the store, the log. Socket events, the timer and `submit` go through one queue, taken one at a time,
 * so no frame is handled while a store write is in flight. Shares no code with the scripted device's link.
 */
import { setTimeout as delay } from "node:timers/promises";
import type { TLSSocket } from "node:tls";
import { keptOf, StoreWrites } from "../../protocol/app-store.ts";
import { deviceId } from "../../protocol/ids.ts";
import type { SubmitKind } from "../../protocol/kinds.ts";
import { type Effect, Link, type Persist, type Ring } from "../../protocol/link.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import type { Out, Reading } from "../../protocol/reading.ts";
import { dialRelay } from "../../relay-link/tls.ts";
import { type Pairing, RECEIVE, SIGN } from "./pairing.ts";
import type { Store } from "./store.ts";

/** Why the bot goes on only once updated (messages design 11, rules 5 and 6), as its log and setup say it. */
export const UPDATE_WORDS = {
  required:
    "update Pardner: the relay no longer takes this version; run pardner update on this machine",
  "to-go-on":
    "update Pardner to go on: the relay holds an entry this version cannot read; run pardner update on this machine",
} as const;
export type Update = keyof typeof UPDATE_WORDS;

// What each reason of `refused` means (the relay's `Reason` in `src/relay/proofs.ts`) and what the
// owner does about it; 6 is not here, since the reading turns it into a put-back. 1, 2, 5 and 7 reach
// the log through the reading's `refused`; 3 only through the type, since the bot's `Connection`
// builds its `Link` with no recovery, and through a give-back that the relay refuses with it. 7 comes
// only to a bot that said its version (`version`).
const REFUSED: Record<number, string> = {
  1: "this bot was removed from your devices; set it up again with pardner setup and add it in the app, under Settings, Bots, Add a bot",
  2: "the relay does not know this bot; add it in the app, under Settings, Bots, Add a bot",
  3: "the recovery key is not the relay's current one; recover on your device with the current recovery key",
  5: "the relay could not verify this bot's proof of its keys; if this goes on, set it up again with pardner setup and add it in the app, under Settings, Bots, Add a bot",
  7: UPDATE_WORDS.required,
};

/** The words for a refusal's reason; a reason with no text still names its number. */
const refusedWords = (reason: number): string => REFUSED[reason] ?? `reason ${reason}`;

/** Time, for a test to drive: `wait` is a back-off, `idle` a limit on silence. True when the time passed, false when `signal` ended it. */
export interface Clock {
  now(): number;
  wait(ms: number, signal: AbortSignal): Promise<boolean>;
  idle(ms: number, signal: AbortSignal): Promise<boolean>;
}

const sleep = (ms: number, signal: AbortSignal) => delay(ms, true, { signal }).catch(() => false);

export const realClock: Clock = { now: () => performance.now(), wait: sleep, idle: sleep };

export interface ConnectionOptions {
  /** Where the relay is, read at each dial. */
  address: () => { host: string; port: number };
  pairing: Pairing;
  /** Holds the bot's keys under the names of `pairing.ts`. */
  platform: Platform;
  store: Pick<Store, "saved" | "lists" | "change">;
  log: (line: string) => void;
  /** Told of each incarnation, message, rest, put-back and fault, after the store holds what it changed. */
  on: (out: Out) => void;
  /** Told of the reason of a `refused`, which `on` does not hear of. */
  refused?: (reason: number) => void;
  clock?: Clock;
  /** The version the bot says it runs before each proof (messages design 11); none is said when absent. */
  version?: string;
}

type Event = (now: number) => Effect[];

export class Connection {
  readonly reading: Reading;
  #o: ConnectionOptions;
  #clock: Clock;
  #link: Link;
  #writes: StoreWrites;
  #sockets = new Map<number, TLSSocket>();
  #events: Event[] = [];
  #wake: (() => void) | undefined; // the loop, asleep until an event comes
  #run: Promise<void> | undefined;
  #started = false; // `start` ran: events are taken from then on, a dial's first `closed` included
  #ended = false; // the loop ended: the link is final
  #stopped = false; // `stop` was called: a later `start` does nothing
  #conn = 0; // the last connection dialed
  #now = 0; // the time handed to the last call of the link
  #timer = new AbortController();
  #armed: string | undefined; // the deadline the timer waits for, and how
  #waitAt = -1; // the deadline of the back-off already logged
  #pending = new Map<number, (code: number | undefined) => void>();
  #gets = new Map<number, Bytes[]>(); // the chunks received of each get, by request

  constructor(options: ConnectionOptions) {
    this.#o = options;
    this.#clock = options.clock ?? realClock;
    const { pairing, platform, store } = options;
    this.#link = new Link({
      who: {
        platform,
        relay: pairing.relay,
        person: pairing.person,
        self: deviceId(platform, pairing.device),
        receiving: RECEIVE,
      },
      keys: pairing.device,
      sign: SIGN,
      kept: keptOf(pairing.relay, { ...store.lists, ...store.saved.kept }),
      stored: { incarnation: store.saved.incarnation, fault: store.saved.fault },
      ...(options.version === undefined ? {} : { version: options.version }),
    });
    this.reading = this.#link.reading;
    this.#writes = new StoreWrites({ store: () => this.#link.store(), reading: this.reading });
  }

  /** Starts dialing; a stored put-back or fault dials nothing, and tells the caller. */
  start(): void {
    if (this.#started || this.#stopped) return;
    this.#started = true;
    this.#events.push((now) => this.#link.start(now));
    this.#run = this.#loop();
  }

  /**
   * Sends one item and gives the relay's result code, or `undefined` when nothing was sent (the
   * reading is not at rest) or the connection ended before the answer: the item is then sent again.
   */
  submit(kind: SubmitKind, signed: Bytes, sig: Bytes): Promise<number | undefined> {
    return this.#ask((now) => this.#link.submit(kind, signed, sig, now));
  }

  /**
   * Has the relay send a push: its result code, `"busy"` when nothing was sent (the reading is not at rest), or
   * `undefined` when the connection ended before the answer. A push is sent once, so only `"busy"` is asked again.
   */
  ring(push: Ring): Promise<number | "busy" | undefined> {
    let busy = false;
    return this.#ask((now) => {
      const sent = this.#link.ring(push, now);
      busy = sent === "busy";
      return sent;
    }).then((code) => (busy ? "busy" : code));
  }

  /**
   * Puts the blob `id` (the sealed `bytes` of a file) and gives the relay's code (0 accepted, 8 too
   * large, 1 refused), or `undefined` when the connection ended for good. A drop before the answer
   * puts it again on the next connection, so the call may wait through several.
   */
  putBlob(id: Bytes, bytes: Bytes): Promise<number | undefined> {
    return this.#ask((now) => this.#link.putBlob(id, bytes, now));
  }

  /**
   * Fetches the blob `id` of `size` sealed bytes (the body's size plus `SEAL_OVERHEAD`) and gives its bytes, or
   * `undefined` for every end but a drop: the relay's refusal, a blob it lacks, a final link. A drop before the end
   * resumes the get on the next connection (`Link`), so the call may wait through several.
   */
  getBlob(id: Bytes, size: number): Promise<Bytes | undefined> {
    return new Promise((resolve, reject) => {
      this.#push((now) => {
        try {
          const sent = this.#link.getBlob(id, size, now);
          if (typeof sent === "string") {
            resolve(undefined); // `busy` (the link is final) or a blob id the link cannot cut
            return [];
          }
          const chunks: Bytes[] = [];
          this.#gets.set(sent.request, chunks);
          this.#pending.set(sent.request, (code) =>
            resolve(code === 0 ? Buffer.concat(chunks) : undefined),
          );
          return sent.effects;
        } catch (error) {
          reject(error);
          return [];
        }
      }, resolve);
    });
  }

  #ask(
    send: (now: number) => ReturnType<Link["submit"]> | "bad-input",
  ): Promise<number | undefined> {
    return new Promise((resolve, reject) => {
      this.#push((now) => {
        try {
          const sent = send(now);
          // A blob id the link cannot cut is no state of the connection: it reads as refused.
          if (typeof sent === "string") resolve(sent === "bad-input" ? 1 : undefined);
          else this.#pending.set(sent.request, resolve);
          return typeof sent === "string" ? [] : sent.effects;
        } catch (error) {
          reject(error);
          return [];
        }
      }, resolve);
    });
  }

  /** Ends the connection and the dialing; resolves when the loop has ended. */
  async stop(): Promise<void> {
    this.#stopped = true;
    this.#push((now) => this.#link.stop(now));
    await this.#run;
  }

  /** Queues an event; `refuse` is called instead when the loop has ended and nothing would take it. */
  #push(event: Event, refuse?: (code: undefined) => void): void {
    if (this.#ended || !this.#started) {
      refuse?.(undefined);
      return;
    }
    this.#events.push(event);
    this.#wake?.();
  }

  async #loop(): Promise<void> {
    // The link's final states: put-back and fault dial no more, stopped ends for good.
    const final = () => ["put-back", "fault", "stopped"].includes(this.#link.state);
    do {
      const next = this.#events.shift();
      if (!next) {
        await new Promise<void>((resolve) => (this.#wake = resolve));
        continue;
      }
      await this.#run1(next);
    } while (!final());
    this.#ended = true;
    this.#timer.abort();
    for (const socket of this.#sockets.values()) socket.destroy();
    // What was queued behind the last event meets the final link: a `submit` is `busy` and settles.
    for (const next of this.#events.splice(0)) await this.#run1(next);
    for (const resolve of this.#pending.values()) resolve(undefined);
    this.#pending.clear();
    this.#gets.clear();
  }

  /** One event through the link and its effects; a throw is logged and the loop goes on. */
  async #run1(event: Event): Promise<void> {
    try {
      await this.#perform(event(this.#time()));
    } catch (error) {
      this.#o.log(`relay: connection error: ${(error as Error).message}`);
    }
  }

  #time(): number {
    this.#now = Math.max(this.#now, this.#clock.now()); // the link is never given an earlier time
    return this.#now;
  }

  /**
   * Performs the effects in order, each on its own: a throw is logged and the others still run (a
   * `persist` must be answered, the `wake` armed), then the current connection is dropped. A `persist`
   * ends its list, so what the store's answer returns follows it.
   */
  async #perform(effects: Effect[]): Promise<void> {
    let failed = false;
    const conn = this.#conn; // the connection the throw is about: a dial in this list replaces #conn
    for (const fx of effects) {
      if (fx.do === "persist") {
        await this.#perform(this.#link.persisted(await this.#write(fx.what), this.#time()));
        break;
      }
      try {
        this.#effect(fx);
      } catch (error) {
        this.#o.log(`relay: connection error: ${(error as Error).message}`);
        failed = true;
        // A dial that threw has no socket to bring its `closed`.
        if (fx.do === "dial") this.#push((now) => this.#link.closed(fx.conn, now));
      }
    }
    // Destroying the socket brings its `closed` through the queue.
    if (failed) this.#sockets.get(conn)?.destroy();
  }

  #effect(fx: Exclude<Effect, { do: "persist" }>): void {
    switch (fx.do) {
      case "dial":
        this.#waitAt = -1;
        this.#conn = fx.conn;
        this.#dial(fx.conn, fx.purpose);
        break;
      case "send": {
        // A chunk of a put is reported once written out: the link sends the next one then.
        const { conn } = fx;
        const reported = fx.paced
          ? () => this.#push((now) => this.#link.written(conn, now))
          : undefined;
        this.#sockets.get(conn)?.write(fx.bytes, reported);
        break;
      }
      case "relay-proof":
        if (!fx.holds)
          this.#o.log("relay: its key is not the one the bot was paired with, nothing sent");
        break;
      case "close":
        if (fx.why) this.#o.log(`relay: ${fx.why}`);
        if (fx.refused !== undefined)
          this.#o.log(`relay: give-back refused: ${refusedWords(fx.refused)}`);
        this.#sockets.get(fx.conn)?.destroy();
        this.#sockets.delete(fx.conn);
        break;
      case "wake":
        this.#arm(fx.at);
        break;
      case "deliver":
        this.#deliver(fx.out);
        break;
      case "blob":
        this.#gets.get(fx.request)?.push(fx.chunk);
        break;
      case "answer":
        this.#pending.get(fx.request)?.(fx.code === "unanswered" ? undefined : fx.code);
        this.#pending.delete(fx.request);
        this.#gets.delete(fx.request);
        break;
    }
  }

  /** The one timer: a back-off goes to `wait` and ticks at its deadline, any other deadline to `idle`. */
  #arm(at: number): void {
    const waiting = this.#link.state === "waiting";
    // The link repeats its wake after every call: a timer already waiting for that deadline stays.
    if (this.#armed === `${waiting} ${at}`) return;
    this.#armed = `${waiting} ${at}`;
    this.#timer.abort();
    this.#timer = new AbortController();
    const { signal } = this.#timer;
    const ms = Math.max(at - this.#now, 0); // the time the link was last given, as its deadlines are
    if (waiting && at !== this.#waitAt) {
      this.#waitAt = at;
      this.#o.log(`relay: connection ended, dialing again in ${Math.round(ms / 1000)} s`);
    }
    const timer = waiting ? this.#clock.wait(ms, signal) : this.#clock.idle(ms, signal);
    void timer.then((passed) => {
      if (!passed || signal.aborted) return; // a timer that is no longer the armed one does nothing
      this.#armed = undefined;
      this.#push((now) => {
        this.#now = Math.max(now, at);
        return this.#link.tick(this.#now);
      });
    });
  }

  /** Writes what the link asks to store; false when the store did not write. */
  async #write(what: Persist): Promise<boolean> {
    const final = "putBack" in what || "fault" in what;
    const { kept, incarnation, fault } = this.#writes.write(what);
    try {
      await this.#o.store.change((s, lists) => {
        if (incarnation) s.incarnation = incarnation;
        if (fault) s.fault = true;
        lists.append(kept);
      });
      this.#writes.persisted(true);
      return true;
    } catch (error) {
      this.#writes.persisted(false);
      // A failed write of put-back or fault is logged and not repeated; any other is a drop, and the store writes again with its next change.
      const { message } = error as Error;
      this.#o.log(
        final
          ? `relay: the store did not write: ${message}`
          : `relay: connection error: ${message}`,
      );
      return false;
    }
  }

  /** Tells the log and the caller of what the reading said, after the store holds what it changed. */
  #deliver(out: Out): void {
    const { log, on } = this.#o;
    switch (out.do) {
      case "rest":
        log("relay: read to rest");
        break;
      case "refused":
        log(`relay: refused: ${refusedWords(out.reason)}`);
        this.#o.refused?.(out.reason);
        return;
      case "update-needed":
        log(`relay: ${UPDATE_WORDS["to-go-on"]}`);
        break;
      case "put-back":
        log("relay: it must be recreated, the bot dials no more");
        break;
      case "fault":
        log(
          out.why === "stored"
            ? "relay: a fault is stored, the bot dials no more"
            : `relay: fault, ${out.why}, the bot dials no more`,
        );
        break;
    }
    on(out);
  }

  /** TLS up to `conn`; its events go to the queue, `closed` once. */
  #dial(conn: number, purpose: "active" | "upload" | "recover"): void {
    if (purpose === "upload") this.#o.log("relay: giving back the head held");
    const socket = dialRelay({
      ...this.#o.address(),
      opened: (binding, relayBinding) =>
        this.#push((now) => this.#link.opened(conn, binding, relayBinding, now)),
      received: (bytes) => this.#push((now) => this.#link.received(conn, bytes, now)),
      closed: () => {
        if (this.#sockets.get(conn) === socket) this.#sockets.delete(conn);
        this.#push((now) => this.#link.closed(conn, now));
      },
      failed: (error) => this.#o.log(`relay: connection error: ${error.message}`),
    });
    this.#sockets.set(conn, socket);
  }
}
