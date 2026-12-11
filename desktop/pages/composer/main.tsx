/**
 * The composer window's page (P7 plan 5.5, `ComposerWindow.swift`): it asks what the window was opened with and draws that place's card, which
 * reads and sets the draft of the main process as the small composer's does. A window with no place to draw closes. Return is a new line here and
 * Command-Return sends.
 */
import { createRoot } from "react-dom/client";
import type { HostApi } from "../../host-interface.ts";
import { startReading } from "../shared/reading/store.ts";
import { showAppearance } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/base.css";
import { composerPlace } from "./model/window.ts";
import { inFrame } from "./view/animation-frame.ts";
import { createComposers } from "./view/composers.ts";
import { followEditMenu } from "./view/edit-menu.ts";
import { linkStore } from "./view/hooks.ts";
import { webField } from "./view/web-field.ts";
import { ComposerWindowPage } from "./view/window-page.tsx";

declare const window: { host: HostApi };
const { host } = window;

// The app's appearance. The answer and the events come in the order the main process sends them.
host.onPrefs(showAppearance);
void host.prefs().then(showAppearance);
followEditMenu(host);

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
// The stores listen before anything is drawn: the host's state events come once, and `link:sync` asks for the ones this page missed.
const reading = startReading(host, { messages: true, pages: false });
const link = linkStore(host);
void host.sync().catch(() => {});
const composers = createComposers({
  host,
  frame: inFrame,
  field: webField,
  // Return is a new line here, and Command-Return sends.
  sends: false,
  world: () => {
    const { devices, channels } = link.get();
    return { reading: reading.snapshot().reading, devices, channels };
  },
  changes: (listener) => {
    const offReading = reading.subscribe(listener);
    const offLink = link.subscribe(listener);
    return () => {
      offReading();
      offLink();
    };
  },
});
void host.windowContent().then((content) => {
  const place = composerPlace(content ?? undefined);
  if (place === undefined) return void host.closeWindow().catch(() => {});
  createRoot(root).render(
    <ComposerWindowPage composers={composers} stores={{ reading, link }} place={place} />,
  );
});
