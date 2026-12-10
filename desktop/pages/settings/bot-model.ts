/**
 * The `Edit bot` form's state (`ChannelsModel`'s Edit form): a bot's display name, description and avatar,
 * all kept on this Mac, with no Save. The fields commit at their triggers and the avatar when it is made
 * or removed. A field that breaks its rule keeps its line and writes nothing.
 *
 * Each call is posted at once, never after the answer of the one before: a window that closes waits for
 * none, and the link serves them in the order they come.
 */
import { composed, descriptionProblem, nameProblem } from "../../bot-name-rule.ts";
import type { ArgOf, DevicesState, Results } from "../../host-interface.ts";
import { NOT_READY } from "../form/sentences.ts";
import { type Made, type PictureSource, REFUSAL_LINES } from "./picture.ts";
import { createStore } from "./store.ts";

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
  /** An avatar is stored for the bot. */
  readonly stored: boolean;
  readonly problem?: string | undefined;
  readonly avatarProblem?: string | undefined;
}

export interface BotCalls {
  set(request: ArgOf<"bots:set-note">): Promise<Results["bots:set-note"]>;
  picture(source: PictureSource): Promise<Made>;
}

/** Whether Remove picture is offered: an avatar is chosen, or stored and not removed. */
export const hasAvatar = ({ avatar, stored }: BotState): boolean =>
  avatar === undefined ? stored : avatar !== "remove";

const sameNote = (a: Note, b: Note) => a.name === b.name && a.description === b.description;

/** The `Edit bot` form of one bot: what it holds, and the commits it asks of the link. */
export function createBotModel(bot: string, calls: BotCalls) {
  const store = createStore<BotState>({ filled: false, name: "", description: "", stored: false });
  // What the store holds, and what was last asked of it.
  let held: Note = {};
  let asked: Note = {};
  let keeps = 0;
  // Which choice of a picture is the newest: an older one that ends later is dropped.
  let choices = 0;

  function finish(outcome: Results["bots:set-note"], note: Note, change?: Avatar, call?: number) {
    if (outcome === "saved") {
      held = note;
      if (change !== undefined) store.set({ stored: change !== "remove" });
      return;
    }
    // A row put back is said, also when a later call overtook this one: the picture changes back.
    if (change !== undefined && store.get().avatar === change)
      store.set({ avatar: undefined, problem: NOT_SAVED });
    // A later call speaks for the fields, and its own answer is the one to show.
    if (call !== keeps) return;
    asked = held;
    const problem =
      outcome === "not-ready" ? NOT_READY : outcome === "not-a-bot" ? GONE : NOT_SAVED;
    store.set({ problem });
  }

  /** One call: the fields of `note`, so that an avatar change takes back no name in flight, and `change`. */
  function keep(note: Note, change?: Avatar): void {
    asked = note;
    store.set({ problem: undefined });
    const call = ++keeps;
    void calls.set({ bot, ...note, ...(change !== undefined && { avatar: change }) }).then(
      (outcome) => finish(outcome, note, change, call),
      () => finish("not-saved", note, change, call),
    );
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    /** The first device list with its log read gives the fields; a later one takes nothing back. */
    fill({ rows, notes, avatars }: DevicesState): void {
      if (store.get().filled || rows.length === 0) return;
      if (!rows.some((row) => row.id === bot && row.kind === "bot" && row.active)) {
        store.set({ problem: GONE });
        return;
      }
      held = notes[bot] ?? {};
      asked = held;
      const { name = "", description = "" } = held;
      store.set({ filled: true, name, description, stored: bot in avatars, problem: undefined });
    },
    // A new edit takes the line of a failed save with it.
    type: (field: "name" | "description", text: string) =>
      store.set({ [field]: text, problem: undefined }),
    /** A trigger of the fields' commit: Return, a field losing focus, the window losing focus or closing. */
    commit(): void {
      const { filled, name, description } = store.get();
      if (!filled) return;
      const [shown, line] = [composed(name), composed(description)];
      if (nameProblem(shown) !== undefined || descriptionProblem(line) !== undefined) return;
      const note = { ...(shown && { name: shown }), ...(line && { description: line }) };
      if (!sameNote(note, asked)) keep(note);
    },
    /** The file chosen or dropped becomes the avatar, saved when it is made. */
    async choose(source: PictureSource): Promise<void> {
      if (!store.get().filled) return;
      const mine = ++choices;
      store.set({ avatarProblem: undefined });
      const made = await calls.picture(source).catch((): Made => ({ refused: "unreadable" }));
      if (mine !== choices) return;
      if ("refused" in made) {
        store.set({ avatarProblem: REFUSAL_LINES[made.refused] });
        return;
      }
      store.set({ avatar: made.bytes });
      keep(asked, made.bytes);
    },
    removeAvatar(): void {
      if (!store.get().filled) return;
      choices++;
      store.set({ avatarProblem: undefined });
      if (!hasAvatar(store.get())) return;
      store.set({ avatar: "remove" });
      keep(asked, "remove");
    },
  };
}
