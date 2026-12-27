/**
 * The session settings of a thread's composer, the `sparkles` popover:
 * what each picker offers and shows. A pick sends through `control.ts`; the pickers show the
 * value the bot reported, never the one just sent.
 */
import { shownInProse } from "../../../../src/notification/marks.ts";
import {
  effortOptions,
  modeHelp,
  modelOptions,
  type Option,
  PLAN_NOTE,
  threadSwitches,
} from "../../shared/reading/session-settings.ts";
import { sessionBot, type Where } from "./availability.ts";
import { bypassGate, canCommand, threadSettings } from "./control.ts";

export const NOT_REPORTED =
  "Available once the bot has reported this thread's settings, with its first reply";
const NOT_FOR_MODEL = "Not for this model";
/** The segments of the two controls, the one that is off first. */
const MODES: readonly Option[] = [
  { value: "normal", name: "Default" },
  { value: "plan", name: "Plan" },
];
const BYPASS: readonly Option[] = [
  { value: "off", name: "Off" },
  { value: "on", name: "On" },
];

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
    readonly value: string | undefined;
    readonly off: string | undefined;
  };
  readonly bypass: {
    /** An option may be off on its own, with its reason. */
    readonly options: readonly (Option & { readonly off?: string })[];
    readonly value: string | undefined;
    readonly off: string | undefined;
    /** Why Bypass is off, when that is the bot's doing: said under the controls as well. */
    readonly note: string | undefined;
  };
  /** What the two reported switches do, and what is added while they plan; none before a report. */
  readonly help: string | undefined;
  readonly planNote: string | undefined;
}

const marked = (options: readonly Option[]): Option[] =>
  options.map((option) => ({ value: option.value, name: shownInProse(option.name) }));

/** The pickers and the two controls of the popover for a thread's composer. */
export function settingsView(world: Where): SettingsView {
  const off = settingsOff(world);
  const reported = valuesOff(world);
  const settings = threadSettings(world);
  const choice = settings?.choice;
  const switches = settings && threadSwitches(settings);
  const gate = off === undefined ? bypassGate(world) : undefined;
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
      options: MODES,
      value: switches && (switches.plan ? "plan" : "normal"),
      off,
    },
    bypass: {
      options: BYPASS.map((one) => (gate && one.value === "on" ? { ...one, off: gate } : one)),
      value: switches && (switches.bypass ? "on" : "off"),
      off,
      note: gate,
    },
    help: switches && modeHelp(switches),
    planNote: switches?.plan ? PLAN_NOTE : undefined,
  };
}
