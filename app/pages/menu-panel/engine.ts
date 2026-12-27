/**
 * The menu panel page's stores (P10 design 4.1): the reading with no paging, what the link says, the answers, the notifier and Stop. The
 * page lives as long as the app, shown or hidden, and tells the main process what the menu bar item shows, which notifications to
 * show and the person's name and picture from here, with no React effect: a hidden window draws no frame to wait for. It also
 * writes, for every device, what this Mac holds off (push design 6).
 */
import type { ArgOf, Events, HostOf } from "../../host-interface.ts";
import { canCommand, stop as stopWord } from "../composer/model/control.ts";
import type { Stopper } from "../composer/view/composers.ts";
import { tellPerson } from "../persons/tell.ts";
import { createAnswers } from "../requests/cards/store.ts";
import { followedNotify, heldOffAct, type NotifyPrefs } from "../shared/notify.ts";
import { hearPrefs } from "../shared/prefs.ts";
import { botsPresence } from "../shared/presence.ts";
import type { Arrangement } from "../shared/reading/sidebar-types.ts";
import { isComing, type ReadingStore, startReading } from "../shared/reading/store.ts";
import { held, joined } from "../shared/store.ts";
import { startNotifier } from "./model/notifier.ts";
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
function panelLink(host: HostOf<"menu-panel">) {
  const { get, put, subscribe } = held<PanelLinkState>({});
  host.onGate((gate) => put({ gate }));
  host.onLight((light) => put({ light }));
  host.onPresent((present) => put({ present }));
  host.onDevices((devices) => put({ devices }));
  host.onChannels((channels) => put({ channels }));
  return { get, subscribe };
}

export type PanelLink = ReturnType<typeof panelLink>;

/** The rows' Stop: `/stop` to the session's bot. A failed one is drawn nowhere: the row stays `Running` (P10 design 0). */
function panelStop(host: HostOf<"menu-panel">, reading: ReadingStore, link: PanelLink): Stopper {
  const world = (channel: string, thread: string) => ({
    place: { channel, thread },
    reading: reading.snapshot().reading,
    devices: link.get().devices,
  });
  return {
    subscribe: joined(reading, link),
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
function tellIcon(
  host: HostOf<"menu-panel">,
  reading: ReadingStore,
  link: PanelLink,
  switches: Switches,
): void {
  let told: string | undefined;
  // What the icon last said of the sessions, the face before any connection at first.
  let last: Pick<ArgOf<"panel:state">, "face" | "waiting"> = { face: "offline", waiting: 0 };
  const tell = () => {
    const { gate, light, devices } = link.get();
    if (gate === undefined) return;
    const { reading: read, history } = reading.snapshot();
    const icon = panelIcon(panelBoard(read, botsPresence(link.get())), gate, light);
    // While a thread is on its way a count may lack it: the icon keeps its last state. A link that is not connected is said at once.
    if (icon.face === "offline" || !isComing(history)) last = icon;
    const state: ArgOf<"panel:state"> = {
      ...last,
      canCreate: gate === "paired" && (devices?.rows.length ?? 0) > 0,
      ...(switches.own() && { notifications: switches.followed().notifications }),
    };
    const key = JSON.stringify(state);
    if (key === told) return;
    told = key;
    void host.panelState(state).catch(() => {});
  };
  reading.subscribe(tell);
  link.subscribe(tell);
  switches.subscribe(tell);
}

/**
 * The notification switches: this Mac's own, as the main process says them, and the ones it goes by, the shared ones over its own.
 * All off until the own ones are heard: nothing is shown that the owner may have turned off.
 */
function notifySwitches(host: HostOf<"menu-panel">, reading: ReadingStore) {
  const { get, put, subscribe } = held<{ own?: NotifyPrefs }>({});
  hearPrefs(host, ({ notifications, notifyWaiting, notifyDone, notifyChecks }) => {
    const had = get().own;
    // Other settings change often: the same switches keep their object, and nobody is told.
    if (
      had &&
      had.notifications === notifications &&
      had.notifyWaiting === notifyWaiting &&
      had.notifyDone === notifyDone &&
      had.notifyChecks === notifyChecks
    )
      return;
    put({ own: { notifications, notifyWaiting, notifyDone, notifyChecks } });
  });
  const none = {
    notifications: false,
    notifyWaiting: false,
    notifyDone: false,
    notifyChecks: false,
  };
  return {
    own: () => get().own,
    followed: (): NotifyPrefs => {
      const { own } = get();
      return own ? followedNotify(own, reading.snapshot().reading.arrangement) : none;
    },
    subscribe,
  };
}

type Switches = ReturnType<typeof notifySwitches>;

/**
 * Writes for every device what this Mac holds off and the arrangement does not hold, until it reads it back (push design 6): asked
 * at each change of the switches or of the arrangement, so that a change lost to another device's edit is made again.
 */
function writeHeldOff(host: HostOf<"menu-panel">, reading: ReadingStore, switches: Switches): void {
  let asked: { own: NotifyPrefs; arrangement: Arrangement } | undefined;
  const write = () => {
    const own = switches.own();
    const { arrangement } = reading.snapshot().reading;
    if (!own || (asked?.own === own && asked.arrangement === arrangement)) return;
    asked = { own, arrangement };
    const act = heldOffAct(own, arrangement);
    if (act) void host.arrange({ act }).catch(() => {});
  };
  reading.subscribe(write);
  switches.subscribe(write);
}

/**
 * Starts the page's stores and asks the link to say again what a window opened late or reloaded has not heard (`link:sync`). Call it
 * while the entry module is evaluated, before `createRoot`.
 */
export function startPanel(host: HostOf<"menu-panel">) {
  const reading = startReading(host, { messages: true });
  const link = panelLink(host);
  const answers = createAnswers({ host, reading, link });
  const switches = notifySwitches(host, reading);
  startNotifier({ host, reading, link, prefs: switches.followed });
  dropAtUnpairing(link, answers.drop);
  tellIcon(host, reading, link, switches);
  writeHeldOff(host, reading, switches);
  tellPerson(host, reading, link, () => link.get().gate === "paired");
  void host.sync().catch(() => {});
  return { host, reading, link, answers, stop: panelStop(host, reading, link) };
}

export type Panel = ReturnType<typeof startPanel>;
