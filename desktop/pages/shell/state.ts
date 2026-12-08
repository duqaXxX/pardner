/**
 * What the main window's shell holds of the host (plan 4), in plain stores started by the entry module before anything is drawn: the main
 * process tells a window's state events once, when its page has loaded, and the preload keeps none, so a listener set by a component
 * would miss them. No DOM here: the appearance is shown by what the owner gives.
 */
import type { ChannelsState, DevicesState, HostApi, Phase, Prefs } from "../../host-interface.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { sidebarSource } from "../shared/reading/sidebar-source.ts";
import { startReading } from "../shared/reading/store.ts";
import { FIRST_LIGHT, type Light } from "../sidebar/model/light.ts";

export interface LinkState {
  readonly phase: Phase;
  readonly light: Light;
  /** A dial reached the relay with the pinned key. */
  readonly reachable: boolean;
  readonly devices?: DevicesState;
  readonly channels?: ChannelsState;
  /** The channel the window was opened with, or opened again with: a new object each time. Its thread is the thread panel's (P5). */
  readonly target?: { readonly channel: Hex };
}

function held<T extends object>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    put(change: Partial<T>) {
      value = { ...value, ...change };
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

function startLink(host: HostApi) {
  const state = held<LinkState>({
    phase: { is: "starting" },
    light: FIRST_LIGHT,
    reachable: false,
  });
  host.onPhase((phase) => state.put({ phase }));
  host.onLight((light) => state.put({ light }));
  host.onRelay(({ reachable }) => state.put({ reachable }));
  host.onDevices((devices) => state.put({ devices }));
  host.onChannels((channels) => state.put({ channels }));
  const opened = () =>
    void host
      .windowContent()
      .then((content) => {
        if (content?.kind === "main") state.put({ target: content });
      })
      .catch(() => {});
  host.onContentChanged(opened);
  opened();
  return { get: state.get, subscribe: state.subscribe };
}

/** This Mac's folds and column widths, and its appearance. */
export function startLayout(
  host: Pick<HostApi, "prefs" | "setPrefs" | "onPrefs">,
  appearance: (prefs: Prefs) => void,
) {
  const state = held<Pick<Prefs, "folded" | "columns">>({ folded: [], columns: {} });
  let resizing = false;
  let writing = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const heard = (prefs: Prefs) => {
    appearance(prefs);
    // While the page writes or a drag is on, what is heard of its folds and widths is older than its own, or their echo.
    if (!resizing && writing === 0) state.put({ folded: prefs.folded, columns: prefs.columns });
  };
  host.onPrefs(heard);
  void host
    .prefs()
    .then(heard)
    .catch(() => {});
  /** One write at a time, in the order made; a refused one leaves the page's own choice until it reloads. */
  const write = (change: Parameters<HostApi["setPrefs"]>[0]) => {
    writing += 1;
    queue = queue
      .then(() => host.setPrefs(change))
      .catch(() => {})
      .then(() => {
        writing -= 1;
      });
  };
  return {
    get: state.get,
    subscribe: state.subscribe,
    fold(folded: string[]) {
      state.put({ folded });
      write({ folded });
    },
    /** A width under the pointer or a key: not written until `settle`. */
    size(change: (now: Prefs["columns"]) => Prefs["columns"]) {
      resizing = true;
      state.put({ columns: change(state.get().columns) });
    },
    settle() {
      if (!resizing) return;
      resizing = false;
      const chosen = Object.entries(state.get().columns).filter(([, width]) => width !== undefined);
      write({ columns: Object.fromEntries(chosen.map(([name, w]) => [name, Math.round(w)])) });
    },
  };
}

/**
 * Starts the main window's stores and asks the link to say again what a window opened late or reloaded has not heard (`link:sync`). Call
 * it while the entry module is evaluated, before `createRoot`.
 */
export function startShell(host: HostApi, appearance: (prefs: Prefs) => void) {
  const reading = startReading(host, { messages: true, pages: true });
  const shell = {
    host,
    link: startLink(host),
    layout: startLayout(host, appearance),
    source: sidebarSource(reading),
    /** What the channel on screen tells the older history, whose first page the start cover waits for. */
    pages: reading.pages,
  };
  void host.sync().catch(() => {});
  return shell;
}

export type Shell = ReturnType<typeof startShell>;
