/**
 * The words of the daemon a thread's composer sends to the session's bot as control prompts: `/stop` of the activity
 * row and of a board row, and the session settings. The prompt carries `control`, which the bot ignores in a thread and no device draws, so it
 * leaves no row but a failed one. The send is the page's `channels:send` with no draft: there is nothing for the store to hold.
 */
import type { Outgoing } from "../../../composer-rules.ts";
import { shownInProse } from "../../shared/markdown/marks.ts";
import { refOfKey } from "../../shared/reading/ids.ts";
import { botName, isLabel } from "../../shared/reading/naming.ts";
import {
  SessionWord,
  type Switches,
  type ThreadSettings,
  threadSwitches,
} from "../../shared/reading/session-settings.ts";
import { availabilityOf, sessionBot, type Where } from "./availability.ts";

export const STOP = "/stop";

/** What the thread's bot last said the session runs with (its lines and turn-end messages); none until it did. */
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
 * sends nothing), and nothing where the composer cannot command. It is not behind the one-send `Gate` of normal sends: it has no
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

/**
 * Why Bypass cannot be turned on now, none when it can. A bot from before the two switches takes a `/bypass` word as leaving plan, into bypass
 * for `/bypass on`; such a bot names no mode in force (`runs`), and its version says nothing, since a build of the new bot has the old one's.
 */
export function bypassGate(world: Where): string | undefined {
  const reported = threadSettings(world);
  const bot = sessionBot(world);
  if (!bot || reported?.choice.mode !== "plan" || reported.runs !== undefined) return undefined;
  const name = botName(bot.id, world.reading, bot.label);
  const shown = isLabel(bot.id, world.reading, bot.label) ? `\u201c${name}\u201d` : name;
  return `Update ${shownInProse(shown)} to combine Plan and Bypass permissions`;
}

/**
 * The word of a press on Mode or on Bypass, which moves that switch alone: none for the position the bot reported or for an On that
 * cannot be pressed. A press of Plan or of Bypass Off, the two that narrow what the session may do, always has its word: the opposite press
 * before it may not have been reported yet. A thread that has reported nothing gets the word of the press, whatever it runs.
 */
export function chooseSwitch(
  world: Where,
  which: keyof Switches,
  on: boolean,
): Outgoing | undefined {
  if (which === "bypass" && on && bypassGate(world) !== undefined) return undefined;
  const reported = threadSettings(world);
  const narrows = which === "plan" ? on : !on;
  if (!narrows && reported && threadSwitches(reported)[which] === on) return undefined;
  return controlPrompt(world, SessionWord[which](on));
}

/**
 * What a press on Mode or on Bypass sends, in order. Before a report, Default turns bypass off first: the thread may plan with bypass after
 * it, and `/plan off` alone would put bypass in force.
 */
export function pressSwitch(world: Where, which: keyof Switches, on: boolean): Outgoing[] {
  const first =
    which === "plan" && !on && !threadSettings(world)
      ? chooseSwitch(world, "bypass", false)
      : undefined;
  return [first, chooseSwitch(world, which, on)].filter((word) => word !== undefined);
}

const valuesAreOff = (world: Where) => threadSettings(world) === undefined;
