/**
 * The phone's main process (iPhone app design, M1, M2, M5): for each person of the app (persons design, P2) the router, the link's
 * client, the composer's main half, the settings and the drafts' file over a `MainHost`, with the handlers of every request of the
 * window kind `phone`; and the routers' window over the one page, which is the person's in use.
 */
import { decode, encode } from "../codec.ts";
import type { Scanned } from "../host-interface.ts";
import { join } from "../link/path.ts";
import { utf8Decode, utf8Encode } from "../utf8.ts";
import type { Drafts } from "./composer-drafts.ts";
import { composerHandlers } from "./composer-handlers.ts";
import type { Setups } from "./composer-setup.ts";
import type { Starts } from "./composer-start.ts";
import { createDraftsFile } from "./drafts-file.ts";
import type { MainHost, PageHost } from "./host.ts";
import { textLink } from "./link-port.ts";
import { createMainHalf } from "./main-half.ts";
import { formHandlers, systemHandlers } from "./page-handlers.ts";
import { createPersons } from "./persons.ts";
import { createPhoneScreens, type PhoneScreens } from "./phone-screens.ts";
import { createPrefsStore, type PrefsStore, personsPrefs, storingPrefs } from "./prefs-store.ts";
import { Refusal, type Router, routeAmong } from "./router.ts";

/** The composer's main half, as the drafts' file and the screens reach it. */
type Flows = { drafts: Drafts; setups: Setups; starts: Starts };

/** The settings file in a person's folder, written as the Mac writes it: atomically, with no drive flush. */
function prefsOf({ disk }: MainHost, folder: string): PrefsStore {
  const path = join(folder, "prefs.json");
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
 * as the codec's text and answered. A request's sender is the view and the origin the shell read off its frame.
 */
function listenToPage(
  page: PageHost,
  current: () => { router: Router; screens: PhoneScreens },
  routers: () => Iterable<Router>,
): void {
  const views = new Map<number, { screens: PhoneScreens; loaded(): void; destroyed(): void }>();
  page.listen({
    opened(view) {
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
    loaded: (view) => views.get(view)?.loaded(),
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
}

/** One person's main half over their `folder`, with no link yet: `fork` starts it. */
function phoneHalf(
  host: MainHost,
  settingsOf: ReturnType<typeof personsPrefs>,
  name: string,
  folder: string,
) {
  const { set, deviceName, version, build, scans } = host.info;
  // The drafts' file and the screens are made with the main half, which they then reach.
  let flows: Flows;
  const file = createDraftsFile({
    disk: host.disk,
    path: join(folder, "drafts.json"),
    drafts: () => flows.drafts,
  });
  const half = createMainHalf<PhoneScreens>(
    () => createPhoneScreens({ flows: () => flows, unpaired: () => file.forget() }),
    () => file.save(),
    "iPhone",
  );
  flows = half;
  const { main, link, router, windows, drafts, setups, starts, forkLink, phased } = half;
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
    composerHandlers(drafts, setups, starts),
    formHandlers({ windows, setups, isSetup: (from) => windows.isSetup(from.id) }),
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
        computerName: deviceName,
        userName: "",
        ...(scans && { scans: true as const }),
      }),
      shareText: (_: unknown, { text }: { text: string }) =>
        new Promise<undefined>((resolve) => host.system.share(text, () => resolve(undefined))),
      scanCode: () => new Promise<Scanned>((resolve) => host.system.scanCode(resolve)),
      prefs: () => prefs.get(),
      setPrefs: async (_: unknown, change: Parameters<typeof storePrefs>[0]) =>
        void (await storePrefs(change)),
    },
  );
  // Read before the link says anything, so that a phase that ends the pairing finds the drafts to drop (M7, M10).
  file.open();
  return {
    main,
    link,
    drafts,
    setups,
    starts,
    router,
    screens: windows,
    file,
    phased,
    fork: () =>
      forkLink({
        monotonic: () => host.monotonic(),
        timer: (ms, fire) => host.timer(ms, fire),
        fork: textLink((events) => host.forkLink(events)),
        // The wire takes a name of 1 to 256 units, or none.
        init: {
          data: folder,
          set,
          ...(deviceName !== "" && { ownName: deviceName.slice(0, 256) }),
        },
        startingKeeps: true,
      }),
  };
}

/** Wires a main half for each person, listens to the page and forks the links; call it once. */
export function startPhoneMain(host: MainHost) {
  const { data } = host.info;
  const settingsOf = personsPrefs(prefsOf(host, data));
  const persons = createPersons({
    disk: host.disk,
    data,
    half: (name, folder) => phoneHalf(host, settingsOf, name, folder),
  });
  listenToPage(host.page, persons.current, () => [...persons.all()].map((one) => one.router));
  persons.start();
  host.onReturn(() => persons.networkUp());
  host.onReadable(() => {
    for (const { file } of persons.all()) file.readable();
  });
  // What the scripts' tests drive: the tables and the drafts of the person in use at the start, and the set.
  return { ...persons.current(), persons };
}
