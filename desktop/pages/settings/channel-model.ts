/**
 * What the `Channel Settings…` window lists (`ChannelPanel` of the Swift app): the bots set up in a channel, each with its folder, what its
 * new threads start with and whether `Change…` is on, read from the bots' states and their answers to `/bind`. The window asks the bot
 * nothing. Pure.
 */
import { canBind } from "../composer/model/setup.ts";
import type { SetupWorld } from "../requests/setup/model.ts";
import { shown, shownInProse } from "../shared/markdown/marks.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { Bind } from "../shared/reading/message.ts";
import { senderName } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { DEFAULT_WORD, modeTitle, type SessionChoice } from "../shared/reading/session-settings.ts";

export const EMPTY_LINE = "No bot is set up here. Mention one in the channel to set it up.";
export const FOOTER =
  "Mention another bot in the channel to add it. Changes apply to new threads; threads already open keep what they use.";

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
  /** The model, the effort and the mode its new threads start with, or `not known yet`. */
  readonly starts: string;
  readonly state: string | undefined;
  readonly canChange: boolean;
}

/** `Opus 5.5 · Effort high · Normal`; a model the bot's list no longer holds shows as its value. */
function startsWords(choice: SessionChoice | undefined, bot: Hex, reading: ReadingState): string {
  if (!choice) return "not known yet";
  const listed = reading.profiles.get(bot)?.models.find((m) => m.value === choice.model);
  const model =
    choice.model === DEFAULT_WORD ? "Default" : shownInProse(listed?.name ?? choice.model);
  return `${model} · Effort ${shownInProse(choice.effort)} · ${modeTitle(choice.mode)}`;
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
      starts: startsWords(read.defaults.get(bot), bot, reading),
      state: unbound ? "No folder" : STATE_WORDS[bind.state],
      canChange:
        takes &&
        devices?.rows.some((row) => row.id === bot && row.kind === "bot" && row.active) === true,
    };
  });
  const key = (card: BotCard) => [card.name.toLowerCase(), card.bot] as const;
  return cards.sort((a, b) => {
    const [[name, id], [other, otherId]] = [key(a), key(b)];
    if (name !== other) return name < other ? -1 : 1;
    return id < otherId ? -1 : 1;
  });
}
