/**
 * What the message window shows and what its button sends (new thread window design, section 4). Pure: the person's part is a
 * `StartState`, and the rest is read from the world each time. The window asks nothing of the bot: it is a message's last step before it goes.
 */
import { shownInProse } from "../../shared/markdown/marks.ts";
import { botLight } from "../../shared/presence.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { botName, isLabel } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import {
  advisorOptions,
  defaultSwitches,
  effortOptions,
  INITIAL_CHOICE,
  modeHelp,
  modelOptions,
  PLAN_NOTE,
  type SessionChoice,
} from "../../shared/reading/session-settings.ts";
import type { PickersView, SetupWorld } from "../setup/model.ts";

/** What the window was opened for: a new thread of `bot` in `channel`. */
export interface StartTarget {
  readonly channel: Hex;
  readonly bot: Hex;
}

/** The person's part of the window, and how far its Send is. */
export interface StartState {
  /** The channel's defaults for the bot as the window first read them: what it opened with, whatever they become after. */
  readonly initial?: SessionChoice;
  /** The values the person picked, whole. */
  readonly draft?: SessionChoice;
  readonly progress: "editing" | "sending";
  /** What the last try answered, as it is drawn. */
  readonly problem?: string | undefined;
}

/** The window as it opens. */
export const NEW_START: StartState = { progress: "editing" };

/** The channel's defaults for the bot in the reading, when it reported them. */
export const defaultsOf = (reading: ReadingState, { channel, bot }: StartTarget) =>
  reading.channels.get(channel)?.defaults.get(bot);

/** Whether the bot's profile says it reads a thread's start (D8): a bot without the key would start the thread with the channel's defaults. */
export const readsStart = (reading: ReadingState, bot: Hex): boolean =>
  reading.profiles.get(bot)?.start === true;

/** All the window draws, and what its button sends. */
export interface StartView extends PickersView {
  readonly title: string;
  /** The bot's name as the window words it, and the one its initial is taken from. */
  readonly name: string;
  readonly markName: string;
  /** The line of an offline bot; none otherwise. */
  readonly offline: string | undefined;
  readonly sending: boolean;
  readonly canSend: boolean;
  /** What Send sends as `start`: the five values, or none while the pickers are off. */
  readonly sends: SessionChoice | undefined;
  readonly problem: string | undefined;
}

/** What Send says when the draft's label is gone, when nothing is left to send, and when the draft was edited into a word or a shell command. */
export const noMention = (name: string) => `The message no longer mentions ${name}.`;
export const NO_MESSAGE = "There is no message to send.";
export const NOW_COMMAND = "The message is now a command: send it from the composer.";

/** The window as `state` and the world make it now. */
export function startView(target: StartTarget, world: SetupWorld, state: StartState): StartView {
  const { channel, bot } = target;
  const { reading, devices } = world;
  const profile = reading.profiles.get(bot);
  const device = devices?.rows.find((r) => r.id === bot && r.kind === "bot" && r.active);
  const markName = botName(bot, reading, device?.label);
  // A pairing label is a claim of its string: drawn in quotes.
  const name = shownInProse(
    isLabel(bot, reading, device?.label) ? `\u201c${markName}\u201d` : markName,
  );

  const models = profile?.models ?? [];
  const pickersOff = !readsStart(reading, bot)
    ? `Update ${name} to choose these settings.`
    : state.initial === undefined
      ? `${name} has not reported this channel's defaults yet: the message is sent with them.`
      : undefined;
  const choice = state.draft ?? state.initial ?? INITIAL_CHOICE;
  const switches = defaultSwitches(choice);
  const ready = (devices?.rows.length ?? 0) > 0 && !world.faulted.includes(channel);
  const sending = state.progress === "sending";

  return {
    title: `Send to ${name}`,
    name,
    markName,
    offline:
      botLight(bot, world.presence) === "offline"
        ? `${name} is offline: the message is sent when it is back.`
        : undefined,
    choice,
    switches,
    models: modelOptions(models, choice.model),
    efforts: effortOptions(models, choice.model, choice.effort),
    advisors: advisorOptions(models, choice.advisor),
    pickersOff,
    modeHelp: modeHelp(switches),
    planNote: switches.plan && pickersOff === undefined ? PLAN_NOTE : undefined,
    sending,
    canSend: !sending && ready && device !== undefined,
    sends: pickersOff === undefined ? choice : undefined,
    problem: state.problem,
  };
}
