/**
 * What an empty field says (`ComposerModel.placeholder` and `suggestion` of the Swift app): the placeholder of the place, and the bot's guess at
 * the next prompt in a session's thread. Pure: the words are text for the field's attributes, never markup.
 */
import { shownInProse } from "../../shared/markdown/marks.ts";
import { botName, channelName } from "../../shared/reading/naming.ts";
import { availabilityOf, sessionBot } from "../model/availability.ts";
import { botChoices } from "../model/bots.ts";
import type { Place } from "../model/place.ts";
import { heldNames, pendingRows, type Row } from "../model/rows.ts";
import { type Suggestion, suggestion } from "../model/suggestion.ts";
import type { ComposerState, World } from "./controller.ts";

/** The rows of the place's messages on their way, as the list draws them. */
export function rowsOf(place: Place, state: ComposerState, world: World): Row[] {
  const { reading, channels } = world;
  return pendingRows({
    place,
    entries: [...state.entries, ...state.local],
    outbox: channels?.outboxes[place.channel] ?? [],
    undelivered: channels?.undelivered[place.channel] ?? [],
    held: heldNames(reading, place.channel),
    seen: state.seen,
    dismissed: state.dismissed,
    ...(state.claims && { claims: state.claims }),
  });
}

/** The guess, while the field is empty and nothing came after it (see `suggestion`); the pending rows are the place's own. */
export function suggestionOf(
  place: Place,
  state: ComposerState,
  world: World,
): Suggestion | undefined {
  const { reading, devices } = world;
  return suggestion({ place, reading, devices }, state.text, rowsOf(place, state, world));
}

/** A bot as the list and the chip name it (the list's own name while the bot is active), as text for the field. */
export function botShown(place: Place, world: World, bot: string): string {
  const choices = botChoices({ place, reading: world.reading, devices: world.devices });
  return shownInProse(choices.find((one) => one.id === bot)?.shown ?? botName(bot, world.reading));
}

/** The words of the empty field: with ticked items, a request about them; else the channel's name (and how to reach a bot while none is named and one can be), or the thread's bot. */
export function placeholderOf(place: Place, state: ComposerState, world: World): string {
  if (state.refs) return "Write your request about the selected items";
  const { reading, devices } = world;
  const where = { place, reading, devices };
  const choices = botChoices(where);
  const words =
    place.thread === undefined
      ? `Message ${channelName(place.channel, reading)}${
          state.label === undefined && choices.length > 0
            ? ", or type @ to hand a task to a bot"
            : ""
        }`
      : (() => {
          const bot = sessionBot(where);
          return availabilityOf(where).is === "ready" && bot
            ? `Reply to ${botShown(place, world, bot.id)}`
            : "Reply in the thread";
        })();
  return shownInProse(words);
}
