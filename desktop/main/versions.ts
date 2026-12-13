/**
 * The versions the main window reads from the bots, as the main process keeps them (versions and updates design, unit 2): told to
 * Settings, an Update pressed there sent back to the main window (the page that holds the panels' channel), the notification of a
 * newer version and the notice of a bot's first message. Nothing here is written to disk but the one string of the last notification.
 */
import type { ArgOf, BotVersion, Events, Prefs, Versions } from "../host-interface.ts";
import type { PrefsChange } from "./prefs.ts";
import type { Router } from "./router.ts";

/** The id of the notification of an update: a press on it opens Settings, About. */
export const UPDATES_NOTICE = "updates";

/** Said when an Update reaches the main process with no main window to ask the bot. */
export const NO_MAIN_WINDOW =
  "Pardner cannot ask this bot now: the main window is closed. Open it, then press Update again.";

/**
 * A part the owner can update from the app: it has a newer version, nothing keeps it from installing, it runs no dev pack, the app's check
 * finds no part too old for it, and none is on its way. A notice that sends the owner to a button that is off would be no help.
 */
const updatable = (bot: BotVersion): bot is BotVersion & { newer: string } =>
  bot.newer !== undefined &&
  bot.blocked === undefined &&
  bot.build === undefined &&
  bot.compat?.kind !== "too-old" &&
  (bot.phase.kind === "idle" || bot.phase.kind === "failed");

export interface VersionsDeps {
  readonly router: Pick<Router, "deliver" | "has" | "onEnd">;
  readonly prefs: { get(): Promise<Prefs> };
  readonly storePrefs: (change: PrefsChange) => Promise<undefined>;
  readonly notify: (note: ArgOf<"notify:show">) => void;
}

export function createVersions({ router, prefs, storePrefs, notify }: VersionsDeps) {
  let current: Versions = { bots: [] };
  // The bots whose notice was given in this launch.
  const noticed = new Set<string>();
  // Whether this launch has had its turn: the owner asked for one notification when the app opens, not one at each later check.
  let launched = false;
  // One judgement at a time: two states told together would both find the set new.
  let judging: Promise<void> = Promise.resolve();

  /** Tells Settings the state as it stands. */
  const deliver = () => router.deliver("versions:changed", current);

  async function judge(): Promise<void> {
    if (launched) return;
    const newer = [...new Set(current.bots.filter(updatable).map((bot) => bot.newer))].sort();
    if (newer.length === 0) return;
    launched = true;
    const set = await prefs.get();
    if (!set.notifications || !set.notifyUpdates) return;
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

  // The main window holds the model that reads the bots: with it gone nothing is read, and what Settings shows is what was last said.
  router.onEnd((kind) => {
    if (kind !== "main") return;
    current = {
      ...current,
      bots: current.bots.map((bot) => ({ ...bot, old: true, asking: false })),
    };
    deliver();
  });

  return {
    /** What the main window read: kept, told to Settings, and judged for a notification. */
    tell(next: Versions): void {
      current = next;
      deliver();
      judging = judging.then(judge).catch(() => {});
    },
    /** The owner's Update in Settings: the main window asks the bot, or the bot's row says there is none to ask. */
    act(asked: Events["versions:ask"]): void {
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
    /** The pairing ended: no bot is known, and the next pairing's first message of a bot has its notice. */
    clear(): void {
      current = { ...(current.app !== undefined && { app: current.app }), bots: [] };
      noticed.clear();
      deliver();
    },
    /** The notice of `bot`'s first message of this launch when it can be updated; none after it, or when it cannot. */
    banner(bot: string): string | undefined {
      const entry = current.bots.find((one) => one.bot === bot);
      if (!entry || !updatable(entry) || noticed.has(bot)) return undefined;
      noticed.add(bot);
      const runs = entry.version === undefined ? "an older pardner" : `pardner ${entry.version}`;
      return `This bot runs ${runs}, and ${entry.newer} is out. Update it in Settings, About.`;
    },
  };
}

export type VersionsStore = ReturnType<typeof createVersions>;
