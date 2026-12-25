/**
 * The Settings window: the seven panes listed at the left and the
 * chosen one beside the list. Escape closes the window, unless something in it takes the key first.
 */
import { type ReactNode, useEffect } from "react";
import { Avatar } from "../shared/avatar.tsx";
import { Bell, Gear, Info, Laptop, Network, Person } from "../shared/icons.tsx";
import { AboutPane } from "./about.tsx";
import { BotsPane } from "./bots.tsx";
import { DevicesPane } from "./devices.tsx";
import { GeneralPane } from "./general.tsx";
import { host } from "./host.ts";
import { NotificationsPane } from "./notifications.tsx";
import { ProfilePane } from "./profile.tsx";
import { RelayPane } from "./relay.tsx";
import { choosePane, type PaneName, usePane } from "./source.ts";
import "./settings.css";
import { closeWindow } from "../shared/host.ts";

/** The panes, in the list's order: each its mark and what draws it, from a file of its own. */
const PANES: Record<PaneName, { mark: ReactNode; Content: () => ReactNode }> = {
  General: { mark: <Gear />, Content: GeneralPane },
  Profile: { mark: <Person />, Content: ProfilePane },
  Devices: { mark: <Laptop />, Content: DevicesPane },
  Relay: { mark: <Network />, Content: RelayPane },
  // The mark a bot has in the conversation.
  Bots: { mark: <Avatar name="Bots" bot size={16} />, Content: BotsPane },
  Notifications: { mark: <Bell />, Content: NotificationsPane },
  About: { mark: <Info />, Content: AboutPane },
};

/**
 * Escape closes the window. A composition's Escape is the composition's, and an open question closes
 * itself. A pane with its own use of the key prevents it, on the document or below: the window hears it
 * after them.
 */
function useEscape(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      if (document.querySelector("dialog:modal") === null) closeWindow(host);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export function Settings() {
  const shown = usePane();
  useEscape();
  const Content = shown && PANES[shown].Content;
  return (
    <div className="pd-settings">
      <nav className="pd-settings-side" aria-label="Settings" data-ground="side">
        <h1>Settings</h1>
        {(Object.keys(PANES) as PaneName[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-current={name === shown ? "page" : undefined}
            onClick={() => choosePane(name)}
          >
            <span className="pd-settings-mark" aria-hidden="true">
              {PANES[name].mark}
            </span>
            <span>{name}</span>
          </button>
        ))}
      </nav>
      {Content && <Content />}
    </div>
  );
}
