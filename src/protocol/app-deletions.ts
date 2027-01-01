/**
 * The deletions of the app's link (design 3.1, 3.6, 3.8): the ones made here, signed and kept in the outbox, what one
 * takes from the outbox, and the sweep of own messages a deletion read covers. What the screens are told of one stays
 * in `AppLink`, which holds what they may hold.
 */
import { type SendError, SIGN } from "./app-link-types.ts";
import type { Outbox } from "./app-outbox.ts";
import { bytesEqual } from "./bytes.ts";
import type { Deleted } from "./deleted.ts";
import { buildDeletion, type Deletion, ownDevices } from "./deletion.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { Reference } from "./messages.ts";
import {
  deletionItem,
  deletionOf,
  dropCovered,
  type OutboxItem,
  stillOwed,
  sweptKey,
} from "./outbox.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Reading } from "./reading.ts";

/** What `Deletions` receives of the link. */
interface DeletionsLink {
  platform: Platform;
  person: Bytes;
  self: Bytes;
  outbox: Pick<Outbox, "boxes" | "covered" | "dropNames" | "failed" | "forget" | "put">;
  reading: Pick<Reading, "channels" | "deletionWorld" | "devices"> & {
    deleted: Pick<Deleted, "decided" | "has" | "hold" | "owed" | "release">;
  };
}

/** The deletions this device makes and applies to its outbox. */
export class Deletions {
  #platform: Platform;
  #person: Bytes;
  #self: Bytes;
  #outbox: DeletionsLink["outbox"];
  #reading: DeletionsLink["reading"];
  #swept = new Set<string>(); // the own messages a sweep asked a deletion of in this run
  #unbuilt = new Map<string, string>(); // channel -> the owed set a sweep could not build a deletion of, not tried again until it changes

  constructor({ platform, person, self, outbox, reading }: DeletionsLink) {
    this.#platform = platform;
    this.#person = person;
    this.#self = self;
    this.#outbox = outbox;
    this.#reading = reading;
  }

  // The devices the person's log names, as it reads now, for a deletion made here whose place in the sequence is not yet known.
  #named?: { at: string; own: (sender: Bytes) => boolean };
  #mine = (sender: Bytes): boolean => {
    const log = this.#reading.devices;
    const at = `${log.length} ${log.length ? idKey(log[log.length - 1]?.id as Bytes) : ""}`;
    if (this.#named?.at !== at) this.#named = { at, own: ownDevices(this.#platform, log) };
    return this.#named.own(sender);
  };

  /** The deletions the outbox of `channel` holds hide what they cover again, as at a start. */
  restore(channel: Bytes): void {
    // A deletion made and not read back hides what it covers from the first message read (design 3.8, D7).
    for (const i of this.#outbox.boxes.items(channel)) {
      const d = deletionOf(i);
      if (d) this.#reading.deleted.hold(channel, d, this.#mine);
    }
  }

  // A deletion of `targets` signed here against the log as read, as the outbox keeps it; `undefined` when the relay would refuse it.
  #sign(
    channel: Bytes,
    scope: Deletion["scope"],
    targets: Reference[],
    name = this.#platform.random(16),
  ): { deletion: Deletion; item: OutboxItem } | undefined {
    const world = this.#reading.deletionWorld(channel);
    const deletion: Deletion = {
      channel,
      signerPerson: this.#person,
      signer: this.#self,
      name,
      scope,
      targets,
    };
    const built = world && buildDeletion(this.#platform, SIGN, world, deletion);
    if (!built?.ok) return undefined;
    return { deletion, item: deletionItem(name, built.value.signed, built.value.sig) };
  }

  /** A deletion of `scope` made here: built against the log as read, hidden at once and kept in the outbox (design 3.1, 3.8). */
  make(channel: Bytes, scope: Deletion["scope"], targets: Reference[]): Deletion | SendError {
    const r = this.#reading;
    if (this.#outbox.failed) return "not-ready";
    if (!r.deletionWorld(channel)) return "not-member";
    let made = this.#sign(channel, scope, targets);
    if (!made) return "bad-input";
    const items = this.#outbox.boxes.items(channel);
    const before = new Set(items.filter((i) => this.#outbox.covered(channel, i)));
    r.deleted.hold(channel, made.deletion, this.#mine);
    // What the hold newly covers in the outbox may be placed already, though not read back: the deletion names it too (3.6 point 4).
    const taken = items.filter((i) => !before.has(i) && this.#outbox.covered(channel, i));
    if (scope === "messages" && taken.length) {
      const all = new Map(
        [...targets, ...taken.map((i) => ({ device: this.#self, name: i.name }))].map((t) => [
          refKey(t),
          t,
        ]),
      );
      const wider = this.#sign(channel, scope, [...all.values()], made.deletion.name);
      if (wider) {
        r.deleted.release(channel, made.deletion.name);
        r.deleted.hold(channel, wider.deletion, this.#mine);
        made = wider;
      }
    }
    this.#outbox.put(channel, [...this.#outbox.boxes.items(channel), made.item]);
    // A channel deleted here keeps no pending name (invariant 3).
    if (scope === "channel") this.#outbox.dropNames(channel);
    return made.deletion;
  }

  /** A deletion read: what it covers leaves the outbox, the one this device made leaves it read back (design 3.6 point 3). */
  read(channel: Bytes, d: Deletion): void {
    if (bytesEqual(d.signer, this.#self)) this.#outbox.forget(channel, d.name);
    this.cover(channel, d);
    // A channel that is gone keeps no pending name (invariant 3).
    if (d.scope === "channel") this.#outbox.dropNames(channel);
  }

  /** The outbox of `channel` as the deletions read leave it, `read` being the deletion just read. */
  cover(channel: Bytes, read?: Pick<Deletion, "signer" | "name">): void {
    const held = this.#outbox.boxes.items(channel);
    const { decided } = this.#reading.deleted;
    const { kept } = dropCovered(decided, channel, this.#self, held, read);
    if (kept.length !== held.length) this.#outbox.put(channel, kept);
  }

  /**
   * At a rest, the messages of its own that a deletion read covers and the relay's closure does not take are
   * deleted with a deletion of the device's own (design 3.6 point 4), as the bot does: its authority is plain and
   * no other device need be online. One already in a deletion of the outbox, or asked in this run, is not asked again.
   * Where the bot's sweep differs: a write that failed ends this one for the run, as nothing more is written after
   * it; and a set that cannot be built is not signed again until it changes, so that each rest does not repeat the
   * same failed build (the bot does sign it again).
   */
  sweep(): void {
    const r = this.#reading;
    if (this.#outbox.failed) return;
    for (const channel of r.channels()) {
      const items = this.#outbox.boxes.items(channel);
      const owed = stillOwed(r.deleted, channel, items, this.#swept);
      const k = idKey(channel);
      const set = owed.map(refKey).join();
      if (!owed.length || this.#unbuilt.get(k) === set) continue;
      const made = this.#sign(channel, "messages", owed);
      if (!made) {
        this.#unbuilt.set(k, set);
        continue;
      }
      this.#unbuilt.delete(k);
      for (const m of owed) this.#swept.add(sweptKey(channel, m));
      this.#outbox.put(channel, [...items, made.item]);
    }
  }
}
