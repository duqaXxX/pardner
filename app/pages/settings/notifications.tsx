/** The Notifications pane (`NotificationsPane`): whether this Mac notifies, and of which kinds. */
import { useEffect, useState } from "react";
import type { Results } from "../../host-interface.ts";
import { host } from "./host.ts";
import { Pane, YesNoRow } from "./pane.tsx";
import { storePref, usePrefs } from "./source.ts";

/** The line under `Notifications` when the last delivery met a refusal. */
const REFUSAL = "macOS does not allow notifications from Pardner: System Settings, Notifications.";

/** Whether macOS refused the last notification, read when the pane shows and when the window comes back. */
function useRefused(): boolean {
  const [access, setAccess] = useState<Results["notifications:access"]>();
  useEffect(() => {
    const read = () =>
      void host
        .notificationAccess()
        .then(setAccess)
        .catch(() => {});
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);
  return access === "refused";
}

export function NotificationsPane() {
  const prefs = usePrefs();
  const refused = useRefused();
  // The kinds are off while Notifications is No.
  const off = prefs?.notifications === false;
  return (
    <Pane title="Notifications" subtitle="What Pardner tells you while you are in another app.">
      <YesNoRow
        label="Notifications"
        value={prefs?.notifications}
        detail={refused ? REFUSAL : undefined}
        onChoose={(notifications) => storePref({ notifications })}
      />
      <YesNoRow
        label="Waiting for you"
        detail="A request that needs you, with its command and Allow or Deny."
        value={prefs?.notifyWaiting}
        disabled={off}
        onChoose={(notifyWaiting) => storePref({ notifyWaiting })}
      />
      <YesNoRow
        label="Work done"
        detail="When the work a prompt started has ended."
        value={prefs?.notifyDone}
        disabled={off}
        onChoose={(notifyDone) => storePref({ notifyDone })}
      />
      <YesNoRow
        label="Updates"
        detail="When a newer version of a bot is out, once for each new version."
        value={prefs?.notifyUpdates}
        disabled={off}
        onChoose={(notifyUpdates) => storePref({ notifyUpdates })}
      />
    </Pane>
  );
}
