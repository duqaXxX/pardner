/**
 * The sending of the app's link (new channel design 3): a message queued in a channel's outbox, then each channel's items built, their blobs put
 * and submitted, one in flight. `Sender` keeps what was sent and what the relay answered, so that nothing is sent twice while its answer is pending.
 */

import type { Creations } from "./app-creations.ts";
import type { Keeper } from "./app-keeper.ts";
import { type PartHost, type SendError, SIGN } from "./app-link-types.ts";
import type { AppNames } from "./app-names.ts";
import type { Outbox, OutboxView } from "./app-outbox.ts";
import { bytesEqual } from "./bytes.ts";
import type { Deleted } from "./deleted.ts";
import { idKey } from "./device-log.ts";
import { rowOf } from "./items.ts";
import { ITEM } from "./kinds.ts";
import type { Effect, Link } from "./link.ts";
import { decodeMessage } from "./messages.ts";
import {
  build,
  chainedTo,
  DELETION_TYPE,
  type Draft,
  deletionOf,
  dropCovered,
  type OutboxItem,
  putAccepted,
  putAgain,
  queue,
  type Run,
  rebuild,
  toPut,
} from "./outbox.ts";
import type { Bytes, Platform } from "./platform.ts";
import { isNameRow, readName } from "./profile.ts";
import type { Reading } from "./reading.ts";

/** What the sending asks of the link that holds it. */
interface SenderLink extends Pick<PartHost, "heads" | "note" | "onAnswer" | "submit"> {
  platform: Platform;
  self: Bytes;
  reading: Pick<Reading, "channel" | "isSpare"> & {
    deleted: Pick<Deleted, "covers" | "decided" | "refuses">;
  };
  outbox: Pick<Outbox, "boxes" | "covered" | "drop" | "failed" | "mark" | "put" | "touch">;
  names: Pick<AppNames, "content" | "refuse" | "waits">;
  keeper: Pick<Keeper, "owes" | "refused" | "roll">;
  /** Ends a hold with `release`, and asks again what it hid. */
  restore(channel: Bytes, release: () => void): void;
  creations: Pick<Creations, "isPending">;
  link: Pick<Link, "putBlob" | "putWritten">;
  /** The counters of this run, and the incarnation the store held. */
  run: Run;
  incarnation: Bytes | undefined;
}

/** What is sent from the outbox: each channel's items built, put and submitted, and what the relay answered. */
export class Sender {
  #platform: Platform;
  #self: Bytes;
  #reading: SenderLink["reading"];
  #outbox: SenderLink["outbox"];
  #names: SenderLink["names"];
  #keeper: SenderLink["keeper"];
  #restore: SenderLink["restore"];
  #heads: SenderLink["heads"];
  #creations: SenderLink["creations"];
  #link: SenderLink["link"];
  #give: SenderLink["submit"];
  #note: SenderLink["note"];
  #onAnswer: SenderLink["onAnswer"];
  // Sending: what the sends of this run depend on
  #run: Run;
  #incarnation: Bytes | undefined; // the one the reading is served under, which an item not built takes
  #flying = new Map<string, number>(); // channel -> the request of its item submitted and not answered
  #putting = new Map<string, { channel: Bytes; request: number; name: string; file: string }>(); // channel -> the put in `#flying`: its item and file, cleared with it
  #stuck = new Set<string>(); // the channels whose last answer no rule handles: nothing more until the next rest
  #reput = new Set<string>(); // the names of the items put again after a 7 since the last rest: a second 7 waits for the next
  #accepted = new Map<string, Set<string>>(); // channel -> names given result 0 since the last rest
  #late = new Map<string, string>(); // channel -> the epoch that answered 3 or 4, where nothing is built again

  constructor(o: SenderLink) {
    this.#platform = o.platform;
    this.#self = o.self;
    this.#reading = o.reading;
    this.#outbox = o.outbox;
    this.#names = o.names;
    this.#keeper = o.keeper;
    this.#restore = o.restore;
    this.#heads = o.heads;
    this.#creations = o.creations;
    this.#link = o.link;
    this.#give = o.submit;
    this.#note = o.note;
    this.#onAnswer = o.onAnswer;
    this.#run = o.run;
    this.#incarnation = o.incarnation;
  }

  /** `AppLink.send` but for the list: the name of the message queued in the outbox of `channel`, or why none is. */
  send(channel: Bytes, draft: Draft): Bytes | SendError {
    const known =
      (this.#reading.channel(channel) && !this.#reading.isSpare(channel)) ||
      this.#creations.isPending(channel);
    if (this.#outbox.failed) return "not-ready";
    if (!known) return "not-member";
    // Nothing is written into a deleted thread or channel, a deletion held here or read (design 3.6 point 4).
    if (this.#reading.deleted.refuses(channel, draft.thread, draft.re)) return "bad-input";
    if (
      draft.name &&
      this.#outbox.boxes.items(channel).some((i) => bytesEqual(i.name, draft.name as Bytes))
    )
      return "bad-input"; // two items of one name would be built and read back as one
    const row = rowOf(draft);
    if (row === "sidebar") return "bad-input"; // `arrange` is its one writer (sections design 2)
    // A name goes with a content the reading would accept and no file (names design 2.1). A person's is a profile, which `readName` refuses: `setProfile` is its one writer (person profile design 2.2).
    if (isNameRow(row) && (draft.files?.length || !readName(row, draft.content).ok))
      return "bad-input";
    // Who sends a row, into which class of channel and naming what is the table's (`queue`).
    const space = this.#reading.channel(channel)?.space === true;
    const queued = queue(this.#platform, this.#outbox.boxes.items(channel), draft, {
      sender: this.#self,
      by: "app",
      space,
    });
    if (!queued.ok) return "bad-input";
    this.#outbox.put(channel, queued.value);
    return (queued.value.at(-1) as OutboxItem).name;
  }

  /** One item of `channel`: built, or submitted when a write holds its bytes; the next follows its answer. */
  step(channel: Bytes, sent: Effect[], now: number): void {
    const [r, k] = [this.#reading, idKey(channel)];
    const view = r.channel(channel);
    if (!view || r.isSpare(channel) || this.#flying.has(k) || this.#stuck.has(k)) return;
    const done = this.#accepted.get(k);
    // A deletion needs no epoch, key or build (design 3.1): the next one goes before any message.
    const deletion = this.#outbox.boxes
      .items(channel)
      .find((i) => i.type === DELETION_TYPE && !done?.has(idKey(i.name)));
    if (deletion) {
      this.#submit(channel, deletion, sent, now);
      return;
    }
    // Messages design 10: what waits for a key the relay refused is not delivered, and nothing sends it again.
    const refused = this.#keeper.owes(channel) ? this.#keeper.refused(channel) : undefined;
    if (refused !== undefined) {
      const waiting = this.#outbox.boxes
        .items(channel)
        .filter(
          (i) =>
            i.type !== DELETION_TYPE &&
            !done?.has(idKey(i.name)) &&
            !this.#outbox.covered(channel, i),
        );
      for (const item of waiting) this.#giveUp(channel, item, refused);
      return;
    }
    const last = view.epochs.at(-1);
    const incarnation = this.#incarnation;
    if (!last || !incarnation) return;
    // An epoch owed, or the one that answered 3 or 4 still the current one: the keeper's, the next rest's.
    if (this.#keeper.owes(channel) || this.#late.get(k) === idKey(last.id)) return;
    const items = this.#outbox.boxes.items(channel);
    const item = items.find(
      (i) =>
        !done?.has(idKey(i.name)) &&
        !this.#outbox.covered(channel, i) &&
        !this.#names.waits(i, items),
    );
    if (!item) return;
    // The blobs go before the message, one in flight; an item built before the relay lost a blob puts it again (SD 5.12 point 3).
    const unput = toPut(item)[0];
    if (unput) {
      this.#putBlob(channel, item, unput, sent, now);
      return;
    }
    if (!item.built) {
      const at = {
        channel,
        epoch: last.id,
        epochKey: view.key as Bytes,
        sender: this.#self,
        incarnation,
      };
      // A registration's note key is in the built bytes alone: the item kept, and stored, holds its own content.
      const content = this.#names.content(item);
      if (content === undefined) return; // the key stopped reading since `waits` asked: the next flush's
      const made = build(this.#platform, this.#run, { ...item, content }, at, SIGN);
      if (!made.ok) return; // no key to sign with: nothing is sent
      if (made.value === "rollover") {
        this.#keeper.roll(channel, last.id);
        return;
      }
      const built = { ...made.value, content: item.content };
      this.#outbox.put(channel, this.#swapped(channel, item, built));
      return; // written before it is submitted
    }
    this.#submit(channel, item, sent, now);
  }

  /** The channels whose put is in flight are told again, for the bar under their message: all of them when the connection ended (the share went back), else those with a chunk written. */
  progressChanged(all: boolean): void {
    for (const p of this.#putting.values())
      if (all || (this.#link.putWritten(p.request) ?? 0) > 0) this.#outbox.touch(p.channel);
  }

  /** Whether an item of `channel`, or the put of its file, is submitted and not answered. */
  busy(channel: Bytes): boolean {
    return this.#flying.has(idKey(channel));
  }

  /** How an item of the outbox of key `k` is drawn: `sent` once the relay gave it result 0, else `waiting`, with the bar of its files. */
  state(k: string, item: OutboxItem): Pick<OutboxView, "state" | "size" | "sent"> {
    const done = this.#accepted.get(k);
    const state = done?.has(idKey(item.name)) ? "sent" : "waiting";
    return { state, ...(state === "waiting" && this.#progress(k, item)) };
  }

  /** The reading is served under `incarnation`: an item not built from here on takes it. */
  served(incarnation: Bytes): void {
    this.#incarnation = incarnation;
  }

  /** A rest once loaded: what was not read back, late or stuck may be sent again; `readable` says whether the channel of a key is still read. */
  rest(readable: (key: string) => boolean): void {
    // A channel that is not readable is never read back: what the relay accepted stays accepted, or each rest would send it again.
    for (const c of this.#outbox.boxes.channels())
      if (this.#accepted.has(idKey(c)) && readable(idKey(c))) this.#outbox.touch(c); // back to waiting: the screen is told
    for (const key of this.#accepted.keys()) if (readable(key)) this.#accepted.delete(key); // what the pass did not read back is sent again, as the same bytes
    this.#late.clear();
    this.#stuck.clear();
    this.#reput.clear();
  }

  /** Another incarnation: what was sent is not pending. */
  rewind(): void {
    this.#putting.clear();
    this.#flying.clear(); // what was sent under the old incarnation is not pending under the new: its answer frees nothing
  }

  // `size` and `sent` of a waiting item with files: the files the relay accepted, and the put in flight up to one byte short, so a full bar means every blob was accepted.
  #progress(k: string, item: OutboxItem): { size: number; sent: number } | undefined {
    if (!item.files.length) return undefined;
    const p = this.#putting.get(k);
    const own = p && p.name === idKey(item.name) ? p : undefined;
    let [size, sent] = [0, 0];
    for (const f of item.files) {
      size += f.blob.length;
      if (f.put) sent += f.blob.length;
      else if (own?.file === idKey(f.id))
        sent += Math.min(this.#link.putWritten(own.request) ?? 0, f.blob.length - 1);
    }
    return { size, sent };
  }

  // A blob of `item` put, one in flight; the message follows once every blob is accepted.
  #putBlob(
    channel: Bytes,
    item: OutboxItem,
    file: OutboxItem["files"][number],
    sent: Effect[],
    now: number,
  ): void {
    const put = this.#link.putBlob(file.id, file.blob, now);
    if (typeof put === "string") return; // `busy`: the link is final
    const k = idKey(channel);
    this.#flying.set(k, put.request);
    this.#putting.set(k, {
      channel,
      request: put.request,
      name: idKey(item.name),
      file: idKey(file.id),
    });
    this.#onAnswer(put.request, (code) => {
      if (this.#flying.get(k) !== put.request) return; // sent under an earlier incarnation
      this.#flying.delete(k);
      this.#putting.delete(k);
      const held = this.#held(channel, item);
      if (!held) return; // dropped meanwhile
      if (code === "unanswered")
        this.#stuck.add(k); // put again at the next rest
      else if (code === 0) {
        // The mark lives in memory with the item, which is never written: no write follows (D1). The bar is told.
        this.#outbox.mark(channel, this.#swapped(channel, held, putAccepted(held, file.id)));
      } else this.#giveUp(channel, held, code); // too large (8) or refused: not delivered
    });
    sent.push(...put.effects);
  }

  // A built item of `channel` submitted as the same bytes, one in flight.
  #submit(channel: Bytes, item: OutboxItem, sent: Effect[], now: number): void {
    const k = idKey(channel);
    const { signed, signature } = item.built as NonNullable<OutboxItem["built"]>;
    const kind = item.type === DELETION_TYPE ? ITEM.deletion : ITEM.message;
    const send = this.#give(kind, signed, signature, now);
    if (send === "busy") return;
    if (!send) {
      this.#giveUp(channel, item); // a frame past the limit: not deliverable, whatever the relay would say
      return;
    }
    this.#flying.set(k, send.request);
    this.#onAnswer(send.request, (code) => this.#answered(channel, item, send.request, code));
    sent.push(...send.effects);
  }

  // The relay's result for an item: kept until read back, built again in the next epoch, or not delivered.
  #answered(channel: Bytes, item: OutboxItem, request: number, code: number | "unanswered"): void {
    const k = idKey(channel);
    if (this.#flying.get(k) !== request) return; // sent under an earlier incarnation: nothing waits for it
    this.#flying.delete(k);
    this.#putting.delete(k);
    if (rowOf(item) === "device") this.#note({ do: "device-name-answered", name: item.name, code });
    const held = this.#held(channel, item);
    if (!held) return; // read back meanwhile
    if (code === "unanswered") {
      this.#stuck.add(k); // sent again at the next rest
      return;
    }
    // Messages design 10: a code that cannot change (1, 2, 5, 8, 9) drops a deletion; 12 (its channel is deleted) and any other leave it until a deletion read covers it, sent again at the next rest.
    if (held.type === DELETION_TYPE && code !== 0) {
      if ([1, 2, 5, 8, 9].includes(code)) this.#giveUp(channel, held, code);
      else this.#stuck.add(k);
      return;
    }
    if (code === 0) {
      this.#accepted.set(k, (this.#accepted.get(k) ?? new Set<string>()).add(idKey(item.name)));
      this.#outbox.touch(channel);
    } else if (code === 3 || code === 4) {
      const built = decodeMessage((held.built as NonNullable<OutboxItem["built"]>).signed);
      if (built.ok) this.#late.set(k, idKey(built.value.header.epoch)); // the epoch it was built in, not the current one
      this.#outbox.put(channel, this.#swapped(channel, held, rebuild(held)));
    } else if (code === 1 || code === 5 || code === 8 || (code === 9 && held.files.length))
      this.#giveUp(channel, held, code); // 9: a blob the sequence no longer wants (SD 5.12 point 3)
    else if (code === 7 && held.files.length && !this.#reput.has(idKey(held.name))) {
      // The relay dropped an unnamed blob: put again, then the same bytes go (SD 5.12 point 3).
      this.#reput.add(idKey(held.name));
      this.#outbox.mark(channel, this.#swapped(channel, held, putAgain(held))); // the bar goes back to 0
    } else if (code === 12) {
      // Answered deleted. The reading may hold a deletion the outbox has not applied yet (read in the same chunk, or a chain a `got` completed): what the closure that decides what is hidden covers leaves first, fed and silent, as at a deletion read (3.6 point 3).
      const all = this.#outbox.boxes.items(channel);
      const { kept } = dropCovered(this.#reading.deleted.decided, channel, this.#self, all);
      if (kept.length !== all.length) this.#outbox.put(channel, kept);
      const items = this.#outbox.boxes.items(channel);
      const still = this.#held(channel, item);
      if (still && this.#judgeCovers(channel, still)) {
        // Only the judge closure covers it (3.6 point 2): its chain to a deleted message runs through tombstones or stubs, the relay's word. It leaves as not delivered, told once, and the channel goes on. The items of the outbox that name it leave with it: nothing is fed, since the relay's answer decides nothing the device hides, so a start would not find their chain.
        const chained = chainedTo(items, this.#self, still);
        const gone = items.filter((i) => i === still || chained.includes(i));
        this.#outbox.drop(channel, gone, code);
      } else if (still) this.#stuck.add(k); // sent again at the next rest, until a deletion read covers it
    } else this.#stuck.add(k); // a result no rule here handles: the next rest asks again
  }

  // Messages design 10: `item` is not delivered. A name or a setting goes back to the value in force. A write this
  // device made by itself, which nobody waits for, raises no line.
  #giveUp(channel: Bytes, item: OutboxItem, code?: number): void {
    // Under a deletion it is neither sent nor shown, so nothing is said of it: a refusal of that deletion tells it.
    if (this.#outbox.covered(channel, item)) return;
    if (this.#names.refuse(item)) {
      this.#outbox.put(
        channel,
        this.#outbox.boxes.items(channel).filter((i) => i !== item),
      );
      return;
    }
    if (item.type === DELETION_TYPE) this.#notDeleted(channel, item, code);
    else this.#outbox.drop(channel, [item], code);
  }

  // Messages design 10: a refused deletion hides nothing any more. What it hid is asked again, and what waited under
  // it in the outbox is not delivered.
  #notDeleted(channel: Bytes, item: OutboxItem, code?: number): void {
    const items = this.#outbox.boxes.items(channel);
    const under = items.filter((i) => this.#outbox.covered(channel, i));
    const deletion = deletionOf(item);
    // The sweep's own names what a deletion read hides already: nothing comes back, and nothing is said.
    const { decided } = this.#reading.deleted;
    const silent =
      !!deletion?.targets.length &&
      deletion.targets.every((t) => decided.covers(channel, { sender: t.device, name: t.name }));
    this.#restore(channel, () => {
      if (!silent) this.#outbox.drop(channel, [item], code);
      else
        this.#outbox.put(
          channel,
          items.filter((i) => i !== item),
        );
    });
    // What the relay took, or what the reading holds the header of, is delivered and read back.
    const done = this.#accepted.get(idKey(channel));
    const lost = under.filter(
      (i) =>
        !this.#outbox.covered(channel, i) &&
        !done?.has(idKey(i.name)) &&
        !this.#heads(channel).some(
          ({ h }) => bytesEqual(h.sender, this.#self) && bytesEqual(h.name, i.name),
        ),
    );
    if (lost.length) this.#outbox.drop(channel, lost);
    // The screens let a deleted channel go, so they are told it is back, once no other deletion of it holds.
    if (deletion?.scope === "channel" && !this.#reading.deleted.refuses(channel))
      this.#note({ do: "deliver", out: { do: "channel-back", channel } });
  }

  // The item of the outbox under the name of `item`: another object once a build, a put or an answer changed it.
  #held(channel: Bytes, item: OutboxItem): OutboxItem | undefined {
    return this.#outbox.boxes.items(channel).find((i) => bytesEqual(i.name, item.name));
  }

  // The items of `channel` with `next` in the place of `was`.
  #swapped(channel: Bytes, was: OutboxItem, next: OutboxItem): OutboxItem[] {
    return this.#outbox.boxes.items(channel).map((i) => (i === was ? next : i));
  }

  // Whether the deletions read cover `item` through the judge closure, which grows over tombstone headers too and feeds nothing the others hold.
  #judgeCovers(channel: Bytes, item: OutboxItem): boolean {
    return this.#reading.deleted.covers(
      channel,
      { sender: this.#self, name: item.name, re: item.re },
      item.thread,
      true,
    );
  }
}
