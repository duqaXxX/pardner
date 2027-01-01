/**
 * The reading model:
 * what the screens draw of what the link delivered, as a value. Each function takes a state and gives the next one, the
 * same object when the event changes nothing, and shares every part it did not change (plan 4); nothing it is given is written. A value of an
 * unexpected shape is skipped, never thrown at (plan 2.1).
 */
import { notifyToggles } from "../../../../src/protocol/notify-toggles.ts";
import type { ProfileCard } from "../../../../src/protocol/profile.ts";
import type { PendingCard } from "../../../host-interface.ts";
import { type Channel, ChannelDraft, newChannel, readChannel } from "./channel.ts";
import { type Hex, isRecord, type Ref, readHex, refKey, toHex } from "./ids.ts";
import { type Message, readMessage } from "./message.ts";
import { type ProfileModel, readProfileModel } from "./session-settings.ts";
import { readSessionUsage, type SessionUsage } from "./session-text.ts";
import { Draft, reuse } from "./share.ts";
import type { Arrangement, Names, Section } from "./sidebar-types.ts";
import type { FoldContext } from "./thread.ts";

/** A bot as the screens name it: its profile, when one reads (bot profile design 3.3). */
export interface BotProfile {
  readonly name: string;
  readonly account?: string;
  readonly plan?: string;
  /** The account's login mark: `signed-out` while the bot's agent holds no valid login. */
  readonly login?: "signed-out";
  /** When the agent's login ends, in epoch milliseconds, as the bot's last usage read gave it; absent when it names none. */
  readonly loginEndsAt?: number;
  readonly icon?: Uint8Array;
  /** The owner's card (bot card design 1): `true` while the bot takes one and holds none; absent from a bot older than the field. */
  readonly card?: true | ProfileCard;
  /** The agent's models, empty until the bot has connected a session. */
  readonly models: readonly ProfileModel[];
  /** The folders a channel may be bound to, relative to the bot's allowed root, in the bot's order; absent while the bot has told no list. */
  readonly folders?: readonly string[];
  /** The allowed root the folders are relative to: present only with `folders`. */
  readonly root?: string;
  /** The panels the bot serves; absent from a bot older than the field. */
  readonly panels?: readonly string[];
  /** The version of pardner the bot runs; absent from a bot older than the field. */
  readonly version?: string;
  /** The bot reads a thread's start from the prompt that opens it; absent from a bot older than the field, whose new threads take no window's settings. */
  readonly start?: true;
  /** The commit of the development pack the bot runs from; absent for a release. */
  readonly build?: string;
}

/** The `profile-write` effect (person profile design 4.1): the flags and this device's pending entry, none with an absent one. */
export interface ShownProfileWrite {
  readonly current: boolean;
  readonly behind: boolean;
  readonly base: boolean;
  /** An entry's profile: `icon` absent is the removal of the picture. */
  readonly pending?: { readonly name: string; readonly icon?: Uint8Array };
}

/** What the Profile pane stands on and whether a commit can go: the profile shown, this device's pending entry first. */
export interface ShownProfile {
  readonly name?: string;
  readonly icon?: Uint8Array;
  readonly current: boolean;
  readonly behind: boolean;
  readonly base: boolean;
}

/** Everything the screens draw of what the link delivered: a value, never written, whose unchanged parts keep their objects from one state to the next. */
export interface ReadingState {
  /** How many times the link started over: a reset makes a new state with this one more. */
  readonly generation: number;
  readonly names: Names;
  readonly arrangement: Arrangement;
  readonly profileWrite: ShownProfileWrite;
  readonly profileShown: ShownProfile;
  readonly channels: ReadonlyMap<Hex, Channel>;
  readonly profiles: ReadonlyMap<Hex, BotProfile>;
  /** Each bot's newest usage of its own report, as the link tells it. */
  readonly usages: ReadonlyMap<Hex, SessionUsage>;
  /** The display names the owner gave bots, by device id. */
  readonly botNames: ReadonlyMap<Hex, string>;
  /** The names the bots gave as they were let in, as the Devices list names each, by device id: a claim, drawn in quotes. */
  readonly botLabels: ReadonlyMap<Hex, string>;
  /** The avatars the owner set for bots (PNG bytes), by device id. */
  readonly botAvatars: ReadonlyMap<Hex, Uint8Array>;
  /** This Mac's edits of bots that take a card, not stored by the bot yet (bot card design 4), by device id. */
  readonly botCards: ReadonlyMap<Hex, PendingCard>;
  /** The channels a deletion of scope channel took: what tells a channel that was deleted from one that left the model by a reset. */
  readonly erased: ReadonlySet<Hex>;
  /** The person's own app devices, as the Devices list names them. */
  readonly ownApps: ReadonlySet<Hex>;
  /** The person's own bots, as the device log names them. */
  readonly ownBots: ReadonlySet<Hex>;
  /** The person's own bots the device log names as removed: each is in `ownBots` too. */
  readonly goneBots: ReadonlySet<Hex>;
  /** The person's own apps the device log names as removed: none is in `ownApps`. */
  readonly goneApps: ReadonlySet<Hex>;
}

const NO_MAP: ReadonlyMap<unknown, unknown> = new Map();
const NO_SET: ReadonlySet<unknown> = new Set();
const noMap = <K, V>() => NO_MAP as ReadonlyMap<K, V>;
const noSet = <V>() => NO_SET as ReadonlySet<V>;
const NO_WRITE: ShownProfileWrite = {
  current: false,
  behind: false,
  base: false,
};

/** The model before the link's first delivery. */
export const emptyReading = (): ReadingState => ({
  generation: 0,
  names: { channels: noMap(), persons: noMap(), personIcons: noMap(), devices: noMap() },
  arrangement: { askBeside: true, current: false, behind: false },
  profileWrite: NO_WRITE,
  profileShown: { current: false, behind: false, base: false },
  channels: noMap(),
  profiles: noMap(),
  usages: noMap(),
  botNames: noMap(),
  botLabels: noMap(),
  botAvatars: noMap(),
  botCards: noMap(),
  erased: noSet(),
  ownApps: noSet(),
  ownBots: noSet(),
  goneBots: noSet(),
  goneApps: noSet(),
});

// MARK: the door

const bytesOf = (value: unknown): Uint8Array | undefined =>
  value instanceof Uint8Array ? value : undefined;
const hexOf = (value: unknown): Hex | undefined => {
  const bytes = bytesOf(value);
  return bytes && toHex(bytes);
};
/** `value` when it is a list, else an empty one. */
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** The references a list of `{ device, name }` names, as keys: an entry that is none is left out. */
export const keysOf = (value: unknown): Set<string> =>
  new Set(
    listOf(value).flatMap((r) => {
      const device = isRecord(r) ? hexOf(r.device) : undefined;
      const name = isRecord(r) ? hexOf(r.name) : undefined;
      return device === undefined || name === undefined ? [] : [refKey({ device, name } as Ref)];
    }),
  );

// MARK: messages

type Pending = Map<Hex, Map<number, Message>>;

class Fold {
  readonly #d: Draft<ReadingState>;
  readonly #ctx: FoldContext;
  readonly #live = new Map<Hex, ChannelDraft>();

  constructor(state: ReadingState) {
    this.#d = new Draft(state);
    this.#ctx = {
      own: state.ownApps,
      ownBots: state.ownBots,
      goneBots: state.goneBots,
      goneApps: state.goneApps,
    };
  }

  /** The channel as the fold holds it now, which a whole read of the channel starts from. */
  #channel(id: Hex): Channel | undefined {
    this.flush(id);
    return this.#d.now.channels.get(id);
  }

  /** The channel the folded messages made, put in the model. */
  flush(id: Hex): void {
    const draft = this.#live.get(id);
    if (!draft) return;
    this.#live.delete(id);
    this.#put(id, draft.channel());
  }

  #put(id: Hex, channel: Channel): void {
    if (channel !== this.#d.now.channels.get(id))
      (this.#d.own("channels") as Map<Hex, Channel>).set(id, channel);
  }

  /** The channel `id` read again from `messages`, each old part kept where the new one is equal. */
  #read(id: Hex, messages: Iterable<Message>): void {
    const old = this.#d.now.channels.get(id);
    this.#put(id, reuse(old, readChannel(id, messages, this.#ctx)));
  }

  /** A message of the live path: folded in place when it comes after the newest of its channel, else it waits for the channel to be read again. */
  place(m: Message, pending: Pending): void {
    const draft = this.#live.get(m.channel);
    const last = draft
      ? draft.last
      : this.#d.now.channels.get(m.channel)?.messages.at(-1)?.position;
    const waiting = pending.get(m.channel);
    if (waiting || (last !== undefined && last >= m.position)) {
      if (waiting) waiting.set(m.position, m);
      else pending.set(m.channel, new Map([[m.position, m]]));
      return;
    }
    const folding =
      draft ?? new ChannelDraft(this.#d.now.channels.get(m.channel) ?? newChannel(m.channel));
    this.#live.set(m.channel, folding);
    folding.fold(m, this.#ctx);
  }

  /** The channel read again without `gone`; untouched when it holds none of them. A drop keeps the states of the bots. */
  remove(gone: ReadonlySet<string>, id: Hex, keepingStates = false): void {
    const goes = (m: Message) => gone.has(m.key) && !(keepingStates && m.row === "channel");
    const old = this.#channel(id);
    if (old?.messages.some(goes))
      this.#read(
        id,
        old.messages.filter((m) => !goes(m)),
      );
  }

  /** One `deletion` view: a channel's goes whole; a deletion of messages takes the ones it covered and reads the rest of the channel again. */
  erase(view: Record<string, unknown>, id: Hex, pending: Pending): void {
    if (view.scope === "channel") {
      this.#live.delete(id);
      if (this.#d.now.channels.has(id)) (this.#d.own("channels") as Map<Hex, Channel>).delete(id);
      this.#d.add("erased", id);
      pending.delete(id);
      return;
    }
    const gone = keysOf(view.covered);
    const waiting = pending.get(id);
    if (waiting) for (const [at, m] of waiting) if (gone.has(m.key)) waiting.delete(at);
    this.remove(gone, id);
  }

  /** A channel whose deletion was refused is there again: no longer erased, and held, with no message until one comes, where messages are. */
  restore(id: Hex, holds: boolean): void {
    if (this.#d.now.erased.has(id)) (this.#d.own("erased") as Set<Hex>).delete(id);
    if (holds && !this.#live.has(id) && !this.#d.now.channels.has(id))
      this.#put(id, newChannel(id));
  }

  /** The channels with a message at a place already passed, read again in position order, the newer message winning. */
  rebuild(pending: Pending): void {
    for (const id of this.#live.keys()) this.flush(id);
    for (const [id, changed] of pending) {
      const all = new Map(
        (this.#d.now.channels.get(id)?.messages ?? []).map((m) => [m.position, m]),
      );
      for (const [at, m] of changed) all.set(at, m);
      this.#read(
        id,
        [...all.keys()].sort((a, b) => a - b).map((at) => all.get(at) as Message),
      );
    }
  }

  /** Every channel read again with the sets of the moment. */
  readAgain(
    own: ReadonlySet<Hex>,
    bots: ReadonlySet<Hex>,
    gone: ReadonlySet<Hex>,
    goneApps: ReadonlySet<Hex>,
  ): void {
    this.#d.set("ownApps", own);
    this.#d.set("ownBots", bots);
    this.#d.set("goneBots", gone);
    this.#d.set("goneApps", goneApps);
    const ctx = { own, ownBots: bots, goneBots: gone, goneApps };
    for (const [id, channel] of this.#d.now.channels)
      this.#put(id, reuse(channel, readChannel(id, channel.messages, ctx)));
  }

  result(): ReadingState {
    return this.#d.result();
  }
}

/**
 * The views of one batch (one `delivered`), in order. A message delivered again, or at a place already passed (a page of older history), reads
 * its channel again in position order, once per batch. `holds` is false for a window that draws no message and so holds no channel.
 */
export function takeViews(
  state: ReadingState,
  views: readonly unknown[],
  holds = true,
): ReadingState {
  const fold = new Fold(state);
  const pending: Pending = new Map();
  for (const view of views) {
    const act = isRecord(view) ? view.do : undefined;
    const channel =
      isRecord(view) && (act === "deletion" || act === "channel-back")
        ? hexOf(view.channel)
        : undefined;
    if (isRecord(view) && channel !== undefined) {
      if (act === "deletion") fold.erase(view, channel, pending);
      else fold.restore(channel, holds);
      continue;
    }
    const read = readMessage(view);
    if (read) fold.place(read, pending);
  }
  fold.rebuild(pending);
  return fold.result();
}

/** What the link let go of: the `channel` and `gone` of a `dropped` event. The channel stays, with what is left of it; a state of a bot stays too. */
export function takeDropped(state: ReadingState, event: unknown): ReadingState {
  const channel = isRecord(event) ? hexOf(event.channel) : undefined;
  if (channel === undefined || !isRecord(event)) return state;
  const fold = new Fold(state);
  fold.remove(keysOf(event.gone), channel, true);
  return fold.result();
}

const sameSet = (a: ReadonlySet<Hex>, b: ReadonlySet<Hex>) =>
  a.size === b.size && [...a].every((id) => b.has(id));

/** The person's own devices and bots, and which of each are removed, from one device list: the channels are read again once, and not at all when none changed. */
export function setOwn(
  state: ReadingState,
  devices: ReadonlySet<Hex>,
  bots: ReadonlySet<Hex>,
  gone: ReadonlySet<Hex> = noSet(),
  goneApps: ReadonlySet<Hex> = noSet(),
): ReadingState {
  if (
    sameSet(devices, state.ownApps) &&
    sameSet(bots, state.ownBots) &&
    sameSet(gone, state.goneBots) &&
    sameSet(goneApps, state.goneApps)
  )
    return state;
  const fold = new Fold(state);
  fold.readAgain(new Set(devices), new Set(bots), new Set(gone), new Set(goneApps));
  return fold.result();
}

// MARK: names, arrangement, profiles, usage

/** The next state, with the profile shown made again from the names and the profile-write state it stands on. */
function withShown(state: ReadingState, change: Partial<ReadingState>): ReadingState {
  const next = { ...state, ...change };
  const write = next.profileWrite;
  const [name, icon] = write.pending
    ? [write.pending.name, write.pending.icon]
    : [personName(next.names), personIcon(next.names)];
  const shown: ShownProfile = {
    ...(name !== undefined && { name }),
    ...(icon !== undefined && { icon }),
    current: write.current,
    behind: write.behind,
    base: write.base,
  };
  return { ...next, profileShown: reuse(state.profileShown, shown) };
}

/** The person's own name, when one shows (a Mac has one person). */
export const personName = (names: Names): string | undefined => names.persons.values().next().value;

/** The person's own picture, when the profile read has one. */
export const personIcon = (names: Names): Uint8Array | undefined =>
  names.personIcons.values().next().value;

/** One `names` effect: each entry gives the name now shown for its target, or `null` when none shows. */
export function takeNames(state: ReadingState, effect: unknown): ReadingState {
  const d = new Draft(state.names);
  const set = <K extends keyof Names>(field: K, target: Hex, value: unknown) =>
    value === undefined
      ? d.drop(field, target as never)
      : d.put(field, target as never, value as never);
  for (const entry of isRecord(effect) ? listOf(effect.names) : []) {
    const target = isRecord(entry) ? hexOf(entry.target) : undefined;
    if (!isRecord(entry) || target === undefined) continue;
    switch (entry.row) {
      case "channel-name":
        set("channels", target, text(entry.name));
        break;
      case "person":
        set("persons", target, text(entry.name));
        set("personIcons", target, bytesOf(entry.icon));
        break;
      case "device":
        set("devices", target, text(entry.name));
        break;
    }
  }
  const names = d.result();
  return names === state.names ? state : withShown(state, { names });
}

function readSection(entry: unknown): Section | undefined {
  if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string")
    return undefined;
  const parent = text(entry.parent);
  return {
    id: entry.id,
    name: entry.name,
    channels: listOf(entry.channels).flatMap((c) => readHex(c) ?? []),
    ...(parent !== undefined && { parent }),
  };
}

/** One `arrangement` effect: the sections, the Panels channel, `askBeside`, the notification toggles and the two flags. */
export function takeArrangement(state: ReadingState, effect: unknown): ReadingState {
  const e = isRecord(effect) ? effect : {};
  const panels = readHex(e.panels);
  const notify = notifyToggles(e.notify);
  const fresh: Arrangement = {
    ...(Array.isArray(e.sections) && { sections: e.sections.flatMap((s) => readSection(s) ?? []) }),
    ...(panels !== undefined && { panels }),
    askBeside: e.askBeside !== false,
    ...(Object.keys(notify).length > 0 && { notify }),
    current: e.current === true,
    behind: e.behind === true,
  };
  const arrangement = reuse(state.arrangement, fresh);
  return arrangement === state.arrangement ? state : { ...state, arrangement };
}

/** One `profile-write` effect. */
export function takeProfileWrite(state: ReadingState, effect: unknown): ReadingState {
  const e = isRecord(effect) ? effect : {};
  const pending = isRecord(e.pending) && typeof e.pending.name === "string" ? e.pending : undefined;
  const icon = pending && bytesOf(pending.icon);
  const fresh: ShownProfileWrite = {
    current: e.current === true,
    behind: e.behind === true,
    base: e.base === true,
    ...(pending && { pending: { name: pending.name as string, ...(icon && { icon }) } }),
  };
  const profileWrite = reuse(state.profileWrite, fresh);
  return profileWrite === state.profileWrite ? state : withShown(state, { profileWrite });
}

/**
 * A list without a repeated entry: each stays at its first place, so no two rows of a list share an identity. Two spellings of one text (composed
 * and decomposed accents) are one entry, by canonical equivalence; the first spelling is kept.
 */
function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const canonical = value.normalize("NFC");
    if (seen.has(canonical)) return false;
    seen.add(canonical);
    return true;
  });
}

/** The map `field` of the state with `key` set to `value`, or taken away for none; the same map when it holds that already. */
function entry<V>(held: ReadonlyMap<Hex, V>, key: Hex, value: V | undefined): ReadonlyMap<Hex, V> {
  const d = new Draft({ held });
  if (value === undefined) d.drop("held", key);
  else d.put("held", key, value as never);
  return d.result().held;
}

/** A profile's card. The link read it with the protocol, which refuses a profile whose card does not read: the shape alone is checked here. */
function readCardShown(v: unknown): true | ProfileCard | undefined {
  if (v === true) return true;
  if (!isRecord(v)) return undefined;
  const [name, description] = [text(v.name), text(v.description)];
  return {
    ...(name !== undefined && { name }),
    ...(description !== undefined && { description }),
    ...(v.picture === true && { picture: true as const }),
  };
}

/** One `profile` effect: the profile shown for a bot, or none. */
export function takeProfile(state: ReadingState, effect: unknown): ReadingState {
  const bot = isRecord(effect) ? hexOf(effect.bot) : undefined;
  if (!isRecord(effect) || bot === undefined) return state;
  const p = effect.profile;
  const account = isRecord(p) && isRecord(p.account) ? p.account : undefined;
  const name = isRecord(p) ? text(p.name) : undefined;
  let profile: BotProfile | undefined;
  if (isRecord(p) && name !== undefined) {
    const folders = Array.isArray(p.folders)
      ? unique(p.folders.filter((f) => typeof f === "string"))
      : undefined;
    const [accountName, plan, icon, root] = [
      text(account?.name),
      text(account?.plan),
      bytesOf(p.icon),
      text(p.root),
    ];
    const card = readCardShown(p.card);
    profile = {
      name,
      ...(accountName !== undefined && { account: accountName }),
      ...(plan !== undefined && { plan }),
      ...(account?.login === "signed-out" && { login: "signed-out" as const }),
      ...(Number.isSafeInteger(account?.loginEndsAt) &&
        (account?.loginEndsAt as number) >= 0 && { loginEndsAt: account?.loginEndsAt as number }),
      ...(icon && { icon }),
      ...(card && { card }),
      models: listOf(p.models).flatMap((m) => readProfileModel(m) ?? []),
      ...(folders && { folders }),
      ...(folders && root !== undefined && { root }),
      ...(Array.isArray(p.panels) && { panels: p.panels.filter((x) => typeof x === "string") }),
      ...(typeof p.version === "string" && { version: p.version }),
      ...(p.start === true && { start: true as const }),
      ...(typeof p.build === "string" && { build: p.build }),
    };
  }
  const profiles = entry(state.profiles, bot, profile);
  return profiles === state.profiles ? state : { ...state, profiles };
}

/** One `usage` effect: the usage shown for a bot, or none (`null`, or one that does not read). */
export function takeUsage(state: ReadingState, effect: unknown): ReadingState {
  const bot = isRecord(effect) ? hexOf(effect.bot) : undefined;
  if (!isRecord(effect) || bot === undefined) return state;
  const usages = entry(state.usages, bot, readSessionUsage(effect.usage));
  return usages === state.usages ? state : { ...state, usages };
}

/** The display names the pairing store holds changed: the state holds a copy of the map, never the caller's own, which the store may write later. */
export function setBotNames(state: ReadingState, botNames: ReadonlyMap<Hex, string>): ReadingState {
  const names = reuse(state.botNames, new Map(botNames));
  return names === state.botNames ? state : { ...state, botNames: names };
}

/** The bots' labels of the device list changed: the state holds a copy of the map. */
export function setBotLabels(
  state: ReadingState,
  botLabels: ReadonlyMap<Hex, string>,
): ReadingState {
  const labels = reuse(state.botLabels, new Map(botLabels));
  return labels === state.botLabels ? state : { ...state, botLabels: labels };
}

/** The avatars the pairing store holds changed: the state holds a copy of the map, never the caller's own, and keeps the object of every avatar whose bytes did not change. */
export function setBotAvatars(
  state: ReadingState,
  botAvatars: ReadonlyMap<Hex, Uint8Array>,
): ReadingState {
  const avatars = reuse(state.botAvatars, new Map(botAvatars));
  return avatars === state.botAvatars ? state : { ...state, botAvatars: avatars };
}

/** The pending card edits of the pairing store changed: the state holds a copy of the map, and keeps the object of every unchanged edit. */
export function setBotCards(
  state: ReadingState,
  botCards: ReadonlyMap<Hex, PendingCard>,
): ReadingState {
  const cards = reuse(state.botCards, new Map(botCards));
  return cards === state.botCards ? state : { ...state, botCards: cards };
}
