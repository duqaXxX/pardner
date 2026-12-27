/**
 * What the Settings window holds of the host (P9 design 4.5), in stores started as this module is imported,
 * before the first render: the main process tells a window's state events once, when its page has loaded.
 * The frame draws the chosen pane alone, so a pane that keeps something across a change of pane holds it
 * outside its component.
 */
import type { ArgOf, Content, Events, Prefs, Versions } from "../../host-interface.ts";
import { hearPrefs } from "../shared/prefs.ts";
import { startReading } from "../shared/reading/store.ts";
import { heldValue } from "../shared/store.ts";
import { showAppearance } from "../shared/theme.ts";
import { useHeld } from "../shared/use-held.ts";
import { actQueue } from "../sidebar/model/acts.ts";
import { FIRST_LIGHT, type Light } from "../sidebar/model/light.ts";
import { host } from "./host.ts";

export type PaneName = NonNullable<Extract<Content, { kind: "settings" }>["pane"]>;

// The pane shown; none until the window's content is read.
const pane = heldValue<PaneName | undefined>(undefined);
export const usePane = () => useHeld(pane);
export const choosePane: (name: PaneName) => void = pane.put;

const opened = () =>
  void host
    .windowContent()
    .then((content) => {
      // A page loaded again finds no content: it was taken.
      if (content?.kind === "settings") pane.put(content.pane ?? "General");
      else pane.put(pane.get() ?? "General");
    })
    .catch(() => {});
host.onContentChanged(opened);
opened();

const link = heldValue<{ light: Light } & Events["link:relay"]>({
  light: FIRST_LIGHT,
  reachable: false,
});
export const useLink = () => useHeld(link);
host.onLight((light) => link.put({ ...link.get(), light }));
host.onRelay((said) => link.put({ light: link.get().light, ...said }));

const prefs = heldValue<Prefs | undefined>(undefined);
export const usePrefs = () => useHeld(prefs);
const heard = (next: Prefs) => {
  showAppearance(next);
  prefs.put(next);
};
hearPrefs(host, heard);

// What the main window read of the versions: told once to a window opened late, then at each change.
const versions = heldValue<Versions | undefined>(undefined);
export const useVersions = () => useHeld(versions);
host.onVersions((next) => versions.put(next));

/**
 * The owner's Update of a bot: the main window asks it, and what comes of it is told back in the versions. With `restart`, the
 * owner's answer to the question about the running work.
 */
export const updateBot = (bot: string, restart?: "now" | "wait" | "cancel"): void =>
  void host.actVersions({ is: "update", bot, ...(restart && { restart }) }).catch(() => {});

/** The owner's Update of the app itself: the main process downloads, checks and swaps it, and tells the state back in the versions. */
export const updateApp = (): void => void host.actVersions({ is: "update-app" }).catch(() => {});

/** Stores one of this Mac's settings; what is shown follows `prefs:changed`, so a refused write leaves the old value. */
export const storePref = (change: ArgOf<"prefs:set">): void =>
  void host.setPrefs(change).catch(() => {});

/** What the link read, for the panes that show the profile, the bots and what every device shares: no message. */
export const reading = startReading(host, { messages: false });
// A reading is told once: what this window opened late missed is asked again.
void host.sync().catch(() => {});

/** A pane's acts on the arrangement, one queue for each, held outside its component so that the line of a refusal lives through a change of pane. */
export const arrangementActs = () =>
  actQueue({
    arrange: (argument) => host.arrange(argument),
    current: () => reading.snapshot().reading.arrangement.current,
  });
