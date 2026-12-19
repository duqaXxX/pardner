/**
 * The General pane (`GeneralPane`): how the app looks and what it shows on this Mac, whether it
 * starts at login, and whether a message waits for a question while another thread works.
 */
import { useEffect, useState } from "react";
import type { Results } from "../../host-interface.ts";
import { host } from "./host.ts";
import { ChoiceRow, Pane, YesNoRow } from "./pane.tsx";
import { storePref, usePrefs } from "./source.ts";

const APPEARANCES = [
  ["System", "System"],
  ["Light", "Light"],
  ["Dark", "Dark"],
] as const;

const APPROVAL =
  "macOS waits for your approval before it starts Pardner at login: System Settings, General, Login Items & Extensions.";

/** What macOS holds of the login item, and the call that registers or removes it. */
function useLoginItem() {
  const [status, setStatus] = useState<Results["login-item:get"]>();
  useEffect(() => {
    // Allowed or removed in System Settings meanwhile: read again when the window comes back.
    const read = () =>
      void host
        .loginItem()
        .then(setStatus)
        .catch(() => {});
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);
  const set = (on: boolean) =>
    void host
      .setLoginItem({ on })
      .then(setStatus)
      .catch(() => {});
  return [status, set] as const;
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
      <YesNoRow
        label="Ask before sending while another thread is at work in the same folder"
        value={prefs?.askBeside}
        onChoose={(askBeside) => storePref({ askBeside })}
      />
    </Pane>
  );
}
