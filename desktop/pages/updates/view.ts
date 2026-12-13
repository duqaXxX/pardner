/**
 * The words and the buttons of the versions, for the pages that show them: Settings (About, Bots, Relay) and the sidebar's foot. A page
 * draws what these say and holds no rule of its own about when an update is offered.
 */
import { isNewer, isVersion } from "../../../src/semver.ts";
import type { BotVersion, Versions } from "../../host-interface.ts";

/** What a bot that does not name `updates` is told: the sentence the bot itself gives. */
export const TERMINAL_SENTENCE =
  "`pardner update` runs in a terminal on the bot's machine; this bot cannot be updated from here.";

/** What a relay's row says when a newer version is out: no app and no bot updates a relay, and the command is shown as code. */
export const RELAY_BY_HAND =
  "A newer version is out. A relay is updated by hand, on the machine that runs it, with `pardner update`.";

/**
 * The notice of a relay that is behind the bots (relay version design 6): bot and relay are one package, so a bot on or able to update to
 * a version above the relay's says the relay is to be updated, by hand. The highest of `newer ?? version` over the bots that carry no
 * `build` (a dev pack may hold a version that is not published), skipping what is no version; none when no such bot is above the relay.
 */
export function relayBehind(
  bots: readonly Pick<BotVersion, "version" | "newer" | "build">[],
  relay: string | undefined,
): string | undefined {
  if (relay === undefined) return undefined;
  let highest: string | undefined;
  for (const { version, newer, build } of bots) {
    const candidate = newer ?? version;
    if (build !== undefined || candidate === undefined || !isVersion(candidate)) continue;
    if (highest === undefined || isNewer(candidate, highest)) highest = candidate;
  }
  return highest !== undefined && isNewer(highest, relay)
    ? `A bot is on or can update to ${highest}, and the relay is on ${relay}. A relay is updated by hand, on the machine that runs it, with \`pardner update\`.`
    : undefined;
}

/** The part an update or a warning is about. */
export type Part =
  | { readonly is: "bot"; readonly bot: BotVersion }
  | { readonly is: "app" }
  /** The connection light: the app and the relay cannot work together. */
  | { readonly is: "link" };

/**
 * Why `part` may not be updated, or why the app and the relay cannot work together: a sentence, or null for nothing against it. A bot is
 * blocked when the app's check of its newer version found another part too old (`compat`, `too-old`); a check that
 * could not settle (`unknown`) is a warning and blocks nothing. The relay's version, from its own `about-is`, is one input of that
 * check. The app has no button of its own yet, and the app and the relay are not judged against each other until the app reads the
 * installed app's declaration.
 */
export const updateBlock = (part: Part): string | null =>
  part.is === "bot" && part.bot.compat?.kind === "too-old" ? part.bot.compat.text : null;

/** A version as a page shows it: `unknown` for none, and the commit of a development build. */
export function versionWord(part: Pick<BotVersion, "version" | "build"> | undefined): string {
  const version = part?.version ?? "unknown";
  return part?.build === undefined ? version : `${version} (dev ${part.build})`;
}

/** The bot's row in Settings, Bots: what it would update from and to. */
export function botLine({
  version,
  newer,
  build,
}: Pick<BotVersion, "version" | "newer" | "build">): string | undefined {
  // A dev pack is not offered the release: its row says what it runs.
  return newer === undefined || build !== undefined
    ? undefined
    : `Update ${version ?? "unknown"} to ${newer}`;
}

/** Where an update stands, while it is not idle. */
export function phaseLine({ phase }: Pick<BotVersion, "phase">): string | undefined {
  switch (phase.kind) {
    case "idle":
      return undefined;
    case "installing":
      return `Installing ${phase.version}…`;
    case "restarting":
      return `Restarting on ${phase.version}…${phase.note ? ` ${phase.note}` : ""}`;
    case "failed":
      return `The update to ${phase.version} failed. ${phase.text}`;
  }
}

export interface UpdateCall {
  readonly label: string;
  readonly disabled: boolean;
  /** Why it is off, when something keeps it off beyond an update being on its way. */
  readonly reason?: string;
}

/** Whether `bot` has an update the app can offer: it names `updates`, has a newer version, nothing keeps it outside the chat and it runs no dev pack. */
const offered = (bot: BotVersion): boolean =>
  bot.served && bot.newer !== undefined && bot.blocked === undefined && bot.build === undefined;

/**
 * The Update button of a bot, or none: a bot that does not name `updates`, has no newer version, updates outside the chat or runs a dev pack
 * (updated by hand, from its repository) has none. It is off while an update runs or is asked, while the bot is not connected, and while `block` has a reason.
 */
export function updateCall(
  bot: BotVersion,
  block: (part: Part) => string | null = updateBlock,
): UpdateCall | undefined {
  if (!offered(bot)) return undefined;
  if (bot.asking || bot.phase.kind === "installing" || bot.phase.kind === "restarting")
    return { label: "Updating…", disabled: true };
  if (bot.old) return { label: "Update", disabled: true, reason: "This bot is not connected now." };
  const reason = block({ is: "bot", bot });
  return reason === null
    ? { label: "Update", disabled: false }
    : { label: "Update", disabled: true, reason };
}

/**
 * Whether some bot has an update the owner can start from the app: the sidebar's dot, for the bots the notification counts. A bot whose
 * update the check finds too old is left out: its button is off and its sentence says why, in About and Bots.
 */
export const anyUpdate = (versions: Versions | undefined): boolean =>
  versions?.bots.some(
    (bot) =>
      offered(bot) &&
      bot.compat?.kind !== "too-old" &&
      (bot.phase.kind === "idle" || bot.phase.kind === "failed"),
  ) ?? false;

/** The sentences under a bot's version, each once: a refusal the bot repeats from `blocked` is one note, so the page's keys are unique. */
export function botNotes(bot: BotVersion): readonly string[] {
  // What keeps the button off is said in words: a disabled button shows no tooltip.
  const notes = [
    phaseLine(bot),
    bot.refusal,
    bot.newer === undefined && bot.checkFailure !== undefined
      ? `Pardner could not check for a newer version: ${bot.checkFailure}.`
      : undefined,
    bot.blocked,
    updateCall(bot)?.reason,
    // The block is said also while the bot is not connected, when its reason is that one instead; a note that repeats the reason is
    // one note. A warning keeps the button on, and what could not be checked is said beside it.
    offered(bot) && bot.compat !== undefined ? bot.compat.text : undefined,
    bot.old ? "What is shown is what it last said." : undefined,
  ].filter((note): note is string => note !== undefined);
  return [...new Set(notes)];
}
