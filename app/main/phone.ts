/**
 * The phone's main process (iPhone app design, M1, M2, M5): the router, the link's client, the
 * composer's main half, the settings and the drafts' file over a `MainHost`, with the handlers of
 * every request of the window kind `phone` and the router's window over the one page.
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
import { createPhoneScreens, type PhoneScreens } from "./phone-screens.ts";
import { createPrefsStore, type PrefsStore, storingPrefs } from "./prefs-store.ts";
import { Refusal, type Router } from "./router.ts";

/** The composer's main half, as the drafts' file and the screens reach it. */
type Flows = { drafts: Drafts; setups: Setups; starts: Starts };

/** The settings file in the data folder, written as the Mac writes it: atomically, with no drive flush. */
function prefsOf({ disk, info }: MainHost): PrefsStore {
  const path = join(info.data, "prefs.json");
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
 * The page as the router's window (M4): each view of it is registered, told its events as the codec's
 * text and answered. A request's sender is the view and the origin the shell read off its frame.
 */
function listenToPage(page: PageHost, router: Router, screens: PhoneScreens): void {
  const views = new Map<number, { loaded(): void; destroyed(): void }>();
  page.listen({
    opened(view) {
      const on = { loaded: () => {}, destroyed: () => {} };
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
      views.get(view)?.destroyed();
      views.delete(view);
      screens.gone(view);
    },
    request({ view, origin }, channel, args, reply) {
      let argument: unknown;
      try {
        argument = decode(args);
      } catch {
        argument = undefined;
      }
      if (!Array.isArray(argument))
        return reply({ is: "refused", message: "refused: wrong shape" });
      router.route({ id: view, origin }, channel, argument).then(
        (value) => reply({ is: "ok", text: encode(value) }),
        // As Electron tells a page of the Mac: the error's message, which names no argument.
        (error: unknown) => reply({ is: "refused", message: (error as Error).message }),
      );
    },
  });
}

/** Wires the main half, listens to the page and forks its link; call it once. */
export function startPhoneMain(host: MainHost) {
  const { data, set, deviceName, version, build, scans } = host.info;
  // The drafts' file and the screens are made with the main half, which they then reach.
  let flows: Flows;
  const file = createDraftsFile({
    disk: host.disk,
    path: join(data, "drafts.json"),
    drafts: () => flows.drafts,
  });
  const half = createMainHalf<PhoneScreens>(
    (router) => createPhoneScreens({ router, flows: () => flows, unpaired: () => file.forget() }),
    () => file.save(),
    "iPhone",
  );
  flows = half;
  const { main, link, router, windows, drafts, setups, starts, forkLink } = half;
  const prefs = prefsOf(host);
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
    formHandlers({ windows, setups, router, setupOf: (from) => windows.setupOf(from.id) }),
    systemHandlers({
      writeText,
      checkedLink: (url) => host.system.checkedLink(url),
      openInBrowser,
    }),
    {
      // No person's name is read off a phone: a joining device is offered its own.
      appInfo: () => ({
        name: set === "dev" ? "Pardner Dev" : "Pardner",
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
  listenToPage(host.page, router, windows);
  // Read before the link says anything, so that a phase that ends the pairing finds the drafts to drop (M7, M10).
  file.open();
  const client = forkLink({
    monotonic: () => host.monotonic(),
    timer: (ms, fire) => host.timer(ms, fire),
    fork: textLink((events) => host.forkLink(events)),
    // The wire takes a name of 1 to 256 units, or none.
    init: { data, set, ...(deviceName !== "" && { ownName: deviceName.slice(0, 256) }) },
    prefs,
    startingKeeps: true,
  });
  host.onReturn(() => client.networkUp());
  host.onReadable(() => file.readable());
  return { router, main, link, client, drafts, setups, starts };
}
