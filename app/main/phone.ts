/**
 * The phone's main process (iPhone app design, M1, M2): the router, the link's client, the
 * composer's main half and the settings, over a `MainHost`. Its window kind, its page's requests
 * (`host.page`, `host.system`) and the handlers only the phone has are not built here: the caller
 * gives `shell`, and adds its handlers to `main`.
 */
import { join } from "../link/path.ts";
import { utf8Decode, utf8Encode } from "../utf8.ts";
import { composerHandlers } from "./composer-handlers.ts";
import type { MainHost } from "./host.ts";
import { textLink } from "./link-port.ts";
import { createMainHalf, type MainWindows } from "./main-half.ts";
import { createPrefsStore, type PrefsStore, storingPrefs } from "./prefs-store.ts";

/** What the phone's views answer of the composer and its forms, and hear of the phase. */
export type PhoneShell = MainWindows;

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

/** Wires the main half and forks its link; call it once. */
export function startPhoneMain(host: MainHost, shell: PhoneShell) {
  const { main, link, router, drafts, setups, starts, forkLink } = createMainHalf(() => shell);
  const prefs = prefsOf(host);
  const storePrefs = storingPrefs(prefs, router);
  Object.assign(main, composerHandlers(drafts, setups, starts), {
    prefs: () => prefs.get(),
    setPrefs: async (_: unknown, change: Parameters<typeof storePrefs>[0]) =>
      void (await storePrefs(change)),
  });
  const { data, set, deviceName } = host.info;
  const client = forkLink({
    monotonic: () => host.monotonic(),
    timer: (ms, fire) => host.timer(ms, fire),
    fork: textLink((events) => host.forkLink(events)),
    // The wire takes a name of 1 to 256 units, or none.
    init: { data, set, ...(deviceName !== "" && { ownName: deviceName.slice(0, 256) }) },
    prefs,
  });
  host.onReturn(() => client.networkUp());
  return { router, main, link, client, drafts, setups, starts };
}
