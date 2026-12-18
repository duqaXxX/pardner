/**
 * What a session runs with, as the bot says it (session settings design 3.1, 3.3, 3.5): the three values, the model list of a bot's profile,
 * the options a picker offers over them, and the terminal's words that change them.
 */
import { isRecord } from "./ids.ts";

/** The mode as the bot writes it, one of three; what a person picks is the two `Switches`. `normal` is the one the owner's Claude Code settings give. */
export type SessionMode = "normal" | "plan" | "bypass";
const MODES: readonly unknown[] = ["normal", "plan", "bypass"];

/** `default` stands for a model or a level left to the agent. */
export const DEFAULT_WORD = "default";

/** A model, an effort level and a mode, and the advisor's model name; absent for off. */
export interface SessionChoice {
  readonly model: string;
  readonly effort: string;
  readonly mode: SessionMode;
  /** Only in a channel's defaults and only with `mode` bypass: new threads plan first, and run in bypass once the plan is approved. */
  readonly plan?: true;
  readonly advisor?: string;
}

/** What a channel starts from, and what the app shows until the bot has said otherwise. */
export const INITIAL_CHOICE: SessionChoice = {
  model: DEFAULT_WORD,
  effort: DEFAULT_WORD,
  mode: "normal",
};

/** The two controls of a session and of a channel's new threads: whether it plans first, and whether bypass is on; with both, bypass waits for the plan's approval. */
export interface Switches {
  readonly plan: boolean;
  readonly bypass: boolean;
}

/** The switches a channel's defaults hold. */
export const defaultSwitches = (choice: SessionChoice): Switches => ({
  plan: choice.mode === "plan" || choice.plan === true,
  bypass: choice.mode === "bypass",
});

/** `choice` with `switches` in place of its own, as a channel's defaults hold them. */
export function withSwitches(choice: SessionChoice, { plan, bypass }: Switches): SessionChoice {
  const { plan: _had, ...rest } = choice;
  return {
    ...rest,
    mode: bypass ? "bypass" : plan ? "plan" : "normal",
    ...(plan && bypass && { plan: true as const }),
  };
}

/** The switches a thread's settings report. Outside plan bypass is the mode in force, whatever is stored; in plan it is what follows the approval. */
export const threadSwitches = ({ choice, bypass }: ThreadSettings): Switches =>
  choice.mode === "plan"
    ? { plan: true, bypass }
    : { plan: false, bypass: choice.mode === "bypass" };

/** The two switches as one name, for a line that says what new threads start with. */
export const switchesTitle = ({ plan, bypass }: Switches): string =>
  plan
    ? bypass
      ? "Plan, then bypass permissions"
      : "Plan"
    : bypass
      ? "Bypass permissions"
      : "Default";

/** What a pair of switches does, under the two controls. */
export function modeHelp({ plan, bypass }: Switches): string {
  if (plan)
    return bypass
      ? "The bot proposes a plan first. Once you approve it, it works without asking."
      : "The bot proposes a plan first. Once you approve it, it works in your default mode.";
  return bypass
    ? "The bot acts without asking. Use only in folders you trust."
    : "The bot uses the permission mode your Claude Code settings give on its Mac. In auto mode, most actions run without asking.";
}

/** What is added under the help line while Plan is picked: what plan does not hold back. */
export const PLAN_NOTE =
  "While it plans, shell commands can run without asking when auto mode is available, and an edit you approve is written.";

/** Said under the bots' cards of Channel Settings and in the `Change...` window, larger and in the brand's colour: a change of what new threads start with is not seen in a thread that is already open. */
export const OPEN_THREADS_NOTE = "Threads already open keep what they use.";

/** The fields a bot's `defaults` and its `settings` share; a value that is no text, or is empty, leaves the whole choice unread. */
function readValues(value: unknown): SessionChoice | undefined {
  if (!isRecord(value)) return undefined;
  const { model, effort, mode, advisor } = value;
  if (typeof model !== "string" || model === "" || typeof effort !== "string" || effort === "")
    return undefined;
  if (advisor !== undefined && (typeof advisor !== "string" || advisor === "")) return undefined;
  return MODES.includes(mode)
    ? { model, effort, mode: mode as SessionMode, ...(advisor !== undefined && { advisor }) }
    : undefined;
}

/** The `defaults` of a bot's notice or of its state, or `undefined`: `plan` is `true` beside the bypass mode or absent. */
export function readChoice(value: unknown): SessionChoice | undefined {
  const choice = readValues(value);
  const plan = isRecord(value) ? value.plan : undefined;
  if (!choice || plan === undefined) return choice;
  return plan === true && choice.mode === "bypass" ? { ...choice, plan } : undefined;
}

/** The `settings` of the bot's line to `/model`, `/effort`, `/bypass` or `/plan` in a thread, and of its turn-end message: what the session runs with, whether bypass is on (in plan: for after the approval) and, from a bot that says it, the name of the mode in force. */
export interface ThreadSettings {
  readonly choice: SessionChoice;
  readonly bypass: boolean;
  readonly runs?: string;
}

const MOST_RUNS = 64;

/** A name of the mode in force: 1 to 64 characters, counted as code points. */
export const isRuns = (value: unknown): value is string =>
  // A code point is one or two UTF-16 units: a longer string is refused before it is split.
  typeof value === "string" &&
  value !== "" &&
  value.length <= 2 * MOST_RUNS &&
  [...value].length <= MOST_RUNS;

/** The settings a line carries, `undefined` when its choice is not well formed, its `bypass` is no boolean or its `runs` is no name. */
export function readThreadSettings(value: unknown): ThreadSettings | undefined {
  const choice = readValues(value);
  if (!choice || !isRecord(value)) return undefined;
  const { bypass, runs } = value;
  if (typeof bypass !== "boolean" || (runs !== undefined && !isRuns(runs))) return undefined;
  return { choice, bypass, ...(runs !== undefined && { runs }) };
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

  // Each word moves its own switch and leaves the other, at the top of a channel and in a thread.
  plan: (on: boolean): string => `/plan ${on ? "on" : "off"}`,
  bypass: (on: boolean): string => `/bypass ${on ? "on" : "off"}`,

  /**
   * The words that bring a channel's defaults from `known` (none while the bot has said none) to `to`, in the order they are sent. A bot from
   * before the two switches takes a `/bypass` word as a choice of the whole mode, so `/bypass` goes first and a choice that plans repeats
   * `/plan on` after it: such a bot ends in plan. Plan with bypass is the exception, `/plan on` first, so that a run that stops between the
   * two words leaves no default of bypass without plan; such a bot ends in bypass, which the set-up reads in its answer.
   */
  defaults(to: Switches, known: Switches | undefined): string[] {
    const bypass = !known || to.bypass !== known.bypass ? [this.bypass(to.bypass)] : [];
    const plan =
      !known || to.plan !== known.plan || (to.plan && bypass.length > 0)
        ? [this.plan(to.plan)]
        : [];
    return to.plan && to.bypass ? [...plan, ...bypass] : [...bypass, ...plan];
  },

  /**
   * Whether `settings`, what the bot reports after `word`, shows the word took effect: the value it names is the one in force. `/bypass on` took
   * effect when the mode is bypass, or when the session plans with bypass after it on a bot that names the mode in force (an older one leaves plan
   * on this word), and `/bypass off` when neither the mode nor `bypass` is on.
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
        ? choice.mode === "bypass" ||
            (choice.mode === "plan" && settings.bypass && settings.runs !== undefined)
        : argument === "off" && choice.mode !== "bypass" && !settings.bypass;
    }
    if (command === "/plan")
      return argument === "on"
        ? choice.mode === "plan"
        : argument === "off" && choice.mode !== "plan";
    return false;
  },
};
