/**
 * The keeper in the app's link (device pairing design 3.11): the epochs this device owes its person's channels and the history seals it owes,
 * sent at a rest. `keeper.ts` finds what is owed; `Keeper` keeps what was sent, so that nothing is sent twice while its answer is pending.
 */
import { type PartHost, SIGN } from "./app-link-types.ts";
import { idKey } from "./device-log.ts";
import { buildEpoch, type EpochClock, type StartReason, tickEpoch } from "./epochs.ts";
import { type KeeperReading, makeSeal, sealKey, seals, startOf, starts } from "./keeper.ts";
import { ITEM } from "./kinds.ts";
import type { Effect, Link } from "./link.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Reading } from "./reading.ts";

/** History seals in flight at once: each is a request with the 30 s patience, so a long backlog must not all wait on one clock. */
const SEAL_WINDOW = 16;

/** What the keeper asks of the link that holds it. */
interface KeeperLink extends Pick<PartHost, "onAnswer" | "submit"> {
  platform: Platform;
  person: Bytes;
  self: Bytes;
  reading: KeeperReading & Pick<Reading, "sendable">;
  /** Whether the outbox holds a fault of `channel`. */
  faulted(channel: Bytes): boolean;
  /** `Link.giveSeal`: `undefined` for a frame past the limit. */
  giveSeal(...a: Parameters<Link["giveSeal"]>): ReturnType<Link["giveSeal"]> | undefined;
}

export class Keeper {
  #platform: Platform;
  #person: Bytes;
  #self: Bytes;
  #reading: KeeperLink["reading"];
  #faulted: KeeperLink["faulted"];
  #onAnswer: KeeperLink["onAnswer"];
  #submit: KeeperLink["submit"];
  #giveSeal: KeeperLink["giveSeal"];
  // The keeper (design 3.11): run once at each rest, and what it sent, so nothing is sent twice while its answer is pending.
  #owed = false; // a rest was delivered and the keeper has not run since
  #starting = new Map<string, number>(); // channel -> the epochs it had when its start was sent, until answered
  #given = new Set<string>(); // `sealKey` of each seal sent and not yet answered
  #tried = new Set<string>(); // `sealKey` of each seal sent since the last rest: the relay's list shows it only at the next
  #clocks = new Map<string, EpochClock>(); // the first read of each channel's current epoch, in memory alone
  #rolled = new Map<string, string>(); // channel -> the epoch in which a build met the counter limit

  constructor(o: KeeperLink) {
    this.#platform = o.platform;
    this.#person = o.person;
    this.#self = o.self;
    this.#reading = o.reading;
    this.#faulted = o.faulted;
    this.#onAnswer = o.onAnswer;
    this.#submit = o.submit;
    this.#giveSeal = o.giveSeal;
  }

  /** Something may be owed: the next `keep` looks. */
  owe(): void {
    this.#owed = true;
  }

  /** Why `channel` needs an epoch of this device's at `now`, when it does: nothing is built under the current one meanwhile. */
  owes(channel: Bytes, now: number): StartReason | undefined {
    return startOf(
      this.#reading,
      channel,
      this.#clocks.get(idKey(channel)),
      now,
      this.#rolling(channel),
    );
  }

  /** A build met the counter limit under `epoch` of `channel`: the next `keep` starts another. */
  roll(channel: Bytes, epoch: Bytes): void {
    this.#rolled.set(idKey(channel), idKey(epoch));
    this.#owed = true;
  }

  /** A rest once loaded: the next `keep` looks, and tries again each seal that is not in flight. */
  rest(): void {
    this.#owed = true;
    this.#tried = new Set(this.#given); // one in flight is answered before it is tried again
  }

  /** Another incarnation: the starts sent are forgotten. */
  rewind(): void {
    this.#starting.clear(); // a start sent under the old incarnation is not pending under the new
  }

  /**
   * The keeper's work at a rest (design 3.11), sent through `Link` like any request: the epoch of each
   * channel that needs one (kind 3, as the bot sends it) and the history seals this device owes. A
   * start or a seal sent is not sent again while its answer is pending; any answer, or none
   * (`unanswered`), ends that, and what the relay's list read at the next read still lacks is owed
   * again (security design 5.10). A frame past the limit is a refusal: nothing is sent for it.
   * Answers the effects of what it sent.
   */
  keep(now: number): Effect[] {
    const r = this.#reading;
    if (!this.#owed || !r.sendable) return [];
    this.#owed = false;
    const sent: Effect[] = [];
    for (const channel of r.channels()) {
      const k = idKey(channel);
      const clock = tickEpoch(this.#clocks.get(k), r.channel(channel)?.epochs ?? [], now, true);
      if (clock) this.#clocks.set(k, clock);
    }
    const clock = (c: Bytes) => this.#clocks.get(idKey(c));
    for (const { channel } of starts(r, clock, now, (c) => this.#rolling(c))) {
      if (this.#faulted(channel)) continue; // stopped until paired again (design 3.5)
      const [k, view] = [idKey(channel), r.channel(channel)];
      if (!view || this.#starting.get(k) === view.epochs.length) continue;
      const built = buildEpoch(this.#platform, view.members, view.epochs, [r.devices], {
        person: this.#person,
        device: this.#self,
        sign: SIGN,
      });
      const send = built.ok && this.#submit(ITEM.epoch, built.value.signed, built.value.sig, now);
      if (!send || send === "busy") continue;
      this.#starting.set(k, view.epochs.length);
      this.#onAnswer(send.request, () => this.#starting.delete(k));
      sent.push(...send.effects);
    }
    for (const owed of seals(this.#platform, r, this.#self)) {
      if (this.#given.size >= SEAL_WINDOW) break; // the next ones follow the answers
      const k = sealKey(owed);
      const made =
        this.#given.has(k) || this.#tried.has(k)
          ? undefined
          : makeSeal(this.#platform, r, owed, SIGN, this.#self);
      const send = made?.ok && this.#giveSeal(made.value.seal, made.value.sig, now);
      if (!send || send === "busy") continue;
      this.#given.add(k);
      this.#tried.add(k);
      this.#onAnswer(send.request, () => {
        this.#given.delete(k);
        this.#owed = true; // room for the next seal, owed as the log reads by then
      });
      sent.push(...send.effects);
    }
    return sent;
  }

  // Whether a build met the counter limit under the channel's current epoch: the mark ends with that epoch (a start owed at every epoch would never end).
  #rolling(channel: Bytes): boolean {
    const current = this.#reading.channel(channel)?.epochs.at(-1);
    return !!current && this.#rolled.get(idKey(channel)) === idKey(current.id);
  }
}
