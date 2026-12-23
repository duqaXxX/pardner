/**
 * The bot list and the label of a channel's composer and the keys of the list: an `@` that starts a word, wherever the caret is in the text,
 * opens the list; a pick (Return, Tab, a click) or a Space after a whole name makes the label, and so does a whole name typed at the start of the
 * text. The label is the bot's id kept apart from the text; the `@name` leaves the text where it stood. Pure: the state in, the state out. In a
 * thread `@` is plain text and no list exists.
 */
import type { DeviceRow } from "../../../host-interface.ts";
import { shownInProse, startsWithAlone } from "../../shared/markdown/marks.ts";
import { botName, isLabel } from "../../shared/reading/naming.ts";
import { ATOM, type Caret, type Pos } from "../field/model.ts";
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

/** The `@name` a mention takes out of the text: two positions, `to` not included, in the caret's block or (the start's rule) from block 0 to the next block's start. */
export interface Cut {
  readonly from: Pos;
  readonly to: Pos;
}

/** An `@` an Escape closed the list for, other than the start's: its block and the text before it in its line. */
export interface Anchor {
  readonly block: number;
  readonly head: string;
}

/** What the page holds of the field for the list: its text, the label, the caret, and where the list stands. */
export interface Typing {
  readonly text: string;
  /** The id of the bot the message is a prompt to. */
  readonly label?: string | undefined;
  /** None: no mention can be made where the caret is (a selection, a code block, an input method composing), or the field has not told yet. */
  readonly at: Caret | null;
  /** Escape closed the list for the `@` that starts the text: it stays closed until the text stops starting with `@` or its first line becomes a lone `@`. */
  readonly closed: boolean;
  /** Escape closed the list for another `@`: it stays closed until the caret is in another `@word`, or none, or the `@` is a new lone one. */
  readonly closedAt?: Anchor | undefined;
  /** The highlighted bot of the list. */
  readonly index: number;
  /** The `@name` a pick or a typed mention made the label of: the field takes it out of the text, and the controller reads the text again. */
  readonly cut?: Cut | undefined;
}

export const START: Typing = {
  text: "",
  at: null,
  closed: false,
  index: 0,
};

const isSpace = (char: string | undefined) => char !== undefined && /^\p{White_Space}$/u.test(char);

/** Whether the Markdown `text` starts with an `@` of its own (a mark on it makes another character). */
const startsAt = (text: string): boolean => startsWithAlone(text, "@");

/** The `@` the caret's word started with: its block, where it is in the line, what is typed after it up to the caret, and what precedes it. */
interface Token {
  readonly block: number;
  readonly start: number;
  readonly typed: string;
  readonly head: string;
}

/**
 * The nearest `@` before the caret that starts a word (the start of the block or a white space before it, and no mark on it: a mark makes
 * another character), with what was typed after it. An `@` inside a word (an email address) is none.
 */
function tokenOf(caret: Caret | null): Token | undefined {
  if (caret === null) return undefined;
  const { block, line, offset } = caret;
  const before = line.slice(0, offset);
  for (
    let at = before.lastIndexOf("@");
    at >= 0;
    at = at === 0 ? -1 : before.lastIndexOf("@", at - 1)
  ) {
    if (at > 0 && !isSpace(before[at - 1])) continue;
    if (!startsAt(line.slice(at, at + 64))) continue;
    return { block, start: at, typed: before.slice(at + 1), head: before.slice(0, at) };
  }
  return undefined;
}

/** Whether `a` and `b` are the same `@`: in the same block at the same place of a line that begins the same. */
const sameToken = (a: Token | undefined, b: Token | undefined): boolean =>
  a !== undefined &&
  b !== undefined &&
  a.block === b.block &&
  a.start === b.start &&
  a.head === b.head;

const sameAnchor = (a: Anchor | undefined, token: Token | undefined): boolean =>
  a !== undefined && token !== undefined && a.block === token.block && a.head === token.head;

/** The Escape of an `@` other than the start's once the caret is at `at`, in `token`'s `@word`: forgotten when it is another `@word` or none; a null caret (a selection, a composition) keeps it. */
const forgetAnchor = (
  anchor: Anchor | undefined,
  at: Caret | null,
  token: Token | undefined,
): Anchor | undefined => (at !== null && !sameAnchor(anchor, token) ? undefined : anchor);

/** Whether the `@` is the start's: at the start of block 0 of a text whose Markdown starts with it. */
const startsText = (token: Token, text: string): boolean =>
  token.block === 0 && token.start === 0 && startsAt(text);

/** Whether Escape closed the list for this `@`: the start's has its own state, every other `@` an identity. */
const escaped = (state: Typing, token: Token): boolean =>
  startsText(token, state.text) ? state.closed : sameAnchor(state.closedAt, token);

/** Whether a list is for this composer: a thread has none, and the panel's composer keeps its bot as its label. */
const mentions = (state: Typing, env: Env): boolean =>
  !env.thread && !(env.panel && state.label !== undefined);

const tokenIn = (state: Typing, env: Env): Token | undefined =>
  mentions(state, env) ? tokenOf(state.at) : undefined;

/** What was typed after the `@` the caret is in, up to the caret, while it can still become a bot's name: one word, or the start of a name with a space in it. */
function query(state: Typing, env: Env): string | undefined {
  const token = tokenIn(state, env);
  if (!token) return undefined;
  if (!/\p{White_Space}/u.test(token.typed)) return token.typed;
  return env.bots.some((bot) => startsWith(bot, token.typed)) ? token.typed : undefined;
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

/** The list is open while the caret is in an `@word` and some bot matches it, until Escape; its Return picks, so the message is not sent meanwhile. */
export function isPicking(state: Typing, env: Env): boolean {
  const token = tokenIn(state, env);
  return (
    token !== undefined &&
    !escaped(state, token) &&
    query(state, env) !== undefined &&
    matches(state, env).length > 0
  );
}

/**
 * The bot whose whole name or handle follows the `@` and a whitespace in `text`, which begins with that `@`, and how much of it the mention takes (the
 * `@`, the name and that whitespace); none when no bot has that word or two bots share it (the list shows both and no label is made). The
 * longest word wins: `@mini dev` is not `@mini` followed by `dev`.
 */
export function mention(
  text: string,
  bots: readonly BotChoice[],
): { bot: string; end: number } | undefined {
  if (!startsAt(text)) return undefined;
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
    return { bot: only.id, end: 1 + end + 1 };
  }
  return undefined;
}

/** `mention` of a `text` that no bot's name goes on from: `@mini ` waits while a bot is named `mini dev`. The start's rule and the Space share it. */
const named = (text: string, bots: readonly BotChoice[]) =>
  bots.some((bot) => startsWith(bot, text.slice(1))) ? undefined : mention(text, bots);

/** What the field says with a change of its text besides the text. */
export interface Held {
  /** Block 0's own line, a line break when a block follows (the start's rule reads it, never the caret). */
  readonly first: string;
  /** Where the caret is: none, nowhere a mention can be made. */
  readonly at: Caret | null;
}

/** Whether the first line of `text` is a lone `@`, as block 0's line is while the owner has typed nothing else. */
const lone = (text: string) => /^@(?:\n|$)/.test(text);

/**
 * The field's text changed. An `@` that starts a word opens the list and filters it as the person types. A text that starts with `@` and whose
 * first line begins with a bot's whole name and a white space becomes that bot's label (a line break is the white space), and the `@name` is the `cut`
 * the field makes; no other edit makes a label: a mention in the middle of a text is the owner's pick or Space.
 * `closed` ends when the text stops starting with `@` and when its first line becomes a lone `@` it was not; `closedAt` when the caret is in
 * another `@word`, or the `@` is a lone one after a longer word.
 */
export function edited(state: Typing, text: string, env: Env, held: Held): Typing {
  const { at, first } = held;
  const token = tokenOf(at);
  // A lone `@` that the first line was not before is a new one: the `@` the list was closed for went.
  const fresh = lone(first) && !lone(state.text);
  const closed = !startsAt(text) || fresh ? false : state.closed;
  // A lone `@` after a longer word is a new one too.
  const loneAfterWord = token?.typed === "" && tokenOf(state.at)?.typed !== "";
  const next: Typing = {
    ...state,
    text,
    at,
    index: 0,
    cut: undefined,
    closed,
    closedAt: loneAfterWord ? undefined : forgetAnchor(state.closedAt, at, token),
  };
  if (env.thread || state.label !== undefined || closed || !startsAt(text)) return next;
  const found = named(first, env.bots);
  if (!found) return next;
  const length = first.endsWith("\n") ? first.length - 1 : first.length;
  const to = found.end <= length ? { b: 0, o: found.end } : { b: 1, o: 0 };
  return { ...next, label: found.bot, closed: false, cut: { from: { b: 0, o: 0 }, to } };
}

/** The caret moved with no edit: the list follows it, and stays on its bot while the `@` is the same; the later Escape goes with the `@word` it was for. */
export function moved(state: Typing, at: Caret | null): Typing {
  const now = tokenOf(at);
  const same = sameToken(tokenOf(state.at), now);
  return {
    ...state,
    at,
    index: same ? state.index : 0,
    closedAt: forgetAnchor(state.closedAt, at, now),
  };
}

/**
 * What a pick takes out: the `@` to the caret, and past the caret to the end of the word only when the whole `@word` is the picked bot's
 * name or handle (`fix @st|udio it`); one white space after it goes too, so that none is doubled.
 */
function cutOf(caret: Caret, token: Token, bot: BotChoice | undefined): Cut {
  const { block, line, offset } = caret;
  let end = offset;
  while (end < line.length && !isSpace(line[end]) && line[end] !== ATOM) end++;
  const whole = line.slice(token.start + 1, end).toLowerCase();
  const to = bot && words(bot).some((word) => word.toLowerCase() === whole) ? end : offset;
  return {
    from: { b: block, o: token.start },
    to: { b: block, o: to + (isSpace(line[to]) ? 1 : 0) },
  };
}

/** The pick becomes the label, and the `@word` it is about, with the space that follows it, is the `cut`; nothing when no list is open. */
export function pick(state: Typing, env: Env, bot: string): Typing {
  const token = tokenIn(state, env);
  if (!isPicking(state, env) || !state.at || !token) return state;
  const cut = cutOf(
    state.at,
    token,
    env.bots.find((one) => one.id === bot),
  );
  // `closed` stays: a pick of a later `@` must not release the Escape of the first one, or the owner's declined `@studio` could be made the label.
  return { ...state, label: bot, closedAt: undefined, index: 0, cut };
}

/** The arrow keys move through the list, without wrapping. */
export function move(state: Typing, env: Env, step: number): Typing {
  if (!isPicking(state, env)) return state;
  const last = Math.max(matches(state, env).length - 1, 0);
  return { ...state, index: Math.min(Math.max(state.index + step, 0), last) };
}

/** Escape closes the list and leaves what was typed as text: the start's `@` has its own state, every other `@` an identity. */
export function closePicker(state: Typing): Typing {
  const token = tokenOf(state.at);
  if (!token) return state;
  return startsText(token, state.text)
    ? { ...state, closed: true }
    : { ...state, closedAt: { block: token.block, head: token.head } };
}

/** A key as the field hands it over; `marked` is an input method holding uncommitted text. */
export interface Press {
  readonly key: "Enter" | "Tab" | "Escape" | "ArrowUp" | "ArrowDown" | "ArrowRight" | " ";
  readonly shift?: boolean;
  readonly marked?: boolean;
}

/**
 * What the open list does with a key: Return and Tab pick the highlighted bot, Space picks the bot whose whole name the caret ends (the name
 * and no longer name; else the field types the space), Escape closes it, Up and Down move; `taken` says the list used the key.
 * Shift-Return, Shift-Tab, Shift-Up and Shift-Down (which extend the selection) and anything while an input method holds text are the field's, and
 * so is every key with the list closed. Right arrow is not the list's (it takes the suggestion in an empty field).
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
    case " ": {
      const token = tokenOf(state.at);
      const after = state.at?.line[state.at.offset];
      if (press.shift || !token || (after !== undefined && !isSpace(after) && after !== ATOM))
        return untouched;
      const word = `@${token.typed} `;
      const found = named(word, env.bots);
      if (found?.end !== word.length) return untouched;
      return { taken: true, state: pick(state, env, found.bot) };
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

/** The mention button is on in a channel's composer that is ready, with a bot to choose and a caret to type at; with a bot named too, whose label a second mention replaces. */
export const canMention = (state: Typing, env: Env): boolean =>
  mentions(state, env) && env.ready && env.bots.length > 0 && state.at !== null;

/** The mention button types an `@` at the caret, a space before it when the character before the caret is no white space; none where the button does nothing. */
export function startMention(state: Typing, env: Env): string | undefined {
  const caret = state.at;
  if (!caret || !canMention(state, env)) return undefined;
  return caret.offset === 0 || isSpace(caret.line[caret.offset - 1]) ? "@" : " @";
}
