/**
 * The words of the daemon a thread's composer sends to the session's bot as control prompts (`ComposerModel.command`): `/stop` of the activity
 * row and of a board row, and the session settings. The prompt carries `control`, which the bot ignores in a thread and no device draws, so it
 * leaves no row but a failed one. The send is the page's `channels:send` with no draft: there is nothing for the store to hold.
 */
import type { Outgoing } from "../../../composer-rules.ts";
import { refOfKey } from "../../shared/reading/ids.ts";
import {
  type SessionMode,
  SessionWord,
  type ThreadSettings,
} from "../../shared/reading/session-settings.ts";
import { availabilityOf, sessionBot, type Where } from "./availability.ts";

export const STOP = "/stop";

/** What the thread's bot last said the session runs with (its lines and footers); none until it did. */
export function threadSettings({ place, reading }: Where): ThreadSettings | undefined {
  return place.thread === undefined
    ? undefined
    : reading.channels.get(place.channel)?.threads.get(place.thread)?.settings;
}

/** Whether a word can go: a thread of a session whose bot is one of the person's active devices, the composer ready. */
export const canCommand = (world: Where): boolean =>
  world.place.thread !== undefined &&
  availabilityOf(world).is === "ready" &&
  sessionBot(world) !== undefined;

/** The control prompt of `word` to the session's bot, in the thread; none where the composer cannot command. */
export function controlPrompt(world: Where, word: string): Outgoing | undefined {
  const bot = sessionBot(world);
  const { place } = world;
  const thread = place.thread === undefined ? undefined : refOfKey(place.thread);
  if (!bot || !thread || !canCommand(world)) return undefined;
  return {
    is: "prompt",
    channel: place.channel,
    bot: bot.id,
    thread: { ...thread },
    text: word,
    files: [],
    control: true,
  };
}

/**
 * What a press of `Stop` sends, the one function the activity row and a board row call: `/stop` once for a press (a held key, `event.repeat`,
 * sends nothing), and nothing where the composer cannot command. It is not behind the one-send `Gate` of normal sends: Swift's `command` has no
 * gate, and Stop must go at once while a long prompt's send is awaiting its answer.
 */
export function stop(world: Where, key: { repeat?: boolean } = {}): Outgoing | undefined {
  return key.repeat ? undefined : controlPrompt(world, STOP);
}

/** A value of a word (`/model <value>`): one token, as the bot reads it; a space or a newline would add an argument or a second line. */
const isOneToken = (value: string) => /^\S+$/.test(value);

/** The model's word, when the thread's settings are on, the bot has reported them and the model is another. */
export function chooseModel(world: Where, value: string): Outgoing | undefined {
  const shown = threadSettings(world)?.choice;
  if (!shown || !isOneToken(value) || value === shown.model || valuesAreOff(world))
    return undefined;
  return controlPrompt(world, SessionWord.model(value));
}

/** The effort's word, as `chooseModel` gives the model's. */
export function chooseEffort(world: Where, value: string): Outgoing | undefined {
  const shown = threadSettings(world)?.choice;
  if (!shown || !isOneToken(value) || value === shown.effort || valuesAreOff(world))
    return undefined;
  return controlPrompt(world, SessionWord.effort(value));
}

/** The mode's word; a thread that has reported nothing gets the word that reaches the mode whatever it runs, and one that has gets none for the mode in force. */
export function chooseMode(world: Where, value: SessionMode): Outgoing | undefined {
  const reported = threadSettings(world);
  const word = reported
    ? SessionWord.change(value, reported.choice.mode, reported.bypass)
    : SessionWord.mode(value);
  return word === undefined ? undefined : controlPrompt(world, word);
}

const valuesAreOff = (world: Where) => threadSettings(world) === undefined;
