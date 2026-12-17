/**
 * What the `Channel Settings…` window lists: the bots set up in a channel, each with its folder, what its
 * new threads start with and whether `Change…` is on, read from the bots' states and their answers to `/bind`. The window asks the bot
 * nothing. Pure.
 */
import { canBind, needsSetup } from "../composer/model/setup.ts";
import type { SetupWorld } from "../requests/setup/model.ts";
import { shown, shownInProse } from "../shared/markdown/marks.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { Bind } from "../shared/reading/message.ts";
import { botName, isLabel, senderName } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import {
  DEFAULT_WORD,
  defaultSwitches,
  type SessionChoice,
  switchesTitle,
} from "../shared/reading/session-settings.ts";

export const EMPTY_LINE = "No bot is set up here. Mention one in the channel to set it up.";
export const OFFERED_LINE =
  "No bot is set up here yet. Set one up from the list, or mention it in the channel.";
export const FOOTER = "Mention another bot in the channel to add it.";
/** Under the bots' cards, larger and in the brand's colour: a change of what new threads start with is not seen in a thread that is already open. */
export const OPEN_THREADS_NOTE = "Threads already open keep what they use.";

/** The folder's state in words, only when the bot cannot use it. */
const STATE_WORDS: Record<Bind["state"], string | undefined> = {
  usable: undefined,
  untrusted:
    "Not trusted in Claude Code: open the folder in Claude Code once and accept the trust prompt",
  missing: "The folder is missing",
  unreadable: "The folder cannot be read",
};

/** One bot's card. */
export interface BotCard {
  readonly bot: Hex;
  /** The name as it is, for the mark's initial and the order. */
  readonly name: string;
  readonly shownName: string;
  /** The folder as it is drawn: monospace text, so a hidden code point is its number. */
  readonly folder: string;
  /** The folder as the channel's header says it: its path below the bot's root, or its last part, drawn as `folder` is. */
  readonly inRoot: string;
  /** The model, the effort, the mode and, while one is set, the advisor its new threads start with, or `not known yet`. */
  readonly starts: string;
  readonly state: string | undefined;
  readonly canChange: boolean;
}

/** `Opus 5.5 · Effort high · Normal`, then ` · Advisor Haiku 5.5` while an advisor is set; a model the bot's list no longer holds shows as its value. */
function startsWords(choice: SessionChoice | undefined, bot: Hex, reading: ReadingState): string {
  if (!choice) return "not known yet";
  const models = reading.profiles.get(bot)?.models;
  const listed = models?.find((m) => m.value === choice.model);
  const model =
    choice.model === DEFAULT_WORD ? "Default" : shownInProse(listed?.name ?? choice.model);
  const advisor =
    choice.advisor === undefined
      ? ""
      : ` · Advisor ${shownInProse(models?.find((m) => m.value === choice.advisor)?.name ?? choice.advisor)}`;
  return `${model} · Effort ${shownInProse(choice.effort)} · ${switchesTitle(defaultSwitches(choice))}${advisor}`;
}

/**
 * A card for each bot that set a folder in `channel`, by name. `Change…` is on where the channel takes a set-up and the bot is still one of
 * the person's active ones: a removed bot keeps its card.
 */
export function botCards(
  world: Pick<SetupWorld, "reading" | "devices" | "faulted">,
  channel: Hex,
): readonly BotCard[] {
  const { reading, devices, faulted } = world;
  const read = reading.channels.get(channel);
  if (!read) return [];
  const takes = canBind(devices, { faulted: [...faulted] }, channel);
  const cards = [...read.bound.values()].map(({ bot, bind, unbound }): BotCard => {
    const name = senderName(bot, reading);
    return {
      bot,
      name,
      shownName: shownInProse(name),
      folder: shown(bind.folder),
      inRoot: shown(pathBelow(bind.folder, reading.profiles.get(bot)?.root)),
      starts: startsWords(read.defaults.get(bot), bot, reading),
      state: unbound ? "No folder" : STATE_WORDS[bind.state],
      canChange:
        takes &&
        devices?.rows.some((row) => row.id === bot && row.kind === "bot" && row.active) === true,
    };
  });
  return byName(cards);
}

/** What the channel's header says of its bots: one line, and every bot's line for the tooltip. */
export interface ChannelFacts {
  readonly text: string;
  readonly title: string;
}

/**
 * A folder's path below the bot's root (`pardner/demo` for `<root>/pardner/demo`), which tells channels apart in a line; the whole
 * path is in the tooltip. The folder's last part where it is the root itself, outside it or the root is not known (an older bot).
 * Whole parts are compared, so `/srv/code2` is not below `/srv/code`, and a slash at the end of either is no part.
 */
function pathBelow(folder: string, root: string | undefined): string {
  const parts = (path: string) => path.split("/").filter(Boolean);
  const [mine, rooted] = [parts(folder), root === undefined ? [] : parts(root)];
  const below =
    root !== undefined && mine.length > rooted.length && rooted.every((p, i) => p === mine[i]);
  return (below ? mine.slice(rooted.length).join("/") : mine.pop()) ?? folder;
}

/**
 * The channel header's facts: the folder's path below the bot's root and what new threads start with, for the channel's one bot
 * or for bots that start alike (same folder, same values); `N bots` when they differ, as the line of one of them would say
 * something false of the other. A bot whose folder is gone or cannot be used has no place to start threads in and is left out, as is a bot with
 * no folder; `Channel Settings…` says why. The tooltip holds each bot's whole line. Nothing while no bot is left. Pure.
 */
export function channelFacts(reading: ReadingState, channel: Hex): ChannelFacts | undefined {
  const cards = botCards({ reading, devices: undefined, faulted: [] }, channel).filter(
    (card) => card.state === undefined,
  );
  const [first] = cards;
  if (!first) return undefined;
  const whole = (card: BotCard) => `${card.folder} · ${card.starts}`;
  // The text shows the path below each bot's own root: bots with different roots can read the same folder differently.
  const same = cards.every((card) => whole(card) === whole(first) && card.inRoot === first.inRoot);
  return {
    text: same ? `${first.inRoot} · New threads: ${first.starts}` : `${cards.length} bots`,
    title: cards.map((card) => `${card.shownName}: ${whole(card)}`).join("\n"),
  };
}

/** The bots in the order of their names, then of their ids. */
function byName<T extends { readonly bot: Hex; readonly name: string }>(bots: T[]): T[] {
  const key = (one: T) => [one.name.toLowerCase(), one.bot] as const;
  return bots.sort((a, b) => {
    const [[name, id], [other, otherId]] = [key(a), key(b)];
    if (name !== other) return name < other ? -1 : 1;
    return id < otherId ? -1 : 1;
  });
}

/** A bot the window offers to set up in the channel. */
export interface SetUpOffer {
  readonly bot: Hex;
  readonly name: string;
  /** The name as it is drawn: a pairing label in quotes, as the set-up window draws it. */
  readonly shownName: string;
  readonly canSetUp: boolean;
}

/**
 * The person's active bots of this release that have no folder in `channel`, by name. An older bot has no folder list to choose from and
 * is left out, as a first mention leaves it out; a bot that has a card is changed there. The button is off where the channel takes no set-up.
 */
export function botsToSetUp(
  world: Pick<SetupWorld, "reading" | "devices" | "faulted">,
  channel: Hex,
): readonly SetUpOffer[] {
  const { reading, devices, faulted } = world;
  const takes = canBind(devices, { faulted: [...faulted] }, channel);
  const bound = reading.channels.get(channel)?.bound;
  const offers = (devices?.rows ?? [])
    .filter(
      (row) =>
        row.kind === "bot" &&
        row.active &&
        !bound?.has(row.id) &&
        needsSetup(reading, channel, row.id),
    )
    .map((row): SetUpOffer => {
      const name = botName(row.id, reading, row.label);
      const label = isLabel(row.id, reading, row.label);
      return {
        bot: row.id,
        name,
        shownName: shownInProse(label ? `\u201c${name}\u201d` : name),
        canSetUp: takes,
      };
    });
  return byName(offers);
}
