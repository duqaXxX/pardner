/**
 * The menu bar panel's page (P10 design 4.1 and 4.8): the window the main process makes hidden at the start and keeps until the quit.
 * Its stores start here and run while it is hidden; the view draws them. Closing the window hides it, so Escape and a press that opens a
 * window ask for that.
 */
import { hostOf } from "../shared/host.ts";
import { pageRoot } from "../shared/page.ts";
import { followPrefs } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { startPanel } from "./engine.ts";
import { hidePanel, PanelView } from "./view.tsx";

const host = hostOf<"menu-panel">();

// The app's appearance. The answer and the events come in the order the main process sends them.
followPrefs(host);

// An open card's own Escape and a tooltip's are taken before it is heard here. A held key's repeats are not heard: the first press of one
// may have answered a card.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.repeat || event.defaultPrevented || event.isComposing) return;
  hidePanel(host);
});

const root = pageRoot();
// The stores listen before anything is drawn: the host's state events come once.
root.render(<PanelView panel={startPanel(host)} />);
