/**
 * What the Settings window holds of the host (P9 design 4.5), in stores started as this module is imported,
 * before the first render: the main process tells a window's state events once, when its page has loaded.
 * The frame draws the chosen pane alone, so a pane that keeps something across a change of pane holds it
 * outside its component.
 */
import { useSyncExternalStore } from "react";
import type { ArgOf, Content, Events, Prefs, Versions } from "../../host-interface.ts";
import { startReading } from "../shared/reading/store.ts";
import { showAppearance } from "../shared/theme.ts";
import { FIRST_LIGHT, type Light } from "../sidebar/model/light.ts";
import { host } from "./host.ts";

export type PaneName = NonNullable<Extract<Content, { kind: "settings" }>["pane"]>;

function held<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const get = () => value;
  return {
    get,
    put(next: T) {
      value = next;
      for (const listener of [...listeners]) listener();
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

// The pane shown; none until the window's content is read.
const pane = held<PaneName | undefined>(undefined);
export const usePane = pane.use;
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

const link = held<{ light: Light } & Events["link:relay"]>({
  light: FIRST_LIGHT,
  reachable: false,
});
export const useLink = link.use;
host.onLight((light) => link.put({ ...link.get(), light }));
host.onRelay((said) => link.put({ light: link.get().light, ...said }));

const prefs = held<Prefs | undefined>(undefined);
export const usePrefs = prefs.use;
const heard = (next: Prefs) => {
  showAppearance(next);
  prefs.put(next);
};
host.onPrefs(heard);
void host
  .prefs()
  .then(heard)
  .catch(() => {});

// What the main window read of the versions: told once to a window opened late, then at each change.
const versions = held<Versions | undefined>(undefined);
export const useVersions = versions.use;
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

/** What the link read, for the panes that show the profile and the bots: no message. */
export const reading = startReading(host, { messages: false, pages: false });
// A reading is told once: what this window opened late missed is asked again.
void host.sync().catch(() => {});
