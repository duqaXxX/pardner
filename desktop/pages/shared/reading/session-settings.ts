/**
 * What a session runs with, as the bot says it (session settings design 3.1, 3.3, 3.5): the three values, the model list of a bot's profile,
 * the options a picker offers over them, and the terminal's words that change them.
 */
import { isRecord } from "./ids.ts";

/** The permission mode a session or a channel's new threads start in; `normal` is the one the owner's Claude Code settings give. */
export type SessionMode = "normal" | "plan" | "bypass";
const MODES: readonly unknown[] = ["normal", "plan", "bypass"];

/** `default` stands for a model or a level left to the agent. */
export const DEFAULT_WORD = "default";

/** A model, an effort level and a mode, and the advisor's model name; absent for off. */
export interface SessionChoice {
  readonly model: string;
  readonly effort: string;
  readonly mode: SessionMode;
  readonly advisor?: string;
}

/** What a channel starts from, and what the app shows until the bot has said otherwise. */
export const INITIAL_CHOICE: SessionChoice = {
  model: DEFAULT_WORD,
  effort: DEFAULT_WORD,
  mode: "normal",
};

/** The title of a mode, as the pickers write it. */
export const modeTitle = (mode: SessionMode): string =>
  mode.charAt(0).toUpperCase() + mode.slice(1);

/** The `defaults` of a bot's notice or the `settings` of its line: the three fields together, and the optional advisor (absent is off; a value that is no text, or is empty, leaves the whole choice unread), or `undefined`. */
export function readChoice(value: unknown): SessionChoice | undefined {
  if (!isRecord(value)) return undefined;
  const { model, effort, mode, advisor } = value;
  if (typeof model !== "string" || model === "" || typeof effort !== "string" || effort === "")
    return undefined;
  if (advisor !== undefined && (typeof advisor !== "string" || advisor === "")) return undefined;
  return MODES.includes(mode)
    ? { model, effort, mode: mode as SessionMode, ...(advisor !== undefined && { advisor }) }
    : undefined;
}

/** The `settings` of the bot's line to `/model`, `/effort`, `/bypass` or `/plan` in a thread, and of its turn-end message: what the session runs with, and the thread's stored bypass switch, which `mode` hides while plan runs. */
export interface ThreadSettings {
  readonly choice: SessionChoice;
  readonly bypass: boolean;
}

/** The settings a line carries, `undefined` when its choice is not well formed or its `bypass` is no boolean. */
export function readThreadSettings(value: unknown): ThreadSettings | undefined {
  const choice = readChoice(value);
  const bypass = isRecord(value) ? value.bypass : undefined;
  return choice && typeof bypass === "boolean" ? { choice, bypass } : undefined;
}

/** One model of a bot's list (its profile's `models`): what `/model` takes, its name and the levels it takes. */
export interface ProfileModel {
  readonly value: string;
  readonly name: string;
  readonly effort: readonly string[];
}

/** An entry of the profile effect; `undefined` without a value (one word: `/model` takes no more) and a name. */
export function readProfileModel(entry: unknown): ProfileModel | undefined {
  if (!isRecord(entry)) return undefined;
  const { value, name, effort } = entry;
  if (
    typeof value !== "string" ||
    typeof name !== "string" ||
    value === "" ||
    /\p{White_Space}/u.test(value)
  )
    return undefined;
  return {
    value,
    name,
    effort: Array.isArray(effort) ? effort.filter((level) => typeof level === "string") : [],
  };
}

/** What a picker offers: a value and the words it shows. */
export interface Option {
  readonly value: string;
  readonly name: string;
}
const STANDARD: Option = { value: DEFAULT_WORD, name: "Default" };

/** The models, the first of a repeated value only; Default when the list lacks it, and `current` when it is not there, so that a picker never shows another. */
export function modelOptions(models: readonly ProfileModel[], current: string): Option[] {
  const out: Option[] = [];
  for (const m of models)
    if (!out.some((o) => o.value === m.value)) out.push({ value: m.value, name: m.name });
  if (!out.some((o) => o.value === STANDARD.value)) out.unshift(STANDARD);
  if (!out.some((o) => o.value === current)) out.push({ value: current, name: current });
  return out;
}

/** The advisor picker's value for none: `/advisor off` is the word, and no model is called that. */
export const ADVISOR_OFF = "off";

/**
 * Off, then the models of the list without its default entry (the bot refuses it as an advisor), the first of a repeated value only; `current`
 * when it is not there, so that a picker never shows another.
 */
export function advisorOptions(
  models: readonly ProfileModel[],
  current: string | undefined,
): Option[] {
  const out: Option[] = [{ value: ADVISOR_OFF, name: "Off" }];
  for (const m of models)
    if (m.value !== DEFAULT_WORD && !out.some((o) => o.value === m.value))
      out.push({ value: m.value, name: m.name });
  if (current !== undefined && !out.some((o) => o.value === current))
    out.push({ value: current, name: current });
  return out;
}

/** The levels `model` takes behind Default, with `current` added when it is not one; `undefined` for a model the list says takes none. */
export function effortOptions(
  models: readonly ProfileModel[],
  model: string,
  current: string,
): Option[] | undefined {
  const entry = models.find((m) => m.value === model);
  if (models.length > 0 && entry && entry.effort.length === 0) return undefined;
  const out: Option[] = [
    STANDARD,
    ...(entry?.effort ?? []).map((level) => ({ value: level, name: level })),
  ];
  if (!out.some((o) => o.value === current)) out.push({ value: current, name: current });
  return out;
}

/** `choice` with its effort back at Default when its model does not take it; a list that is not known keeps it. */
export function settleChoice(
  models: readonly ProfileModel[],
  choice: SessionChoice,
): SessionChoice {
  if (models.length === 0 || choice.effort === DEFAULT_WORD) return choice;
  const takes =
    models.find((m) => m.value === choice.model)?.effort.includes(choice.effort) ?? false;
  return takes ? choice : { ...choice, effort: DEFAULT_WORD };
}

/** The terminal's words that set a value, as the bot reads them in a thread and at the top of a channel. */
export const SessionWord = {
  model: (value: string): string => `/model ${value}`,
  effort: (level: string): string => `/effort ${level}`,
  advisor: (model: string | undefined): string => `/advisor ${model ?? ADVISOR_OFF}`,

  /** The word that reaches `mode` whatever the thread runs, for a thread that has reported nothing yet: a `/bypass` word ends plan too, so Normal is `/bypass off`. */
  mode(mode: SessionMode): string {
    return mode === "plan" ? "/plan on" : mode === "bypass" ? "/bypass on" : "/bypass off";
  },

  /**
   * The word that moves from `current` to `to`; `undefined` when they are the same. A `/bypass` word also ends plan, and `/plan off` alone
   * returns to bypass when the thread's stored switch is on (`bypassStored`), so a thread leaves plan for Normal by `/bypass off` then.
   */
  change(to: SessionMode, current: SessionMode, bypassStored: boolean): string | undefined {
    if (to === current) return undefined;
    if (to === "plan") return "/plan on";
    if (to === "bypass") return "/bypass on";
    return current === "bypass" || bypassStored ? "/bypass off" : "/plan off";
  },

  /**
   * Whether `settings`, what the bot reports after `word`, shows the word took effect: the value it names is the one in force. `/bypass on` is in
   * force only when the mode is bypass (the choice is stored while another mode runs), and `/bypass off` when neither the mode nor the stored switch is bypass.
   */
  confirms(word: string, settings: ThreadSettings): boolean {
    const [command, argument, ...rest] = word.split(" ");
    if (argument === undefined || rest.length > 0) return false;
    const { choice } = settings;
    if (command === "/model") return choice.model === argument;
    if (command === "/effort") return choice.effort === argument;
    if (command === "/advisor") return (choice.advisor ?? ADVISOR_OFF) === argument;
    if (command === "/bypass") {
      return argument === "on"
        ? choice.mode === "bypass"
        : argument === "off" && choice.mode === "normal" && !settings.bypass;
    }
    if (command === "/plan")
      return argument === "on"
        ? choice.mode === "plan"
        : argument === "off" && choice.mode !== "plan";
    return false;
  },
};
