/**
 * The one that enters (entry design 7 and 8), for the app and the bot alike: what it keeps of a text it read, and the knock as a
 * state machine without I/O, like `link.ts`. The driver owns the socket, the timer and the store: it hands in each event with the
 * time and performs the effects in order.
 */
import { type EntryRequest, sealEntryBox } from "./entry-box.ts";
import { type EntryText, entrySealingKey, entryTextHash, entryToken } from "./entry-text.ts";
import { decodeFrame, type EntryFrame, encodeFrame, type Frame, FrameCutter } from "./frames.ts";
import { deviceId } from "./ids.ts";
import { LINK_TIMES } from "./link.ts";
import type { Bytes, Platform } from "./platform.ts";
import { checkRelayProof } from "./proofs.ts";

/** What is kept of an entry until it ends: never the secret. */
export interface EntryRecord {
  relay: Bytes;
  address: string;
  person: Bytes;
  token: Bytes;
  /** The new device's id. */
  device: Bytes;
  box: Bytes;
  /** The 13 values of the code. */
  code: Bytes;
  pasted: boolean;
  /** `waiting` was heard: the code is on the screen. */
  shown: boolean;
  /** `added` was heard after a paste: the question is on the screen. */
  asking: boolean;
}

/** The entry of a text just read: `make` draws the new device's keys now, for the text's person, and they are sealed for it. */
export function newEntry(
  platform: Platform,
  text: EntryText & { person: Bytes },
  pasted: boolean,
  make: (person: Bytes) => EntryRequest,
): EntryRecord {
  const request = make(text.person);
  const { box, code } = sealEntryBox(
    platform,
    entrySealingKey(platform, text.secret),
    entryTextHash(platform, text),
    request,
  );
  const { relay, address, person } = text;
  const token = entryToken(platform, text.secret);
  return {
    relay,
    address,
    person,
    token,
    device: deviceId(platform, request.device),
    box,
    code,
    pasted,
    shown: false,
    asking: false,
  };
}

export type KnockEffect =
  | { do: "dial"; conn: number } // to the record's address; `proven` once the relay's key and signature are checked
  | { do: "send"; conn: number; frame: EntryFrame }
  | { do: "close"; conn: number }
  | { do: "wake"; at: number } // the one timer: it replaces any earlier wake
  | { do: "store" } // the record changed
  | { do: "enter" }; // read the log as the record's person: when it does not hold the device, `notIn`

/** What the screen is drawn from. */
export interface KnockView {
  code: Bytes | undefined;
  asking: boolean;
  reading: boolean;
  /** The last answer was `closed`. */
  closed: boolean;
  /** The last connection ended with no answer. */
  unanswered: boolean;
  /** A log read for this entry did not hold the device, or did not read. */
  unlisted?: true;
}

// `held`: the relay answered, and the connection waits for what it says next.
type State = "unstarted" | "waiting" | "dialing" | "knocking" | "held" | "entering" | "stopped";

export class Knock {
  #record: EntryRecord;
  #c: typeof LINK_TIMES;
  #s: State = "unstarted";
  #conn = 0; // the one current connection; 0 when none
  #count = 0;
  #delay: number;
  #until: number | undefined;
  #closed = false;
  #unanswered = false;
  #unlisted = false;

  /** `record` is a new entry's or a stored one's; tests shorten the constants. */
  constructor(record: EntryRecord, constants: Partial<typeof LINK_TIMES> = {}) {
    this.#record = { ...record };
    this.#c = { ...LINK_TIMES, ...constants };
    this.#delay = this.#c.first;
  }

  /** The record as it is to be kept. */
  get record(): Readonly<EntryRecord> {
    return this.#record;
  }

  view(): KnockView {
    const { shown, code, asking } = this.#record;
    return {
      code: shown ? code : undefined,
      asking,
      reading: this.#s === "entering",
      closed: this.#closed,
      unanswered: this.#unanswered,
      ...(this.#unlisted && { unlisted: true }),
    };
  }

  start(now: number): KnockEffect[] {
    const fx: KnockEffect[] = [];
    if (this.#s === "unstarted") this.#dial(now, fx);
    return this.#finish(fx);
  }

  /** The relay of `conn` showed the text's key and a signature that holds: only now is it sent anything. */
  proven(conn: number, now: number): KnockEffect[] {
    const fx: KnockEffect[] = [];
    if (conn === this.#conn && this.#s === "dialing") {
      const { token, device, box } = this.#record;
      fx.push({ do: "send", conn, frame: { type: "knock", token, device, box } });
      [this.#s, this.#until] = ["knocking", now + this.#c.patience];
    }
    return this.#finish(fx);
  }

  /** A frame of `conn`: any but an answer to the knock, or one before the relay proved itself, ends the connection. */
  frame(conn: number, frame: EntryFrame | { type: string }, now: number): KnockEffect[] {
    const fx: KnockEffect[] = [];
    if (conn !== this.#conn || conn === 0) return this.#finish(fx);
    if ((this.#s !== "knocking" && this.#s !== "held") || frame.type !== "knock-is") {
      this.#drop(now, fx, true);
      return this.#finish(fx);
    }
    const { state } = frame as Extract<EntryFrame, { type: "knock-is" }>;
    this.#unanswered = false;
    this.#closed = state === "closed";
    [this.#s, this.#until] = ["held", undefined];
    if (state === "closed") this.#drop(now, fx, true);
    else if (state === "waiting") {
      this.#delay = this.#c.first;
      this.#set("shown", fx);
    } else if (this.#record.pasted) this.#set("asking", fx);
    else this.#enter(fx);
    return this.#finish(fx);
  }

  /** The connection ended for any reason; one that is not current is ignored. */
  closed(conn: number, now: number): KnockEffect[] {
    const fx: KnockEffect[] = [];
    if (conn === this.#conn && conn !== 0) this.#drop(now, fx, false);
    return this.#finish(fx);
  }

  tick(now: number): KnockEffect[] {
    const fx: KnockEffect[] = [];
    if (now >= (this.#until ?? Infinity)) {
      if (this.#s === "waiting") this.#dial(now, fx);
      else this.#drop(now, fx, true);
    }
    return this.#finish(fx);
  }

  /** `Yes` to "Does your other device say it is added?". */
  yes(): KnockEffect[] {
    const fx: KnockEffect[] = [];
    if (this.#record.asking && this.#s !== "entering" && this.#s !== "stopped") this.#enter(fx);
    return this.#finish(fx);
  }

  /** The log did not hold the device: the same entry goes on. */
  notIn(now: number): KnockEffect[] {
    const fx: KnockEffect[] = [];
    if (this.#s === "entering") {
      this.#unlisted = true;
      this.#drop(now, fx, false);
    }
    return this.#finish(fx);
  }

  /** The network is back, or the machine woke: a wait between two dials is cut short, as the link does. */
  networkUp(now: number): KnockEffect[] {
    const fx: KnockEffect[] = [];
    if (this.#s === "waiting") this.#dial(now, fx);
    return this.#finish(fx);
  }

  /** The entry is over: it is in, or `Cancel`, `No`, `Start again`, whose caller erases the keys and the record. */
  stop(): KnockEffect[] {
    const fx: KnockEffect[] = [];
    this.#close(fx);
    [this.#s, this.#until] = ["stopped", undefined];
    return fx;
  }

  #finish(fx: KnockEffect[]): KnockEffect[] {
    if (this.#until !== undefined) fx.push({ do: "wake", at: this.#until });
    return fx;
  }

  #set(flag: "shown" | "asking", fx: KnockEffect[]): void {
    if (this.#record[flag]) return;
    this.#record[flag] = true;
    fx.push({ do: "store" });
  }

  #dial(now: number, fx: KnockEffect[]): void {
    this.#conn = ++this.#count;
    fx.push({ do: "dial", conn: this.#conn });
    [this.#s, this.#until] = ["dialing", now + this.#c.patience];
  }

  #close(fx: KnockEffect[]): void {
    if (this.#conn !== 0) fx.push({ do: "close", conn: this.#conn });
    this.#conn = 0;
  }

  #enter(fx: KnockEffect[]): void {
    this.#close(fx);
    fx.push({ do: "enter" });
    this.#unanswered = false; // from here the log's connection says whether the relay answers
    [this.#s, this.#until] = ["entering", undefined];
  }

  /** A connection is over: the next dial comes after the delay, which doubles. */
  #drop(now: number, fx: KnockEffect[], close: boolean): void {
    if (this.#s === "dialing" || this.#s === "knocking") this.#unanswered = true;
    if (close) this.#close(fx);
    this.#conn = 0;
    [this.#s, this.#until] = ["waiting", now + this.#delay];
    this.#delay = Math.min(this.#delay * 2, this.#c.max);
  }
}

/** One connection of a knock, as the app's `LinkHost` and the bot's dial give it. */
export interface KnockSocket {
  send(bytes: Bytes): void;
  close(): void;
}

/** What a knock needs of the machine. */
export interface KnockHost {
  /** One connection to the record's address, whose events come later, never during this call; undefined when none can start. */
  dial(events: {
    opened(relayBinding: Bytes): void;
    received(bytes: Bytes): void;
    closed(): void;
  }): KnockSocket | undefined;
  monotonic(): number;
  timer(ms: number, fire: () => void): () => void;
  /** The record changed: keep it. */
  store(record: Readonly<EntryRecord>): void;
  /** Read the log as the record's person: `notIn` when it does not hold the device. */
  enter(): void;
  /** `view` may have changed. */
  changed(): void;
}

export type Knocking = ReturnType<typeof driveKnock>;

/**
 * A `Knock` of `record` over `host`: the frames are cut, and the relay's `hello` is checked against the text's key before
 * anything is sent to it. Nothing happens before `start`, and nothing after `stop`.
 */
export function driveKnock(
  platform: Platform,
  record: EntryRecord,
  host: KnockHost,
  constants?: Partial<typeof LINK_TIMES>,
) {
  const knock = new Knock(record, constants);
  let current = 0;
  let socket: KnockSocket | undefined;
  let disarm: (() => void) | undefined;
  let stopped = false;

  function hangUp(): void {
    current = 0;
    socket?.close();
    socket = undefined;
  }

  function stop(): void {
    stopped = true;
    disarm?.();
    hangUp();
  }

  function perform(effects: KnockEffect[]): void {
    for (const effect of effects) {
      if (stopped) return; // `host` may stop it from inside an effect
      if (effect.do === "dial") dial(effect.conn);
      else if (effect.do === "send") socket?.send(encodeFrame(effect.frame, false));
      else if (effect.do === "close") hangUp();
      else if (effect.do === "store") host.store(knock.record);
      else if (effect.do === "enter") host.enter();
      else {
        disarm?.();
        const ms = Math.max(0, effect.at - host.monotonic());
        disarm = host.timer(ms, () => perform(knock.tick(host.monotonic())));
      }
    }
    if (!stopped) host.changed();
  }

  function dial(conn: number): void {
    current = conn;
    const cutter = new FrameCutter();
    let binding: Bytes | undefined;
    let proven = false;
    const closed = () => {
      if (conn === current) [current, socket] = [0, undefined];
      perform(knock.closed(conn, host.monotonic()));
    };
    socket = host.dial({
      opened: (relayBinding) => {
        binding = relayBinding;
      },
      received: (bytes) => {
        cutter.push(bytes);
        while (conn === current) {
          const cut = cutter.next(false);
          if (cut.ok && !cut.value) return;
          const read = cut.ok ? decodeFrame(cut.value as Bytes, false, "device") : cut;
          const frame: Frame | { type: string } = read.ok ? read.value : { type: "unread" };
          const now = host.monotonic();
          const holds =
            !proven &&
            binding &&
            frame.type === "hello" &&
            checkRelayProof(
              platform,
              record.relay,
              frame as Extract<Frame, { type: "hello" }>,
              binding,
            );
          if (holds) proven = true;
          perform(holds ? knock.proven(conn, now) : knock.frame(conn, frame, now));
        }
      },
      closed,
    });
    if (!socket) host.timer(0, closed);
  }

  return {
    view: () => knock.view(),
    start: () => perform(knock.start(host.monotonic())),
    yes: () => perform(knock.yes()),
    notIn: () => perform(knock.notIn(host.monotonic())),
    networkUp: () => perform(knock.networkUp(host.monotonic())),
    stop,
  };
}
