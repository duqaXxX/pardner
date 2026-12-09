/**
 * The bot list and the label of a channel's composer (`ComposerModel`'s `query`, `matches`, `edited`, `mention`, `pick` and the keys of the
 * list): a leading `@` opens the list, a typed name followed by a space becomes the label, and the label is the bot's id kept apart from the
 * text. Pure: the state in, the state out. In a thread `@` is plain text and no list exists.
 */
import type { DeviceRow } from "../../../host-interface.ts";
import { shownInProse } from "../../shared/markdown/marks.ts";
import { botName, isLabel } from "../../shared/reading/naming.ts";
import { availabilityOf, type Where } from "./availability.ts";

/** An active bot as the list offers it. */
export interface BotChoice {
  readonly id: string;
  /** What the person types after `@` to name it. */
  readonly name: string;
  /** The name is the label its pairing string gave, a claim: drawn in quotes. */
  readonly isLabel: boolean;
  /** The profile's name, when the display name hides it: `@` matches it too and the list draws it beside the name. */
  readonly handle?: string;
  /** The name as the list draws it. */
  readonly shown: string;
}

// By name as Finder sorts, as the usage boxes sort their bots: digits compare as numbers, and a capital is no letter of its own.
const BY_NAME = new Intl.Collator("en", { numeric: true });

/** The person's active bots by the name each shows, the id breaking a tie; none until the device list is read. */
export function botChoices({ reading, devices }: Where): BotChoice[] {
  const rows: DeviceRow[] = devices?.rows.filter((row) => row.kind === "bot" && row.active) ?? [];
  return rows
    .map(({ id, label }): BotChoice => {
      const name = botName(id, reading, label);
      const handle = reading.profiles.get(id)?.name;
      const claim = isLabel(id, reading, label);
      return {
        id,
        name,
        isLabel: claim,
        ...(handle !== undefined && handle !== name && { handle }),
        shown: claim ? `“${name}”` : name,
      };
    })
    .sort((a, b) => BY_NAME.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A bot's name and handle as text for a page to draw: another device's words, so a direction override is a number and marks past the limit are counted. */
export const markedBot = (bot: BotChoice): { name: string; handle?: string } => ({
  name: shownInProse(bot.shown),
  ...(bot.handle !== undefined && { handle: shownInProse(bot.handle) }),
});

const words = (bot: BotChoice): string[] => [
  bot.name,
  ...(bot.handle === undefined ? [] : [bot.handle]),
];
const startsWith = (bot: BotChoice, typed: string): boolean =>
  words(bot).some((word) => word.toLowerCase().startsWith(typed.toLowerCase()));

/** What the list and the label are judged from: the bots, and where the composer is. */
export interface Env {
  readonly bots: readonly BotChoice[];
  readonly thread: boolean;
  /** The Files panel's composer, whose label is its bot's. */
  readonly panel: boolean;
  /** The composer takes text: the device list read, the thread read, its bot not removed. */
  readonly ready: boolean;
}

export const envOf = (world: Where): Env => ({
  bots: botChoices(world),
  thread: world.place.thread !== undefined,
  panel: world.place.panel === true,
  ready: availabilityOf(world).is === "ready",
});

/** What the page holds of the field for the list: its text, the marker at each U+FFFC, the label, and where the list stands. */
export interface Typing {
  readonly text: string;
  readonly markers: readonly (string | undefined)[];
  /** The id of the bot the message is a prompt to. */
  readonly label?: string;
  /** Escape closed the list: it stays closed until the `@` goes. */
  readonly closed: boolean;
  /** The highlighted bot of the list. */
  readonly index: number;
  /** The text is the rest of a typed mention, Markdown the person typed: the field reads it back as it was. */
  readonly restored: boolean;
}

export const START: Typing = { text: "", markers: [], closed: false, index: 0, restored: false };

const segments = new Intl.Segmenter();
/** Whether the first Character of `text` is an `@` alone: a mark on it makes another one. */
const startsWithAt = (text: string): boolean =>
  text.startsWith("@") &&
  segments.segment(text.slice(0, 64))[Symbol.iterator]().next().value?.segment === "@";
const hasNewline = (text: string) => /[\n\v\f\r\u0085\u2028\u2029]/u.test(text);
const isSpace = (char: string | undefined) => char !== undefined && /^\p{White_Space}$/u.test(char);
const pictures = (text: string) => [...text].filter((char) => char === "\uFFFC").length;

/** What follows a leading `@` while it can still become a bot's name: one word, or the start of a name with a space in it; none in a thread or with a label. */
function query(state: Typing, env: Env): string | undefined {
  if (
    env.thread ||
    state.label !== undefined ||
    !startsWithAt(state.text) ||
    hasNewline(state.text)
  )
    return undefined;
  const typed = state.text.slice(1);
  if (!/\p{White_Space}/u.test(typed)) return typed;
  return env.bots.some((bot) => startsWith(bot, typed)) ? typed : undefined;
}

/** The bots the list shows for what follows the `@`, case-insensitive: the names it starts first, then the names it is inside. */
export function matches(state: Typing, env: Env): readonly BotChoice[] {
  const typed = query(state, env)?.toLowerCase();
  if (!typed) return env.bots;
  const starts = env.bots.filter((bot) => startsWith(bot, typed));
  const inside = env.bots.filter(
    (bot) =>
      !startsWith(bot, typed) && words(bot).some((word) => word.toLowerCase().includes(typed)),
  );
  return [...starts, ...inside];
}

/** The list is open while a leading `@` is typed and some bot matches it, until Escape; its Return picks, so the message is not sent meanwhile. */
export const isPicking = (state: Typing, env: Env): boolean =>
  !state.closed && query(state, env) !== undefined && matches(state, env).length > 0;

/**
 * The bot whose whole name or handle follows the leading `@` and a whitespace, with the text after that whitespace; none when no bot has that word
 * or two bots share it (the list shows both and no label is made). The longest word wins: `@mini dev` is not `@mini` followed by `dev`.
 */
export function mention(
  text: string,
  bots: readonly BotChoice[],
): { bot: string; rest: string } | undefined {
  if (!startsWithAt(text)) return undefined;
  const typed = text.slice(1);
  const names = [
    ...new Set(bots.flatMap((bot) => words(bot).map((word) => word.toLowerCase()))),
  ].sort((a, b) => b.length - a.length);
  for (const name of names) {
    // The prefix of the typed text that reads as the name in lower case (a capital can be longer or shorter than its small form).
    let end = 0;
    for (let k = 1; k <= Math.min(typed.length, name.length * 2); k++)
      if (typed.slice(0, k).toLowerCase() === name) {
        end = k;
        break;
      }
    if (end === 0 || !isSpace(typed[end])) continue;
    const named = bots.filter((bot) => words(bot).some((word) => word.toLowerCase() === name));
    const [only] = named;
    if (named.length !== 1 || !only) return undefined;
    // A CR and LF are one whitespace.
    const skip = typed[end] === "\r" && typed[end + 1] === "\n" ? 2 : 1;
    return { bot: only.id, rest: typed.slice(end + skip) };
  }
  return undefined;
}

/**
 * The field's text changed. A leading `@` opens the list and filters it as the person types; a bot's whole name followed by a space becomes the
 * label once what was typed starts no bot's name (`@mini ` waits while a bot is named `mini dev`). `markers` are the field's own reading of
 * `text`; none says every U+FFFC in it is an orphan.
 */
export function edited(
  state: Typing,
  text: string,
  env: Env,
  markers?: readonly (string | undefined)[],
): Typing {
  // A lone `@` that was not one before is a new one: the `@` the list was closed for went.
  const fresh = text === "@" && state.text !== "@";
  const next: Typing = {
    ...state,
    text,
    markers: markers ?? Array.from({ length: pictures(text) }, () => undefined),
    index: 0,
    restored: false,
    closed: !startsWithAt(text) || fresh ? false : state.closed,
  };
  const typed = text.slice(1);
  if (
    env.thread ||
    next.label !== undefined ||
    next.closed ||
    env.bots.some((bot) => startsWith(bot, typed))
  )
    return next;
  const named = mention(text, env.bots);
  if (!named) return next;
  // The rest is the end of the text: its markers are the last ones.
  const count = pictures(named.rest);
  return {
    ...next,
    label: named.bot,
    text: named.rest,
    restored: true,
    closed: false,
    markers: count === 0 ? [] : next.markers.slice(-count),
  };
}

/** The pick becomes the label in front of the text, and the `@` and the name typed after it go; nothing when no list is open. */
export function pick(state: Typing, env: Env, bot: string): Typing {
  if (!isPicking(state, env)) return state;
  return { ...state, label: bot, text: "", markers: [], closed: false };
}

/** The arrow keys move through the list, without wrapping. */
export function move(state: Typing, env: Env, step: number): Typing {
  if (!isPicking(state, env)) return state;
  const last = Math.max(matches(state, env).length - 1, 0);
  return { ...state, index: Math.min(Math.max(state.index + step, 0), last) };
}

/** Escape closes the list and leaves what was typed as text. */
export const closePicker = (state: Typing): Typing => ({ ...state, closed: true });

/** A key as the field hands it over; `marked` is an input method holding uncommitted text. */
export interface Press {
  readonly key: "Enter" | "Tab" | "Escape" | "ArrowUp" | "ArrowDown" | "ArrowRight";
  readonly shift?: boolean;
  readonly marked?: boolean;
}

/**
 * What the open list does with a key: Return and Tab pick the highlighted bot, Escape closes it, Up and Down move; `taken` says the list used the key.
 * Shift-Return, Shift-Tab, Shift-Up and Shift-Down (which extend the selection) and anything while an input method holds text are the field's, and
 * so is every key with the list closed. Right arrow is not the list's (it takes the suggestion in an empty field), as Swift's.
 */
export function listKey(state: Typing, env: Env, press: Press): { taken: boolean; state: Typing } {
  const untouched = { taken: false, state };
  if (press.marked || !isPicking(state, env)) return untouched;
  switch (press.key) {
    case "Enter":
    case "Tab": {
      if (press.shift) return untouched;
      const chosen = matches(state, env)[state.index];
      return { taken: true, state: chosen ? pick(state, env, chosen.id) : state };
    }
    case "Escape":
      return { taken: true, state: closePicker(state) };
    case "ArrowUp":
      return press.shift ? untouched : { taken: true, state: move(state, env, -1) };
    case "ArrowDown":
      return press.shift ? untouched : { taken: true, state: move(state, env, 1) };
    default:
      return untouched;
  }
}

/** Backspace with the caret at the start of the text removes the label; nothing to remove with none, and in the panel's composer, whose label is its bot's. */
export function backspaceAtStart(state: Typing, env: Env): { removed: boolean; state: Typing } {
  if (state.label === undefined || env.panel) return { removed: false, state };
  return { removed: true, state: { ...state, label: undefined } };
}

/** The mention button is on in a channel's composer that is ready, with a bot to choose, no bot named and nothing typed. */
export const canMention = (state: Typing, env: Env): boolean =>
  !env.thread && env.ready && state.label === undefined && state.text === "" && env.bots.length > 0;

/** The mention button types the leading `@`, which opens the list; none where the button does nothing, and the field takes the keyboard where there is one. */
export const startMention = (state: Typing, env: Env): Typing | undefined =>
  canMention(state, env) ? edited(state, "@", env) : undefined;
