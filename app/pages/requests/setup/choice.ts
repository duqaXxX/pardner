/**
 * What the set-up window and the message window read and decide alike: the bot the window is for, what the pickers draw and what a
 * pick makes of the choice. Pure.
 */
import { shownInProse } from "../../../../src/notification/marks.ts";
import { activeBot } from "../../shared/presence.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { botName, shownBot } from "../../shared/reading/naming.ts";
import {
  defaultSwitches,
  effortOptions,
  modeHelp,
  modelOptions,
  type Option,
  PLAN_NOTE,
  type ProfileModel,
  type SessionChoice,
  type Switches,
  settleChoice,
} from "../../shared/reading/session-settings.ts";
import type { SetupWorld } from "./model.ts";

/** The bot a window is for: its row while it is one of the person's active ones, its profile and its two names. */
export function windowBot({ reading, devices }: SetupWorld, bot: Hex) {
  return {
    device: activeBot(devices, bot),
    profile: reading.profiles.get(bot),
    markName: botName(bot, reading),
    name: shownInProse(shownBot(bot, reading)),
  };
}

/** What the pickers draw: the same fields of the set-up's view and of the message window's. */
export interface PickersView {
  readonly choice: SessionChoice;
  /** What the choice holds as the two controls. */
  readonly switches: Switches;
  readonly models: readonly Option[];
  /** None for a model that takes no level. */
  readonly efforts: readonly Option[] | undefined;
  /** Why the values cannot be changed; also the pickers' tooltip. */
  readonly pickersOff: string | undefined;
  readonly modeHelp: string;
  /** What is added under the help line; none while Default is picked or the pickers are off. */
  readonly planNote: string | undefined;
}

/** What the pickers draw for `choice`. */
export function pickersView(
  choice: SessionChoice,
  models: readonly ProfileModel[],
  pickersOff: string | undefined,
): PickersView {
  const switches = defaultSwitches(choice);
  return {
    choice,
    switches,
    models: modelOptions(models, choice.model),
    efforts: effortOptions(models, choice.model, choice.effort),
    pickersOff,
    modeHelp: modeHelp(switches),
    planNote: switches.plan && pickersOff === undefined ? PLAN_NOTE : undefined,
  };
}

/** `choice` after a pick: a new model settles the effort. */
export function chosen(
  models: readonly ProfileModel[],
  choice: SessionChoice,
  change: Partial<SessionChoice>,
): SessionChoice {
  const next = { ...choice, ...change };
  return change.model === undefined ? next : settleChoice(models, next);
}
