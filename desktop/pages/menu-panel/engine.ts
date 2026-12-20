/**
 * The menu panel page's stores (P10 design 4.1): the reading with no paging, what the link says, the answers, the notifier and Stop. The
 * page lives as long as the app, shown or hidden, and tells the main process what the menu bar item shows and which notifications to
 * show from here, with no React effect: a hidden window draws no frame to wait for.
 */
import type { ArgOf, Events, HostApi, Prefs } from "../../host-interface.ts";
import { canCommand, stop as stopWord } from "../composer/model/control.ts";
import type { Stopper } from "../composer/view/composers.ts";
import { createAnswers } from "../requests/cards/store.ts";
import { isComing, type ReadingStore, startReading } from "../shared/reading/store.ts";
import { type NotifyPrefs, startNotifier } from "./model/notifier.ts";
import { panelBoard, panelIcon } from "./model/panel.ts";

/** What the link says that the panel reads, each absent until it was told. */
export interface PanelLinkState {
  readonly gate?: Events["link:gate"];
  readonly light?: Events["link:light"];
  readonly present?: Events["link:present"];
  readonly devices?: Events["link:devices"];
  readonly channels?: Events["link:channels"];
}

/** A new object at each change, as `useSyncExternalStore` needs. */
function panelLink(host: HostApi) {
  let state: PanelLinkState = {};
  const listeners = new Set<() => void>();
  const put = (change: PanelLinkState) => {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  };
  host.onGate((gate) => put({ gate }));
  host.onLight((light) => put({ light }));
  host.onPresent((present) => put({ present }));
  host.onDevices((devices) => put({ devices }));
  host.onChannels((channels) => put({ channels }));
  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type PanelLink = ReturnType<typeof panelLink>;

/** The rows' Stop: `/stop` to the session's bot. A failed one is drawn nowhere: the row stays `Running` (P10 design 0). */
function panelStop(host: HostApi, reading: ReadingStore, link: PanelLink): Stopper {
  const world = (channel: string, thread: string) => ({
    place: { channel, thread },
    reading: reading.snapshot().reading,
    devices: link.get().devices,
  });
  return {
    subscribe(listener) {
      const offReading = reading.subscribe(listener);
      const offLink = link.subscribe(listener);
      return () => {
        offReading();
        offLink();
      };
    },
    can: (channel, thread) => canCommand(world(channel, thread)),
    async press(channel, thread, key) {
      const message = stopWord(world(channel, thread), key);
      if (message) await host.send({ message }).catch(() => {});
    },
  };
}

/** Forgets the answers of a pairing that ended. A `starting` says nothing: it is also the link's process coming back. */
function dropAtUnpairing(link: PanelLink, drop: () => void): void {
  let paired = false;
  link.subscribe(() => {
    const { gate } = link.get();
    if (gate === undefined || gate === "starting") return;
    if (paired && gate === "not-ready") drop();
    paired = gate === "paired";
  });
}

/** Tells the menu bar item its face, its count and whether a channel can be made, at each change, from the first the gate is known. */
function tellIcon(host: HostApi, reading: ReadingStore, link: PanelLink): void {
  let told: string | undefined;
  // What the icon last said of the sessions, the face before any connection at first.
  let last: Pick<ArgOf<"panel:state">, "face" | "waiting"> = { face: "offline", waiting: 0 };
  const tell = () => {
    const { gate, light, devices } = link.get();
    if (gate === undefined) return;
    const { reading: read, history } = reading.snapshot();
    const icon = panelIcon(panelBoard(read), gate, light);
    // While a thread is on its way a count may lack it: the icon keeps its last state. A link that is not connected is said at once.
    if (icon.face === "offline" || !isComing(history)) last = icon;
    const state: ArgOf<"panel:state"> = {
      ...last,
      canCreate: gate === "paired" && (devices?.rows.length ?? 0) > 0,
    };
    const key = JSON.stringify(state);
    if (key === told) return;
    told = key;
    void host.panelState(state).catch(() => {});
  };
  reading.subscribe(tell);
  link.subscribe(tell);
}

/** The notification switches as the main process says them, all off until it has: nothing is shown that the owner may have turned off. */
function notifyPrefs(host: HostApi): () => NotifyPrefs {
  let set: NotifyPrefs = { notifications: false, notifyWaiting: false, notifyDone: false };
  const heard = (next: Prefs) => {
    set = next;
  };
  host.onPrefs(heard);
  void host
    .prefs()
    .then(heard)
    .catch(() => {});
  return () => set;
}

/**
 * Starts the page's stores and asks the link to say again what a window opened late or reloaded has not heard (`link:sync`). Call it
 * while the entry module is evaluated, before `createRoot`.
 */
export function startPanel(host: HostApi) {
  const reading = startReading(host, { messages: true, pages: false });
  const link = panelLink(host);
  const answers = createAnswers({ host, reading, link });
  const notifier = startNotifier({ host, reading, answers, link, prefs: notifyPrefs(host) });
  host.onNotificationPress(({ id, button }) => notifier.press(id, button));
  dropAtUnpairing(link, answers.drop);
  tellIcon(host, reading, link);
  void host.sync().catch(() => {});
  return { host, reading, link, answers, stop: panelStop(host, reading, link) };
}

export type Panel = ReturnType<typeof startPanel>;
