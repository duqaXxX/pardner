/**
 * What the Devices and Bots panes say of the device list and of the add page. A label and the name a new
 * device gives are another device's text: they stay values, apart from the app's words, or are quoted
 * with their hidden code points written as numbers.
 */
import { shown } from "../../../src/notification/marks.ts";
import type { DeviceRow, DevicesState, EntryPage, Results } from "../../host-interface.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { isLabel, namedBot } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { NOT_READY } from "../shared/sentences.ts";
import type { DevicePane } from "./devices-model.ts";

type Refused = NonNullable<Results["devices:entry-add"]["refused"]>;
type RemovalRefused = NonNullable<Results["devices:confirm-removal"]["refused"]>;

/** The word for a device's kind. */
export const kindName = (kind: DeviceRow["kind"]) => (kind === "bot" ? "Bot" : "App");

/** The active Macs and iPhones, newest first: what the Devices pane lists. The bots are the Bots pane's. */
export const apps = (devices: DevicesState): DeviceRow[] =>
  devices.rows.filter((row) => row.kind === "app" && row.active);

/** What a removal offers: every active device but this Mac, bots too. */
export const choices = (devices: DevicesState): DeviceRow[] =>
  devices.rows.filter((row) => row.active && !row.isThisMac);

/** The name a row shows: a bot's as everywhere else, none when only its short id names it; an app's label. */
export const shownName = (row: DeviceRow, reading: ReadingState): string | undefined =>
  row.kind === "bot" ? namedBot(row.id, reading) : row.label;

/** Whether the name a row shows is a claim of the device that entered, which is drawn in quotes. */
export const isClaim = (row: DeviceRow, reading: ReadingState): boolean =>
  row.kind !== "bot" || isLabel(row.id, reading);

/** A row as its buttons name it to a screen reader: a claim in quotes, a bot's chosen name bare. */
export function titleOf(row: DeviceRow, reading: ReadingState): string {
  const name = shownName(row, reading);
  if (name === undefined) return kindName(row.kind);
  return isClaim(row, reading) ? `“${shown(name)}”` : shown(name);
}

/** Who added a device: the app's words, or a name for the page to draw apart; nothing for a device a reset named. */
export function adder(
  devices: DevicesState,
  row: DeviceRow,
  reading: ReadingState,
): { words: string } | { name: string } | undefined {
  if (row.adder.is !== "device") {
    if (row.adder.is === "removed-device") return { words: "added by a removed device, " };
    return row.position === 0 ? { words: "the first device, " } : undefined;
  }
  const id: Hex = row.adder.id;
  const by = devices.rows.find((other) => other.id === id);
  if (by === undefined) return { words: "added by a device, " };
  const name = shownName(by, reading);
  return name === undefined ? { words: `added by ${by.shortForm}, ` } : { name };
}

export interface Notice {
  readonly headline: string;
  /** The name the notice is about, and whether it is a claim; else `words` names the device. */
  readonly name?: string;
  readonly quoted?: boolean;
  readonly words?: string;
  readonly detail?: string;
}

const HEADLINES = {
  "add-refused": "Adding this device failed",
  "remove-refused": "Removing this device failed",
  "entry-invalid": "A change to this device could not be sent",
};
const DETAILS = {
  "add-refused": "The log refused the entry. If the device shows in the list, it was added.",
  "remove-refused": "The log refused the entry.",
  "entry-invalid": undefined,
};

/** The notice of an act that did not end as asked, in the pane of its subject's kind: a bot's in Bots, any other in Devices. */
export function notice(
  devices: DevicesState,
  pane: DevicePane,
  reading: ReadingState,
): Notice | undefined {
  const told = devices.notice;
  if (told === undefined) return undefined;
  const { is, subject } = told;
  const kind = subject.is === "unknown" ? undefined : subject.kind;
  if ((kind === "bot" ? "Bots" : "Devices") !== pane) return undefined;
  const detail = DETAILS[is];
  const said = { headline: HEADLINES[is], ...(detail !== undefined && { detail }) };
  if (subject.is === "unknown") return { ...said, words: "a device" };
  if (subject.is === "short-form")
    return { ...said, words: `the ${subject.kind} ${subject.shortForm}` };
  const { id, label } = subject;
  if (subject.kind !== "bot") return { ...said, name: label, quoted: true };
  // A bot whose add was refused is in no list, so the reading holds no label of it: the notice's own names it then.
  const named = namedBot(id, reading);
  return { ...said, name: named ?? label, quoted: named === undefined || isLabel(id, reading) };
}

/** The line of a removal in progress, if one runs. */
export const removingNote = ({ removing }: DevicesState): string | undefined =>
  removing.length === 0
    ? undefined
    : `Removing… ${removing.length} left. Pardner keeps going until none of the chosen devices is active, also after a restart.`;

/** The line of an add the log does not show yet: a removal's own pending entry is the removal's progress. */
export function addingNote({
  pendingAddName,
  pendingEntry,
  removing,
}: DevicesState): { lead: string; name?: string } | undefined {
  if (pendingAddName !== undefined) return { lead: "Adding this device", name: pendingAddName };
  return pendingEntry && removing.length === 0 ? { lead: "Adding a device" } : undefined;
}

const REFUSALS: Partial<Record<Refused["is"], string>> = {
  "wrong-code": "This is not the code the new device shows.",
  ended: "This text has ended.",
  "other-person": "The new device was made for another person. Make a new text.",
  "already-added": "This device was already added once. Make a new text.",
  "entry-pending": "A change to your devices is still being confirmed. Try again in a moment.",
  "removal-running": "Finish removing first. A device is being removed, and an add waits for it.",
};

/** What the add page says of a text or an add that was not taken. */
export function refusalLine(refused: Refused): string {
  if (refused.is === "failed")
    return `The device could not be added: ${refused.why}. Try again in a moment.`;
  return REFUSALS[refused.is] ?? NOT_READY;
}

/** The add page at the step of the link's page: its title and the line under it (entry design 6). */
export function entryWords(
  { entry, notice }: DevicesState,
  owner: DevicePane,
  step: EntryPage["step"],
): { title: string; lead?: string } {
  if (step === "open")
    return owner === "Bots"
      ? {
          title: "Add a bot",
          lead: "Run pardner setup on the bot's machine and paste this text there.",
        }
      : {
          title: "Add a device",
          lead: "Open Pardner on the new device. Scan this with an iPhone, or paste the text on a Mac.",
        };
  if (step === "ended") return { title: "This text has ended", lead: "A text works for one hour." };
  const name = `“${shown(entry?.device?.name ?? "")}”`;
  const bot = entry?.device?.kind === "bot";
  const reads = bot ? {} : { lead: "It reads everything you can read." };
  switch (step) {
    case "asked":
      return {
        title: `${name} wants to join`,
        lead: `It is ${bot ? "a bot" : "an app"}. Type the code it shows.`,
      };
    case "adding":
      return { title: `Adding ${name}` };
    case "added":
      return { title: `${name} is added`, ...reads };
    case "connected":
      return { title: `${name} is added and connected`, ...reads };
    case "not-added":
      // The list's words for the log's refusal and for an entry not sent, else a removal of yours dropped the pending add.
      return {
        title: `${name} was not added`,
        lead:
          notice?.is === "add-refused"
            ? DETAILS["add-refused"]
            : notice?.is === "entry-invalid"
              ? `${HEADLINES["entry-invalid"]}.`
              : "Your devices changed meanwhile.",
      };
  }
}

const REMOVAL = {
  "nothing-chosen": "Choose at least one device.",
  "this-mac": "This Mac does not remove itself. Remove it from another device.",
  "not-active": "A chosen device is no longer in your list. Choose again.",
  running: "A removal is still running. It ends before another starts.",
  "not-ready": NOT_READY,
};

/** What the confirmation says of a removal that was not started. */
export const removalLine = (refused: RemovalRefused): string =>
  typeof refused === "string"
    ? REMOVAL[refused]
    : `The removal could not be started: ${refused.failed}. Try again in a moment.`;

/** The confirmation's button for `chosen` devices. */
export const confirmLabel = (chosen: number): string =>
  chosen > 1 ? `Remove ${chosen} devices` : "Remove";
