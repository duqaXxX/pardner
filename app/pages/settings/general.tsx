/**
 * The General pane (`GeneralPane`): how the app looks and what it shows on this Mac, whether it
 * starts at login, and whether a message waits for a question while another thread works. The last one is the person's, on every
 * device: it lives in the sidebar's arrangement (#682), read from the link and changed by an act on it.
 */
import { useSyncExternalStore } from "react";
import { useReadOnFocus } from "../shared/read-on-focus.ts";
import { useReadingValue } from "../shared/reading/use-reading.ts";
import { arrangementLine } from "../shared/sentences.ts";
import { actQueue } from "../sidebar/model/acts.ts";
import { host } from "./host.ts";
import { ChoiceRow, Pane, YesNoRow } from "./pane.tsx";
import { reading, storePref, usePrefs } from "./source.ts";

const APPEARANCES = [
  ["System", "System"],
  ["Light", "Light"],
  ["Dark", "Dark"],
] as const;

const APPROVAL =
  "macOS waits for your approval before it starts Pardner at login: System Settings, General, Login Items & Extensions.";

/** What macOS holds of the login item, and the call that registers or removes it. */
function useLoginItem() {
  // Allowed or removed in System Settings meanwhile: read again when the window comes back.
  const [status, setStatus] = useReadOnFocus(() => host.loginItem());
  const set = (on: boolean) =>
    void host
      .setLoginItem({ on })
      .then(setStatus)
      .catch(() => {});
  return [status, set] as const;
}

// The acts and the line of a refusal, held outside the component as the Profile pane's model is: the line lives through a change of pane.
const acts = actQueue({
  arrange: (argument) => host.arrange(argument),
  current: () => reading.snapshot().reading.arrangement.current,
});

/** Whether to ask before writing beside a thread at work: off until the arrangement is current, its lines under the row. */
function AskBeside() {
  const arrangement = useReadingValue(reading, (state) => state.arrangement);
  const { askBeside, current } = arrangement;
  const problem = useSyncExternalStore(acts.subscribe, acts.problem);
  const line = arrangementLine(arrangement, "settings");
  return (
    <>
      <YesNoRow
        label="Ask before sending while another thread is at work in the same folder"
        detail="Applies to all your devices."
        value={askBeside}
        disabled={!current}
        onChoose={(ask) => acts.make({ is: "ask-beside", ask })}
      />
      {line !== undefined && <p className="pd-settings-note">{line}</p>}
      {problem !== undefined && <p className="pd-settings-problem">{problem}</p>}
    </>
  );
}

export function GeneralPane() {
  const prefs = usePrefs();
  const [login, setLogin] = useLoginItem();
  return (
    <Pane
      title="General"
      subtitle="How Pardner looks, what its panels show and when it asks before sending."
    >
      <ChoiceRow
        label="Appearance"
        options={APPEARANCES}
        value={prefs?.appearance}
        onChoose={(appearance) => storePref({ appearance })}
      />
      <YesNoRow
        label="GitHub panel"
        value={prefs?.githubPanel}
        onChoose={(githubPanel) => storePref({ githubPanel })}
      />
      <YesNoRow
        label="Menu bar item"
        value={prefs?.menuBarItem}
        onChoose={(menuBarItem) => storePref({ menuBarItem })}
      />
      <YesNoRow
        label="Start at login"
        // Registered and not yet allowed is on: the owner asked for it.
        value={login && login !== "not-registered"}
        detail={login === "requires-approval" ? APPROVAL : undefined}
        onChoose={setLogin}
      />
      <AskBeside />
    </Pane>
  );
}
