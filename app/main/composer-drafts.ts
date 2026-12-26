/**
 * The composer's drafts (P7 plan 5.5 and 5.9): one for each place, kept by the main process in memory so that a closed window loses
 * none. An exception to design 3.1, by the owner's decision of 2026-12-09:
 * the text, the label and the files of messages not yet sent stay here until they go, and nothing is printed (invariant 3). The Mac
 * writes nothing of them to disk; the phone writes their text and label to one file (`drafts-file.ts`, iPhone app design, M10). The
 * keys stay in the link. A panel place's draft also holds the items its panel ticked, which are written into the message it sends or
 * holds.
 *
 * The link keeps a message without files on disk until the relay holds it, and one with files in memory alone. Where there is a
 * drafts file, the store keeps the text of such a message too, until the relay holds it, and gives it back to the draft if the app or
 * the link ends first, saying that the files were not sent. If the link does not queue the message and the draft is empty, the text
 * comes back the same way, with no notice. A page that has typed since puts that text in front of its own (`DraftState.cameBack`), and the link is told to forget
 * a refusal of that message, which would be a row beside its text.
 *
 * A place has the draft, the sends in flight or failed (its entries), the windows that asked for it and, after a bot's first message
 * of a launch has left from it, the words of that bot's update, until they are closed or no longer true. The draft has a generation:
 * the page sets its text with the one it was told last, and a set that carries an older one is dropped, so that a late set of a
 * frame or of `pagehide` never refills a draft that a send emptied. Older generations are accepted after a failed send's restore,
 * but that of a message whose text the store keeps: from the one the first restore replaced, since a page still there has not heard
 * of it and what it holds is newer than the restored text. A send made there goes, and a set is kept unless its field is untouched
 * and none was kept there since the last restore, until a set at the current generation or any move of the draft that is not a
 * restore.
 * Bytes never go back to a page: it gets names, sizes and
 * thumbnails. A file's bytes are held by one record (the draft's, then its entry's while the call is open): the release of a
 * trigger is that record leaving the store, so `stats` counts what is held and a test sees the trigger free it. The triggers are a
 * file's removal (an image's included: nothing of the text's undo holds it), the send (the draft moves into the entry with the files the
 * message names and the rest go), the call's answer, a drop. A picture is a held file like any other: the draft's files are one list in the
 * order of arrival, and the page shows its pictures apart from the text.
 */

import { toHex } from "../../src/protocol/bytes.ts";
import { SEAL_OVERHEAD } from "../../src/protocol/files.ts";
import {
  acknowledging,
  blank,
  composedWith,
  type Entry,
  FILES_TOO_BIG,
  HELD_FIRST,
  inFront,
  isCommand,
  isPicture,
  isSendable,
  LIMITS,
  type Outgoing,
  otherSource,
  type Piece,
  placeKey,
  putBack,
  refusal,
  restoreAfterFailure,
  sameItem,
  sameSource,
  TOO_MANY_FILES,
  UNTYPED,
  uniqueNames,
  untouched,
} from "../composer-rules.ts";
import type { Device } from "../host-interface.ts";
import {
  type ArgOf,
  type ChannelsState,
  type DraftFile,
  type DraftState,
  type Events,
  MAX_FILES,
  type Phase,
  type PickedFile,
  type PlaceRef,
  type Results,
  type Sent,
  type StartChoice,
  type TickedItem,
} from "../host-interface.ts";
import { isPictureType } from "../pages/composer/attachments/kinds.ts";
import { failureLine, SENT_THREW } from "../pages/composer/model/failure.ts";
import { assemble, imagesKey } from "../pages/composer/model/outgoing.ts";
import { notSentWords } from "../pages/requests/cards/not-sent.ts";
import { Refusal, type Router, type Sender } from "./router.ts";

const PLACE_GONE = "This composer is gone. Open it again to add the file.";
const DRAFT_MOVED = "The message changed while this file was read. Add it again.";
const refused = (name: string, line: string) => ({ is: "refused" as const, name, line });

/** A file of a draft or of a call in flight, with its bytes. */
interface Held extends Piece {
  readonly id: string;
  readonly bytes: Uint8Array;
  readonly thumbnail?: Uint8Array;
}

/** A file a pick has read and not yet stored, with the pictures it answered before it: as many, and their sealed bytes. */
interface Waiting {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
  readonly pictures: number;
  readonly answered: number;
}

/** The draft of a place. */
interface Slot {
  text: string;
  label?: string;
  files: Held[];
  /** The items its panel ticked; none rather than an empty list. */
  refs?: NonNullable<DraftState["refs"]>;
  generation: number;
  /**
   * What restores have replaced, while no page has shown that it heard of them: a `set` and a `send` made from `generation`, the one
   * the first restore replaced, are still accepted. `label` is what the last one wrote, `written` that a `set` behind it was kept.
   */
  replaced?: { generation: number; label: string | undefined; written?: true };
  /** `DraftState.cameBack`, until the draft moves on or a page is heard at this generation. */
  cameBack?: DraftState["cameBack"];
}

/** What a call at `generation` has not heard of, when that is restores alone. */
const unheard = ({ replaced, generation: now }: Slot, generation: number) =>
  replaced && generation >= replaced.generation && generation < now ? replaced : undefined;

/** A send: its row's words, and the files while its call is open. */
interface Kept {
  entry: Omit<Entry, "files">;
  files: Held[];
}

/** A first mention taken out of the draft while its bot's set-up works (plan 5.6): the draft's own fields, kept until it is sent or given back. */
interface Withheld {
  text: string;
  label: string;
  files: Held[];
}

/**
 * A message launched with files, kept until the relay holds it: its row's entry, its text (empty for a message of files alone) and
 * its mention where the place is no thread.
 */
interface Launched {
  readonly entry: string;
  readonly text: string;
  readonly label?: string;
  /** Who sent it. */
  readonly from: Sender;
  /** The send has answered; `name` is its outbox item's, where it was queued. */
  answered?: true;
  name?: string;
}

/** A bot's update as a place holds it: what the page is told, and whether the versions known now still say it. */
export type HeldUpdate = NonNullable<DraftState["update"]> & { stands(): boolean };

interface Where {
  readonly ref: PlaceRef;
  draft: Slot;
  held?: Withheld;
  /** The update of the bot a message from here went to (`DraftState.update`), in memory alone. */
  update?: HeldUpdate;
  /**
   * Counts the moves of the draft's files other than the page's own `attach` and `remove`: a send, a hold, a held message given back, a
   * drop. A pick stores its files only when none happened during its reads, since a hold and its ending can both land in one read.
   */
  moves: number;
  readonly entries: Kept[];
  /** Apart from the entries and their rows: a row's end does not say that the relay holds the message. */
  launched: Launched[];
  /** Files meant for a message from here were not sent: said until the owner closes it, attaches a file or sends. */
  unsent?: true;
  /** The windows that asked for this place: they hear its changes. */
  readonly windows: Set<number>;
}

/** A draft as the phone's file holds it: its place, its text and the bot its label names. */
export interface SavedDraft {
  place: PlaceRef;
  text: string;
  label?: string;
  /** It held files that were not sent, or is the text of a message with files the relay may not hold. */
  unsent?: true;
}

/** A file a pick read: its name, its type and its bytes. */
export type Chosen = { name: string; type: string; bytes: Uint8Array };

/** A file of a pick for a composer: read, or refused with the words of the notice, which name the file and no folder. */
export type ChosenOrRefused =
  ({ is: "read" } & Chosen) | { is: "refused"; name: string; line: string };

/**
 * A file of a pick before its bytes are read: its name, type and size by `stat`, and the read that makes it a `ChosenOrRefused`. The pick
 * judges the size first, so a file past a limit is refused unread, and calls `read` for one file at a time.
 */
export type Offered =
  | { is: "offered"; name: string; type: string; size: number; read(): Promise<ChosenOrRefused> }
  | { is: "refused"; name: string; line: string };

/** The requests of the contract that are the store's, each with the sender and the argument the router checked. */
export interface Drafts {
  draft(from: Sender, arg: ArgOf<"composer:draft">): Results["composer:draft"];
  set(from: Sender, arg: ArgOf<"composer:set">): Results["composer:set"];
  attach(from: Sender, arg: ArgOf<"composer:attach">): Results["composer:attach"];
  remove(from: Sender, arg: ArgOf<"composer:remove">): Results["composer:remove"];
  send(from: Sender, arg: ArgOf<"composer:send">): Results["composer:send"];
  dismiss(from: Sender, arg: ArgOf<"composer:dismiss">): Results["composer:dismiss"];
  settled(from: Sender, arg: ArgOf<"composer:settled">): Results["composer:settled"];
  /** The link's phase changed: the drafts are dropped where the pairing ends, and a `starting` that ends none brings back what the link held. */
  phase(phase: Phase, restart?: boolean): void;
  /** The place's window opened or closed: the pages that show the place are told its state again. A place no page asked for is no one's. */
  refresh(place: PlaceRef): void;
  /**
   * A thread's own window ended (#115): what was typed in it is here alone, a `set` telling no one. The draft gets a new generation,
   * so that each page that holds the place takes its text and refuses its own older one.
   */
  rewritten(place: PlaceRef): void;
  /**
   * Takes the draft out of the place for the bot's first set-up, only if its label is that bot and it can be sent
   * (text beyond blanks, or a file the message carries, and a body within the frame). Nothing is held twice: a message already held stays,
   * and a thread's composer holds none (a set-up is asked at a channel's top level alone). Whether it took the draft's message.
   */
  hold(place: PlaceRef, bot: string): boolean;
  /**
   * The message the place's draft would hold, as the bot reads it: its text assembled (the ticked items' lines and the pictures' places
   * in it) and whether it carries files; none when the draft could not be sent.
   */
  messageOf(place: PlaceRef): { text: string; files: boolean } | undefined;
  /** Why the place's draft cannot go as a prompt with `start`, in the words the owner reads: `hold` and `sendHeld` refuse it without saying so. None for an empty one. */
  refusalOf(place: PlaceRef, start?: StartChoice): string | undefined;
  /** The held message returns to the draft, as it was into an empty one, else in front of it; none held, no change. */
  putBack(place: PlaceRef): void;
  /** The label of the place's draft: the bot a message there is for; none for a place no call made and for a draft with no label. */
  labelOf(place: PlaceRef): string | undefined;
  /**
   * The held message goes to its bot as the prompt it was, by the path of a send, with its own files and not the new draft's. With `start`
   * (the message window's choice) the prompt carries it. The composer's own window closes, as after a send,
   * where its field holds nothing by then.
   * Whether it launched the message: a message the send's checks refuse, or none held, goes back to the draft and nothing is sent.
   */
  sendHeld(from: Sender, place: PlaceRef, options?: { start?: StartChoice }): boolean;
  /**
   * A pick of the file panel with a place: the files are read one at a time, each judged by its size from `stat` before its read, so a
   * file past a limit is refused unread and the totals stop further reads. The files read join the draft together after the last read,
   * and none does when the draft was sent, held or given a held message back meanwhile. A file goes into the draft, or is refused by its name
   * against the limits of a message (counting the pictures this pick already took). A picture (any `image/*` type: the page decides what
   * it can decode and makes a file of the rest) is not stored and is judged only by what a
   * new encoding cannot change (its own size against a file's, the counts): its bytes go back once, for the page to make its
   * thumbnail, write it again if it must, and attach it, which applies the pictures' byte limits to the copy it holds.
   */
  pick(from: Sender, arg: { place: PlaceRef; files: Offered[] }): Promise<PickedFile[]>;
  /**
   * The Files panel's `Send to`, between two panel places of one channel: the text and the images go together, into a draft that holds no
   * text and no image, when the source holds a text or an image; the other files go into a draft that holds none; the ticked items always
   * go, in place of the target's of another bot or folder. Both get a new generation, so that a late `set` of either field writes nothing back, and
   * both are told. Labels, sends in flight and a held message stay.
   */
  move(from: Sender, arg: ArgOf<"composer:move">): Results["composer:move"];
  /** Ticks or unticks an item of a panel place's draft; one from another bot or folder takes the place of those held. */
  tick(from: Sender, arg: ArgOf<"composer:tick">): Results["composer:tick"];
  /** The panel place is about `source`: items of another bot or folder go, and `label` becomes the draft's. */
  address(from: Sender, arg: ArgOf<"composer:address">): Results["composer:address"];
  /** The owner closed the words over a place's field: the notice of the files not sent, else the update's. */
  closeUpdate(from: Sender, arg: ArgOf<"composer:close-update">): Results["composer:close-update"];
  /** The versions were told anew: the update's words that no longer stand go. */
  judgeUpdates(): void;
  /** Drops one place, with its entries and its bytes. */
  forget(place: PlaceRef): void;
  /** Drops every place of a channel. */
  forgetChannel(channel: string): void;
  /** Drops the places that answer in a thread, the panel's own included. */
  forgetThread(channel: string, thread: string): void;
  /**
   * The unsent text of each place, for the phone's file (iPhone app design, M10): the draft's, with a message held for a set-up in
   * front of it as `putBack` joins them, and the texts of the messages with files the relay may not hold in front of both. A send in
   * flight and a failed one are otherwise rows, no drafts; a file's bytes are never written.
   */
  saved(): SavedDraft[];
  /**
   * Puts the drafts a file held into their places, but where a text was typed meanwhile; one that lost files joins what was typed,
   * in front of it, and says so. The windows that show a place are told.
   */
  load(saved: readonly SavedDraft[]): void;
  /** One of the link's publications, or its light: what says the relay holds a message with files, or that the link holding it ended. */
  heard(event: keyof Events, payload: unknown): void;
  /** What the store holds, counted from its own records: the bytes of files and thumbnails, the files, the entries and the places. */
  stats(): { bytes: number; files: number; entries: number; places: number };
}

/**
 * Whether the drafts go at `phase`: every phase but `paired` and a failed fault.
 * `restart`: a `starting` that ends no pairing, as the link client marks it (`main/link-client.ts`):
 * the link's process coming back, and every one on the phone.
 */
export function dropsDrafts(phase: Phase, restart = false): boolean {
  if (phase.is === "paired" || (phase.is === "fault" && phase.kind === "failed")) return false;
  return !(phase.is === "starting" && restart);
}

/**
 * Whether a pairing that was held has ended at `phase`: where the drafts go, but for a `starting`, which says nothing yet (a link that
 * comes back or a Retry reads the same pairing again).
 */
export function endsPairing(phase: Phase): boolean {
  return phase.is !== "starting" && dropsDrafts(phase);
}

/**
 * What the link client hands the router, with the drafts, the windows and the versions following the phase: the client's own `starting`
 * after its process ends is told as a restart, and the versions go with a pairing that ended.
 */
export function followingPhases(
  router: Pick<Router, "publishPhase">,
  drafts: Pick<Drafts, "phase">,
  windows: { phase(phase: Phase): void },
  versions?: { clear(): void },
): (phase: Phase, restart?: boolean) => void {
  return (phase, restart) => {
    router.publishPhase(phase);
    drafts.phase(phase, restart);
    windows.phase(phase);
    if (endsPairing(phase)) versions?.clear();
  };
}

const keyOf = placeKey;
const normal = ({ channel, thread, panel }: PlaceRef): PlaceRef => ({
  channel,
  ...(thread !== undefined && { thread }),
  ...(panel && { panel: true }),
});
const held = (files: readonly Held[]) =>
  files.reduce((sum, file) => sum + file.bytes.byteLength + (file.thumbnail?.byteLength ?? 0), 0);

/** The link's `channels:send` as the store makes it: the main process's own call, whose answer is a `Sent` or a throw. */
export interface DraftsDeps {
  send(from: Sender, message: Outgoing): Promise<Sent>;
  router: Pick<Router, "deliverTo">;
  /** Whether a window of the place is open: the stub of the small composer. None, when the windows are not there (a test). */
  windowOpen?(place: PlaceRef): boolean;
  /** Closes the place's window, if it has one: at the call of a send. */
  closeWindow?(place: PlaceRef): void;
  /**
   * A draft's text or label may have changed: the phone's file follows (M10). Given where there is such a file, and only there is
   * the text of a message with files kept.
   */
  changed?(): void;
  /** The link's `channels:acknowledge` as the main process's own call: given with `changed`. */
  acknowledge?(from: Sender, refused: ArgOf<"channels:acknowledge">): Promise<unknown>;
  /** The device a refusal's line names; the Mac where none. */
  device?: Device;
  /** The update of `bot` to say, asked when a message to it has gone; none where the app updates no bot. */
  update?(bot: string): HeldUpdate | undefined;
}

/** The store of drafts. */
export function createDrafts(deps: DraftsDeps): Drafts {
  const places = new Map<string, Where>();
  // One counter for every generation, so that a place made again after a drop never repeats one a page still holds.
  let clock = 0;
  let serial = 0;

  // The empty draft each dropped place told its windows, by key: the place the next call makes again takes it, so the generation the
  // windows were told is the one the page's first `set` must carry. Holds no bytes.
  const dropped = new Map<string, Slot>();
  // The names the link told the relay holds while a send of a message with files had not answered: a name can be told first.
  const relayHeld = new Set<string>();
  const launched = () => [...places.values()].flatMap((where) => where.launched);
  const unanswered = () => launched().some((record) => !record.answered);

  /** The place, made when there is none. */
  const made = (place: PlaceRef): Where => {
    const key = keyOf(place);
    let where = places.get(key);
    if (where === undefined) {
      where = {
        ref: normal(place),
        draft: dropped.get(key) ?? fresh(),
        moves: 0,
        entries: [],
        launched: [],
        windows: new Set(),
      };
      dropped.delete(key);
      places.set(key, where);
    }
    return where;
  };
  /** The place of a request that makes one: `draft`, `set` and `attach`. */
  const at = (from: Sender, place: PlaceRef): Where => {
    const where = made(place);
    where.windows.add(from.id);
    return where;
  };
  /** The place of any other request: one that was never made is no one's, and a stale or invented key makes none. */
  const known = (from: Sender, place: PlaceRef): Where | undefined => {
    const where = places.get(keyOf(place));
    where?.windows.add(from.id);
    return where;
  };
  const fresh = (): Slot => ({ text: "", files: [], generation: ++clock });

  const fileOf = ({ id, name, type, size, thumbnail }: Held): DraftFile => ({
    id,
    name,
    type,
    size,
    ...(thumbnail !== undefined && { thumbnail }),
  });
  const stateOf = ({ draft, entries, held, ref, update, unsent }: Where): DraftState => ({
    text: draft.text,
    ...(draft.label !== undefined && { label: draft.label }),
    files: draft.files.map(fileOf),
    ...(draft.refs && {
      refs: { source: draft.refs.source, items: [...draft.refs.items] },
    }),
    generation: draft.generation,
    ...(draft.replaced && { restored: true as const }),
    ...(draft.cameBack && { cameBack: draft.cameBack }),
    entries: entries.map(({ entry, files }) => ({
      ...entry,
      ...(files.length > 0 && { files: files.map(({ name, type }) => ({ name, type })) }),
    })),
    window: deps.windowOpen?.(ref) ?? false,
    ...(held !== undefined && { held: true as const }),
    ...(update && { update: { bot: update.bot, words: update.words } }),
    ...(unsent && { unsent }),
  });
  const tell = (where: Where) => {
    for (const id of where.windows)
      deps.router.deliverTo(id, "composer:changed", { place: where.ref, state: stateOf(where) });
    deps.changed?.();
  };
  /** The draft moves on: nothing written against an older generation is accepted. */
  const advance = (draft: Slot) => {
    draft.generation = ++clock;
    delete draft.replaced;
    delete draft.cameBack;
  };
  /** The draft's items are `items`, ticked on `source`; with none it holds neither. */
  const tickedOn = (draft: Slot, source: ArgOf<"composer:tick">["source"], items: TickedItem[]) => {
    if (items.length === 0) delete draft.refs;
    else draft.refs = { source, items };
  };
  const live = (where: Where, kept: Kept) =>
    places.get(keyOf(where.ref)) === where && where.entries.includes(kept);

  /** The place's draft is gone with its entries; the windows that showed it are told an empty one. */
  const drop = (key: string, where: Where) => {
    places.delete(key);
    where.draft = fresh();
    where.moves++;
    dropped.set(key, where.draft);
    where.entries.length = 0;
    // A message held for a set-up goes with its place; the windows are told a draft that holds nothing.
    delete where.held;
    delete where.update;
    delete where.unsent;
    where.launched = [];
    if (!unanswered()) relayHeld.clear();
    tell(where);
  };

  /**
   * A call that queued nothing gives its text and label back: only into an empty draft with no label. The files are released on the answer,
   * the images with them; the draft's own files, attached after the send, stay. Whether it gave them back.
   */
  function restore(where: Where, kept: Kept): boolean {
    const { draft, ref } = where;
    const before = { ...draft };
    const after = restoreAfterFailure(before, kept.entry, {
      thread: ref.thread !== undefined,
      panel: ref.panel === true,
    });
    if (after === before) return false;
    // A text that is kept on disk is in the draft alone once its record goes: it comes back as when the link ends, so that no
    // write made before it takes its place.
    const record = where.launched.find((one) => one.entry === kept.entry.id);
    if (record !== undefined) {
      comeBack(where, [record]);
      return true;
    }
    draft.text = after.text;
    if (after.label === undefined) delete draft.label;
    else draft.label = after.label;
    // Restores in a row, the page having heard of none, leave it as far behind as the first did.
    const generation = draft.replaced?.generation ?? draft.generation;
    const replaced = { generation, label: after.label };
    advance(draft);
    draft.replaced = replaced;
    return true;
  }

  /** The record of `entry` is not kept: the owner dismissed its row, or the draft has its text again. */
  function forgetRecord(where: Where, entry: string) {
    where.launched = where.launched.filter((record) => record.entry !== entry);
  }

  /** A message whose text came back is no refused row of its own: the link forgets its refusal, if it holds one. */
  function forgetRefusal(from: Sender, { ref }: Where, name: string) {
    deps.acknowledge?.(from, acknowledging(ref.channel, name)).catch(() => {});
  }

  /** The relay holds these messages: their records go. */
  function relayHolds(names: readonly string[]) {
    const told = new Set(names);
    let went = false;
    for (const where of places.values()) {
      const rest = where.launched.filter(({ name }) => name === undefined || !told.has(name));
      went ||= rest.length < where.launched.length;
      where.launched = rest;
    }
    if (unanswered()) for (const name of told) relayHeld.add(name);
    if (went) deps.changed?.();
  }

  /** The record of an answered send takes its name, and goes if the link told that name first. */
  function named(where: Where, entry: string, name: string | undefined) {
    const record = where.launched.find((one) => one.entry === entry);
    if (record !== undefined) {
      record.answered = true;
      if (name !== undefined) {
        record.name = name;
        if (relayHeld.has(name)) forgetRecord(where, entry);
      }
    }
    if (!unanswered()) relayHeld.clear();
  }

  /** `earlier` comes back into the place's draft, in front of what is there. */
  function comeBack(where: Where, earlier: Parameters<typeof inFront>[0]) {
    const back = inFront(earlier, { text: "" });
    // Those no page has shown that it heard of stay named beside this one; `advance` drops them.
    const before = where.draft.cameBack ?? [];
    Object.assign(where.draft, inFront([back], where.draft));
    advance(where.draft);
    where.draft.cameBack = [{ ...back, generation: where.draft.generation }, ...before];
  }

  /** The link that held the messages in memory is gone: their texts come back, and their rows go. */
  function linkEnded() {
    for (const where of places.values()) {
      const records = where.launched;
      if (records.length === 0) continue;
      const gone = new Set(records.map((record) => record.entry));
      const rest = where.entries.filter((kept) => !gone.has(kept.entry.id));
      where.entries.splice(0, where.entries.length, ...rest);
      where.launched = [];
      comeBack(where, records);
      where.unsent = true;
      tell(where);
      for (const { from, name } of records)
        if (name !== undefined) forgetRefusal(from, where, name);
    }
    relayHeld.clear();
  }

  function answered(where: Where, kept: Kept, from: Sender, sent: Sent | undefined) {
    if (!live(where, kept)) {
      // Its text can come back before its name is known.
      if (sent?.is === "queued") forgetRefusal(from, where, sent.name);
      return;
    }
    kept.files = [];
    const line = sent === undefined ? SENT_THREW : failureLine(sent, deps.device);
    if (line === undefined && sent?.is === "queued") {
      kept.entry = { ...kept.entry, phase: "queued", name: sent.name };
      // Asked here, where every message to a bot is known to have gone, and only then: a message that went nowhere keeps the
      // bot's notice for the next one.
      const update = kept.entry.label === undefined ? undefined : deps.update?.(kept.entry.label);
      if (update) where.update = update;
    } else {
      kept.entry = { ...kept.entry, phase: "failed", line: line ?? SENT_THREW };
      // A text given back is the draft's to keep; a message of files alone has none to give, and stays with its row.
      if (restore(where, kept) && kept.entry.text !== "") forgetRecord(where, kept.entry.id);
    }
    named(where, kept.entry.id, kept.entry.name);
    tell(where);
  }

  /**
   * Why a file may not join the draft, if it may not: every held file counts, the images toward their limits and all toward the sealed
   * total. `more` are the files a pick has taken but not stored.
   */
  const limit = (draft: Slot, piece: Piece, more: readonly Piece[] = []): string | undefined => {
    const seen = [...draft.files, ...more];
    return seen.length >= MAX_FILES ? TOO_MANY_FILES : refusal(piece, seen);
  };

  /** The draft's text with the ticked items' lines, as the field has it. */
  const composedOf = (draft: Slot) => composedWith(draft.text, draft.refs?.items ?? []);

  /** The place's call is made: its row stands for it until the link answers. The caller has already moved the files and the text into `files` and `message`. */
  function launch(
    where: Where,
    from: Sender,
    message: Extract<Outgoing, { is: "text" | "prompt" }>,
    files: Held[],
  ) {
    const kept: Kept = {
      entry: {
        id: `e${++serial}`,
        text: message.text,
        ...(message.is === "prompt" && { label: message.bot }),
        phase: "calling",
      },
      files,
    };
    where.entries.push(kept);
    delete where.update;
    delete where.unsent;
    if (deps.changed && files.length > 0) {
      const { id, text, label } = kept.entry;
      const mention = where.ref.thread === undefined ? label : undefined;
      where.launched.push({
        entry: id,
        text,
        from,
        ...(mention !== undefined && { label: mention }),
      });
    }
    tell(where);
    (async () => deps.send(from, message))().then(
      (sent) => answered(where, kept, from, sent),
      () => answered(where, kept, from, undefined),
    );
    // A message that goes ends the composer's own window, whichever path sent it, unless the field already holds the next one:
    // a held message goes later than its Return, and the window must not close under what is being written.
    if (blank(composedOf(where.draft)) && where.draft.files.length === 0)
      deps.closeWindow?.(where.ref);
    return kept;
  }

  /**
   * What `draft` says as a message to its bot: its text with the ticked items' lines as the field has it (`composed`) and assembled
   * (`text`), and whether it carries files; none for no draft or one that cannot be sent: text beyond blanks or a file the message carries
   * is needed (an image is a file), and a body within the frame.
   */
  function readable(draft: Slot | undefined) {
    if (draft === undefined) return undefined;
    const text = composedOf(draft);
    const made = assemble(text, draft.files, true);
    if (made.is !== "made" || (made.files.length === 0 && blank(text))) return undefined;
    return { composed: text, text: made.text, files: made.files.length > 0 };
  }

  /** The held message joins the draft again (`putBack`): the held label wins, a generation says the draft changed. */
  function giveBack(where: Where, held: Withheld) {
    const { draft } = where;
    const joined = putBack(held, draft);
    draft.text = joined.text;
    draft.files = [...joined.files];
    if (joined.label === undefined) delete draft.label;
    else draft.label = joined.label;
    advance(draft);
    delete where.held;
    where.moves++;
    tell(where);
  }

  /** A file the page read or a pick stored: the limits first, then the record. */
  function add(
    where: Where,
    file: {
      name: string;
      type: string;
      bytes: Uint8Array;
      thumbnail?: Uint8Array;
    },
    more: readonly Piece[] = [],
  ): Results["composer:attach"] {
    const { bytes, thumbnail } = file;
    // The size is what arrived, never what a page says.
    const piece: Held = {
      id: `f${++serial}`,
      name: file.name,
      type: file.type,
      bytes,
      ...(thumbnail !== undefined && { thumbnail }),
      size: bytes.byteLength,
    };
    const line = limit(where.draft, piece, more);
    if (line !== undefined) return { is: "refused", line };
    where.draft.files.push(piece);
    // A stored file closes the notice of the files not sent. No state tells it: the page that attached closes its own as it takes
    // the file, so that no state draws the file twice.
    delete where.unsent;
    return { is: "attached", file: fileOf(piece) };
  }

  const carried = (draft: Slot, ids: readonly string[]) => {
    const files = ids.map((id) => draft.files.find((file) => file.id === id));
    return files.every((file): file is Held => file !== undefined) &&
      new Set(ids).size === ids.length
      ? files
      : undefined;
  };

  return {
    draft: (from, { place }) => stateOf(at(from, place)),

    set(from, { place, generation, text, label }) {
      const where = at(from, place);
      const { draft } = where;
      const behind = unheard(draft, generation);
      // A set at the current generation shows that the page has heard of the restore, or of what came back.
      if (generation === draft.generation) {
        delete draft.replaced;
        delete draft.cameBack;
      }
      // Until a set behind it is kept, an untouched field is the page's copy from before the text came back. After one, the page's
      // field is the draft, and an emptied one is what the owner deleted.
      else if (!behind || (!behind.written && untouched({ text, label }, behind.label)))
        return { kept: false, generation: draft.generation };
      else behind.written = true;
      draft.text = text;
      if (label === undefined) delete draft.label;
      else draft.label = label;
      deps.changed?.();
      return { kept: true, generation: draft.generation };
    },

    attach(from, { place, ...file }) {
      const where = at(from, place);
      const answer = add(where, file);
      if (answer.is === "attached") deps.changed?.();
      return answer;
    },

    remove(from, { place, file }) {
      const draft = known(from, place)?.draft;
      if (draft === undefined) return false;
      const found = draft.files.find((one) => one.id === file);
      if (found === undefined) return false;
      draft.files = draft.files.filter((one) => one !== found);
      deps.changed?.();
      return true;
    },

    send(from, { place, generation, message, files: ids, refs = [] }) {
      // A word of the daemon needs no draft, and a message of another channel or thread is no one's: all are the page's mistake.
      const thread =
        message.thread === undefined ? undefined : `${message.thread.device}${message.thread.name}`;
      if (
        message.channel !== place.channel ||
        thread !== place.thread ||
        (message.is === "prompt" && (message.control || message.start !== undefined))
      )
        throw new Refusal("composer:send", "wrong shape");
      const refused = (): Results["composer:send"] => ({
        is: "refused",
        line: notSentWords({ is: "refused", why: "bad-input" }),
      });
      // A place no call made holds nothing to send.
      const where = known(from, place);
      if (where === undefined) return refused();
      const { draft } = where;
      // A repeat of a send, or a send of a page that missed a change, reaches the link once: the page asked for the draft it saw, a
      // restore being the one change it may have missed and still send. A tick raises no generation (a text on its way would be
      // refused), so the items the page wrote are compared with the draft's.
      const items = draft.refs?.items ?? [];
      const written =
        refs.length === items.length &&
        items.every((item, i) => sameItem(item, refs[i] as TickedItem));
      const seen = generation === draft.generation || unheard(draft, generation) !== undefined;
      if (!seen || !written) return { is: "stale", generation: draft.generation };
      // The page refuses it too: a command takes no items, which the bot would run inside the command's text. The draft's text and the
      // page's own are both asked.
      if (items.length > 0 && (isCommand(draft.text) || isCommand(message.text))) return refused();
      const files = carried(draft, ids);
      if (files === undefined) return refused();
      const names = uniqueNames(files.map((file) => file.name));
      const assembled = {
        ...message,
        files: files.map((file, i) => ({
          bytes: file.bytes,
          type: file.type,
          name: names[i] as string,
        })),
      };
      const images = message.images ?? [];
      if (!isSendable(assembled) || !images.every((image) => names.includes(image.name)))
        return refused();

      // At the call: the draft goes into the entry and is empty, so that the next text is a send of its own.
      where.draft = fresh();
      where.moves++;
      const kept = launch(
        where,
        from,
        assembled,
        files.map((file, i) => ({ ...file, name: names[i] as string })),
      );
      return { is: "sent", entry: kept.entry.id, generation: where.draft.generation };
    },

    dismiss(from, { place, entry }) {
      const where = known(from, place);
      const found = where?.entries.find((kept) => kept.entry.id === entry);
      if (where === undefined || found === undefined || found.entry.phase === "calling") return;
      where.entries.splice(where.entries.indexOf(found), 1);
      forgetRecord(where, entry);
      tell(where);
    },

    settled(from, { place, entries }) {
      const where = known(from, place);
      if (where === undefined) return;
      const before = where.entries.length;
      const rest = where.entries.filter(
        (kept) => kept.entry.phase === "calling" || !entries.includes(kept.entry.id),
      );
      if (rest.length === before) return;
      where.entries.splice(0, before, ...rest);
      tell(where);
    },

    phase(phase, restart = false) {
      if (dropsDrafts(phase, restart)) for (const [key, where] of [...places]) drop(key, where);
      // A new fork, or a retry after the connection was stopped: no link holds what was in memory.
      else if (phase.is === "starting") linkEnded();
    },

    heard(event, payload) {
      if (launched().length === 0) return;
      // Only a stopped connection says `ended`; a fault does not, and may leave one running.
      if (event === "link:light" && payload === "ended") linkEnded();
      else if (event === "link:channels") {
        const items = Object.values((payload as ChannelsState).outboxes).flat();
        relayHolds(items.filter((item) => item.state === "sent").map((item) => item.name));
      } else if (event === "link:reading") {
        const reading = payload as Events["link:reading"];
        if (reading.is !== "delivered") return;
        const views = reading.views as unknown as { do: string; name?: Uint8Array }[];
        relayHolds(
          views.flatMap(({ do: kind, name }) => (kind === "message" && name ? [toHex(name)] : [])),
        );
      }
    },

    refresh(place) {
      const where = places.get(keyOf(place));
      if (where !== undefined) tell(where);
    },

    rewritten(place) {
      const where = places.get(keyOf(place));
      if (where === undefined) return;
      advance(where.draft);
      tell(where);
    },

    hold(place, bot) {
      const where = places.get(keyOf(place));
      if (where === undefined || where.held !== undefined || where.ref.thread !== undefined)
        return false;
      const { draft } = where;
      const read = readable(draft);
      if (draft.label !== bot || read === undefined) return false;
      // The ticked items go with the message as its lines, so a message put back holds them in its text.
      where.held = {
        text: read.composed,
        label: bot,
        files: draft.files,
      };
      where.draft = fresh();
      where.moves++;
      tell(where);
      return true;
    },

    messageOf(place) {
      const read = readable(places.get(keyOf(place))?.draft);
      return read && { text: read.text, files: read.files };
    },

    refusalOf(place, start) {
      const where = places.get(keyOf(place));
      if (where === undefined) return undefined;
      const made = assemble(composedOf(where.draft), where.draft.files, true, start);
      if (made.is === "refused") return made.line;
      return where.held !== undefined && readable(where.draft) ? HELD_FIRST : undefined;
    },

    putBack(place) {
      const where = places.get(keyOf(place));
      if (where?.held !== undefined) giveBack(where, where.held);
    },

    labelOf(place) {
      return places.get(keyOf(place))?.draft.label;
    },

    sendHeld(from, place, options) {
      const where = places.get(keyOf(place));
      const { held } = where ?? {};
      if (where === undefined || held === undefined) return false;
      const made = assemble(held.text, held.files, true, options?.start);
      // The held message was checked when it was taken out: a refusal here is a state that moved since, and the message is not lost.
      const files =
        made.is === "made"
          ? made.files.map((one) => ({
              ...(held.files.find((file) => file.id === one.id) as Held),
              name: one.name,
              type: one.type,
            }))
          : [];
      const message = {
        is: "prompt" as const,
        channel: where.ref.channel,
        bot: held.label,
        text: made.is === "made" ? made.text : "",
        ...(made.is === "made" && imagesKey(made.images)),
        files: files.map(({ bytes, type, name }) => ({ bytes, type, name })),
        ...(options?.start !== undefined && { start: options.start }),
      };
      if (made.is !== "made" || !isSendable(message)) {
        giveBack(where, held);
        return false;
      }
      delete where.held;
      launch(where, from, message, files);
      return true;
    },

    async pick(from, { place, files }) {
      // The panel was open while the place could be removed: a pick makes no place, it fills one that is there.
      const where = known(from, place);
      if (where === undefined)
        return files.map((one) => (one.is === "refused" ? one : refused(one.name, PLACE_GONE)));
      // The draft the pick began in and its moves: a send, a set-up's hold or its ending moves its files, and the files read after that
      // have no draft to join. The files read wait in `answer` and join the draft together after the last read, so that no picked file
      // is in a draft, or in a message held from it, while a read is awaited.
      const slot = where.draft;
      const moves = where.moves;
      const taken: Piece[] = [];
      const answer: (PickedFile | Waiting)[] = [];
      const waiting = () => answer.filter((one): one is Waiting => !("is" in one));
      const sealed = (files: readonly { bytes: Uint8Array }[]) =>
        files.reduce((sum, file) => sum + file.bytes.byteLength + SEAL_OVERHEAD, 0);
      // The pictures answered stay whole in main and cross the IPC together, so they share the message's sealed total with the files the
      // draft holds and those the pick read, each counted as its bytes and the seal's tag, though `attach` judges the copy the page writes again.
      let answered = 0;
      const crosses = (size: number, pictures = answered, more = waiting()) =>
        pictures + sealed(where.draft.files) + sealed(more) + size + SEAL_OVERHEAD > LIMITS.message;
      const pieces = () => [
        ...taken,
        ...waiting().map(({ name, type, bytes }) => ({ name, type, size: bytes.byteLength })),
      ];
      // `isPictureType` (any `image/*`) is what a pick reads as a picture: the page makes the file of it.
      // A picture's bytes are judged by `attach` on the copy the page writes again, so here it counts as a picture of no size and only its own
      // size is held to a file's limit; a file is judged whole, as it is held.
      const judge = (name: string, type: string, size: number) =>
        isPictureType(type)
          ? (refusal({ name, type: UNTYPED, size }, []) ??
            limit(where.draft, { name, type, size: 0 }, pieces()))
          : limit(where.draft, { name, type, size }, pieces());
      // A file and a picture alike count the pictures already answered, before the read (its offered size) and after it (its bytes).
      const over = (name: string, type: string, size: number) =>
        judge(name, type, size) ?? (crosses(size) ? FILES_TOO_BIG : undefined);
      for (const [index, one] of files.entries()) {
        if (one.is === "refused") {
          answer.push(one);
          continue;
        }
        const { name, type } = one;
        const unread = over(name, type, one.size);
        if (unread !== undefined) {
          answer.push({ is: "refused", name, line: unread });
          continue;
        }
        const read = await one.read();
        // A place dropped while a file was read has no draft to take it, and its files went with it; a send, a set-up's hold or its
        // ending moved the draft the pick began in. No file of the pick is in it: the owner hears each one the pick read as not added.
        const gone = places.get(keyOf(place)) !== where;
        if (gone || where.draft !== slot || where.moves !== moves) {
          const line = gone ? PLACE_GONE : DRAFT_MOVED;
          return [
            ...answer.map((one) => ("is" in one ? one : refused(one.name, line))),
            ...files
              .slice(index)
              .map((rest) => (rest.is === "refused" ? rest : refused(rest.name, line))),
          ];
        }
        if (read.is === "refused") {
          answer.push(read);
          continue;
        }
        const { bytes } = read;
        const line = isPictureType(type)
          ? over(name, type, bytes.byteLength)
          : crosses(bytes.byteLength)
            ? FILES_TOO_BIG
            : judge(name, type, bytes.byteLength);
        if (line !== undefined) {
          answer.push(refused(name, line));
          continue;
        }
        if (isPictureType(type)) {
          taken.push({ name, type, size: 0 });
          answered += bytes.byteLength + SEAL_OVERHEAD;
          answer.push({ is: "picture", name, type, bytes });
          continue;
        }
        answer.push({ name, type, bytes, pictures: taken.length, answered });
      }
      // One step with no await since the last read: each file joins the draft in order, judged again on the draft as it is now (the page
      // may have attached a file during a read) with the pictures answered before it, as the loop judged it.
      return answer.map((one) => {
        if ("is" in one) return one;
        if (crosses(one.bytes.byteLength, one.answered, []))
          return refused(one.name, FILES_TOO_BIG);
        const stored = add(where, one, taken.slice(0, one.pictures));
        return stored.is === "attached"
          ? { is: "attached", file: stored.file }
          : refused(one.name, stored.line);
      });
    },

    move(from, { from: source, to }) {
      if (!source.panel || !to.panel || source.channel !== to.channel)
        throw new Refusal("composer:move", "wrong shape");
      if (keyOf(source) === keyOf(to)) return;
      // A place no call made holds nothing to move, and makes no draft of the other.
      const left = known(from, source);
      if (left === undefined) return;
      const taken = at(from, to);
      const [here, there] = [left.draft, taken.draft];
      // The text and the images are one message: they go together into a draft that holds neither, and the other files into a draft that
      // holds none.
      const hasImage = (draft: Slot) => draft.files.some(isPicture);
      const text = there.text === "" && !hasImage(there) && (here.text !== "" || hasImage(here));
      const chips = !there.files.some((file) => !isPicture(file));
      const going = new Set(here.files.filter((file) => (isPicture(file) ? text : chips)));
      there.files = [...there.files, ...going];
      here.files = here.files.filter((file) => !going.has(file));
      if (text) {
        there.text = here.text;
        here.text = "";
      }
      // Each item is added to the target, in turn.
      if (here.refs) {
        const { source, items } = here.refs;
        const kept = there.refs && sameSource(there.refs.source, source) ? there.refs.items : [];
        const added = items.filter((item) => !kept.some((one) => sameItem(one, item)));
        tickedOn(there, source, [...kept, ...added]);
        delete here.refs;
      }
      advance(here);
      advance(there);
      // A pick that is reading for the draft that was left adds no file to it.
      if (text || going.size > 0) left.moves++;
      tell(left);
      tell(taken);
    },

    tick(from, { place, source, item, on }) {
      if (!place.panel) throw new Refusal("composer:tick", "wrong shape");
      // An untick in a place no call made takes nothing, and makes no draft.
      const where = on ? at(from, place) : known(from, place);
      if (where === undefined) return;
      const { draft } = where;
      const { refs } = draft;
      if (on) {
        const kept = refs && sameSource(refs.source, source) ? refs.items : [];
        if (kept.some((one) => sameItem(one, item))) return;
        tickedOn(draft, source, [...kept, item]);
      } else if (refs) {
        tickedOn(
          draft,
          refs.source,
          refs.items.filter((one) => !sameItem(one, item)),
        );
      }
      tell(where);
    },

    address(from, { place, source, label }) {
      if (!place.panel || (label !== undefined && place.thread !== undefined))
        throw new Refusal("composer:address", "wrong shape");
      const where = label !== undefined ? at(from, place) : known(from, place);
      if (where === undefined) return;
      const { draft } = where;
      const stale = draft.refs !== undefined && otherSource(draft.refs.source, source);
      const named = label !== undefined && label !== draft.label;
      if (!stale && !named) return;
      if (stale) delete draft.refs;
      if (named) draft.label = label;
      tell(where);
    },

    closeUpdate(from, { place }) {
      const where = known(from, place);
      if (where === undefined || (where.update === undefined && !where.unsent)) return;
      // The page draws the notice of the files over the update's words: a close takes the one that shows.
      if (where.unsent) delete where.unsent;
      else delete where.update;
      tell(where);
    },

    judgeUpdates() {
      for (const where of places.values()) {
        if (where.update === undefined || where.update.stands()) continue;
        delete where.update;
        tell(where);
      }
    },

    forget: (place) => {
      const where = places.get(keyOf(place));
      if (where !== undefined) drop(keyOf(place), where);
    },
    forgetChannel(channel) {
      for (const [key, where] of [...places]) if (where.ref.channel === channel) drop(key, where);
    },
    forgetThread(channel, thread) {
      for (const [key, where] of [...places])
        if (where.ref.channel === channel && where.ref.thread === thread) drop(key, where);
    },

    saved: () =>
      [...places.values()].flatMap(({ ref, draft, held, launched, unsent }) => {
        const own = held === undefined ? draft : putBack(held, draft);
        const { text, label } = inFront(launched, own);
        const lost = unsent === true || launched.length > 0 || own.files.length > 0;
        if (text === "" && !lost) return [];
        return [
          {
            place: ref,
            text,
            ...(label !== undefined && { label }),
            ...(lost && { unsent: true as const }),
          },
        ];
      }),

    load(saved) {
      for (const { place, text, label, unsent } of saved) {
        const where = made(place);
        const { draft } = where;
        const entry = { text, ...(label !== undefined && { label }) };
        if (unsent) {
          comeBack(where, [entry]);
          where.unsent = true;
        } else if (draft.text !== "") continue;
        else {
          Object.assign(draft, entry);
          advance(draft);
        }
        tell(where);
      }
    },

    stats() {
      const all = [...places.values()];
      const files = all.flatMap((where) => [
        ...where.draft.files,
        ...(where.held?.files ?? []),
        ...where.entries.flatMap((kept) => kept.files),
      ]);
      return {
        bytes: held(files),
        files: files.filter((file) => file.bytes.byteLength > 0).length,
        entries: all.reduce((sum, where) => sum + where.entries.length, 0),
        places: places.size,
      };
    },
  };
}

/**
 * The link's removals, told to the store once the link has queued them: a channel deleted drops its places, and a message that
 * opened a thread deleted drops the places that answer in it. Kept until the pairing
 * ends, its files would stay in memory with nothing to show them.
 */
export function forgettingRemovals(
  link: {
    deleteChannel(from: Sender, arg: ArgOf<"channels:delete">): Sent | Promise<Sent>;
    deleteMessages(from: Sender, arg: ArgOf<"channels:delete-messages">): Sent | Promise<Sent>;
  },
  drafts: Pick<Drafts, "forgetChannel" | "forgetThread">,
) {
  return {
    async deleteChannel(from: Sender, arg: ArgOf<"channels:delete">): Promise<Sent> {
      const sent = await link.deleteChannel(from, arg);
      if (sent.is === "queued") drafts.forgetChannel(arg.channel);
      return sent;
    },
    async deleteMessages(from: Sender, arg: ArgOf<"channels:delete-messages">): Promise<Sent> {
      const sent = await link.deleteMessages(from, arg);
      // A thread's key is its opening message's sender and name (`refKey`).
      if (sent.is === "queued")
        for (const { device, name } of arg.targets)
          drafts.forgetThread(arg.channel, `${device}${name}`);
      return sent;
    },
  };
}
