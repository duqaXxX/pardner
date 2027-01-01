/**
 * The versions the main window reads from the bots, as the main process keeps them (versions and updates design, unit 2): told to
 * Settings (and the app's own update to the sidebar's dot), an Update pressed there sent back to the main window (the page that holds the panels' channel), the notification of a
 * newer version and the update a bot's first message says. Nothing here is written to disk but the one string of the last notification.
 */
import type { AppUpdate, ArgOf, BotVersion, Prefs, Versions } from "../../app/host-interface.ts";
import type { HeldUpdate } from "../../app/main/composer-drafts.ts";
import type { Router } from "../../app/main/router.ts";
import { startable, underWay } from "../../app/pages/updates/view.ts";
import { readableBuild } from "../../src/protocol/profile-rules.ts";
import { serial } from "../../src/serial.ts";
import type { PrefsChange } from "./prefs.ts";

/** The id of the notification of an update: a press on it opens Settings, About. */
export const UPDATES_NOTICE = "updates";

/** Said when an Update reaches the main process with no main window to ask the bot. */
export const NO_MAIN_WINDOW =
  "Pardner cannot ask this bot now: the main window is closed. Open it, then press Update again.";

/** A bot the owner can update from the app. A notice that sends the owner to a button that is off, or to none, would be no help. */
const updatable = (bot: BotVersion): bot is BotVersion & { newer: string } => startable(bot);

export interface VersionsDeps {
  readonly router: Pick<Router, "deliver" | "has" | "onEnd">;
  readonly prefs: { get(): Promise<Prefs> };
  readonly storePrefs: (change: PrefsChange) => Promise<undefined>;
  readonly notify: (note: ArgOf<"notify:show">) => void;
  /** The owner's Update of the app itself: the updater's press. */
  readonly pressApp: () => void;
}

/** The commit a development app's manifest carries: seven to forty lowercase hex digits, the rule of a bot's `build`; none for a release. */
export function appBuild(manifest: object): string | undefined {
  const build = "build" in manifest ? manifest.build : undefined;
  return readableBuild(build) ? build : undefined;
}

export function createVersions({ router, prefs, storePrefs, notify, pressApp }: VersionsDeps) {
  let current: Versions = { bots: [] };
  // Whether the main window has told its state: the app's own update is known from the launch, before the bots are read, and a
  // state with no bot must not pass for a reading that found none.
  let read = false;
  // The bots whose notice was given in this launch.
  const noticed = new Set<string>();
  // The bots the main window has read a newer version of. One opened again tells what it has before the bots answer it, which
  // is no finding about them.
  const answered = new Set<string>();
  const listeners: (() => void)[] = [];
  // Whether this launch has had its turn: the owner asked for one notification when the app opens, not one at each later check. No
  // turn is taken with a switch off: the shared one may be learnt on after the first state.
  let launched = false;
  // The master switch the menu panel goes by, which every device shares (push design 6); this Mac's own until it has told one.
  let master: boolean | undefined;
  // One judgement at a time: two states told together would both find the set new.
  const judging = serial();

  // The app's own update, held here: the main process owns it, so what a page tells never carries it.
  let appUpdate: AppUpdate | undefined;

  /** Tells Settings the state as it stands. */
  const deliver = () =>
    router.deliver("versions:changed", {
      ...current,
      ...(appUpdate && { appUpdate }),
      ...(!read && { unread: true }),
    });

  async function judge(): Promise<void> {
    if (launched) return;
    const newer = [...new Set(current.bots.filter(updatable).map((bot) => bot.newer))].sort();
    if (newer.length === 0) return;
    const set = await prefs.get();
    if (!(master ?? set.notifications) || !set.notifyUpdates) return;
    launched = true;
    const known = new Set(set.updateNotified?.split(" "));
    if (newer.every((version) => known.has(version))) return;
    // Written before it is shown: a failed write shows nothing, and the next state tries again.
    await storePrefs({ updateNotified: newer.join(" ") }).catch((error: unknown) => {
      launched = false;
      throw error;
    });
    notify({
      id: UPDATES_NOTICE,
      group: "updates",
      title: "Update available",
      subtitle: "",
      body: `${newer.length === 1 ? "A newer version is out" : "Newer versions are out"}: ${newer.join(", ")}. Open About in Settings to update.`,
    });
  }

  /**
   * Whether the versions still say that `bot` runs `version` and that `newer` is out for it. An update under way keeps it so, and so
   * does a profile not read yet, which says nothing of what the bot serves.
   */
  function stands(bot: string, version: string | undefined, newer: string): boolean {
    const entry = current.bots.find((one) => one.bot === bot);
    if (entry && (underWay(entry) || entry.unread)) return true;
    if (entry?.version !== undefined && entry.version !== version) return false;
    if (!answered.has(bot)) return true;
    return entry !== undefined && updatable(entry) && entry.newer === newer;
  }

  // The main window holds the model that reads the bots: with it gone nothing is read, and what Settings shows is what was last said.
  router.onEnd((kind) => {
    if (kind !== "main") return;
    answered.clear();
    current = {
      ...current,
      // The question about the running work is the model's: nothing could take its answer.
      bots: current.bots.map(({ question: _, ...bot }) => ({ ...bot, old: true, asking: false })),
    };
    deliver();
  });

  return {
    /** What the main window read: kept, told to Settings, and judged for a notification. */
    tell({ appUpdate: _ignored, unread: _unread, ...next }: Versions): void {
      current = next;
      read = true;
      for (const { bot, newer } of next.bots) if (newer !== undefined) answered.add(bot);
      deliver();
      for (const listener of listeners) listener();
      judging(judge).catch(() => {});
    },
    /** The master switch as the menu panel goes by it. On, it judges the last state told, which may have had it off. */
    master(on: boolean): void {
      master = on;
      if (on) judging(judge).catch(() => {});
    },
    /** `listener` is called at each state the main window tells. */
    onTold(listener: () => void): void {
      listeners.push(listener);
    },
    /** The owner's Update in Settings: the main window asks the bot, or the bot's row says there is none to ask. */
    act(asked: ArgOf<"versions:act">): void {
      if (asked.is === "update-app") {
        pressApp();
        return;
      }
      if (router.has("main")) {
        router.deliver("versions:ask", asked);
        return;
      }
      if (!current.bots.some((bot) => bot.bot === asked.bot)) return;
      current = {
        ...current,
        bots: current.bots.map((bot) =>
          bot.bot === asked.bot ? { ...bot, asking: false, refusal: NO_MAIN_WINDOW } : bot,
        ),
      };
      deliver();
    },
    /** The app's own update as the updater says it, told to Settings. */
    setAppUpdate(state: AppUpdate): void {
      appUpdate = state;
      deliver();
    },
    /** The pairing ended: no bot is known, and the next pairing's first message of a bot has its notice. */
    clear(): void {
      current = {
        ...(current.app !== undefined && { app: current.app }),
        ...(current.appBuild !== undefined && { appBuild: current.appBuild }),
        bots: [],
      };
      noticed.clear();
      answered.clear();
      deliver();
    },
    /** The update to say at `bot`'s first message of this launch when it can be updated; none after it, or when it cannot. */
    banner(bot: string): HeldUpdate | undefined {
      const entry = current.bots.find((one) => one.bot === bot);
      if (!entry || !updatable(entry) || noticed.has(bot)) return undefined;
      noticed.add(bot);
      const { version, newer } = entry;
      const runs = version === undefined ? "an older pardner" : `pardner ${version}`;
      return {
        bot,
        words: `runs ${runs}, and ${newer} is out. Update it in Settings, About.`,
        stands: () => stands(bot, version, newer),
      };
    },
  };
}

export type VersionsStore = ReturnType<typeof createVersions>;
