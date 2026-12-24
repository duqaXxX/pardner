/** What the page tests of the Devices and Bots panes have in common: the device list and the pane over it. */
import type { DeviceRow, DevicesState, Results } from "../../../app/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { open, type PaneName } from "./settings-page.ts";

export const id = (byte: number) => byte.toString(16).padStart(2, "0").repeat(32);

export const row = (byte: number, more: Partial<DeviceRow> = {}): DeviceRow => ({
  id: id(byte),
  kind: "app",
  shortForm: Array(4).fill(String(byte).repeat(4)).join("-"),
  adder: { is: "none" },
  position: byte,
  active: true,
  isThisMac: false,
  onlyHolderEpochs: 0,
  addedWhileRemoving: false,
  isEarlierKeys: false,
  ...more,
});

export const THIS = row(1, { position: 0, isThisMac: true, label: "Desk" });
export const STUDIO = row(3, { label: "Studio", adder: { is: "device", id: id(1) } });
export const BOT = row(2, { kind: "bot", label: "Helper", adder: { is: "device", id: id(1) } });
export const OTHER = row(5, { adder: { is: "removed-device" } });

/** This Mac, a bot, "Studio" and a Mac with no name, newest first, with a removed Mac that no pane lists. */
export const devices = (more: Partial<DevicesState> = {}): DevicesState => ({
  rows: [OTHER, row(4, { label: "Old", active: false }), STUDIO, BOT, THIS],
  pendingEntry: false,
  removing: [],
  seenTogether: false,
  notes: {},
  avatars: {},
  cards: {},
  ...more,
});

export const CANDIDATE: Results["devices:inspect"] = {
  is: "candidate",
  token: "t1",
  kind: "app",
  name: "Lap‮top",
  shortForm: "aaaa-bbbb-cccc-dddd",
};
export const HANDOFF = {
  relayAddress: "relay.example:8443",
  relayKey: `04${"ab".repeat(64)}`,
  person: "cd".repeat(32),
};
/** A PNG of one pixel, for the QR code the main process draws. */
export const PICTURE = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);
export const FIELDS: Fixtures = {
  handoff: HANDOFF,
  deviceQr: PICTURE,
  inspectDevice: CANDIDATE,
  confirmAdd: {},
  confirmRemoval: {},
  writeClipboard: undefined,
  openWindow: undefined,
};

/** The window on `pane` with the device list `list` told. */
export async function shown(
  page: Page,
  pane: PaneName,
  list: DevicesState = devices(),
  fixtures: Fixtures = {},
): Promise<void> {
  await open(page, pane, { ...FIELDS, ...fixtures });
  await page.emit("link:devices", list);
}

/** A real click on the button a screen reader calls `label`, once it is there. */
export async function button(page: Page, label: string): Promise<void> {
  const selector = `button[aria-label=${literal(label)}]`;
  await page.until(`document.querySelector(${literal(selector)})`);
  await page.click(selector);
}

export const off = (page: Page, label: string) =>
  page.eval<boolean>(
    `document.querySelector(${literal(`button[aria-label=${literal(label)}]`)}).disabled`,
  );

/** Waits until the pane's body holds, or no longer holds, `words`. */
export const body = (page: Page, words: string, holds = true) =>
  page.until(
    `document.querySelector('.pd-pane-body').textContent.includes(${literal(words)}) === ${holds}`,
  );

/** One key's press as the system makes it, held when `repeat`. */
export const key = (page: Page, keyCode: string, repeat = false) =>
  page.keys([
    { type: "keyDown", keyCode, modifiers: repeat ? ["isAutoRepeat"] : [] },
    ...(keyCode === "Enter" ? [{ type: "char" as const, keyCode: "\r" }] : []),
    { type: "keyUp", keyCode },
  ]);
