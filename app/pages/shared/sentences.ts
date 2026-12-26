/** The sentences that more than one part of the pages says to the owner. */
import type { Arrangement } from "./reading/sidebar-types.ts";

/** The request itself failed: the host's own error is not for a person's eyes. */
export const FAILED = "Pardner could not do this. Try again.";
export const NOT_CONNECTED = "Pardner is not connected. Try again in a moment.";
export const NOT_READY = "Pardner is still reading your devices. Try again in a moment.";
export const READING_DEVICES = "Reading your devices…";
export const NAME_RULE = "Use up to 64 characters, with no hidden characters.";
export const NAME_RULE_NO_AT = "Use up to 64 characters, with no hidden characters and no @.";
export const ADDRESS_RULE = "Enter host:port, with a port from 1 to 65535. No scheme, no path.";
export const ADDRESS_FORM = "As host:port.";
export const NOT_SAVED_FILE = "The file could not be saved.";
export const REMOVED_BOT = "This bot was removed from your devices.";
export const NO_RELAY =
  "No bot reports a relay that runs from its copy, so the version of the relay is not known here.";

/** The line over something the person's devices share: why this one cannot change it yet, or that its last change took no part. */
export function syncLine(
  { current, behind, notApplied }: Pick<Arrangement, "current" | "behind" | "notApplied">,
  said: { reading: string; behind: string; notApplied: string },
): string | undefined {
  if (!current) return behind ? said.behind : said.reading;
  return notApplied ? said.notApplied : undefined;
}

/** The line over what the arrangement holds, `what` naming what of it the page shows: why it cannot be changed yet, or that the device's last change took no part. One flag covers the sections and the settings (#682). */
export function arrangementLine(
  arrangement: Pick<Arrangement, "current" | "behind" | "notApplied">,
  what: "sections" | "settings",
): string | undefined {
  return syncLine(arrangement, {
    reading: `Reading your ${what}\u2026`,
    behind: `Your ${what} from your other devices are still being read.`,
    notApplied: "A change was not applied: another device changed your sections or settings first.",
  });
}
