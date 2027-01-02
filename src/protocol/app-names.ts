/**
 * The names of the app's link (names design 3, 4): the names fold and what the screens were told of it, the names, sections and profile the person
 * sets, and the pending entries written into their channels. The public calls, their contracts and the order of a list are `AppLink`'s.
 */
import type {
  AppEffect,
  ArrangeAnswer,
  ArrangementShown,
  NameShown,
  ProfileAnswer,
  ProfileWrite,
  PushState,
  SendError,
} from "./app-link-types.ts";
import type { Outbox, PendingName, PendingRow } from "./app-outbox.ts";
import { type ArrangeAct, applyAct } from "./arrangement-act.ts";
import { bytesEqual, isBytes, toHex } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import { deviceId } from "./ids.ts";
import { head, rowOf, writeItem } from "./items.ts";
import type { Link } from "./link.ts";
import type { MessageHeader } from "./messages.ts";
import { notifyToggles } from "./notify-toggles.ts";
import { type OutboxItem, queue } from "./outbox.ts";
import type { Bytes, Platform } from "./platform.ts";
import {
  type Arrangement,
  encodeName,
  encodePersonProfile,
  isNameRow,
  isSettingRow,
  Names,
  type PersonProfile,
  readName,
  readPersonProfile,
  readPush,
  readSidebar,
  type SettingRow,
  type Standing,
  withNoteKey,
  withoutNoteKey,
} from "./profile.ts";
import { checkPersonName, nameFits, readableIcon } from "./profile-rules.ts";
import { NOTE_KEY, type PushRegistration } from "./push.ts";
import type { Reading } from "./reading.ts";
import type { Result } from "./result.ts";
import { Told } from "./told.ts";

/** What a rewind's `profile-write` carries before any was told: no profile to change, nothing pending. */
const NO_PROFILE_WRITE: ProfileWrite = {
  current: false,
  behind: false,
  base: false,
  pending: null,
};

// Whether two pictures are the same bytes, or both none.
const sameIcon = (a: Bytes | null | undefined, b: Bytes | null | undefined): boolean =>
  a && b ? bytesEqual(a, b) : !a && !b;

/** What a name is told of: a channel, the person or a device, by the row of its name. */
type Named = Pick<NameShown, "row" | "target">;

/** A name as the screens show it, with the picture of the person's. */
type Shown = { name: string; icon: Bytes | null };

// What makes a told name differ from the one before.
const encodeShown = ({ name, icon }: Shown): string => JSON.stringify([name, icon && toHex(icon)]);

/** What `AppNames` receives of the link. */
interface NamesLink {
  platform: Platform;
  person: Bytes;
  self: Bytes;
  state(): Link["state"];
  outbox: Pick<Outbox, "boxes" | "failed" | "put" | "setNames">;
  reading: Pick<Reading, "channel" | "channels" | "devices" | "space">;
  ownName: string | undefined;
  typedName: string | undefined;
  noteKey?: (() => Bytes | undefined) | undefined;
}

/** What stands of the person's sidebar and profile, taken once for a list. */
interface Settings {
  arrangement: Standing<Arrangement>;
  profile: Standing<PersonProfile>;
}

/** The names the screens are told, and the ones the person sets until they are read back. */
export class AppNames {
  #platform: Platform;
  #person: Bytes;
  #self: Bytes;
  #state: NamesLink["state"];
  #outbox: NamesLink["outbox"];
  #reading: NamesLink["reading"];
  #names = new Names();
  #shown = new Told<Shown, Named>(({ row, target }) => `${row} ${idKey(target)}`); // the names last told to the app, by row and target
  #ownName: string | undefined;
  #typedName: string | undefined;
  #noteKey: NamesLink["noteKey"];
  #nameRefused = false; // the relay refused a name on this connection (messages design 10): the app writes none by itself until the next connection or incarnation
  #written = new Set<string>(); // the message names queued on this connection (4.3)
  #reached = false; // the reading reached rest on this connection (sections design 3.1): a push keeps it; a drop, a rewind and any reading state but reading and rest clear it
  #asksBeside = true; // the `askBeside` of the tree last shown while current: what clears `#reached` leaves it
  #arrangementTold: ArrangementShown = {
    sections: null,
    panels: null,
    askBeside: true,
    current: false,
    behind: false,
  }; // as last told to the app
  #profileWriteTold: ProfileWrite | null = null; // as last told to the app; null until the first view after a link is made, which always tells (person profile design 4.1)
  #rechecking = false; // a rewind began and the pass has not reached rest: the tree told stands until then (sections design 4.1)
  #arrangementRefused = false; // the same for a sidebar, a mark of its own (sections design 5)

  constructor({ platform, person, self, state, outbox, reading, ...o }: NamesLink) {
    this.#platform = platform;
    this.#person = person;
    this.#self = self;
    this.#state = state;
    this.#outbox = outbox;
    this.#reading = reading;
    this.#ownName = o.ownName;
    this.#typedName = o.typedName;
    this.#noteKey = o.noteKey;
  }

  /** The Panels channel last told, in hex. */
  get panels(): string | null {
    return this.#arrangementTold.panels;
  }

  /** What a prompt is sent with (#682): false only as last read while current, which this device's own change is. */
  get askBeside(): boolean {
    return this.#asksBeside;
  }

  /** Whether a rewind's pass has not reached rest: what was told stands until it does. */
  get rechecking(): boolean {
    return this.#rechecking;
  }

  /** The name of a conversation channel. */
  channel(id: Bytes): string | undefined {
    return this.#names.channel(id);
  }

  /** The name of `device`, from the person's space. */
  device(device: Bytes): string | undefined {
    const space = this.#reading.space();
    return space && this.#names.device(space, device);
  }

  /**
   * A name message once opened: kept by `Names`, and told to the screens (a message that opens in a later call, once its key arrives, is told then).
   * A body that did not open touches no name (`Names.takeOpened`).
   */
  take(position: number, h: MessageHeader, body: Result<{ content: string }>): void {
    this.#names.takeOpened(position, h, body);
    if (body.ok) this.#touchName(h);
  }

  /** A name or a sidebar that passed the check, opened or not: its header places the first copy of its name (names design 3). Any other message does nothing. */
  see(position: number, h: MessageHeader): void {
    this.#names.see(position, h);
    this.#touchName(h);
  }

  #touchName(h: MessageHeader): void {
    const row = rowOf(h);
    if (!isNameRow(row)) return;
    const target = row === "channel-name" ? h.channel : row === "person" ? this.#person : h.sender;
    this.#shown.touch({ row: row as NameShown["row"], target });
  }

  // Whether this device is the person's first: entry 0 of its log names it.
  #first(): boolean {
    const g = this.#reading.devices[0]?.entry;
    return g?.kind === "genesis" && bytesEqual(deviceId(this.#platform, g.device), this.#self);
  }

  /** A new connection: no name was refused or queued on it, and it has not reached rest. */
  connected(): void {
    this.#reached = false;
    this.#arrangementRefused = false;
    this.#nameRefused = false;
    this.#written.clear();
  }

  /** The connection ended or the reading stopped: what was read is current no longer. */
  unreached(): void {
    this.#reached = false;
  }

  /** The reading reached rest: it is current, and the names shown before a rewind are checked again. */
  rest(): void {
    this.#reached = true;
    this.#rechecking = false;
    this.#shown.rested();
  }

  /** Another incarnation: the names are read again from the start, and what was told stands until the rest. */
  rewind(): void {
    this.connected();
    this.#names = new Names();
    this.#rechecking = true;
    this.#shown.rewound();
  }

  /** `setName` but for its list: the message name of the pending name, or the refusal. */
  set(row: NameShown["row"], target: Bytes | undefined, text: string): Bytes | SendError {
    if (this.#outbox.failed) return "not-ready";
    const named = row === "channel-name";
    if (!named && row !== "device") return "bad-input";
    const view = target && this.#reading.channel(target);
    if (named && (!view || view.space || !target)) return "not-member";
    const same = (n: PendingName) =>
      n.row === row && (!named || bytesEqual(n.channel as Bytes, target as Bytes));
    const old = this.#outbox.boxes.names.find(same);
    // A rename keeps this device's push registration (push design 5): a pending entry that has decided it keeps its own, a removal
    // included. Else it is not decided here, since the space may not be read yet: `write` takes the one read back.
    const pushUndecided = !named && (!old || old.pushUndecided);
    const push = !named && old ? this.#registered(old.content) : undefined;
    let content: string;
    try {
      content = withoutNoteKey(encodeName(row, text, push));
    } catch {
      return "bad-input";
    }
    if (old) this.#unqueue(old, named ? old.channel : this.#reading.space());
    return this.hold(
      {
        row,
        channel: named ? target : undefined,
        content,
        ...(pushUndecided && { pushUndecided }),
      },
      this.#outbox.boxes.names.filter((n) => !same(n)),
    );
  }

  // The replaced name's item goes out of the outbox unless it was built: a built one may be in flight (names design 4.4).
  #unqueue(old: PendingName, where: Bytes | undefined): void {
    if (!where) return;
    this.#outbox.put(
      where,
      this.#outbox.boxes.items(where).filter((i) => !bytesEqual(i.name, old.name) || i.built),
    );
  }

  /**
   * `setPush` but for its list (iPhone push design 6): this device's registration, or none, kept pending beside the name its
   * pending entry holds, else the one read back. It never invents a name: with neither, `not-ready`.
   */
  setPush(push: PushRegistration | undefined): Bytes | SendError {
    if (this.#outbox.failed) return "not-ready";
    const old = this.#entries("device").at(-1);
    const pending = old && readName("device", old.content);
    const name = pending?.ok ? pending.value : this.device(this.#self);
    if (name === undefined) return "not-ready";
    let content: string;
    try {
      content = withoutNoteKey(encodeName("device", name, push));
    } catch {
      return "bad-input";
    }
    if (old) this.#unqueue(old, this.#reading.space());
    return this.hold(
      { row: "device", content },
      this.#outbox.boxes.names.filter((n) => n.row !== "device"),
    );
  }

  /** What the registration is judged on (iPhone push design 6): as read back, as pending, and whether the relay refused a name. */
  push(): Pick<PushState, "registration" | "pending" | "refused"> {
    const space = this.#reading.space();
    // An entry with its registration still undecided takes the one read back.
    const entry = this.#entries("device")
      .filter((n) => !n.pushUndecided)
      .at(-1);
    return {
      registration: space && this.#names.push(space, this.#self),
      pending: entry && { name: entry.name, registration: this.#registered(entry.content) },
      refused: this.#nameRefused,
    };
  }

  // The registration a stored content holds, with the note key its message would take: zeros while there is none, which equal no phone's key.
  #registered(content: string): PushRegistration | undefined {
    const key = () => this.#noteKey?.() ?? new Uint8Array(NOTE_KEY);
    return readPush(withNoteKey(content, key) as string);
  }

  /** What the message of `item` says as it is built (keys design 7): a registration takes its note key then. `undefined` while there is none to take. */
  content(item: OutboxItem): string | undefined {
    return rowOf(item) === "device" ? withNoteKey(item.content, this.#noteKey) : item.content;
  }

  /** A name to send is kept after `beside`, the entries that stay, under a fresh message name, which is returned. */
  hold(
    entry: Omit<PendingName, "name" | "setup"> & { setup?: boolean },
    beside: readonly PendingName[] = this.#outbox.boxes.names,
  ): Bytes {
    const name = this.#platform.random(16);
    this.#outbox.setNames([...beside, { setup: false, ...entry, name }]);
    return name;
  }

  // The person's sidebar as `Names` reads the space.
  #arrangement(): Standing<Arrangement> {
    const space = this.#reading.space();
    return space ? this.#names.arrangement(space) : { waiting: false };
  }

  // The person's profile, the same way.
  #profile(): Standing<PersonProfile> {
    const space = this.#reading.space();
    return space ? this.#names.profile(space) : { waiting: false };
  }

  /** Both as the reading has them now: what `writeTold` reads. */
  settings(): Settings {
    return { arrangement: this.#arrangement(), profile: this.#profile() };
  }

  /**
   * Sections design 3.1, person profile design 3.1: the reading reached rest on this connection (`#reached`), and no first copy of the
   * setting's kind waits for its key, earlier or later than what is read (condition 2).
   */
  #current({ waiting }: Standing<unknown>): boolean {
    const state = this.#state();
    return this.#reached && (state === "reading" || state === "rest") && !waiting;
  }

  // The pending entries of `row`, in the order they were made.
  #entries(row: PendingRow): PendingName[] {
    return this.#outbox.boxes.names.filter((n) => n.row === row);
  }

  // The sidebar this device shows and makes an act over (sections design 4): its own pending one first, else the one that stands.
  #shownArrangement({ value }: Standing<Arrangement>): Arrangement | undefined {
    const own = this.#entries("sidebar").at(-1);
    const read = own && readSidebar(own.content);
    return read?.ok ? read.value : value;
  }

  // Person profile design 4: this device's latest pending profile entry that is no setup one, else its setup name while no profile stands.
  #pendingProfile({ value }: Standing<PersonProfile>): PersonProfile | undefined {
    const mine = this.#entries("person");
    const entry = mine.filter((n) => !n.setup).at(-1) ?? (value ? undefined : mine.at(-1));
    const read = entry && readPersonProfile(entry.content);
    return read?.ok ? read.value : undefined;
  }

  /**
   * Whether `item`, of a channel's `items`, stays where it is for now: a pending entry's item while an earlier entry of its row goes
   * first, and a registration not built yet while there is no note key for it.
   */
  waits(item: OutboxItem, items: readonly OutboxItem[]): boolean {
    if (this.#entryAhead(item, items)) return true;
    return !item.built && this.content(item) === undefined;
  }

  /**
   * Messages design 10: `item` is not delivered. A pending name or setting under it goes, so that the value in force shows again,
   * and the app writes none of its kind by itself on this connection. True when the entry was a write nobody made (push design 6).
   */
  refuse(item: OutboxItem): boolean {
    const row = rowOf(item);
    if (isNameRow(row)) this.#nameRefused = true;
    if (row === "sidebar") this.#arrangementRefused = true;
    const names = this.#outbox.boxes.names;
    const entry = names.find((n) => bytesEqual(n.name, item.name));
    if (!entry) return false;
    this.#outbox.setNames(names.filter((n) => n !== entry));
    return entry.unseen === true;
  }

  // Sections design 3.2, person profile design 3.2: an item of a profile's or a sidebar's entry waits while an earlier pending entry of its row has no item ahead of it.
  #entryAhead(item: OutboxItem, items: readonly OutboxItem[]): boolean {
    const row = rowOf(item);
    if (!isSettingRow(row)) return false;
    const entries = this.#entries(row).map((n) => n.name);
    const own = entries.findIndex((e) => bytesEqual(e, item.name));
    if (own < 0) return false; // an item whose entry is gone waits behind nothing
    const at = items.indexOf(item);
    return entries.slice(0, own).some((e) => {
      const i = items.findIndex((x) => bytesEqual(x.name, e));
      return i < 0 || i > at;
    });
  }

  /** The `arrangement` and the `profile-write` effects, each when it differs from the last told. */
  writeTold({ arrangement, profile }: Settings): AppEffect[] {
    return [...this.#arrangementEffect(arrangement), ...this.#profileWriteEffect(profile)];
  }

  // Once per call, the shown tree and its two flags when any differs from the last told (sections design 4.1). While a rewind's pass has not reached rest, `current` alone is told: the tree stands until the pass has read it again.
  #arrangementEffect(standing: Standing<Arrangement>): AppEffect[] {
    const behind = standing.waiting;
    const current = this.#current(standing);
    const shown = this.#shownArrangement(standing);
    const notify = notifyToggles(shown?.notify);
    const now: ArrangementShown = this.#rechecking
      ? { ...this.#arrangementTold, current }
      : {
          sections: shown
            ? shown.sections.map(({ id, name, channels, parent }) => ({
                id,
                name,
                channels: [...channels],
                parent: parent ?? null,
              }))
            : null,
          panels: shown?.panels ?? null,
          askBeside: shown?.askBeside !== false,
          ...(Object.keys(notify).length > 0 && { notify }),
          current,
          behind,
        };
    // A tree read by a pass not yet at rest may be one a newer tree overrides, so it decides nothing; while one waits for its key the value is unknown, and the bot is left to ask.
    if (current) this.#asksBeside = now.askBeside;
    else if (behind) this.#asksBeside = true;
    if (JSON.stringify(now) === JSON.stringify(this.#arrangementTold)) return [];
    this.#arrangementTold = now;
    return [{ do: "arrangement", ...now }];
  }

  // Once per call, whether a Save can go and what is pending, when any differs from the last told (person profile design 4.1). While a rewind's pass has not reached rest, `current` alone is told, as for the arrangement.
  #profileWriteEffect(standing: Standing<PersonProfile>): AppEffect[] {
    const current = this.#current(standing);
    const pending = this.#pendingProfile(standing);
    const now: ProfileWrite = this.#rechecking
      ? { ...(this.#profileWriteTold ?? NO_PROFILE_WRITE), current }
      : {
          current,
          behind: standing.waiting,
          base: !!(pending ?? standing.value),
          pending: pending ? { name: pending.name, icon: pending.icon } : null,
        };
    const had = this.#profileWriteTold;
    const same =
      had !== null &&
      now.current === had.current &&
      now.behind === had.behind &&
      now.base === had.base &&
      now.pending?.name === had.pending?.name &&
      !now.pending === !had.pending &&
      sameIcon(now.pending?.icon, had.pending?.icon);
    if (same) return [];
    this.#profileWriteTold = now;
    return [{ do: "profile-write", ...now }];
  }

  /** `arrange` but for its list: the message name of the pending entry, or the refusal. */
  arrange(act: ArrangeAct): Bytes | Extract<ArrangeAnswer, string> {
    const r = this.#reading;
    const standing = this.#arrangement();
    if (this.#outbox.failed || !this.#current(standing)) return "not-ready";
    const held = new Set(
      r
        .channels()
        .filter((c) => !r.channel(c)?.space)
        .map(toHex),
    );
    const shown = this.#shownArrangement(standing) ?? { sections: [] };
    const made = applyAct(shown, act, held, () => toHex(this.#platform.random(16)));
    if (typeof made === "string") return made;
    // The app asks for its own write again at each change of the sidebar: one the relay refused would go round without end.
    const own = act.type === "notify" && act.onlyAbsent === true;
    if (own && this.#arrangementRefused) return "nothing";
    let content: string;
    try {
      content = writeItem("sidebar", made);
    } catch {
      return "bad-input"; // the name or a limit
    }
    return this.#storePending("sidebar", content, own);
  }

  // A pending entry of `content` takes the place of those of its row with no item built yet, under a fresh name, which is returned: their items leave the outbox.
  // Push design 6: it is a write nobody made (`own`) only while every one it replaces is.
  #storePending(row: SettingRow, content: string, own = false): Bytes {
    const space = this.#reading.space();
    const built = (n: PendingName) =>
      !!space && this.#outbox.boxes.items(space).some((i) => bytesEqual(i.name, n.name) && i.built);
    const gone = new Set(
      this.#entries(row)
        .filter((n) => !built(n))
        .map((n) => idKey(n.name)),
    );
    if (space)
      this.#outbox.put(
        space,
        this.#outbox.boxes.items(space).filter((i) => !gone.has(idKey(i.name))),
      );
    const unseen = own && this.#entries(row).every((n) => !gone.has(idKey(n.name)) || n.unseen);
    return this.hold(
      { row, content, ...(unseen && { unseen }) },
      this.#outbox.boxes.names.filter((n) => !gone.has(idKey(n.name))),
    );
  }

  /** `setProfile` but for its list: the message name of the pending entry, or the refusal. */
  setProfile(patch: {
    name?: string;
    icon?: Bytes | null;
  }): Bytes | Extract<ProfileAnswer, string> {
    const standing = this.#profile();
    if (this.#outbox.failed || !this.#current(standing)) return "not-ready";
    if (typeof patch !== "object" || patch === null) return "bad-input";
    const has = (k: "name" | "icon") => Object.hasOwn(patch, k);
    const over = this.#pendingProfile(standing) ?? standing.value;
    const name = has("name") ? patch.name : over?.name;
    const icon = has("icon") ? patch.icon : (over?.icon ?? null);
    // No name to start from: a profile needs one, so `setProfile` itself refuses it, not the pane alone.
    if (name === undefined || (has("name") && !checkPersonName(this.#platform, name)))
      return "bad-input";
    if (icon === undefined || (icon !== null && !(isBytes(icon) && readableIcon(icon))))
      return "bad-input";
    let content: string;
    try {
      // What a later version wrote in the profile shown is carried over.
      content = encodePersonProfile({ ...over, name, icon });
    } catch {
      return "bad-input"; // the name or the picture, or a limit
    }
    return this.#storePending("person", content);
  }

  /**
   * At a rest, the pending names are queued as the model's `writeNames` says: a setup name the sequence has since overtaken is
   * dropped, the device's own name is taken when the space holds none, and each name goes once per connection.
   */
  write(): void {
    const r = this.#reading;
    const space = r.space();
    const home = space && r.channel(space);
    const open = !!home?.key && !!home.epochs.at(-1); // the space's first epoch, whose key this device holds
    const boxes = this.#outbox.boxes;
    for (const n of boxes.names.filter((x) => x.setup)) {
      if (!space || !this.#names.personNamedOtherwise(space, n.name)) continue;
      this.#outbox.setNames(boxes.names.filter((x) => x !== n));
      this.#outbox.put(
        space,
        boxes.items(space).filter((i) => !bytesEqual(i.name, n.name)),
      );
    }
    const first = this.#first();
    const own = first ? this.#ownName : (this.#typedName ?? this.#ownName);
    if (
      !this.#nameRefused &&
      own !== undefined &&
      !boxes.names.some((n) => n.row === "device") &&
      !(space && this.#names.hasDevice(space, this.#self)) &&
      nameFits("device", own)
    ) {
      // Kept at the first rest, before the space's epoch is open: a typed name is gone from the pairing's reach after a join, and a restart must still send it.
      this.hold({ row: "device", content: encodeName("device", own) });
    }
    // The person's own name, typed at the first device's setup: written only while the sequence names the person nowhere (4.2).
    if (
      !this.#nameRefused &&
      first &&
      this.#typedName !== undefined &&
      !boxes.names.some((n) => n.row === "person") &&
      !(space && this.#names.hasPerson(space)) &&
      checkPersonName(this.#platform, this.#typedName)
    ) {
      this.hold({
        row: "person",
        content: encodePersonProfile({ name: this.#typedName, icon: null }),
        setup: true,
      });
    }
    for (const n of boxes.names) {
      const channel = n.row === "channel-name" ? n.channel : open ? space : undefined;
      const key = idKey(n.name);
      if (!channel || !r.channel(channel) || this.#written.has(key)) continue;
      if (boxes.items(channel).some((i) => bytesEqual(i.name, n.name))) continue;
      const queued = queue(
        this.#platform,
        boxes.items(channel),
        {
          ...head(n.row),
          content: n.pushUndecided ? this.#decidePush(n, channel) : n.content,
          name: n.name,
        },
        { sender: this.#self, by: "app", space: r.channel(channel)?.space === true },
      );
      if (!queued.ok) continue;
      this.#written.add(key);
      if (isSettingRow(n.row)) {
        // In the order the entries were made: before an item of a later entry of its row (sections design 3.2, person profile design 3.2).
        const entries = this.#entries(n.row);
        const rank = (name: Bytes) => entries.findIndex((x) => bytesEqual(x.name, name));
        const later = queued.value.findIndex(
          (i) => rowOf(i) === n.row && rank(i.name) > rank(n.name),
        );
        if (later >= 0) queued.value.splice(later, 0, queued.value.pop() as OutboxItem);
      }
      this.#outbox.put(channel, queued.value);
    }
  }

  // A rename's registration (push design 5), decided where it is known: `write` runs once the reading is loaded, `space` read. The entry keeps it from then on, without its key.
  #decidePush(entry: PendingName, space: Bytes): string {
    const { value: name } = readName(entry.row, entry.content) as { value: string };
    const push = this.#names.push(space, this.#self);
    const content = withoutNoteKey(encodeName(entry.row, name, push));
    const decided = { ...entry, content, pushUndecided: undefined };
    this.#outbox.setNames(this.#outbox.boxes.names.map((n) => (n === entry ? decided : n)));
    return content;
  }

  /** Once per call, the names whose shown value changed in it; a person's and a device's are read from the channel `space()` names alone. A person's is told with its picture, and a change of either counts (person profile design 4.1). */
  told(): AppEffect[] {
    const space = this.#reading.space();
    const names: NameShown[] = this.#shown
      .changes((at) => this.#nameNow(at, space), encodeShown)
      .map(({ id: { row, target }, value }) => ({
        row,
        target,
        name: value?.name ?? null,
        ...(row === "person" && { icon: value?.icon ?? null }),
      }));
    return names.length ? [{ do: "names", names }] : [];
  }

  // The name `row` and `target` show now, or `undefined` for none. A person's and a device's are read from `space` alone.
  #nameNow({ row, target }: Named, space: Bytes | undefined): Shown | undefined {
    if (space && row === "person") {
      const person = this.#names.person(space);
      return person && { name: person.name, icon: person.icon };
    }
    const name =
      row === "channel-name"
        ? this.#names.channel(target)
        : space && this.#names.device(space, target);
    return name === undefined ? undefined : { name, icon: null };
  }
}
