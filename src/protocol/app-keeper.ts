/**
 * The keeper in the app's link (device pairing design 3.11): the epochs this device owes its person's channels and
 * the `renew` it owes its person's log, sent at a rest. `keeper.ts` finds what is owed; `Keeper` keeps what was sent, so that nothing is sent twice while its answer is pending.
 */
import { type PartHost, RECEIVE, SIGN } from "./app-link-types.ts";
import { buildRenew } from "./device-builders.ts";
import { idKey } from "./device-log.ts";
import { buildEpoch, type StartReason } from "./epochs.ts";
import { opensItsOwn } from "./generations.ts";
import { type KeeperReading, refusesKey, startOf, starts } from "./keeper.ts";
import { ITEM } from "./kinds.ts";
import type { Effect } from "./link.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Reading } from "./reading.ts";

/** What the keeper asks of the link that holds it. */
interface KeeperLink extends Pick<PartHost, "onAnswer" | "submit"> {
  platform: Platform;
  person: Bytes;
  self: Bytes;
  reading: KeeperReading &
    Pick<Reading, "devices" | "sendable" | "secret" | "secrets" | "renewOwed" | "unlearned">;
}

export class Keeper {
  #platform: Platform;
  #person: Bytes;
  #self: Bytes;
  #reading: KeeperLink["reading"];
  #onAnswer: KeeperLink["onAnswer"];
  #submit: KeeperLink["submit"];
  // The keeper (design 3.11): run once at each rest, and what it sent, so nothing is sent twice while its answer is pending.
  #owed = false; // a rest was delivered and the keeper has not run since
  #starting = new Map<string, number>(); // channel -> the epochs it had when its start was sent, until answered
  #refused = new Map<string, number>(); // channel -> the result that refused its new key on this connection (messages design 10)
  #rolled = new Map<string, string>(); // channel -> the epoch in which a build met the counter limit
  #renewed: string | undefined; // the last entry of the log a `renew` was built on, until it is left unanswered
  #failed = false; // the last `keep` met a key the store did not answer for

  constructor(o: KeeperLink) {
    this.#platform = o.platform;
    this.#person = o.person;
    this.#self = o.self;
    this.#reading = o.reading;
    this.#onAnswer = o.onAnswer;
    this.#submit = o.submit;
  }

  /** Something may be owed: the next `keep` looks. */
  owe(): void {
    this.#owed = true;
  }

  /** Why `channel` needs an epoch of this device's, when it does: nothing is built under the current one meanwhile. */
  owes(channel: Bytes): StartReason | undefined {
    return startOf(this.#reading, channel, this.#rolling(channel));
  }

  /** The result that refused the new key of `channel` on this connection, when one did. */
  refused(channel: Bytes): number | undefined {
    return this.#refused.get(idKey(channel));
  }

  /** A new connection: a key refused on the one before is asked again (messages design 10). */
  connected(): void {
    this.#refused.clear();
  }

  /** A build met the counter limit under `epoch` of `channel`: the next `keep` starts another. */
  roll(channel: Bytes, epoch: Bytes): void {
    this.#rolled.set(idKey(channel), idKey(epoch));
    this.#owed = true;
  }

  /** Whether the last `keep` met a key the store did not answer for: the host logs a word. */
  get failed(): boolean {
    return this.#failed;
  }

  /** Another incarnation: the starts sent are forgotten. */
  rewind(): void {
    this.connected();
    this.#starting.clear(); // a start sent under the old incarnation is not pending under the new
    this.#renewed = undefined;
  }

  /**
   * The keeper's work at a rest (design 3.11), sent through `Link` like any request: the `renew` owed,
   * and only then the epoch of each channel that needs one (an epoch item, as the bot sends it), which a device
   * without its person's current secret cannot build (`buildEpoch`). A start sent is not sent again while its
   * answer is pending; any answer, or none (`unanswered`), ends that, and what the next read still
   * lacks is owed again (security design 5.10). Answers the effects of what it sent.
   */
  keep(now: number): Effect[] {
    const r = this.#reading;
    this.#failed = false;
    if (!this.#owed || !r.sendable) return [];
    this.#owed = false;
    this.#failed = r.unlearned;
    const sent: Effect[] = [];
    try {
      const renew = this.#renew(now);
      if (renew) return renew;
      this.#startEpochs(now, sent);
    } catch {
      // The key store did not answer. The caller's effects stay whole, and a later call does what is still owed.
      this.#failed = true;
      this.#owed = true;
    }
    return sent;
  }

  // The epoch of each channel that needs one, its effects put into `sent` as each is built.
  #startEpochs(now: number, sent: Effect[]): void {
    const r = this.#reading;
    for (const { channel } of starts(r, (c) => this.#rolling(c))) {
      const [k, view] = [idKey(channel), r.channel(channel)];
      if (!view || this.#starting.get(k) === view.epochs.length || this.#refused.has(k)) continue;
      const built = buildEpoch(this.#platform, view.members, view.epochs, [r.devices], {
        person: this.#person,
        device: this.#self,
        sign: SIGN,
        secret: r.secret,
      });
      const send = built.ok && this.#submit(ITEM.epoch, built.value.signed, built.value.sig, now);
      if (!send || send === "busy") continue;
      this.#starting.set(k, view.epochs.length);
      this.#onAnswer(send.request, (code) => {
        this.#starting.delete(k);
        if (code !== "unanswered" && refusesKey(code)) this.#refused.set(k, code);
      });
      sent.push(...send.effects);
    }
  }

  // Keys design 4: once for each state of the log, and only by an app that can open a seal it makes to its own key, which
  // would otherwise renew without end. One the relay refused is built again, with a new secret, once the log moved.
  #renew(now: number): Effect[] | undefined {
    const r = this.#reading;
    const last = r.devices.at(-1);
    // Not while the key store has not answered: a secret not learned is not a seal that does not open.
    if (!last || r.unlearned || !r.renewOwed || this.#renewed === idKey(last.id)) return undefined;
    const receiving = this.#platform.publicKey(RECEIVE);
    if (!receiving.ok || !opensItsOwn(this.#platform, { receiving: receiving.value }, RECEIVE))
      return undefined;
    const built = buildRenew(this.#platform, SIGN, r.devices, this.#self, new Map(r.secrets));
    const send = built.ok && this.#submit(ITEM.device, built.value.signed, built.value.sig, now);
    if (!send || send === "busy") return undefined;
    this.#renewed = idKey(last.id);
    this.#onAnswer(send.request, (code) => {
      if (code === "unanswered") this.#renewed = undefined;
    });
    return send.effects;
  }

  // Whether a build met the counter limit under the channel's current epoch: the mark ends with that epoch (a start owed at every epoch would never end).
  #rolling(channel: Bytes): boolean {
    const current = this.#reading.channel(channel)?.epochs.at(-1);
    return !!current && this.#rolled.get(idKey(channel)) === idKey(current.id);
  }
}
