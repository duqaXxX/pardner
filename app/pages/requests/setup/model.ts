/**
 * What the set-up window of a bot in a channel shows and what its button sends (plan P6, section 4,
 * "Set-up run"). Pure: the person's part is a `SetupState`, and the rest is read from the world each time.
 */
import type { DevicesState } from "../../../host-interface.ts";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { botLight, type Presence } from "../../shared/presence.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { botName, channelName, isLabel } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import {
  advisorOptions,
  defaultSwitches,
  effortOptions,
  INITIAL_CHOICE,
  modeHelp,
  modelOptions,
  OPEN_THREADS_NOTE,
  type Option,
  PLAN_NOTE,
  type SessionChoice,
  SessionWord,
  type Switches,
} from "../../shared/reading/session-settings.ts";
import { trimmed } from "../cards/text.ts";

/** What the folder field says while it is empty. */
export const FILTER_PROMPT = "Filter, or type a full path";

/**
 * What the window was opened for: a first mention of the bot in the channel (a message waits for the set-up), the first set-up from
 * the channel's settings (none waits), or a change of a set-up.
 */
export interface SetupTarget {
  readonly channel: Hex;
  readonly bot: Hex;
  readonly mode: "first" | "change" | "settings";
}

/** What the window reads and the person does not write. */
export interface SetupWorld {
  readonly reading: ReadingState;
  readonly devices: DevicesState | undefined;
  /** The channels this Mac stopped sending in. */
  readonly faulted: readonly Hex[];
  readonly presence: Presence;
}

/** The channel's folder as the window opened on it. */
export interface FolderStart {
  readonly folder: string;
  readonly unbound: boolean;
}

/** The person's part of the window, and how far its run is. */
export interface SetupState {
  /** What the field holds once typed in or clicked into; until then it reads the bound folder. */
  readonly typed?: string;
  /** What was typed last, which the rows follow: a click on a row leaves it. */
  readonly filter: string;
  /** The listed folder last clicked: it is sent as listed while the field still reads it. */
  readonly picked?: string;
  /** The values the person picked, whole. */
  readonly draft?: SessionChoice;
  /** Kept from the first touch of the field or press of the button: the reading may still be arriving when the window opens. */
  readonly start?: FolderStart | undefined;
  /** The form is editable, a word waits for its answer, or has waited for a while. */
  readonly progress: "editing" | "waiting" | "silent";
  /** What the last try answered, as it is drawn. */
  readonly problem?: string | undefined;
}

/** The window as it opens. */
export const NEW_SETUP: SetupState = { filter: "", progress: "editing" };

/** The channel's folder for the bot as the reading holds it; none while no `/bind` or state of the bot was read. */
export const startOf = (target: SetupTarget, world: SetupWorld): FolderStart | undefined => {
  const bound = world.reading.channels.get(target.channel)?.bound.get(target.bot);
  return bound && { folder: bound.bind.folder, unbound: bound.unbound };
};

const BLANK = /^\p{White_Space}$/u;

/**
 * A listed folder as `/bind` takes it: `/bind` strips the blanks around its argument and reads `~` as the home directory, so a path either
 * would change gets `./` before or `/` after, which name the same folder.
 */
export function bindForm(path: string): string {
  const lead = BLANK.test(path.charAt(0)) || path === "~" || path.startsWith("~/");
  return `${lead ? "./" : ""}${path}${BLANK.test(path.slice(-1)) ? "/" : ""}`;
}

// The search ignores case and reads a composed letter as its decomposed form; upper case also folds the final sigma.
const folded = (text: string) => text.normalize("NFC").toUpperCase();

/** The listed paths whose part under the root holds the text last typed, in the bot's order. */
function filtered(all: readonly string[], prefix: string, filter: string): readonly string[] {
  // A listed folder typed as it is filters as it is, any other text trimmed, so a pasted newline hides no row.
  let text = all.includes(filter) ? filter : trimmed(filter);
  if (text.startsWith(prefix)) text = text.slice(prefix.length);
  else if (`${text}/` === prefix) text = "";
  if (text === "") return all;
  const wanted = folded(text);
  return all.filter((path) => folded(path.slice(prefix.length)).includes(wanted));
}

function folderLine(all: readonly string[] | undefined, rows: number): string | undefined {
  if (!all) return "The bot has not sent its folders yet. Type the folder as /bind takes it.";
  if (all.length === 0)
    return "The bot lists no folder under its root. Type the folder as /bind takes it.";
  return rows === 0
    ? "No listed folder matches. The path you typed is sent as it is; the bot accepts or refuses it."
    : undefined;
}

/** What the advisor picker's hint says (design A6): the cost, and the case where Claude Code leaves the advisor out. */
export const ADVISOR_HINT =
  "Each consultation is billed at the advisor model's rates and reads the whole conversation again; an advisor that ranks below the session's model is not attached.";

/**
 * The words that bring the bot's defaults to `now`, in the order the bot checks them (a level belongs to a model) and, for the two switches,
 * in the order of `SessionWord.defaults`: those that differ from
 * what the bot said, all of them but the advisor's while it said none. The advisor is off unless a model is picked, so with none said it
 * has a word only for a model; with the defaults said, `off` is a word like any value, so that a set-up can turn it off.
 */
function wordsFor(now: SessionChoice, known: SessionChoice | undefined): string[] {
  const modes = SessionWord.defaults(defaultSwitches(now), known && defaultSwitches(known));
  if (!known)
    return [
      SessionWord.model(now.model),
      SessionWord.effort(now.effort),
      ...(now.advisor === undefined ? [] : [SessionWord.advisor(now.advisor)]),
      ...modes,
    ];
  return [
    ...(now.model === known.model ? [] : [SessionWord.model(now.model)]),
    ...(now.effort === known.effort ? [] : [SessionWord.effort(now.effort)]),
    ...(now.advisor === known.advisor ? [] : [SessionWord.advisor(now.advisor)]),
    ...modes,
  ];
}

/** What the pickers draw: the same fields of the set-up's view and of the message window's. */
export interface PickersView {
  readonly choice: SessionChoice;
  /** What the choice holds as the two controls. */
  readonly switches: Switches;
  readonly models: readonly Option[];
  /** None for a model that takes no level. */
  readonly efforts: readonly Option[] | undefined;
  /** Off, then the bot's models without its default entry. */
  readonly advisors: readonly Option[];
  /** Why the values cannot be changed; also the pickers' tooltip. */
  readonly pickersOff: string | undefined;
  readonly modeHelp: string;
  /** What is added under the help line; none while Default is picked or the pickers are off. */
  readonly planNote: string | undefined;
}

/** One folder of the list. */
export interface FolderRow {
  readonly path: string;
  /** The path as it is drawn, with the code marks. */
  readonly label: string;
  readonly chosen: boolean;
}

/** All the window draws, and what its button sends. */
export interface SetupView extends PickersView {
  readonly title: string;
  readonly subtitle: string | undefined;
  /** The bot's name as the window words it, and the one its initial is taken from. */
  readonly name: string;
  readonly markName: string;
  readonly place: string;
  readonly root: string | undefined;
  /** What the field holds. */
  readonly folder: string;
  readonly rows: readonly FolderRow[];
  readonly folderLine: string | undefined;
  /** The folder the field names, as `/bind` takes it; none while the text only filters. */
  readonly selected: string | undefined;
  readonly shownSelected: string | undefined;
  readonly editing: boolean;
  /** The line beside the button while a word waits. */
  readonly waiting: string | undefined;
  readonly note: string;
  /** The line beside the button is the one about threads already open: drawn larger, in the brand's colour. */
  readonly noteOpen: boolean;
  readonly button: string;
  readonly canSubmit: boolean;
  /** The words the button sends, one after the answer of the one before. */
  readonly sends: readonly string[];
  readonly problem: string | undefined;
}

/** The window as `state` and the world make it now; `screen` is a phone's, which is left by `Back`. */
export function setupView(
  target: SetupTarget,
  world: SetupWorld,
  state: SetupState,
  screen = false,
): SetupView {
  const { channel, bot, mode } = target;
  const { reading, devices } = world;
  // A first mention and the channel's settings set a bot up from nothing; only a first mention has a message waiting.
  const fresh = mode !== "change";
  const holds = mode === "first";
  const read = reading.channels.get(channel);
  const profile = reading.profiles.get(bot);

  const device = devices?.rows.find((r) => r.id === bot && r.kind === "bot" && r.active);
  const markName = botName(bot, reading, device?.label);
  // A pairing label is a claim of its string: drawn in quotes.
  const name = shownInProse(
    isLabel(bot, reading, device?.label) ? `\u201c${markName}\u201d` : markName,
  );

  const start = state.start ?? startOf(target, world) ?? { folder: "", unbound: false };
  const folder = state.typed ?? start.folder;
  const root = profile?.root;
  const prefix = root === undefined || root.endsWith("/") ? root : `${root}/`;
  const all = prefix === undefined ? undefined : profile?.folders?.map((f) => prefix + f);
  const rows = all && prefix !== undefined ? filtered(all, prefix, state.filter) : [];
  const typed = trimmed(folder);
  const listed = state.picked === folder || all?.includes(folder) === true;
  const selected =
    listed || (start.folder !== "" && folder === start.folder)
      ? bindForm(folder)
      : rows.length === 0 && typed !== ""
        ? typed
        : undefined;
  // A typed folder equal to the one opened with is no change; a bot whose folder was removed is bound to it again.
  const changed = typed !== "" && ((listed ? folder : typed) !== start.folder || start.unbound);
  const binds = fresh || changed;

  const models = profile?.models ?? [];
  const known = read?.defaults.get(bot);
  const choice = state.draft ?? known ?? INITIAL_CHOICE;
  const pickersOff =
    models.length === 0
      ? `${name} has not reported its models yet.`
      : !fresh && !known
        ? `Waiting for ${name}'s settings.`
        : undefined;
  const words = pickersOff === undefined && (fresh || state.draft) ? wordsFor(choice, known) : [];
  const switches = defaultSwitches(choice);

  const editing = state.progress === "editing";
  // The composer holds the message of a first set-up while it runs.
  const leave = screen ? "Go back" : "Close this window";
  const keep = holds ? ` ${leave} to keep your message in the composer.` : "";
  const waiting = editing
    ? undefined
    : botLight(bot, world.presence) === "offline"
      ? `${name} is offline.${keep}`
      : state.progress === "waiting"
        ? `Waiting for ${name}\u2026`
        : `${name} has not answered yet. It may be offline.${keep}`;

  const place = `${name} in ${shownInProse(channelName(channel, reading))}`;
  const lead = start.unbound
    ? `${name}'s folder in this channel was removed.`
    : `First time ${name} is mentioned here.`;
  const ready = (devices?.rows.length ?? 0) > 0 && !world.faulted.includes(channel);

  return {
    title: fresh ? `Set up ${place}` : place,
    subtitle: holds
      ? `${lead} Choose the folder it works in and how its new threads start. You can change this later in Channel Settings.`
      : fresh
        ? "Choose the folder it works in and how its new threads start."
        : undefined,
    name,
    markName,
    place: `on ${name}'s Mac`,
    root: root === undefined ? undefined : shown(root),
    folder,
    // A row shows what the filter reads, its path under the root (the heading names the root); it holds and sends the full path.
    rows: rows.map((path) => {
      const under = path.slice(prefix?.length ?? 0);
      // The root itself has nothing under it: its row keeps the whole path.
      return { path, label: shown(under === "" ? path : under), chosen: listed && path === folder };
    }),
    folderLine: folderLine(all, rows.length),
    selected,
    shownSelected: selected === undefined ? undefined : shown(selected),
    choice,
    switches,
    models: modelOptions(models, choice.model),
    efforts: effortOptions(models, choice.model, choice.effort),
    advisors: advisorOptions(models, choice.advisor),
    pickersOff,
    modeHelp: modeHelp(switches),
    planNote: switches.plan && pickersOff === undefined ? PLAN_NOTE : undefined,
    editing,
    waiting,
    note: holds
      ? `Your message to ${name} is sent once it is set up.`
      : fresh
        ? "You can change this later in Channel Settings."
        : OPEN_THREADS_NOTE,
    noteOpen: !holds && !fresh,
    button: holds ? "Set up and send" : fresh ? "Set up" : "Save",
    canSubmit:
      editing &&
      ready &&
      device !== undefined &&
      (binds ? selected !== undefined : words.length > 0),
    sends: [...(binds ? [`/bind ${listed ? bindForm(folder) : typed}`] : []), ...words],
    problem: state.problem,
  };
}
