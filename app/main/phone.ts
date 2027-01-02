/**
 * The phone's main process (iPhone app design, M1, M2, M5): for each person of the app (persons design, P2) the router, the link's
 * client, the composer's main half, the settings and the drafts' file over a `MainHost`, with the handlers of every request of the
 * window kind `phone`; the persons' menu; and the routers' window over the one page, which is the person's in use.
 */
import { decode, encode } from "../codec.ts";
import type { Scanned } from "../host-interface.ts";
import { DRAFTS_FILE, join, PREFS_FILE } from "../link/path.ts";
import { utf8Decode, utf8Encode } from "../utf8.ts";
import type { Drafts } from "./composer-drafts.ts";
import { composerHandlers } from "./composer-handlers.ts";
import type { Setups } from "./composer-setup.ts";
import type { Starts } from "./composer-start.ts";
import { createDraftsFile } from "./drafts-file.ts";
import type { MainHost, PageHost } from "./host.ts";
import { textLink } from "./link-port.ts";
import { createMainHalf } from "./main-half.ts";
import { formHandlers, personsHandlers, systemHandlers } from "./page-handlers.ts";
import { createPersons } from "./persons.ts";
import { createPersonsMenu, removeAsked } from "./persons-menu.ts";
import {
  MAIN,
  type Notified,
  phoneNotifications,
  type Registration,
} from "./phone-notifications.ts";
import { createPhoneScreens, type PhoneScreens } from "./phone-screens.ts";
import { createPrefsStore, type FileStore, personsPrefs, storingPrefs } from "./prefs-store.ts";
import { Refusal, type Router, routeAmong } from "./router.ts";

/** The composer's main half, as the drafts' file and the screens reach it. */
type Flows = { drafts: Drafts; setups: Setups; starts: Starts };

/** The settings file in a person's folder, written as the Mac writes it: atomically, with no drive flush. */
function prefsOf({ disk }: MainHost, folder: string): FileStore {
  const path = join(folder, PREFS_FILE);
  return createPrefsStore({
    async read() {
      const read = disk.read(path);
      const text = read.is === "ok" ? utf8Decode(read.bytes) : undefined;
      if (text === undefined) throw new Error("there are no settings to read");
      return text;
    },
    async write(text) {
      const wrote = disk.writeAtomic(path, utf8Encode(text), { durable: false });
      if (wrote.is === "failed") throw new Error(`the settings cannot be written (${wrote.code})`);
    },
  });
}

/**
 * The page as the routers' window (M4): each view of it is registered with the person in use when it is opened, told their events
 * as the codec's text and answered. A request's sender is the view and the origin the shell read off its frame. It answers what a
 * switch calls once another person is in use: a new view, resolved once one has loaded.
 */
function listenToPage(
  page: PageHost,
  current: () => { router: Router; screens: PhoneScreens },
  routers: () => Iterable<Router>,
): () => Promise<void> {
  const views = new Map<number, { screens: PhoneScreens; loaded(): void; destroyed(): void }>();
  let newest = 0;
  /** The switch waiting for its view: each one opened after `after` is the new person's. */
  let switching: { after: number; shown(): void } | undefined;
  page.listen({
    opened(view) {
      newest = view;
      const { router, screens } = current();
      const on = { screens, loaded: () => {}, destroyed: () => {} };
      views.set(view, on);
      screens.opened(view);
      router.add(
        {
          id: view,
          send: (event, payload) => page.send(view, event, encode(payload)),
          once: (_, listener) => {
            on.destroyed = listener;
          },
          on: (_, listener) => {
            on.loaded = listener;
          },
        },
        "phone",
      );
    },
    loaded(view) {
      views.get(view)?.loaded();
      if (switching === undefined || view <= switching.after) return;
      switching.shown();
      switching = undefined;
    },
    gone(view) {
      const on = views.get(view);
      on?.destroyed();
      views.delete(view);
      on?.screens.gone(view);
    },
    request({ view, origin }, channel, args, reply, beside) {
      let argument: unknown;
      try {
        argument = decode(args, beside);
      } catch {
        argument = undefined;
      }
      if (!Array.isArray(argument))
        return reply({ is: "refused", message: "refused: wrong shape" });
      routeAmong(routers(), { id: view, origin }, channel, argument).then(
        (value) => reply({ is: "ok", text: encode(value) }),
        // As Electron tells a page of the Mac: the error's message, which names no argument.
        (error: unknown) => reply({ is: "refused", message: (error as Error).message }),
      );
    },
  });
  return () =>
    new Promise((shown) => {
      switching = { after: newest, shown };
      page.renew();
    });
}

/** One person's main half over their `folder`, with no link yet: `fork` starts it. */
function phoneHalf(
  host: MainHost,
  settingsOf: ReturnType<typeof personsPrefs>,
  name: string,
  folder: string,
  /** The persons' menu, and what their page asks of the set. */
  menu: ReturnType<typeof createPersonsMenu>,
  asks: Omit<Parameters<typeof personsHandlers>[0], "tell">,
  notifications: ReturnType<typeof phoneNotifications<Notified>>,
) {
  const { set, deviceName, version, build, scans, pushFolder } = host.info;
  // The drafts' file and the screens are made with the main half, which they then reach.
  let flows: Flows;
  const file = createDraftsFile({
    disk: host.disk,
    path: join(folder, DRAFTS_FILE),
    drafts: () => flows.drafts,
  });
  const half = createMainHalf<PhoneScreens>(
    () => createPhoneScreens({ flows: () => flows, unpaired: () => file.forget() }),
    () => file.save(),
    "iPhone",
  );
  flows = half;
  const { main, link, router, windows, drafts, setups, starts, forkLink, phased } = half;
  const { end } = half;
  const prefs = settingsOf(router, name, () => prefsOf(host, folder));
  const storePrefs = storingPrefs(prefs, router);
  const writeText = (text: string) =>
    new Promise<void>((resolve, reject) =>
      host.system.writeText(text, (ok) =>
        ok ? resolve() : reject(new Refusal("clipboard:write", "not written")),
      ),
    );
  const openInBrowser = (url: string) =>
    new Promise<void>((resolve, reject) =>
      host.system.openExternal(url, (ok) =>
        ok ? resolve() : reject(new Refusal("link:open", "not opened")),
      ),
    );
  Object.assign(
    main,
    notifications.handlers(() => notified),
    composerHandlers(drafts, setups, starts),
    formHandlers({ windows, setups, isSetup: (from) => windows.isSetup(from.id) }),
    personsHandlers({ ...asks, tell: (who) => menu.tell(name, who) }),
    systemHandlers({
      writeText,
      checkedLink: (url) => host.system.checkedLink(url),
      openInBrowser,
    }),
    {
      // No person's name is read off a phone: a joining device is offered its own.
      appInfo: () => ({
        version,
        ...(build !== undefined && { build }),
        userName: "",
        ...(scans && { scans: true as const }),
      }),
      scanCode: () => new Promise<Scanned>((resolve) => host.system.scanCode(resolve)),
      prefs: () => prefs.get(),
      setPrefs: async (_: unknown, change: Parameters<typeof storePrefs>[0]) =>
        void (await storePrefs(change)),
    },
  );
  // Read before the link says anything, so that a phase that ends the pairing finds the drafts to drop (M7, M10).
  file.open();
  /** The person is being removed: their link is given no registration. */
  let leaving = false;
  const register = (value: Registration): void => {
    // A link that does not take it is given it again when it is forked again.
    if (half.forked() && !leaving)
      void Promise.resolve(link.pushRegister(MAIN, value)).catch(() => {});
  };
  let onForked = () => {};
  const linked = new Promise<void>((resolve) => {
    onForked = resolve;
  });
  const notified: Notified = {
    name,
    folder,
    router,
    register,
    read: (envelopes) => linked.then(() => link.pushRead(MAIN, { envelopes })),
  };
  /** Takes the registration back, or gives it back: the link drops what it is told once it has stopped. */
  const leave = async (is: boolean): Promise<void> => {
    leaving = is;
    if (half.forked()) await Promise.resolve(link.pushLeave(MAIN, { leaving: is })).catch(() => {});
  };
  // One object with `notified`: the notifications know a person's half by it.
  return Object.assign(notified, {
    async leave() {
      await leave(true);
      return () => {
        void leave(false);
        // After it, in this order: the link takes a registration again (design 6).
        notifications.forked(name);
      };
    },
    /** The person's link writes what their copy lacks. It never rejects: a link that ends answers too, and the next launch reads again. */
    async saveCopy(): Promise<void> {
      if (half.forked()) await Promise.resolve(link.saveCopy(MAIN, null)).catch(() => {});
    },
    /**
     * For a removal (persons design, P8, step 2). The set switches away first, so their screens have ended with their view.
     */
    end: () =>
      end({
        writers: () => [prefs.end(), file.end()],
        // No exit is told after a kill here: the link's context ends on the contexts' thread before anything submitted
        // later, so what follows waits one turn of the timer.
        exited: () => new Promise<void>((resolve) => host.timer(0, () => resolve())),
      }),
    main,
    link,
    drafts,
    setups,
    starts,
    router,
    screens: windows,
    file,
    phased,
    fork: () => {
      const client = forkLink({
        monotonic: () => host.monotonic(),
        timer: (ms, fire) => host.timer(ms, fire),
        fork: textLink((events) => host.forkLink(events)),
        // The wire takes a name of 1 to 256 units, or none.
        init: {
          data: folder,
          set,
          ...(deviceName !== "" && { ownName: deviceName.slice(0, 256) }),
          ...(version !== "" && { version }),
          ...(pushFolder !== undefined && { pushFolder }),
        },
        startingKeeps: true,
        forkedAgain: () => notifications.forked(name),
        told: (phase) => {
          menu.phase(name, phase);
          notifications.phase(notified, phase);
        },
      });
      onForked();
      notifications.forked(name);
      return client;
    },
  });
}

/** Wires a main half for each person, listens to the page and forks the links; call it once. */
export function startPhoneMain(host: MainHost) {
  const { data } = host.info;
  const common = prefsOf(host, data);
  const settingsOf = personsPrefs(common);
  // Made by the page's listener, which needs the set.
  let renewView: () => Promise<void>;
  // Its rows ask the set when they are drawn, after it is made.
  const menu = createPersonsMenu({ disk: host.disk, persons: () => persons });
  const asks: Parameters<typeof phoneHalf>[5] = {
    switchTo: (person) => persons.switchTo(person),
    add: () => persons.add(),
    // The page of the person in use is gone once another is on screen: a failure after that is told to the one in its place.
    remove: (person) =>
      removeAsked(persons, person, menu.label(person), (label) =>
        persons.current().router.deliver("persons:not-removed", label),
      ),
  };
  const notifications: ReturnType<typeof phoneNotifications<Notified>> = phoneNotifications(
    host,
    () => persons,
  );
  const persons = createPersons({
    disk: host.disk,
    data,
    pushFolder: host.info.pushFolder,
    forgetFirst: () => common.forgetOwn(),
    unnotify: (name) => notifications.unnotify(name),
    changed: () => menu.changed(),
    half: (name, folder) => phoneHalf(host, settingsOf, name, folder, menu, asks, notifications),
    // The new view is the person's in use when it is opened, so they are taken first. What the one left had on screen ends
    // with the old view, as at a reload.
    async swap(_, __, take) {
      if (take()) await renewView();
    },
  });
  renewView = listenToPage(host.page, persons.current, () =>
    [...persons.all()].map((one) => one.router),
  );
  persons.start();
  menu.changed();
  host.onNotifications(notifications.told);
  host.onTap((envelope) => void notifications.tapped(envelope).catch(() => {}));
  host.onPresent(notifications.presented);
  void notifications.sweep();
  host.onReturn(() => persons.networkUp());
  host.onLeave((done) => {
    void Promise.all([...persons.all()].map((one) => one.saveCopy())).then(done);
  });
  host.onReadable(() => {
    for (const { file } of persons.all()) file.readable();
  });
  // What the scripts' tests drive: the tables and the drafts of the person in use at the start, and the set.
  return { ...persons.current(), persons };
}
