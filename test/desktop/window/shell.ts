/**
 * What the shell's page tests have in common: the app's own `index.html` on the fake host, and the host's events as the link and the main
 * process tell them, typed with the contract's and the protocol's types. A page is loaded hidden, and every event is a real one of the
 * contract: nothing of the shell is replaced.
 */
import type { DeviceRow, Events, Json, Prefs, Reading } from "../../../app/host-interface.ts";
import { fromHex, type Hex } from "../../../app/pages/shared/reading/ids.ts";
import type { NameShown, SectionShown } from "../../../src/protocol/index.ts";
import type { NotifyToggles } from "../../../src/protocol/notify-toggles.ts";
import type { Fixtures, PageWindow } from "../fake-host.ts";
import type { Page } from "./page-driver.ts";

export const PREFS: Prefs = {
  appearance: "Light",
  menuBarItem: true,
  notifications: true,
  notifyWaiting: true,
  notifyDone: true,
  notifyChecks: true,
  notifyUpdates: true,
  columns: {},
};

export const FIXTURES: Fixtures = {
  prefs: PREFS,
  setPrefs: undefined,
  windowContent: null,
  sync: undefined,
  agentSweep: null,
  page: { is: "asked", page: 1 },
  floor: null,
  drop: undefined,
  popMenu: null,
  openWindow: undefined,
  arrange: { is: "queued", name: "0".repeat(32) },
  pairAgain: true,
};

/** A fresh page of the app with these answers, up to the point where its script has run. */
export async function open(
  page: Page,
  fixtures: Fixtures = {},
  as: PageWindow = {},
): Promise<void> {
  await page.load("index.html", { ...FIXTURES, ...fixtures }, as);
  await page.until("document.querySelector('#root > *') !== null");
}

const row = (n: number, kind: DeviceRow["kind"]): DeviceRow => ({
  id: n.toString(16).padStart(2, "0").repeat(32),
  kind,
  shortForm: `d${n}`,
  adder: { is: "none" },
  position: n,
  active: true,
  isThisMac: kind === "app",
  onlyHolderEpochs: 0,
  addedWhileRemoving: false,
  isEarlierKeys: false,
});

/** The device list of a person with this Mac and, unless `bot` is false, one bot. */
export const devices = ({ bot = true } = {}): Events["link:devices"] => ({
  rows: [row(2, "app"), ...(bot ? [row(3, "bot")] : [])],
  pendingEntry: false,
  removing: [],
  seenTogether: true,
  notes: {},
  avatars: {},
  cards: {},
});

/** The page is told it is paired, with its device list. */
export async function paired(page: Page, list = devices()): Promise<void> {
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:devices", list);
  await page.until("document.querySelector('.pd-side') !== null");
}

export async function tell(page: Page, ...events: (Reading | undefined)[]): Promise<void> {
  for (const event of events) if (event) await page.emit("link:reading", event);
}

/** The `names` event of the channels `entries` name, and the person's own when given. */
export const names = (entries: [channel: Hex, name: string][], person?: string): Reading => {
  const told: NameShown[] = entries.map(([channel, name]) => ({
    kind: 14,
    target: fromHex(channel),
    name,
  }));
  if (person !== undefined)
    told.push({ kind: 15, target: new Uint8Array(32).fill(7), name: person });
  return { is: "names", value: { do: "names", names: told } as unknown as Json };
};

/** The `arrangement` event of these sections, read in full unless `flags` say otherwise. */
export const arrangement = (
  sections: SectionShown[],
  flags: {
    current?: boolean;
    behind?: boolean;
    panels?: Hex;
    askBeside?: boolean;
    notify?: NotifyToggles;
    notApplied?: boolean;
  } = {},
): Reading => ({
  is: "arrangement",
  value: {
    do: "arrangement",
    sections: sections as unknown as Json[],
    panels: flags.panels ?? null,
    askBeside: flags.askBeside ?? true,
    ...(flags.notify && { notify: flags.notify }),
    current: flags.current ?? true,
    behind: flags.behind ?? false,
    notApplied: flags.notApplied ?? false,
  },
});

/** What the link tells once no thread is on its way; a page that heard nothing of it shows a spinner where it counts. */
export const arrived: Reading = {
  is: "coming",
  value: { do: "coming", all: false, channels: [] },
};

/** The answer to a channel's page: nothing older is left. */
export const answered = (channel: Hex): Reading => ({
  is: "page",
  value: { do: "page", channel: fromHex(channel), done: true },
});

/** The page of a channel's column, which reads without the `Done` threads under the filter a window opens with. */
export const columnAnswered = (channel: Hex): Reading => ({
  is: "page",
  value: { do: "page", channel: fromHex(channel), done: true, open: true },
});

/** Opens every section of the sidebar by its header, subsections included, once some section is drawn: a window opens with all of them closed. */
export async function openSections(page: Page): Promise<void> {
  await page.until(`document.querySelector(".pd-side-fold") !== null`);
  await page.eval(`new Promise((resolve, reject) => {
    let left = 2000;
    const step = () => {
      const closed = document.querySelector('.pd-side-fold[aria-label^="Unfold "]');
      if (!closed) return resolve(true);
      if (--left === 0) return reject(new Error("a section does not open: " + closed.ariaLabel));
      closed.click();
      setTimeout(step);
    };
    step();
  })`);
}

/** The text of each channel row, in the order drawn. */
export const rows = (page: Page): Promise<string[]> =>
  page.eval(
    `[...document.querySelectorAll(".pd-side-list [data-channel] .pd-row-name")].map((e) => e.textContent)`,
  );

/** The id of the chosen channel's row, none when no row is chosen. */
export const chosen = (page: Page): Promise<string | null> =>
  page.eval(
    `document.querySelector(".pd-side-list [aria-current]")?.closest("[data-channel]")?.dataset.channel ?? null`,
  );

/**
 * Chooses a channel by a click and waits until the page shows it chosen: the page has had the click when the driver
 * returns, and may draw the choice later, so what a test tells next could pass it.
 */
export async function choose(page: Page, channel: Hex): Promise<void> {
  await page.click(`[data-channel="${channel}"] .pd-row-main`);
  await page.until(
    `document.querySelector(".pd-side-list [aria-current]")?.closest("[data-channel]")?.dataset.channel === "${channel}"`,
  );
}

/**
 * The fixture of a window opened on `channel`, as a notification opens it. A launch with no target opens on the sessions board, so a test
 * that starts on a channel's screen opens its window on that channel.
 */
export const openedOn = (channel: Hex): Fixtures => ({ windowContent: { kind: "main", channel } });

/** The arguments of the calls of `method` the page made, in order. */
export const calls = async (page: Page, method: string): Promise<unknown[]> =>
  (await page.calls()).filter((call) => call.method === method).map((call) => call.argument);

export { rightClick } from "./sidebar.ts";

/** Waits until the page's text holds `words`. */
export const says = (page: Page, words: string): Promise<unknown> =>
  page.until(`document.body.textContent.includes(${JSON.stringify(words)})`, 10_000);

/** Two frames: what a pointer or an event changes in the layout is drawn a frame later, so "nothing changed" is read after them. */
export const frames = (page: Page): Promise<unknown> =>
  page.eval("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
