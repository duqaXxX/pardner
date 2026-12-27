/**
 * The notification toggles of this Mac (push design 6, issue #679): the ones every device of the person shares, held in the
 * arrangement, over the Mac's own settings. The Mac alone writes the shared ones: its owner's changes, and what it holds off.
 */
import type { NotifyToggles } from "../../../src/protocol/notify-toggles.ts";
import type { ArgOf, Prefs } from "../../host-interface.ts";
import type { Arrangement } from "./reading/sidebar-types.ts";

export type NotifyPrefs = Pick<
  Prefs,
  "notifications" | "notifyWaiting" | "notifyDone" | "notifyChecks"
>;

type Act = ArgOf<"sections:arrange">["act"];

// The shared toggle behind each of this Mac's settings that every device shares.
const SHARED = {
  notifications: "on",
  notifyWaiting: "waiting",
  notifyDone: "done",
  notifyChecks: "checks",
} as const;

/** A setting of this Mac's that every device shares. */
export type SharedSetting = keyof typeof SHARED;

const SETTINGS = Object.keys(SHARED) as SharedSetting[];

/**
 * What this Mac raises by and its settings show: the shared toggle last read, over its own setting where the arrangement holds none,
 * and its own alone while an arrangement waits for its key.
 */
export function followedNotify(
  own: NotifyPrefs,
  { notify, behind }: Pick<Arrangement, "notify" | "behind">,
): NotifyPrefs {
  const shared = behind ? undefined : notify;
  return {
    notifications: shared?.on ?? own.notifications,
    notifyWaiting: shared?.waiting ?? own.notifyWaiting,
    notifyDone: shared?.done ?? own.notifyDone,
    notifyChecks: shared?.checks ?? own.notifyChecks,
  };
}

/** The act of the owner's change of `setting`, for every device. */
export const notifyAct = (setting: SharedSetting, on: boolean): Act => ({
  is: "notify",
  [SHARED[setting]]: on,
});

/**
 * The act that writes as off what this Mac holds off and the arrangement does not hold, so that an "off" set before the toggles were
 * shared survives whichever device is updated first; none when there is nothing to write or nothing can be written yet. A toggle the
 * Mac holds on is never written: nobody chose it. The arrangement read here may be older than the link's: `onlyAbsent` makes the link
 * leave what it holds, a value chosen meanwhile included, and tell no line about this write.
 */
export function heldOffAct(
  own: NotifyPrefs,
  { notify, current }: Pick<Arrangement, "notify" | "current">,
): Act | undefined {
  if (!current) return undefined;
  const off: NotifyToggles = {};
  for (const setting of SETTINGS)
    if (!own[setting] && notify?.[SHARED[setting]] === undefined) off[SHARED[setting]] = false;
  return Object.keys(off).length > 0 ? { is: "notify", ...off, onlyAbsent: true } : undefined;
}
