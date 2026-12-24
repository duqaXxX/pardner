/**
 * The words and the buttons of the versions, for the pages that show them: Settings (About, Bots, Relay) and the sidebar's foot. A page
 * draws what these say and holds no rule of its own about when an update is offered.
 */
import { isNewer, isVersion } from "../../../src/semver.ts";
import type { AppUpdate, BotVersion, Versions } from "../../host-interface.ts";
import { checkUpdate, type Verdict, wordsOf } from "./compat.ts";

/**
 * Whether nothing keeps a bot that has a newer version from installing it: nothing blocks it, it runs no dev pack (that one is updated
 * by hand), the app's check finds no part too old for it, and no update of it is on its way. The main window asks the bot by it, and
 * the main process notifies by it.
 */
export const installable = (
  bot: Pick<BotVersion, "blocked" | "build" | "compat" | "phase">,
): boolean =>
  bot.blocked === undefined &&
  bot.build === undefined &&
  bot.compat?.kind !== "too-old" &&
  (bot.phase.kind === "idle" || bot.phase.kind === "failed");

/** What a bot that does not name `updates` is told: the sentence the bot itself gives. */
export const TERMINAL_SENTENCE =
  "`pardner update` runs in a terminal on the bot's machine; this bot cannot be updated from here.";

/** What a relay's row says when a newer version is out: no app and no bot updates a relay, and the command is shown as code. */
export const RELAY_BY_HAND =
  "A newer version is out. A relay is updated by hand, on the machine that runs it, with `pardner update`.";

/** The card's line for a copy that runs a relay: the bot's own `by-hand` sentence (two sentences, from its service check), said in one, with the command as code. */
export const RELAY_NOTE = "Runs a relay: update it by hand with `pardner update`.";

/**
 * The highest version npm has that the bots report: `newer ?? version` over those that carry no `build` (a dev pack may hold a
 * version that is not published), skipping what is no version.
 */
function highestReported(
  bots: readonly Pick<BotVersion, "version" | "newer" | "build">[],
): string | undefined {
  let highest: string | undefined;
  for (const { version, newer, build } of bots) {
    const candidate = newer ?? version;
    if (build !== undefined || candidate === undefined || !isVersion(candidate)) continue;
    if (highest === undefined || isNewer(candidate, highest)) highest = candidate;
  }
  return highest;
}

/**
 * The notice of a relay that is behind the bots (relay version design 6): bot and relay are one package, so a bot on or able to update to
 * a version above the relay's says the relay is to be updated, by hand; none when no bot that counts is above the relay.
 */
export function relayBehind(
  bots: readonly Pick<BotVersion, "version" | "newer" | "build">[],
  relay: string | undefined,
): string | undefined {
  if (relay === undefined) return undefined;
  const highest = highestReported(bots);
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

/** The app's version as a page shows it, with the commit of a development build; none before the version is read. */
export function appVersionWord(versions: Pick<Versions, "app" | "appBuild">): string | undefined {
  return versions.app === undefined
    ? undefined
    : versionWord({ version: versions.app, build: versions.appBuild });
}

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
 * (updated by hand, from its repository) has none, and neither has one whose question about the running work is up, which has its own.
 * It is off while an update runs or is asked, while the bot is not connected, and while `block` has a reason.
 */
export function updateCall(
  bot: BotVersion,
  block: (part: Part) => string | null = updateBlock,
): UpdateCall | undefined {
  if (!offered(bot) || bot.question) return undefined;
  if (bot.asking || bot.phase.kind === "installing" || bot.phase.kind === "restarting")
    return { label: "Updating…", disabled: true };
  if (bot.old) return { label: "Update", disabled: true, reason: "This bot is not connected now." };
  const reason = block({ is: "bot", bot });
  return reason === null
    ? { label: "Update", disabled: false }
    : { label: "Update", disabled: true, reason };
}

/**
 * Whether the owner can start an update from the app: the sidebar's dot. A bot counts as the notification counts it, and the app's own
 * update counts while its button in About is on. A bot whose update the check finds too old, or an app update that is installing, is
 * left out: its button is off and its sentence says why. A relay has no button (it is updated by hand), so it never counts.
 */
export const anyUpdate = (versions: Versions | undefined, relay?: string): boolean =>
  (versions?.bots.some(
    (bot) =>
      offered(bot) &&
      bot.compat?.kind !== "too-old" &&
      (bot.phase.kind === "idle" || bot.phase.kind === "failed"),
  ) ??
    false) ||
  appUpdateView(versions?.appUpdate, versions?.bots ?? [], relay)?.button?.disabled === false;

/** The sentences under a bot's version, each once: a refusal the bot repeats from `blocked` is one note, so the page's keys are unique. */
export const botNotes = (bot: BotVersion): readonly string[] => notesOf(bot, bot.blocked);

/** What a bot's card says beside `RELAY_NOTE`: the notes of `botNotes` but the bot's long sentence about a relay, also when it is the refusal. */
export const cardNotes = (bot: BotVersion): readonly string[] =>
  bot.blockedKind === "by-hand"
    ? notesOf({ ...bot, refusal: bot.refusal === bot.blocked ? undefined : bot.refusal }, undefined)
    : notesOf(bot, bot.blocked);

function notesOf(bot: BotVersion, blocked: string | undefined): readonly string[] {
  // What keeps the button off is said in words: a disabled button shows no tooltip.
  const notes = [
    phaseLine(bot),
    bot.refusal,
    bot.newer === undefined && bot.checkFailure !== undefined
      ? `Pardner could not check for a newer version: ${bot.checkFailure}.`
      : undefined,
    blocked,
    updateCall(bot)?.reason,
    // The block is said also while the bot is not connected, when its reason is that one instead; a note that repeats the reason is
    // one note. A warning keeps the button on, and what could not be checked is said beside it.
    offered(bot) && bot.compat !== undefined ? bot.compat.text : undefined,
    bot.old ? "What is shown is what it last said." : undefined,
  ].filter((note): note is string => note !== undefined);
  return [...new Set(notes)];
}

/** What is said beside the app's Update button: the restart takes what no one has saved. */
export const DRAFTS_SENTENCE = "The app restarts; unsent drafts and failed sends are lost.";

/** The sentence of each state an update of the app can end in. */
const APP_STATES = {
  manifest: "Pardner could not read the release information from GitHub.",
  signature:
    "The release information is not signed by a key this app carries, so it was not trusted.",
  version: "No newer version of Pardner is available for this Mac.",
  download:
    "The download did not finish, or is not the release that was signed. Nothing was installed.",
  folder:
    "Pardner cannot write next to itself in the folder it is installed in. Nothing was installed.",
  bundle: "The downloaded app did not pass its checks. Nothing was installed.",
  blocked:
    "The update did not install: a copy left by an earlier update could not be removed. The old version is running.",
  permission:
    "The update did not install: Pardner is not allowed to replace itself in its folder. The old version is running.",
  restored: "The update did not install; the old version is running.",
  lost: "The update did not install and the old version could not be put back. Install Pardner again with the copy script.",
} as const;

export interface AppUpdateView {
  /** The sentences under the app's version, in order. */
  readonly notes: readonly string[];
  /** The Update button, when an update is offered. */
  readonly button?: UpdateCall;
}

/**
 * Whether the app's update, with the minimums its release signs, works with the bots and the relay as they are known now: a bot or
 * the relay older than a minimum blocks it, one whose version is not known warns. Several bots are each judged, and a block wins.
 */
function appVerdict(
  offer: NonNullable<AppUpdate["offer"]>,
  bots: readonly BotVersion[],
  relay: string | undefined,
): ReturnType<typeof wordsOf> {
  const requires = {
    app: {
      ...(offer.botMin && { bot: offer.botMin }),
      ...(offer.relayMin && { relay: offer.relayMin }),
    },
  };
  const declared = { version: offer.version, kind: "declared", requires } as const;
  const verdicts: Verdict[] = (bots.length === 0 ? [undefined] : bots).map((bot) =>
    checkUpdate("app", declared, { app: null, bot: bot?.version ?? null, relay: relay ?? null }),
  );
  const chosen =
    verdicts.find((verdict) => verdict.kind === "too-old") ??
    verdicts.find((verdict) => verdict.kind === "unknown") ??
    verdicts[0];
  return chosen && wordsOf("app", offer.version, chosen);
}

/**
 * What About says of the app's own update, and its button; none for a build that has no updater (the development app). Everything
 * said of the release is the main process's: "signature verified" appears only with an offer, which exists only after the signature
 * check. An updater that found nothing newer than `app` is set against the version the bots report, which comes from npm, a second
 * source for what the newest release is.
 */
export function appUpdateView(
  update: AppUpdate | undefined,
  bots: readonly BotVersion[],
  relay: string | undefined,
  app?: string,
): AppUpdateView | undefined {
  if (update === undefined) return undefined;
  const notes: string[] = [];
  if (update.done !== undefined) notes.push(`Updated to ${update.done}.`);
  if (update.swap !== undefined) notes.push(APP_STATES[update.swap]);
  if (update.failure !== undefined) notes.push(APP_STATES[update.failure]);
  const reported = update.failure === "version" ? highestReported(bots) : undefined;
  if (reported !== undefined && app !== undefined && isNewer(reported, app))
    notes.push(`A bot reports that version ${reported} is out, and this app is on ${app}.`);
  let button: UpdateCall | undefined;
  if (update.offer !== undefined) {
    notes.push(`Version ${update.offer.version} is out. Signature verified.`);
    const words = appVerdict(update.offer, bots, relay);
    if (words) notes.push(words.text);
    if (update.working) {
      notes.push(
        `Downloading and installing ${update.offer.version}. Pardner restarts when it is ready.`,
      );
      button = { label: "Updating…", disabled: true };
    } else {
      button =
        words?.kind === "too-old"
          ? { label: "Update", disabled: true, reason: words.text }
          : { label: "Update", disabled: false };
    }
    notes.push(DRAFTS_SENTENCE);
  }
  notes.push(
    update.keys.length === 0
      ? "This app carries no update key, so it cannot update itself."
      : `Update ${update.keys.length === 1 ? "key" : "keys"}: ${update.keys.join(", ")}.`,
  );
  return { notes, ...(button && { button }) };
}
