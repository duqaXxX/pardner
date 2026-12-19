/** What the form window's page tests have in common: the window's opening, the link's events and the field. */
import type {
  Content,
  DevicesState,
  Events,
  Json,
  Prefs,
} from "../../../desktop/host-interface.ts";
import type { DeletionView, NameShown } from "../../../src/protocol/index.ts";
import type { Fixtures } from "../fake-host.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { waitFor } from "../window/wait.ts";

export type Form = Extract<Content, { kind: "form" }>["form"];

export const CHANNEL = "0a".repeat(32);
export const OTHER = "0b".repeat(32);

export const PREFS: Prefs = {
  appearance: "Light",
  githubPanel: false,
  menuBarItem: true,
  notifications: true,
  notifyWaiting: true,
  notifyDone: true,
  notifyUpdates: true,
  askBeside: true,
  columns: {},
};

/** The device list once the log is read: this Mac alone. */
export const DEVICES: DevicesState = {
  rows: [
    {
      id: "01".repeat(32),
      kind: "app",
      shortForm: "0101",
      adder: { is: "none" },
      position: 0,
      active: true,
      isThisMac: true,
      onlyHolderEpochs: 0,
      addedWhileRemoving: false,
      isEarlierKeys: false,
    },
  ],
  pendingEntry: false,
  removing: [],
  seenTogether: true,
  notes: {},
  avatars: {},
};

const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const reading = (page: Page, event: Events["link:reading"]) => page.emit("link:reading", event);

/** A `names` effect: each channel and the name it now shows. */
export const names = (page: Page, channels: Record<string, string>) =>
  reading(page, {
    is: "names",
    value: {
      do: "names",
      names: Object.entries(channels).map(
        ([target, name]) => ({ kind: 14, target: bytes(target), name }) satisfies NameShown,
      ),
    } as unknown as Json,
  });

export const deleted = (page: Page, channel: string) =>
  reading(page, {
    is: "delivered",
    views: [
      { do: "deletion", channel: bytes(channel), scope: "channel", covered: [] },
    ] satisfies DeletionView[] as unknown as Json[],
  });

export const panels = (page: Page, channel: string) =>
  reading(page, {
    is: "arrangement",
    value: {
      do: "arrangement",
      sections: [],
      panels: channel,
      current: true,
      behind: false,
      notApplied: false,
    },
  });

/**
 * Loads the form window opened with `form`, once its heading is drawn and its field has the focus; the
 * device list is told unless `read` is false.
 */
export async function open(
  page: Page,
  form: Form,
  fixtures: Fixtures = {},
  read = true,
): Promise<void> {
  const content: Content = { kind: "form", form };
  await page.load(
    "form.html",
    {
      windowContent: content,
      closeWindow: undefined,
      fitWindow: undefined,
      sync: undefined,
      prefs: PREFS,
      ...fixtures,
    },
    { kind: "form", content },
  );
  await page.until("document.activeElement?.tagName === 'INPUT'");
  if (read) await page.emit("link:devices", DEVICES);
}

export const value = (page: Page) => page.eval<string>("document.querySelector('input').value");
export const holds = (page: Page, text: string) =>
  page.until(`document.querySelector('input').value === ${literal(text)}`);
export const off = (page: Page) =>
  page.eval<boolean>("document.querySelector('button[type=submit]').disabled");
export const on = (page: Page) =>
  page.until("!document.querySelector('button[type=submit]').disabled");
export const text = (page: Page, selector: string) =>
  page.eval<string | null>(`document.querySelector(${literal(selector)})?.textContent ?? null`);
export const says = (page: Page, selector: string, words: string | null) =>
  page.until(
    `(document.querySelector(${literal(selector)})?.textContent ?? null) === ${literal(words)}`,
  );

/** The whole field replaced at once, as a paste over a selection is told: one `input` event. */
export const paste = (page: Page, typed: string) =>
  page.eval(
    `(() => { const input = document.querySelector("input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${literal(typed)});
      input.dispatchEvent(new InputEvent("input", { bubbles: true })); })()`,
  );

/** The arguments of each call of `method`, in order. */
export const asked = async (page: Page, method: string) =>
  (await page.calls()).filter((call) => call.method === method).map((call) => call.argument);

/** Waits until `method` was called `times` times. */
export async function called(page: Page, method: string, times = 1): Promise<void> {
  await waitFor(
    `${method} to be called ${times} times`,
    async () => (await asked(page, method)).length >= times,
  );
}
