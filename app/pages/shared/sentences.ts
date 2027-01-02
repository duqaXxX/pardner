/** The sentences that more than one part of the pages says to the owner. */
import { Code } from "../../../src/protocol/codes.ts";
import type { Device } from "../../host-interface.ts";
import { isOff, type Light } from "../sidebar/model/light.ts";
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

/**
 * Why the relay refused an item for good, from its result code (`Code`), naming `device` as the one it stands on; nothing where
 * the app gave up with no code of the relay's.
 */
export function refusalReason(
  code: number | undefined,
  device: Device = "Mac",
): string | undefined {
  switch (code) {
    case undefined:
      return undefined;
    case Code.removed:
      return `This ${device} is no longer in the channel.`;
    case Code.tooLarge:
      return "It is too large.";
    case Code.gone:
      return "Its files are no longer on the relay.";
    case Code.deleted:
      return "What it answers was deleted.";
    default:
      return "The relay refused it.";
  }
}

const said = (words: string, code: number | undefined, device?: Device): string =>
  [words, refusalReason(code, device)].filter(Boolean).join(" ");

/** What stands where a setting the relay refused for good was made (messages design 10), with the reason. */
export const notSaved = (code: number | undefined, device?: Device): string =>
  said("Not saved.", code, device);

/** What stands on what a deletion the relay refused for good would have taken (messages design 10), with the reason. */
export const deletionRefused = (code: number | undefined, device?: Device): string =>
  said("Not deleted.", code, device);

/** Under a body or a reply that its bot cut at the size's limit. */
export const TEXT_CUT = "This text is cut.";

/** The line over `what` while the app is not connected. */
export const offLine = (what: "sections" | "settings" | "profile"): string =>
  `Not connected. Your ${what} can be changed once connected.`;

/** The line over something the person's devices share: why this one cannot change it yet. */
export function syncLine(
  { current, behind }: Pick<Arrangement, "current" | "behind">,
  said: { reading: string; behind: string; off: string },
  light: Light,
): string | undefined {
  if (current) return undefined;
  if (isOff(light)) return said.off;
  return behind ? said.behind : said.reading;
}

/**
 * What stands where "no channels" or "no sessions" would, while the relay has not said which channels there are: the copy alone does
 * not, as one with no channel may predate the first (`isListed`). `undefined`: the relay answered.
 */
export function unreadChannelsLine({
  settled,
  stopped,
}: {
  /** The relay answered the start set. */
  settled: boolean;
  /** No read will end. */
  stopped: boolean;
}): string | undefined {
  if (settled) return undefined;
  return stopped
    ? "Not connected. Your channels have not been read yet."
    : "Reading your channels\u2026";
}

/** The line over what the arrangement holds, `what` naming what of it the page shows: why it cannot be changed yet. */
export function arrangementLine(
  arrangement: Pick<Arrangement, "current" | "behind">,
  what: "sections" | "settings",
  light: Light,
): string | undefined {
  return syncLine(
    arrangement,
    {
      reading: `Reading your ${what}\u2026`,
      behind: `Your ${what} from your other devices are still being read.`,
      off: offLine(what),
    },
    light,
  );
}
