/**
 * The menu bar panel's page (P10 design 4.1 and 4.8): the window the main process makes hidden at the start and keeps until the quit.
 * Its stores start here and run while it is hidden; the view draws them. Closing the window hides it, so Escape and a press that opens a
 * window ask for that.
 */
import { createRoot } from "react-dom/client";
import type { HostApi } from "../../host-interface.ts";
import { showAppearance } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { startPanel } from "./engine.ts";
import { hidePanel, PanelView } from "./view.tsx";

declare const window: Window & { host: HostApi };
const { host } = window;

// The app's appearance. The answer and the events come in the order the main process sends them.
host.onPrefs(showAppearance);
void host.prefs().then(showAppearance);

// An open card's own Escape and a tooltip's are taken before it is heard here. A held key's repeats are not heard: the first press of one
// may have answered a card.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.repeat || event.defaultPrevented || event.isComposing) return;
  hidePanel(host);
});

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
// The stores listen before anything is drawn: the host's state events come once.
createRoot(root).render(<PanelView panel={startPanel(host)} />);
