/**
 * The Notifications pane (`NotificationsPane`): whether the person is notified, and of which kinds. All but `Updates`, which is
 * this Mac's, are the person's, on every device (push design 6): they live in the arrangement, read from the link and changed by
 * an act on it, over this Mac's own settings, which each change stores too.
 */
import { useSyncExternalStore } from "react";
import { followedNotify, notifyAct, type SharedSetting } from "../shared/notify.ts";
import { useReadOnFocus } from "../shared/read-on-focus.ts";
import { useReadingValue } from "../shared/reading/use-reading.ts";
import { arrangementLine } from "../shared/sentences.ts";
import { host } from "./host.ts";
import { Notes, Pane, YesNoRow } from "./pane.tsx";
import { arrangementActs, reading, storePref, useLink, usePrefs } from "./source.ts";

/** The line under `Notifications` when the last delivery met a refusal. */
const REFUSAL = "macOS does not allow notifications from Pardner: System Settings, Notifications.";

/** Whether macOS refused the last notification, read when the pane shows and when the window comes back. */
function useRefused(): boolean {
  const [access] = useReadOnFocus(() => host.notificationAccess());
  return access === "refused";
}

const acts = arrangementActs();

/** The owner's change of a switch every device shares. */
function share(setting: SharedSetting, on: boolean): void {
  storePref({ [setting]: on });
  acts.make(notifyAct(setting, on));
}

export function NotificationsPane() {
  const prefs = usePrefs();
  const refused = useRefused();
  const arrangement = useReadingValue(reading, (state) => state.arrangement);
  const problem = useSyncExternalStore(acts.subscribe, acts.problem);
  const { light } = useLink();
  const shown = prefs && followedNotify(prefs, arrangement);
  // The shared rows change only once the arrangement is read; the kinds are off while Notifications is No.
  const unread = !arrangement.current;
  const off = shown?.notifications === false;
  return (
    <Pane
      title="Notifications"
      subtitle="What Pardner tells you while you are in another app. All but Updates apply to all your devices."
    >
      <YesNoRow
        label="Notifications"
        value={shown?.notifications}
        detail={refused ? REFUSAL : undefined}
        disabled={unread}
        onChoose={(on) => share("notifications", on)}
      />
      <YesNoRow
        label="Waiting for you"
        detail="A request that needs you, with its command."
        value={shown?.notifyWaiting}
        disabled={off || unread}
        onChoose={(on) => share("notifyWaiting", on)}
      />
      <YesNoRow
        label="Work done"
        detail="When the work a prompt started has ended."
        value={shown?.notifyDone}
        disabled={off || unread}
        onChoose={(on) => share("notifyDone", on)}
      />
      <YesNoRow
        label="Checks done"
        detail="When the checks of a thread’s pull request have ended."
        value={shown?.notifyChecks}
        disabled={off || unread}
        onChoose={(on) => share("notifyChecks", on)}
      />
      <YesNoRow
        label="Updates"
        detail="When a newer version of a bot is out, once for each new version."
        value={prefs?.notifyUpdates}
        disabled={off}
        onChoose={(notifyUpdates) => storePref({ notifyUpdates })}
      />
      <Notes line={arrangementLine(arrangement, "settings", light)} problem={problem} />
    </Pane>
  );
}
