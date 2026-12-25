/**
 * The `Edit bot` form's state (`Edit bot`): a bot's display name, description and picture, with no
 * Save. A bot that takes a card is asked to store the fields that changed (bot card design 4);
 * for any other they are kept on this Mac, as its note and avatar. The fields commit at their triggers
 * and the picture when it is made or removed. A field that breaks its rule keeps its line and writes
 * nothing.
 *
 * Each call is posted at once, never after the answer of the one before: a window that closes waits for
 * none, and the link serves them in the order they come.
 */
import { composed, descriptionProblem, nameProblem } from "../../bot-name-rule.ts";
import type { ArgOf, DevicesState, PendingCard, Results } from "../../host-interface.ts";
import { isActiveBot } from "../shared/presence.ts";
import { botDescription, ownerText, ownPicture } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { NOT_READY } from "../shared/sentences.ts";
import { held as heldStore } from "../shared/store.ts";
import { type Made, type PictureSource, REFUSAL_LINES } from "./picture.ts";

const NOT_SAVED = "Pardner could not save the changes. Try again.";
const GONE = "This bot is no longer in your devices.";

type Avatar = NonNullable<ArgOf<"bots:set-note">["avatar"]>;
interface Note {
  name?: string;
  description?: string;
}

export interface BotState {
  /** The device list gave the bot's fields: until then there is nothing to edit. */
  readonly filled: boolean;
  readonly name: string;
  readonly description: string;
  /** The avatar chosen or removed; absent while the form leaves the bot's own. */
  readonly avatar?: Avatar | undefined;
  /** A picture of the owner's is drawn for the bot. */
  readonly stored: boolean;
  readonly problem?: string | undefined;
  readonly avatarProblem?: string | undefined;
}

export interface BotCalls {
  set(request: ArgOf<"bots:set-note">): Promise<Results["bots:set-note"]>;
  setCard(request: ArgOf<"bots:set-card">): Promise<Results["bots:set-card"]>;
  /** Whether the bot takes a card: its profile, as read now, says so, or this Mac holds a pending edit of it. Asked at each commit. */
  takesCard(): boolean;
  /** A picture for the bot: within a profile's limit when `card`, for one that takes a card. */
  picture(source: PictureSource, card: boolean): Promise<Made>;
}

/** Whether Remove picture is offered: an avatar is chosen, or stored and not removed. */
export const hasAvatar = ({ avatar, stored }: BotState): boolean =>
  avatar === undefined ? stored : avatar !== "remove";

const sameNote = (a: Note, b: Note) => a.name === b.name && a.description === b.description;

const problemOf = (outcome: Results["bots:set-note"]) =>
  outcome === "not-ready" ? NOT_READY : outcome === "not-a-bot" ? GONE : NOT_SAVED;

const TEXTS = ["name", "description"] as const;

/** The `Edit bot` form of one bot: what it holds, and the commits it asks of the link. */
export function createBotModel(bot: string, calls: BotCalls) {
  const store = heldStore<BotState>({ filled: false, name: "", description: "", stored: false });
  // What the store holds, and what was last asked of it.
  let held: Note = {};
  let asked: Note = {};
  let keeps = 0;
  // Which choice of a picture is the newest: an older one that ends later is dropped.
  let choices = 0;

  function finish(outcome: Results["bots:set-note"], note: Note, change?: Avatar, call?: number) {
    if (outcome === "saved") {
      held = note;
      if (change !== undefined) store.put({ stored: change !== "remove" });
      return;
    }
    // A row put back is said, also when a later call overtook this one: the picture changes back.
    if (change !== undefined && store.get().avatar === change)
      store.put({ avatar: undefined, problem: NOT_SAVED });
    // A later call speaks for the fields, and its own answer is the one to show.
    if (call !== keeps) return;
    asked = held;
    store.put({ problem: problemOf(outcome) });
  }

  /** The answer to a card's call: what it sent is held, or is asked again at the next commit. */
  function finishCard(outcome: Results["bots:set-card"], sent: PendingCard, call: number) {
    const { picture, ...texts } = sent;
    const fields = TEXTS.filter((field) => texts[field] !== undefined);
    if (outcome === "saved") {
      for (const field of fields) held = { ...held, [field]: texts[field] ?? undefined };
      if (picture !== undefined) store.put({ stored: picture !== null });
      return;
    }
    if (picture !== undefined && store.get().avatar === (picture ?? "remove"))
      store.put({ avatar: undefined, problem: NOT_SAVED });
    for (const field of fields)
      if (asked[field] === (texts[field] ?? undefined)) asked = { ...asked, [field]: held[field] };
    if (call === keeps) store.put({ problem: problemOf(outcome) });
  }

  /** One card call: the fields that changed, and no other. */
  function keepCard(sent: PendingCard): void {
    for (const field of TEXTS)
      if (sent[field] !== undefined) asked = { ...asked, [field]: sent[field] ?? undefined };
    store.put({ problem: undefined });
    const call = ++keeps;
    void calls.setCard({ bot, ...sent }).then(
      (outcome) => finishCard(outcome, sent, call),
      () => finishCard("not-saved", sent, call),
    );
  }

  /** One call: the fields of `note`, so that an avatar change takes back no name in flight, and `change`. */
  function keep(note: Note, change?: Avatar): void {
    asked = note;
    store.put({ problem: undefined });
    const call = ++keeps;
    void calls.set({ bot, ...note, ...(change !== undefined && { avatar: change }) }).then(
      (outcome) => finish(outcome, note, change, call),
      () => finish("not-saved", note, change, call),
    );
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    /**
     * The first device list with its log read gives the fields, once the bot's profile is read too, or
     * the reading is `loaded` with none: the fields hold what is drawn. A later one takes nothing
     * back; whether a picture of the owner's is drawn follows each.
     */
    fill(devices: DevicesState, reading: ReadingState, loaded: boolean): void {
      const { rows, notes } = devices;
      const stored = ownPicture(bot, reading);
      if (store.get().filled) {
        store.put({ stored });
        return;
      }
      if (rows.length === 0) return;
      if (!isActiveBot(devices, bot)) {
        store.put({ problem: GONE });
        return;
      }
      if (!loaded && !reading.profiles.has(bot)) return;
      const note = notes[bot] ?? {};
      const name = ownerText(bot, reading, "name", note.name) ?? "";
      const description = botDescription(bot, reading, note.description) ?? "";
      held = {
        ...(name && { name: composed(name) }),
        ...(description && { description: composed(description) }),
      };
      asked = held;
      store.put({ filled: true, name, description, stored, problem: undefined });
    },
    // A new edit takes the line of a failed save with it.
    type: (field: "name" | "description", text: string) =>
      store.put({ [field]: text, problem: undefined }),
    /** A trigger of the fields' commit: Return, a field losing focus, the window losing focus or closing. */
    commit(): void {
      const { filled, name, description } = store.get();
      if (!filled) return;
      const [shown, line] = [composed(name), composed(description)];
      if (nameProblem(shown) !== undefined || descriptionProblem(line) !== undefined) return;
      const note: Note = { ...(shown && { name: shown }), ...(line && { description: line }) };
      if (sameNote(note, asked)) return;
      if (calls.takesCard()) {
        const changed = TEXTS.filter((field) => note[field] !== asked[field]);
        keepCard(Object.fromEntries(changed.map((field) => [field, note[field] ?? null])));
      } else keep(note);
    },
    /** The file chosen or dropped becomes the avatar, saved when it is made. */
    async choose(source: PictureSource): Promise<void> {
      if (!store.get().filled) return;
      const mine = ++choices;
      store.put({ avatarProblem: undefined });
      const make = (card: boolean) =>
        calls.picture(source, card).catch((): Made => ({ refused: "unreadable" }));
      const card = calls.takesCard();
      let made = await make(card);
      // The bot's profile arrived while the picture was made: a card's picture has a profile's limit.
      if (!card && "bytes" in made && calls.takesCard()) made = await make(true);
      if (mine !== choices) return;
      if ("refused" in made) {
        store.put({ avatarProblem: REFUSAL_LINES[made.refused] });
        return;
      }
      store.put({ avatar: made.bytes });
      if (calls.takesCard()) keepCard({ picture: made.bytes });
      else keep(asked, made.bytes);
    },
    removeAvatar(): void {
      if (!store.get().filled) return;
      choices++;
      store.put({ avatarProblem: undefined });
      if (!hasAvatar(store.get())) return;
      store.put({ avatar: "remove" });
      if (calls.takesCard()) keepCard({ picture: null });
      else keep(asked, "remove");
    },
  };
}
