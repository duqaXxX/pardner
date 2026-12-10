/** The Notifications pane (`NotificationsPane`): whether this Mac notifies, and of which kinds. */
import { Pane, YesNoRow } from "./pane.tsx";
import { storePref, usePrefs } from "./source.ts";

export function NotificationsPane() {
  const prefs = usePrefs();
  // The kinds are off while Notifications is No.
  const off = prefs?.notifications === false;
  return (
    <Pane title="Notifications" subtitle="What Pardner tells you while you are in another app.">
      <YesNoRow
        label="Notifications"
        value={prefs?.notifications}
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
    </Pane>
  );
}
