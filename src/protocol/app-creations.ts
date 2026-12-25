/**
 * The channels the app's link creates (new channel design 3): entry 0 of a new channel and of the person's space, kept in the outbox and sent
 * as the same bytes until it is read back. `Creations` keeps what was sent and says which channel is on its way.
 */

import type { Keeper } from "./app-keeper.ts";
import { type CreateError, type PartHost, SIGN } from "./app-link-types.ts";
import type { AppNames } from "./app-names.ts";
import type { Outbox } from "./app-outbox.ts";
import { bytesEqual } from "./bytes.ts";
import { foldLog, idKey } from "./device-log.ts";
import { signedId } from "./ids.ts";
import { ITEM, KIND_CHANNEL_NAME } from "./kinds.ts";
import type { Effect } from "./link.ts";
import { buildEntryZero, spaceNonce } from "./member-log.ts";
import type { Bytes, Platform } from "./platform.ts";
import { encodeName, readName } from "./profile.ts";
import type { Reading } from "./reading.ts";

/** What the creations ask of the link that holds them. */
interface CreationsLink extends Pick<PartHost, "note" | "onAnswer" | "submit"> {
  platform: Platform;
  person: Bytes;
  self: Bytes;
  reading: Pick<Reading, "channel" | "devices" | "isSpare" | "space">;
  outbox: Pick<
    Outbox,
    "boxes" | "discard" | "drop" | "dropNames" | "failed" | "setEntry" | "unfault"
  >;
  names: Pick<AppNames, "hold">;
  keeper: Pick<Keeper, "owe">;
}

export class Creations {
  #platform: Platform;
  #person: Bytes;
  #self: Bytes;
  #reading: CreationsLink["reading"];
  #outbox: CreationsLink["outbox"];
  #names: CreationsLink["names"];
  #keeper: CreationsLink["keeper"];
  #note: CreationsLink["note"];
  #onAnswer: CreationsLink["onAnswer"];
  #submit: CreationsLink["submit"];
  #spaceAsked = false; // the space's entry 0 was made in this incarnation: not made again until the relay is another
  // The entry 0 of each slot (a channel being created, the person's space): submitted and not answered, or answered and owed again at the next rest; and its request in flight.
  #entries = {
    pending: { state: undefined as "flying" | "tried" | undefined, request: 0 },
    space: { state: undefined as "flying" | "tried" | undefined, request: 0 },
  };

  constructor(o: CreationsLink) {
    this.#platform = o.platform;
    this.#person = o.person;
    this.#self = o.self;
    this.#reading = o.reading;
    this.#outbox = o.outbox;
    this.#names = o.names;
    this.#keeper = o.keeper;
    this.#note = o.note;
    this.#onAnswer = o.onAnswer;
    this.#submit = o.submit;
  }

  /** The id of the channel being created, or `undefined`. */
  pending(): Bytes | undefined {
    const held = this.#outbox.boxes.pending;
    return held ? signedId(this.#platform, held.signed) : undefined;
  }

  /** Whether `channel` is the one being created. */
  isPending(channel: Bytes): boolean {
    const pending = this.pending();
    return !!pending && bytesEqual(pending, channel);
  }

  /** The name stored with the entry 0 of `channel`, the one being created, or `undefined`. */
  pendingName(channel: Bytes): string | undefined {
    const stored = this.#outbox.boxes.names.find(
      (n) => n.kind === KIND_CHANNEL_NAME && n.channel && bytesEqual(n.channel, channel),
    );
    const read = stored && readName(KIND_CHANNEL_NAME, stored.content);
    return read?.ok ? read.value : undefined;
  }

  /** The creation the outbox holds is told again, with its name, as at a start. */
  restore(): void {
    const channel = this.pending();
    if (!channel) return;
    const name = this.pendingName(channel);
    this.#note({ do: "creating", channel, ...(name !== undefined && { name }) });
  }

  /** A channel named `name`: its entry 0 and its name kept in the outbox, not submitted yet; its id, or why none was made. */
  create(name: string): Bytes | CreateError {
    if (!this.#active() || this.#outbox.failed) return "not-ready";
    if (this.#outbox.boxes.pending) return "busy";
    let content: string;
    try {
      content = encodeName(KIND_CHANNEL_NAME, name);
    } catch {
      return "bad-input";
    }
    const built = this.#entryZero(this.#platform.random(16));
    if (!built.ok) return built.error;
    const channel = signedId(this.#platform, built.value.signed);
    // The name goes in the one write that keeps entry 0, so a stop leaves the same channel and its name to send (names design 4.1).
    this.#names.hold({ kind: KIND_CHANNEL_NAME, channel, content });
    this.#outbox.setEntry("pending", built.value);
    this.#note({ do: "creating", channel });
    return channel;
  }

  /** Each entry 0 kept and neither in flight nor tried since the last rest is submitted, its effects to `sent`; one read back leaves the outbox. */
  flush(sent: Effect[], now: number): void {
    this.#creation(sent, now, "pending");
    this.#creation(sent, now, "space");
  }

  /** A rest once loaded: an entry tried since the last is owed again, then what the space needs. */
  rest(): void {
    for (const e of Object.values(this.#entries)) if (e.state === "tried") e.state = undefined;
    this.#spaceAtRest();
  }

  /** Another incarnation: what was sent is not pending, and the space may be asked again. */
  rewind(): void {
    for (const e of Object.values(this.#entries)) if (e.state === "flying") e.state = undefined;
    this.#spaceAsked = false; // a relay gone back may lack the space it placed
  }

  // Whether the log as read names this device active.
  #active(): boolean {
    return foldLog(this.#platform, this.#reading.devices).active.has(idKey(this.#self));
  }

  // Entry 0 of `nonce`, signed here.
  #entryZero(nonce: Bytes) {
    return buildEntryZero(this.#platform, SIGN, {
      nonce,
      signerPerson: this.#person,
      signerDevice: this.#self,
    });
  }

  /**
   * What the space needs at a rest (personal space design 2.3, 2.6): a stored fault on it or on a spare is dropped
   * (it could not be before the reading named the space) and told once; the items of a spare are dropped as
   * not delivered; with no space read, this device makes it as a channel is made, with the space's own nonce and no prompt.
   */
  #spaceAtRest(): void {
    const r = this.#reading;
    const home = this.#outbox.boxes.space;
    // Another device's space is read: this device's own entry 0 is not sent (a second space would be a spare).
    if (
      home &&
      r.space() &&
      !bytesEqual(r.space() as Bytes, signedId(this.#platform, home.signed))
    ) {
      this.#outbox.setEntry("space", null);
      this.#entries.space.state = undefined;
    }
    // Nothing is dropped or told once a write failed: the store still holds it, and the next start tells it again.
    if (this.#outbox.failed) return;
    for (const channel of this.#outbox.boxes.snapshot().faults)
      if (r.channel(channel)?.space && this.#outbox.unfault(channel))
        this.#note({ do: "channel-fault-dropped", channel });
    // A spare's items go without a word: no screen shows a spare, so none would clear a refused row.
    for (const channel of this.#outbox.boxes.channels())
      if (r.isSpare(channel)) this.#outbox.discard(channel);
    if (r.space() || this.#spaceAsked || this.#outbox.boxes.space || this.#outbox.failed) return;
    if (!this.#active()) return;
    const built = this.#entryZero(spaceNonce(this.#platform, this.#person));
    if (!built.ok) return;
    this.#spaceAsked = true;
    this.#outbox.setEntry("space", built.value);
  }

  // Entry 0 of the channel being created (`pending`) or of the person's space (`space`), submitted as the same bytes until it is read back.
  #creation(sent: Effect[], now: number, slot: "pending" | "space"): void {
    const held = this.#outbox.boxes[slot];
    if (!held) return;
    const mine = this.#entries[slot];
    const channel = signedId(this.#platform, held.signed);
    if (this.#reading.channel(channel)) {
      // Entry 0 is not a delivery: its being read is what says it was placed. The keeper owes the first epoch.
      this.#outbox.setEntry(slot, null);
      if (slot === "pending") this.#note({ do: "creating", channel: null });
      this.#keeper.owe();
      mine.state = undefined;
      return;
    }
    if (mine.state) return;
    const send = this.#submit(ITEM.member, held.signed, held.sig, now);
    if (!send || send === "busy") return;
    mine.state = "flying";
    mine.request = send.request;
    this.#onAnswer(send.request, (code) => {
      if (mine.request !== send.request) return; // sent under an earlier incarnation: its answer is not this entry's
      if (code !== 1 && code !== 2 && code !== 5) {
        if (mine.state === "flying") mine.state = "tried"; // 0, or none: owed again at the next rest
        return;
      }
      this.#outbox.setEntry(slot, null); // a creation with no outbox (the space's) changes nothing else
      mine.state = undefined;
      // The space is no sheet's channel and has no outbox: a second device that placed it first answers this one 2 and the next read finds it
      // (design 3). Any other refusal, 1 or 5, is dropped as well and holds `#spaceAsked` for the run, with no fault and no owner line (2.6):
      // 1 cannot meet an active device's correct entry on an updated relay, 5 (a removed device) ends at the next prove-active, and a retry
      // at every rest would loop. The app has no log channel.
      if (slot === "space") return;
      // Refused (a random id cannot be taken, so 2 is the relay's own verdict, treated as 1): the channel never was, and its outbox goes with it.
      this.#outbox.dropNames(channel); // its name goes with it (invariant 3)
      this.#note({ do: "creating", channel: null });
      for (const item of this.#outbox.boxes.items(channel)) this.#outbox.drop(channel, [item]); // told as refused
      this.#note({ do: "channel-refused", channel, code });
    });
    sent.push(...send.effects);
  }
}
