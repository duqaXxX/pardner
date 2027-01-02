/**
 * What `AppLink` keeps of its own, beside `Link`'s (new channel design 3.1): the channel being created,
 * the outbox of each channel and the names not read back. Written whole by the app, as one file.
 * `Boxes` is what is kept, `Outbox` its one writer while the link runs.
 */
import type { AppEffect } from "./app-link-types.ts";
import { bytesEqual, isBytes, isRecord, isSignature, sized } from "./bytes.ts";
import type { Deleted } from "./deleted.ts";
import { decodeDeletion } from "./deletion.ts";
import { idKey } from "./device-log.ts";
import { type ItemHead, mayQueue, rowOf } from "./items.ts";
import { decodeMessage, type MessageHeader, type Reference } from "./messages.ts";
import { DELETION_TYPE, deletionItem, deletionOf, type OutboxItem, readBack } from "./outbox.ts";
import type { Bytes } from "./platform.ts";
import { readName, readPersonProfile, readSidebar } from "./profile.ts";
import { TABLE } from "./table.ts";

/** The rows whose pending entry is kept: a name, the person's profile and their sidebar. */
export type PendingRow = "channel-name" | "person" | "device" | "sidebar";

/** A name the person set that this device has not read back (names design 4.4): its message name is chosen when it is set, and only a read-back of a message under it clears it. A channel's carries its `channel`; the person's and the device's go into the space. */
export interface PendingName {
  row: PendingRow;
  channel?: Bytes | undefined;
  name: Bytes;
  content: string;
  /** The first app's name asked at setup, dropped once the person has named themselves since (4.2). */
  setup: boolean;
  /** A device's name set by a rename, whose push registration is not decided yet: the write puts in the one read back (push design 5). Without it, what `content` holds stands, none included. */
  pushUndecided?: boolean | undefined;
  /** A sidebar the app wrote by itself, which the person never made: losing it raises no line (push design 6). */
  unseen?: boolean | undefined;
}

/** The app outbox as the store keeps it: entry 0 of the channel being created, entry 0 of the person's space while it is made (a slot of its own, so it never blocks a new channel), and each channel's items with their built bytes. */
export interface AppOutbox {
  pending: { signed: Bytes; sig: Bytes } | null;
  space?: { signed: Bytes; sig: Bytes } | null;
  channels: { channel: Bytes; items: OutboxItem[] }[];
  names?: PendingName[];
}

/** An item as a screen draws it: `waiting` for the relay, `sent` (the relay holds it, not read back yet), or `refused` (not delivered, gone from the outbox). */
export interface OutboxView extends ItemHead {
  name: Bytes;
  to: Bytes | undefined;
  re: Reference | undefined;
  thread: Reference | undefined;
  /** The text the owner wrote, as the body's JSON: held in memory by a screen, on disk already in the outbox. */
  content: string;
  /** The files it carries, by name and type: never a key (attachments design M6). */
  files: { name: string; type: string }[];
  state: "waiting" | "sent" | "refused";
  /** On a `refused` item: the relay's result, when one refused it. */
  code?: number;
  /** On a refused deletion: the messages it named; none for the deletion of a channel. */
  targets?: Reference[];
  /** On a `waiting` item with files: the sealed bytes of its files, and how many of them the relay took or the network stack wrote. `sent` reaches `size` only once the relay accepted every blob. */
  size?: number;
  sent?: number;
}

/**
 * The item a stored value holds, or `undefined` when it lacks the shapes `queue` and `build` need: a stored value is the
 * file's, not ours, and a wrong one would throw in every later call. So is one the app `self` may not queue; no channel is
 * read at a load, so its class is the one its row asks, which `queue` checked. A null optional field is absent, as an
 * omitted one.
 */
function clean(raw: unknown, channel: Bytes, self: Bytes): OutboxItem | undefined {
  if (!isRecord(raw)) return undefined;
  const { name, type, topic, closes, to, re, thread, content, files, incarnation, built } = raw;
  if (type === DELETION_TYPE) return cleanDeletion(raw, channel);
  const ref = isRecord(re) ? { device: re.device, name: re.name } : undefined;
  const root = isRecord(thread) ? { device: thread.device, name: thread.name } : undefined;
  // Damaged built bytes leave the item unbuilt: the relay would refuse them, and the item would not be delivered.
  // Built again under a new run, an item the relay had already placed is placed twice (it keys a copy by
  // sender, run and counter): rare, since it needs bytes damaged after they were accepted.
  const own = (b: unknown): b is { signed: Bytes; signature: Bytes } => {
    if (!sized(name, 16) || !isRecord(b) || !isBytes(b.signed) || !isSignature(b.signature))
      return false;
    const m = decodeMessage(b.signed);
    return m.ok && bytesEqual(m.value.header.name, name as Bytes);
  };
  const b = own(built) ? { signed: built.signed, signature: built.signature } : undefined;
  const item = {
    name: name as Bytes,
    type: type as number,
    topic: topic as number,
    closes: closes as boolean,
    to: (to ?? undefined) as Bytes | undefined,
    re: ref as Reference | undefined,
    thread: root as Reference | undefined,
    content: content as string,
    files: [],
    incarnation: (incarnation ?? undefined) as Bytes | undefined,
    built: b as OutboxItem["built"],
  };
  const writable = () => {
    const row = rowOf(item);
    const space = row !== undefined && TABLE[row].place === "space";
    return mayQueue(item, { sender: self, by: "app", space });
  };
  const ok =
    sized(name, 16) &&
    typeof type === "number" &&
    typeof topic === "number" &&
    typeof closes === "boolean" &&
    typeof content === "string" &&
    Array.isArray(files) &&
    files.length === 0 && // an item with files is never written (attachments design D1): none is loaded
    (to == null || sized(to, 32)) &&
    (re == null || (ref !== undefined && sized(ref.device, 32) && sized(ref.name, 16))) &&
    (thread == null || (root !== undefined && sized(root.device, 32) && sized(root.name, 16))) &&
    (incarnation == null || sized(incarnation, 16)) &&
    writable();
  return ok ? item : undefined;
}

/**
 * The deletion a stored value holds (design 3.1): signed once when the owner asked, so it is kept only with
 * its built bytes, which decode as a deletion of this name in `channel`, the outbox it is stored in. It has no
 * body, files, `to` or `re`.
 */
function cleanDeletion(raw: Record<string, unknown>, channel: Bytes): OutboxItem | undefined {
  const { name, built } = raw;
  if (
    !sized(name, 16) ||
    !isRecord(built) ||
    !isBytes(built.signed) ||
    !isSignature(built.signature)
  )
    return undefined;
  const d = decodeDeletion(built.signed);
  if (!d.ok || !bytesEqual(d.value.name, name as Bytes) || !bytesEqual(d.value.channel, channel))
    return undefined;
  return deletionItem(name as Bytes, built.signed, built.signature as Bytes);
}

/** The pending name a stored value holds, or `undefined` when it is not one; a sidebar (sections design 3) or a profile (person profile design 3) is kept when its content reads. */
function cleanName(raw: unknown): PendingName | undefined {
  if (!isRecord(raw)) return undefined;
  const { row, channel, name, content, setup, pushUndecided, unseen } = raw;
  const named = row === "channel-name";
  const arranged = row === "sidebar";
  const ok =
    (named || arranged || row === "person" || row === "device") &&
    sized(name, 16) &&
    typeof content === "string" &&
    (arranged
      ? readSidebar(content).ok
      : row === "person"
        ? readPersonProfile(content).ok
        : readName(row, content).ok) &&
    (named ? sized(channel, 32) : channel == null) &&
    typeof setup === "boolean" &&
    (!arranged || setup === false); // a sidebar is never a setup name
  return ok
    ? {
        row: row as PendingRow,
        channel: (channel ?? undefined) as Bytes | undefined,
        name: name as Bytes,
        content,
        setup,
        ...(row === "device" && pushUndecided === true && { pushUndecided }),
        ...(arranged && unseen === true && { unseen }),
      }
    : undefined;
}

/** The app outbox in memory: what the store held, cleaned at load. `Outbox` alone changes it. */
export class Boxes {
  pending: AppOutbox["pending"];
  space: AppOutbox["pending"];
  names: PendingName[] = [];
  #items = new Map<string, { channel: Bytes; items: readonly OutboxItem[] }>();

  /**
   * Takes what the store of the app `self` holds and drops what does not have the shape of a stored value, never throwing: a bad entry,
   * item or channel is not kept. A missing optional field is omitted or null, both read as absent.
   */
  constructor(stored: AppOutbox | undefined, self: Bytes) {
    const p: unknown = stored?.pending;
    this.pending =
      isRecord(p) && isBytes(p.signed) && isSignature(p.sig) ? (p as Boxes["pending"]) : null;
    const h: unknown = stored?.space;
    this.space =
      isRecord(h) && isBytes(h.signed) && isSignature(h.sig) ? (h as Boxes["space"]) : null;
    const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
    for (const c of list(stored?.channels))
      if (isRecord(c) && sized(c.channel, 32))
        this.set(
          c.channel as Bytes,
          list(c.items).flatMap((i) => clean(i, c.channel as Bytes, self) ?? []),
        );
    this.names = list(stored?.names).flatMap((n) => cleanName(n) ?? []);
  }

  /** The channels that hold items. */
  channels(): Bytes[] {
    return [...this.#items.values()].map((c) => c.channel);
  }
  /** The items of `channel`, oldest first. */
  items(channel: Bytes): readonly OutboxItem[] {
    return this.#items.get(idKey(channel))?.items ?? [];
  }
  /** An empty list removes the channel. */
  set(channel: Bytes, items: readonly OutboxItem[]): void {
    if (items.length) this.#items.set(idKey(channel), { channel, items });
    else this.#items.delete(idKey(channel));
  }
  /** What the store writes: a copy, not changed by what follows. An item with files stays in memory: no file key or byte reaches the disk (attachments design D1). */
  snapshot(): AppOutbox {
    const channels = [...this.#items.values()].map((c) => ({
      channel: c.channel,
      items: c.items.filter((i) => !i.files.length),
    }));
    return {
      pending: this.pending,
      ...(this.space && { space: this.space }),
      channels: channels.filter((c) => c.items.length),
      ...(this.names.length && { names: [...this.names] }),
    };
  }
}

/** What a part reads of `Boxes`: a change goes through `Outbox`, whose method says whether it is stored and whether it is told. */
type BoxesView = Pick<Boxes, "channels" | "items" | "snapshot"> & {
  readonly pending: AppOutbox["pending"];
  readonly space: AppOutbox["pending"];
  readonly names: readonly PendingName[];
};

/** What `Outbox` receives of the link: `boxes` is what the store held. */
interface OutboxLink {
  self: Bytes;
  reading: { deleted: Pick<Deleted, "covers" | "release"> };
  boxes: Boxes;
}

const view = ({ name, type, topic, closes, to, re, thread, content, files }: OutboxItem) => ({
  name,
  type,
  topic,
  closes,
  to,
  re,
  thread,
  content,
  files: files.map((f) => ({ name: f.name, type: f.type })),
});

/** The app's own outbox while the link runs (new channel design 3): its state, its one write, and what the screens are told of it. */
export class Outbox {
  #self: Bytes;
  #reading: OutboxLink["reading"];
  #boxes: Boxes;
  #writing: AppOutbox | undefined; // the write the store has not answered: no other is emitted, and no send that depends on it
  #dirty = false; // the outbox changed and no write holds it yet
  #failed = false; // a write failed: nothing is created or sent
  #changed = new Map<string, Bytes>(); // the channels whose items changed in this call
  #refused = new Map<string, { item: OutboxItem; code: number | undefined }[]>(); // the items dropped as not delivered in this call, told once

  constructor({ self, reading, boxes }: OutboxLink) {
    this.#self = self;
    this.#reading = reading;
    this.#boxes = boxes;
  }

  /** What is kept, to read. */
  get boxes(): BoxesView {
    return this.#boxes;
  }
  /** Whether a write failed. */
  get failed(): boolean {
    return this.#failed;
  }
  /** Whether no change waits for the store: none unwritten, no write unanswered, none failed. */
  get settled(): boolean {
    return !this.#dirty && !this.#writing && !this.#failed;
  }

  /** Whether the own message named `name` is kept here until it is read back. */
  awaits(name: Bytes): boolean {
    const kept = [
      ...this.#boxes.channels().flatMap((c) => this.#boxes.items(c)),
      ...this.#boxes.names,
    ];
    return kept.some((i) => bytesEqual(i.name, name));
  }

  // The outbox's changes come before the next flush, which runs on every call: the one place its state is read from the reading.
  /** The items of `channel` are now `items`: stored and told. */
  put(channel: Bytes, items: readonly OutboxItem[]): void {
    // A deletion that leaves the outbox, read back or not, no longer hides anything (design 3.8, D7).
    for (const i of this.#boxes.items(channel))
      if (i.type === DELETION_TYPE && !items.some((j) => bytesEqual(j.name, i.name)))
        this.#reading.deleted.release(channel, i.name);
    this.mark(channel, items);
    this.#dirty = true;
  }
  /** As `put`, told and not stored: for a mark that lives in memory, on items never written (attachments design D1). */
  mark(channel: Bytes, items: readonly OutboxItem[]): void {
    this.#boxes.set(channel, items);
    this.touch(channel);
  }
  /** The items of `channel` go, stored and not told. */
  discard(channel: Bytes): void {
    this.#boxes.set(channel, []);
    this.#dirty = true;
  }
  /** The pending names are now `names`: stored. */
  setNames(names: PendingName[]): void {
    this.#boxes.names = names;
    this.#dirty = true;
  }
  /** The pending names of `channel` go, stored: a channel that is gone keeps none (invariant 3). */
  dropNames(channel: Bytes): void {
    const names = this.#boxes.names.filter((n) => !n.channel || !bytesEqual(n.channel, channel));
    if (names.length !== this.#boxes.names.length) this.setNames(names);
  }
  /** The entry 0 of the channel being created (`pending`) or of the person's space (`space`) is now `entry`: stored. */
  setEntry(slot: "pending" | "space", entry: AppOutbox["pending"]): void {
    this.#boxes[slot] = entry;
    this.#dirty = true;
  }
  /** `gone` leave `channel` as not delivered, on the relay's result `code` when one refused them, and the screen is told once (messages design 10). */
  drop(channel: Bytes, gone: readonly OutboxItem[], code?: number): void {
    const k = idKey(channel);
    this.#refused.set(k, [
      ...(this.#refused.get(k) ?? []),
      ...gone.map((item) => ({ item, code })),
    ]);
    this.put(
      channel,
      this.#boxes.items(channel).filter((i) => !gone.includes(i)),
    );
  }
  /** `channel` is told again, with nothing changed in what is kept. */
  touch(channel: Bytes): void {
    this.#changed.set(idKey(channel), channel);
  }

  /**
   * Whether a deletion, held or read, covers `item`, a message of `channel`: it is neither sent nor shown. A held one
   * keeps it here, and a refusal of the deletion finds it (messages design 10).
   */
  covered(channel: Bytes, { type, name, re, thread }: OutboxItem): boolean {
    return (
      type !== DELETION_TYPE &&
      this.#reading.deleted.covers(channel, { sender: this.#self, name, re }, thread)
    );
  }
  /** What was dropped under `name` in this call was delivered: nothing is told of it (messages design 10). */
  forget(channel: Bytes, name: Bytes): void {
    const k = idKey(channel);
    const refused = this.#refused.get(k);
    if (refused)
      this.#refused.set(
        k,
        refused.filter(({ item }) => !bytesEqual(item.name, name)),
      );
  }

  /** A message of this device read back leaves its outbox (SD 5.6), by name, and so does the pending name under it. */
  readBack(h: MessageHeader): void {
    if (bytesEqual(h.sender, this.#self)) this.forget(h.channel, h.name);
    const held = this.#boxes.items(h.channel);
    const rest = readBack([...held], this.#self, h);
    if (rest.length !== held.length) this.put(h.channel, rest);
    // Cleared only by a message of this device under the pending message name, never by the name's value (names design 4.4).
    const names = this.#boxes.names;
    if (!bytesEqual(h.sender, this.#self) || !names.some((n) => bytesEqual(n.name, h.name))) return;
    this.#boxes.names = names.filter((n) => !bytesEqual(n.name, h.name));
    this.#dirty = true;
  }

  /**
   * The items of each channel that changed in this call, and the ones dropped as not delivered, once; `state`
   * says how an item still kept in the channel of key `key` is drawn.
   */
  told(
    state: (key: string, item: OutboxItem) => Pick<OutboxView, "state" | "size" | "sent">,
  ): AppEffect[] {
    const fx = [...this.#changed].map(([k, channel]): AppEffect => {
      // A deletion is no message: no screen draws it as one, unless it was refused.
      const items = this.#boxes
        .items(channel)
        .filter((i) => i.type !== DELETION_TYPE && !this.covered(channel, i))
        .map((i) => ({ ...view(i), ...state(k, i) }));
      const refused = (this.#refused.get(k) ?? []).map(({ item, code }) => ({
        ...view(item),
        state: "refused" as const,
        ...(code !== undefined && { code }),
        ...(item.type === DELETION_TYPE && { targets: deletionOf(item)?.targets ?? [] }),
      }));
      return { do: "outbox", channel, items: [...items, ...refused] };
    });
    this.#changed.clear();
    this.#refused.clear();
    return fx;
  }

  /** The store's answer to the last `write`: `false` when it failed, after which none follows. */
  written(ok: boolean): void {
    this.#writing = undefined;
    if (!ok) this.#failed = true;
  }

  // The write of the app outbox when it changed, at the end of a list that holds no `persist`; none while one is held or after one failed,
  // nor while a name it dropped is not stored: a stop between the two would lose what names it (stub headers design 2.5).
  /** The `write` owed, if any: `blocked` is asked only when a change waits and could be written. */
  write(blocked: () => boolean): AppEffect[] {
    if (!this.#dirty || this.#writing || this.#failed || blocked()) return [];
    this.#dirty = false;
    this.#writing = this.#boxes.snapshot();
    return [{ do: "write", outbox: this.#writing }];
  }
}
