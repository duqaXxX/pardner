/**
 * The session settings of a thread's composer, the `sparkles` popover (`SessionSettingsView.swift`, `ComposerModel`'s `settingsOff`,
 * `valuesOff`, `settingsOptions`, `settingsShown`): what each picker offers and shows. A pick sends through `control.ts`; the pickers show the
 * value the bot reported, never the one just sent.
 */
import { shownInProse } from "../../shared/markdown/marks.ts";
import {
  effortOptions,
  modelOptions,
  modeTitle,
  type Option,
  type SessionChoice,
  type SessionMode,
} from "../../shared/reading/session-settings.ts";
import { sessionBot, type Where } from "./availability.ts";
import { canCommand, threadSettings } from "./control.ts";

export const NOT_REPORTED =
  "Available once the bot has reported this thread's settings, with its first reply";
const NOT_FOR_MODEL = "Not for this model";
const MODES: readonly SessionMode[] = ["normal", "plan", "bypass"];

/** Why the settings cannot be opened, none when they can; an empty reason is a composer that cannot command. */
export const settingsOff = (world: Where): string | undefined =>
  canCommand(world) ? undefined : "";

/** Why Model and Effort are off: a thread's words need the settings its bot reported, which come with its first reply. */
export const valuesOff = (world: Where): string | undefined =>
  world.place.thread !== undefined && threadSettings(world) === undefined
    ? NOT_REPORTED
    : undefined;

export interface PickerView {
  /** The names are the bot's text: marked, to be drawn as text nodes. */
  readonly options: readonly Option[];
  readonly value: string | undefined;
  /** Why the picker is off; empty when it is off for no reason the person can act on. */
  readonly off: string | undefined;
}

export interface SettingsView {
  readonly heading: "This thread uses";
  readonly footnote: "Applies to this thread only";
  /** The whole popover's button: why it is off, if it is. */
  readonly off: string | undefined;
  readonly model: PickerView;
  readonly effort: Omit<PickerView, "options"> & {
    /** `undefined` when the model takes no effort, or nothing is reported. */
    readonly options: readonly Option[] | undefined;
    readonly notForModel: string | undefined;
  };
  readonly mode: {
    readonly options: readonly Option[];
    readonly value: SessionMode | undefined;
    readonly off: string | undefined;
  };
}

const marked = (options: readonly Option[]): Option[] =>
  options.map((option) => ({ value: option.value, name: shownInProse(option.name) }));

/** The three pickers of the popover for a thread's composer. */
export function settingsView(world: Where): SettingsView {
  const off = settingsOff(world);
  const reported = valuesOff(world);
  const choice: SessionChoice | undefined = threadSettings(world)?.choice;
  const bot = sessionBot(world);
  const models = (bot && world.reading.profiles.get(bot.id)?.models) ?? [];
  const efforts = choice && effortOptions(models, choice.model, choice.effort);
  const valuesOn = off === undefined && reported === undefined;
  const why = off ?? reported;
  return {
    heading: "This thread uses",
    footnote: "Applies to this thread only",
    off,
    model: {
      options: choice ? marked(modelOptions(models, choice.model)) : [],
      value: choice?.model,
      off: valuesOn ? undefined : why,
    },
    effort: {
      options: efforts && marked(efforts),
      notForModel: choice && !efforts ? NOT_FOR_MODEL : undefined,
      value: choice?.effort,
      off: valuesOn && efforts ? undefined : (why ?? ""),
    },
    mode: {
      options: MODES.map((mode) => ({ value: mode, name: modeTitle(mode) })),
      value: choice?.mode,
      off,
    },
  };
}
