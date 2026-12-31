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
import type { Outbox, PendingName } from "./app-outbox.ts";
import { type ArrangeAct, applyAct } from "./arrangement-act.ts";
import { bytesEqual, isBytes, toHex } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import { deviceId } from "./ids.ts";
import {
  isNameKind,
  isWalkKind,
  KIND_ARRANGEMENT,
  KIND_CHANNEL_NAME,
  KIND_DEVICE_NAME,
  KIND_PERSON_NAME,
  type WalkKind,
} from "./kinds.ts";
import type { Link } from "./link.ts";
import type { MessageHeader } from "./messages.ts";
import { notifyToggles } from "./notify-toggles.ts";
import { type OutboxItem, queue } from "./outbox.ts";
import type { Bytes, Platform } from "./platform.ts";
import {
  type Arrangement,
  type ArrangementWalk,
  askBesideOf,
  buildsOver,
  checkPersonName,
  encodeArrangement,
  encodeName,
  encodePersonProfile,
  Names,
  type PersonProfile,
  type PersonWalk,
  panelsOf,
  readArrangement,
  readableIcon,
  readName,
  readPersonProfile,
  readPush,
  type WalkStep,
  waitsForKey,
  withNoteKey,
  withoutNoteKey,
} from "./profile.ts";
import { NOTE_KEY, type PushRegistration } from "./push.ts";
import type { Reading } from "./reading.ts";
import type { Result } from "./result.ts";
import { Told } from "./told.ts";

/** What a rewind's `profile-write` carries before any was told: nothing to build over, nothing pending. */
const NO_PROFILE_WRITE: ProfileWrite = {
  current: false,
  behind: false,
  base: false,
  pending: null,
  notApplied: false,
};

// Whether two pictures are the same bytes, or both none.
const sameIcon = (a: Bytes | null | undefined, b: Bytes | null | undefined): boolean =>
  a && b ? bytesEqual(a, b) : !a && !b;

// The base a pending entry's content names, or `null`: none (a setup entry), or a content that does not read.
function baseOf(kind: WalkKind, content: string): { sender: string; name: string } | null {
  const read = kind === KIND_ARRANGEMENT ? readArrangement(content) : readPersonProfile(content);
  return read.ok ? read.value.base : null;
}

// A message as a base names it.
const asBase = (x: { sender: Bytes; name: Bytes }): { sender: string; name: string } => ({
  sender: toHex(x.sender),
  name: toHex(x.name),
});

/** What a name is told of: a channel, the person or a device, by the kind of its name. */
type Named = Pick<NameShown, "kind" | "target">;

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

/** The walks over the space's kinds 17 and 15, taken once for a list. */
interface Walks {
  arrangement: ArrangementWalk;
  profile: PersonWalk;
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
  #shown = new Told<Shown, Named>(({ kind, target }) => `${kind} ${idKey(target)}`); // the names last told to the app, by kind and target
  #ownName: string | undefined;
  #typedName: string | undefined;
  #noteKey: NamesLink["noteKey"];
  #nameRefused = false; // the relay refused a name on this connection (names design 2.2): none goes out until the next connection or incarnation
  #written = new Set<string>(); // the message names queued on this connection (4.3)
  #reached = false; // the reading reached rest on this connection (sections design 3.1): a push keeps it; a drop, a rewind and any reading state but reading and rest clear it
  #asksBeside = true; // the `askBeside` of the tree last shown while current: what clears `#reached` leaves it
  // An own tree or profile took no part, or an entry was dropped (sections design 3.2, person profile design 3.2): one flag per kind, until the next act on it
  #notApplied = { [KIND_ARRANGEMENT]: false, [KIND_PERSON_NAME]: false };
  #ownRead = new Set<string>(); // the message names of own kinds 15 and 17 read back in this run that cleared a pending entry, and those judged
  #judged = new Set<string>();
  #arrangementTold: ArrangementShown = {
    sections: null,
    panels: null,
    askBeside: true,
    current: false,
    behind: false,
    notApplied: false,
  }; // as last told to the app
  #profileWriteTold: ProfileWrite | null = null; // as last told to the app; null until the first view after a link is made, which always tells (person profile design 4.1)
  #rechecking = false; // a rewind began and the pass has not reached rest: the tree told stands until then (sections design 4.1)
  #arrangementRefused = false; // the relay refused an arrangement on this connection (sections design 5): none goes out until the next connection or incarnation, and no name is held by it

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
    if (body.ok && h.kind !== KIND_ARRANGEMENT) this.#touchName(h);
  }

  /** A message of kinds 14 to 17 that passed the check, opened or not: its header places the first copy of its name (names design 3). */
  see(position: number, h: MessageHeader): void {
    if (h.kind < KIND_CHANNEL_NAME || h.kind > KIND_ARRANGEMENT) return;
    this.#names.see(position, h);
    if (h.kind !== KIND_ARRANGEMENT) this.#touchName(h);
  }

  #touchName(h: MessageHeader): void {
    const target =
      h.kind === KIND_CHANNEL_NAME
        ? h.channel
        : h.kind === KIND_PERSON_NAME
          ? this.#person
          : h.sender;
    this.#shown.touch({ kind: h.kind, target });
  }

  /** A pending name left the outbox with `h`, this device's message read back: that of a kind 15 or 17 is noted read, for `#judge`, unless the person never made it. */
  cleared(h: MessageHeader, { unseen }: PendingName): void {
    if (isWalkKind(h.kind) && !unseen) this.#ownRead.add(idKey(h.name));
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
  set(kind: number, target: Bytes | undefined, text: string): Bytes | SendError {
    if (this.#outbox.failed) return "not-ready";
    const named = kind === KIND_CHANNEL_NAME;
    if (!named && kind !== KIND_DEVICE_NAME) return "bad-input";
    const view = target && this.#reading.channel(target);
    if (named && (!view || view.space || !target)) return "not-member";
    const same = (n: PendingName) =>
      n.kind === kind && (!named || bytesEqual(n.channel as Bytes, target as Bytes));
    const old = this.#outbox.boxes.names.find(same);
    // A rename keeps this device's push registration (push design 5): a pending entry that has decided it keeps its own, a removal
    // included. Else it is not decided here, since the space may not be read yet: `write` takes the one read back.
    const pushUndecided = !named && (!old || old.pushUndecided);
    const push = !named && old ? this.#registered(old.content) : undefined;
    let content: string;
    try {
      content = withoutNoteKey(encodeName(kind, text, push));
    } catch {
      return "bad-input";
    }
    if (old) this.#unqueue(old, named ? old.channel : this.#reading.space());
    return this.hold(
      {
        kind,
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
    const old = this.#entries(KIND_DEVICE_NAME).at(-1);
    const pending = old && readName(KIND_DEVICE_NAME, old.content);
    const name = pending?.ok ? pending.value : this.device(this.#self);
    if (name === undefined) return "not-ready";
    let content: string;
    try {
      content = withoutNoteKey(encodeName(KIND_DEVICE_NAME, name, push));
    } catch {
      return "bad-input";
    }
    if (old) this.#unqueue(old, this.#reading.space());
    return this.hold(
      { kind: KIND_DEVICE_NAME, content },
      this.#outbox.boxes.names.filter((n) => n.kind !== KIND_DEVICE_NAME),
    );
  }

  /** What the registration is judged on (iPhone push design 6): as read back, as pending, and whether the relay refused a name. */
  push(): Pick<PushState, "registration" | "pending" | "refused"> {
    const space = this.#reading.space();
    // An entry with its registration still undecided takes the one read back.
    const entry = this.#entries(KIND_DEVICE_NAME)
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
    return item.kind === KIND_DEVICE_NAME ? withNoteKey(item.content, this.#noteKey) : item.content;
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

  // Sections design 3.2: the walk over the kind 17 messages of the space, as `Names` reads them.
  #walk(): ArrangementWalk {
    const space = this.#reading.space();
    return space ? this.#names.arrangement(space) : { steps: [] };
  }

  // Person profile design 3.2: the same walk over the kind 15 messages of the space.
  #personWalk(): PersonWalk {
    const space = this.#reading.space();
    return space ? this.#names.profile(space) : { steps: [] };
  }

  /** Both walks as the reading has them now: what `judge` and `writeTold` read. */
  walks(): Walks {
    return { arrangement: this.#walk(), profile: this.#personWalk() };
  }

  /**
   * Sections design 3.1, person profile design 3.1: the reading reached rest on this connection (`#reached`), and no first copy of the
   * walk's kind waits for its key, earlier or later than what is read (condition 2).
   */
  #current(steps: WalkStep[]): boolean {
    const state = this.#state();
    return this.#reached && (state === "reading" || state === "rest") && !waitsForKey(steps);
  }

  // The pending entries of `kind`, in the order they were made.
  #entries(kind: number): PendingName[] {
    return this.#outbox.boxes.names.filter((n) => n.kind === kind);
  }

  // The arrangement this device shows and makes an act over (sections design 4): its own pending one first, else the standing tree.
  #shownArrangement(walk: ArrangementWalk = this.#walk()): Arrangement | undefined {
    if (this.#past(walk)) return walk.standing?.value;
    const own = this.#entries(KIND_ARRANGEMENT).at(-1);
    const read = readArrangement(own?.content ?? "");
    return read.ok ? read.value : walk.standing?.value;
  }

  // Whether there are pending entries and none is built over the tree that stands: none of them will take part.
  #overtaken(walk: ArrangementWalk): boolean {
    const entries = this.#entries(KIND_ARRANGEMENT);
    return (
      entries.length > 0 &&
      entries.every((n) => !buildsOver(baseOf(KIND_ARRANGEMENT, n.content), walk.standing))
    );
  }

  // Whether the app made every pending entry itself and they are overtaken. Over them a person's change would take no part, and an
  // own write would find its toggles held by them, with no line changing what is told, which is what has it asked again.
  #past(walk: ArrangementWalk): boolean {
    return this.#entries(KIND_ARRANGEMENT).every((n) => n.unseen) && this.#overtaken(walk);
  }

  // The tree whose settings count: the one shown, unless its pending entries are overtaken, which would bring back what another device has changed since (#682).
  #settingsTree(walk: ArrangementWalk, shown: Arrangement | undefined): Arrangement | undefined {
    return this.#overtaken(walk) ? walk.standing?.value : shown;
  }

  // Person profile design 4: this device's latest pending kind 15 entry that is no setup one, else its setup name while no profile stands.
  #pendingProfile(walk: PersonWalk): PersonProfile | undefined {
    const mine = this.#entries(KIND_PERSON_NAME);
    const entry = mine.filter((n) => !n.setup).at(-1) ?? (walk.standing ? undefined : mine.at(-1));
    const read = entry && readPersonProfile(entry.content);
    return read?.ok ? read.value : undefined;
  }

  /**
   * Whether `item`, of a channel's `items`, stays where it is for now: a name while the relay refused one on this connection, a pending
   * entry's item while an earlier entry of its kind goes first, and a registration not built yet while there is no note key for it.
   */
  waits(item: OutboxItem, items: readonly OutboxItem[]): boolean {
    if (this.#refused(item.kind) || this.#entryAhead(item, items)) return true;
    return !item.built && this.content(item) === undefined;
  }

  // A name is held in place while the relay refused one on this connection (names design 2.2), an arrangement while it refused one.
  #refused(kind: number): boolean {
    return kind === KIND_ARRANGEMENT
      ? this.#arrangementRefused
      : this.#nameRefused && isNameKind(kind);
  }

  /** The relay refused an item of `kind` as invalid: a name or an arrangement is held until the next connection or incarnation; another kind changes nothing. */
  refuse(kind: number): void {
    if (isNameKind(kind)) this.#nameRefused = true;
    if (kind === KIND_ARRANGEMENT) this.#arrangementRefused = true; // a mark of its own (sections design 5)
  }

  // Sections design 3.2, person profile design 3.2: an item of an entry of kind 15 or 17 waits while an earlier pending entry of its kind has no item ahead of it.
  #entryAhead(item: OutboxItem, items: readonly OutboxItem[]): boolean {
    if (!isWalkKind(item.kind)) return false;
    const entries = this.#entries(item.kind).map((n) => n.name);
    const own = entries.findIndex((e) => bytesEqual(e, item.name));
    if (own < 0) return false; // an item whose entry is gone waits behind nothing
    const at = items.indexOf(item);
    return entries.slice(0, own).some((e) => {
      const i = items.findIndex((x) => bytesEqual(x.name, e));
      return i < 0 || i > at;
    });
  }

  // The pending entries of `kind` built over an own message, in the order they were made: each one's name and the name of the message it is built over, as hex.
  #ownBases(kind: WalkKind): { name: string; over: string }[] {
    const own = toHex(this.#self);
    return this.#entries(kind).flatMap((n) => {
      const base = baseOf(kind, n.content);
      return base?.sender === own ? [{ name: toHex(n.name), over: base.name }] : [];
    });
  }

  /** Judges both walks, which is done at rest alone: see `#judge`. */
  judge({ arrangement, profile }: Walks): void {
    this.#judge(KIND_ARRANGEMENT, arrangement.steps);
    this.#judge(KIND_PERSON_NAME, profile.steps);
  }

  /**
   * Sections design 3.2, person profile design 3.2, after a walk at rest (the outbox's `readBack` runs before it and cannot judge): an own message of `kind` read back in this run is judged once, and one that took no
   * part at its turn raises `notApplied`, unless a first copy placed before it, or it itself, waits for its key (the `behind` line stays). With no first copy of the kind
   * waiting, every pending entry built over an own message that took no part is dropped, read back in this run or not, and raises it too.
   * An entry the person never made raises it in neither way (push design 6).
   */
  #judge(kind: WalkKind, steps: WalkStep[]): void {
    const waiting = waitsForKey(steps);
    const bases = this.#ownBases(kind);
    steps.forEach((step, at) => {
      if (!bytesEqual(step.sender, this.#self)) return;
      const key = idKey(step.name);
      if (step.status === "none" && !waiting && bases.length && this.#dropDoomed(step.name, bases))
        this.#notApplied[kind] = true;
      if (!this.#ownRead.has(key) || this.#judged.has(key)) return;
      if (waitsForKey(steps.slice(0, at + 1))) return;
      this.#judged.add(key);
      if (step.status === "none") this.#notApplied[kind] = true;
    });
  }

  // The pending entries built over `name`, directly or through other pending entries, can never stand: they go, with their item unless it is built (a built item goes out and takes no part where it lands). How many of the person's went.
  #dropDoomed(name: Bytes, bases: { name: string; over: string }[]): number {
    const doomed = new Set([toHex(name)]);
    // In the order they were made, each entry is built over an earlier one: one pass finds the chain.
    for (const b of bases) if (doomed.has(b.over)) doomed.add(b.name);
    doomed.delete(toHex(name));
    if (!doomed.size) return 0; // nothing to drop: no write, or every call would ask for one
    const gone = (n: { name: Bytes }) => doomed.has(toHex(n.name));
    const unseen = this.#outbox.boxes.names.filter((n) => n.unseen && gone(n)).length;
    const space = this.#reading.space();
    if (space)
      this.#outbox.put(
        space,
        this.#outbox.boxes.items(space).filter((i) => !gone(i) || i.built),
      );
    this.#outbox.setNames(this.#outbox.boxes.names.filter((n) => !gone(n)));
    return doomed.size - unseen;
  }

  /** The `arrangement` and the `profile-write` effects, each when it differs from the last told. */
  writeTold({ arrangement, profile }: Walks): AppEffect[] {
    return [...this.#arrangementEffect(arrangement), ...this.#profileWriteEffect(profile)];
  }

  // Once per call, the shown tree and its two flags when any differs from the last told (sections design 4.1). While a rewind's pass has not reached rest, `current` alone is told: the tree stands until the pass has read it again.
  #arrangementEffect(walk: ArrangementWalk): AppEffect[] {
    const behind = waitsForKey(walk.steps);
    const current = this.#current(walk.steps);
    const shown = this.#shownArrangement(walk);
    const settings = this.#settingsTree(walk, shown);
    const notify = notifyToggles(settings?.carried.notify);
    const now: ArrangementShown = this.#rechecking
      ? { ...this.#arrangementTold, current }
      : {
          sections: shown
            ? shown.sections.map(({ id, name, channels, parent }) => ({
                id,
                name,
                channels: [...channels],
                parent,
              }))
            : null,
          panels: shown ? panelsOf(shown) : null,
          askBeside: settings ? askBesideOf(settings) : true,
          ...(Object.keys(notify).length > 0 && { notify }),
          current,
          behind,
          notApplied: this.#notApplied[KIND_ARRANGEMENT],
        };
    // A tree read by a pass not yet at rest may be one a newer tree overrides, so it decides nothing; while one waits for its key the value is unknown, and the bot is left to ask.
    if (current) this.#asksBeside = now.askBeside;
    else if (behind) this.#asksBeside = true;
    if (JSON.stringify(now) === JSON.stringify(this.#arrangementTold)) return [];
    this.#arrangementTold = now;
    return [{ do: "arrangement", ...now }];
  }

  // Once per call, whether a Save can go and what is pending, when any differs from the last told (person profile design 4.1). While a rewind's pass has not reached rest, `current` alone is told, as for the arrangement.
  #profileWriteEffect(walk: PersonWalk): AppEffect[] {
    const current = this.#current(walk.steps);
    const pending = this.#pendingProfile(walk);
    const now: ProfileWrite = this.#rechecking
      ? { ...(this.#profileWriteTold ?? NO_PROFILE_WRITE), current }
      : {
          current,
          behind: waitsForKey(walk.steps),
          base: !!(pending ?? walk.standing),
          pending: pending ? { name: pending.name, icon: pending.icon } : null,
          notApplied: this.#notApplied[KIND_PERSON_NAME],
        };
    const had = this.#profileWriteTold;
    const same =
      had !== null &&
      now.current === had.current &&
      now.behind === had.behind &&
      now.base === had.base &&
      now.notApplied === had.notApplied &&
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
    if (this.#outbox.failed || !this.#current(this.#walk().steps)) return "not-ready";
    const held = new Set(
      r
        .channels()
        .filter((c) => !r.channel(c)?.space)
        .map(toHex),
    );
    // The app's own write of what its machine holds off (push design 6).
    const own = act?.type === "notify" && act.onlyAbsent === true; // `act` is not checked yet: `applyAct` does
    const walk = this.#walk();
    const past = this.#past(walk);
    const shown = this.#shownArrangement(walk) ?? {
      base: null,
      sections: [],
      carried: Object.create(null),
    };
    const made = applyAct(shown, act, held, () => toHex(this.#platform.random(16)));
    if (typeof made === "string") return made;
    const { unsigned, kept } = this.#pendingOf(KIND_ARRANGEMENT);
    const { standing } = walk;
    // The base: that of the first unsigned entry built over the standing tree (an overtaken write can be unsigned again ahead of it, after its epoch closed), else the earliest unsigned one's (each later one is built over an earlier one never sent), else the signed entry that stays, else the standing tree's, which is also the base past the overtaken ones.
    const first =
      unsigned.find((n) => buildsOver(baseOf(KIND_ARRANGEMENT, n.content), standing)) ??
      unsigned[0];
    const over = !past && first ? readArrangement(first.content) : undefined;
    made.base = over?.ok
      ? over.value.base
      : kept && !past
        ? asBase({ sender: this.#self, name: kept.name })
        : standing
          ? asBase(standing)
          : null;
    let content: string;
    try {
      content = encodeArrangement(made);
    } catch {
      return "bad-input"; // the name or a limit
    }
    // Unseen only while every entry it takes the place of is: what a person made is judged.
    const unseen = own && unsigned.every((n) => n.unseen);
    const name = this.#storePending(KIND_ARRANGEMENT, unsigned, content, unseen);
    // Until the next change of the sections (sections design 3.2): the person never sees the `panels` act nor the app's own write, so they leave the line as it is.
    if (act.type !== "panels" && !own) this.#notApplied[KIND_ARRANGEMENT] = false;
    return name;
  }

  // The pending entries of a kind of the person's space: all, those with no item built yet, and the newest built one, which stays.
  #pendingOf(kind: WalkKind): {
    entries: PendingName[];
    unsigned: PendingName[];
    kept: PendingName | undefined;
  } {
    const space = this.#reading.space();
    const entries = this.#entries(kind);
    const signed = (n: PendingName) =>
      !!space && this.#outbox.boxes.items(space).some((i) => bytesEqual(i.name, n.name) && i.built);
    return {
      entries,
      unsigned: entries.filter((n) => !signed(n)),
      kept: entries.filter(signed).at(-1),
    };
  }

  // A pending entry of `content` takes the unsigned ones' place under a fresh name, which is returned: their items leave the outbox.
  #storePending(
    kind: WalkKind,
    unsigned: readonly PendingName[],
    content: string,
    unseen = false,
  ): Bytes {
    const space = this.#reading.space();
    const gone = new Set(unsigned.map((n) => idKey(n.name)));
    if (space)
      this.#outbox.put(
        space,
        this.#outbox.boxes.items(space).filter((i) => !gone.has(idKey(i.name))),
      );
    return this.hold(
      { kind, content, ...(unseen && { unseen }) },
      this.#outbox.boxes.names.filter((n) => !gone.has(idKey(n.name))),
    );
  }

  /** `setProfile` but for its list: the message name of the pending entry, or the refusal. */
  setProfile(patch: {
    name?: string;
    icon?: Bytes | null;
  }): Bytes | Extract<ProfileAnswer, string> {
    const people = this.#personWalk();
    if (this.#outbox.failed || !this.#current(people.steps)) return "not-ready";
    if (typeof patch !== "object" || patch === null) return "bad-input";
    const has = (k: "name" | "icon") => Object.hasOwn(patch, k);
    const over = this.#pendingProfile(people) ?? people.standing?.value;
    const name = has("name") ? patch.name : over?.name;
    const icon = has("icon") ? patch.icon : (over?.icon ?? null);
    // No name to start from: a profile needs one, so `setProfile` itself refuses it, not the pane alone.
    if (name === undefined || (has("name") && !checkPersonName(this.#platform, name)))
      return "bad-input";
    if (icon === undefined || (icon !== null && !(isBytes(icon) && readableIcon(icon))))
      return "bad-input";
    const made: PersonProfile = {
      base: null,
      name,
      icon,
      rest: over?.rest ?? Object.create(null),
    };
    const { entries, unsigned, kept } = this.#pendingOf(KIND_PERSON_NAME);
    const standing = people.standing;
    // The base: what the shown profile is (this device's pending entry, else the standing profile, else a pending setup name), by identity; an unsigned entry it replaces
    // passes its own base, the earliest one's. A pending setup entry is the shown profile only while no profile stands.
    const pends = entries.some((n) => !n.setup) || (!standing && entries.length > 0);
    made.base = pends
      ? unsigned[0]
        ? baseOf(KIND_PERSON_NAME, unsigned[0].content)
        : kept
          ? asBase({ sender: this.#self, name: kept.name })
          : null
      : standing
        ? asBase(standing)
        : null;
    let content: string;
    try {
      content = encodePersonProfile(made);
    } catch {
      return "bad-input"; // the name or the picture, or a limit
    }
    const entry = this.#storePending(KIND_PERSON_NAME, unsigned, content);
    this.#notApplied[KIND_PERSON_NAME] = false; // until the next change (person profile design 3.2)
    return entry;
  }

  /**
   * At a rest, the pending names are queued as the model's `writeNames` says: a setup name the sequence has since overtaken is
   * dropped, the device's own name is taken when the space holds none, and each name goes once per connection, none after the relay refused one.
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
      !boxes.names.some((n) => n.kind === KIND_DEVICE_NAME) &&
      !(space && this.#names.hasDevice(space, this.#self)) &&
      readName(KIND_DEVICE_NAME, JSON.stringify({ name: own })).ok
    ) {
      // Kept at the first rest, before the space's epoch is open: a typed name is gone from the pairing's reach after a join, and a restart must still send it.
      this.hold({ kind: KIND_DEVICE_NAME, content: encodeName(KIND_DEVICE_NAME, own) });
    }
    // The person's own name, typed at the first device's setup: written only while the sequence names the person nowhere (4.2).
    if (
      !this.#nameRefused &&
      first &&
      this.#typedName !== undefined &&
      !boxes.names.some((n) => n.kind === KIND_PERSON_NAME) &&
      !(space && this.#names.hasPerson(space)) &&
      checkPersonName(this.#platform, this.#typedName)
    ) {
      this.hold({
        kind: KIND_PERSON_NAME,
        // Over no base, so it stands only while no profile does (person profile design 3.2).
        content: encodePersonProfile({ base: null, name: this.#typedName, icon: null, rest: {} }),
        setup: true,
      });
    }
    for (const n of boxes.names) {
      const channel = n.kind === KIND_CHANNEL_NAME ? n.channel : open ? space : undefined;
      const key = idKey(n.name);
      if (!channel || !r.channel(channel) || boxes.faulted(channel) || this.#written.has(key))
        continue;
      if (this.#refused(n.kind)) continue;
      if (boxes.items(channel).some((i) => bytesEqual(i.name, n.name))) continue;
      const queued = queue(this.#platform, boxes.items(channel), {
        kind: n.kind,
        content: n.pushUndecided ? this.#decidePush(n, channel) : n.content,
        name: n.name,
      });
      if (!queued.ok) continue;
      this.#written.add(key);
      if (isWalkKind(n.kind)) {
        // In the order the entries were made: before an item of a later entry of its kind (sections design 3.2, person profile design 3.2).
        const entries = this.#entries(n.kind);
        const rank = (name: Bytes) => entries.findIndex((x) => bytesEqual(x.name, name));
        const later = queued.value.findIndex(
          (i) => i.kind === n.kind && rank(i.name) > rank(n.name),
        );
        if (later >= 0) queued.value.splice(later, 0, queued.value.pop() as OutboxItem);
      }
      this.#outbox.put(channel, queued.value);
    }
  }

  // A rename's registration (push design 5), decided where it is known: `write` runs once the reading is loaded, `space` read. The entry keeps it from then on, without its key.
  #decidePush(entry: PendingName, space: Bytes): string {
    const { value: name } = readName(entry.kind, entry.content) as { value: string };
    const push = this.#names.push(space, this.#self);
    const content = withoutNoteKey(encodeName(entry.kind, name, push));
    const decided = { ...entry, content, pushUndecided: undefined };
    this.#outbox.setNames(this.#outbox.boxes.names.map((n) => (n === entry ? decided : n)));
    return content;
  }

  /** Once per call, the names whose shown value changed in it; 15 and 16 are read from the channel `space()` names alone. Kind 15 is told with its picture, and a change of either counts (person profile design 4.1). */
  told(): AppEffect[] {
    const space = this.#reading.space();
    const names: NameShown[] = this.#shown
      .changes((at) => this.#nameNow(at, space), encodeShown)
      .map(({ id: { kind, target }, value }) => ({
        kind,
        target,
        name: value?.name ?? null,
        ...(kind === KIND_PERSON_NAME && { icon: value?.icon ?? null }),
      }));
    return names.length ? [{ do: "names", names }] : [];
  }

  // The name `kind` and `target` show now, or `undefined` for none. A person's and a device's are read from `space` alone.
  #nameNow({ kind, target }: Named, space: Bytes | undefined): Shown | undefined {
    if (space && kind === KIND_PERSON_NAME) {
      const person = this.#names.person(space);
      return person && { name: person.name, icon: person.icon };
    }
    const name =
      kind === KIND_CHANNEL_NAME
        ? this.#names.channel(target)
        : space && this.#names.device(space, target);
    return name === undefined ? undefined : { name, icon: null };
  }
}
