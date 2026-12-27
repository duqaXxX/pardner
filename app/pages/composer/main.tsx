/**
 * The composer window's page (P7 plan 5.5): it asks what the window was opened with and draws that place's card, which
 * reads and sets the draft of the main process as the small composer's does. A window with no place to draw closes. Return is a new line here and
 * Command-Return sends.
 */
import { closeWindow, hostOf } from "../shared/host.ts";
import { pageRoot } from "../shared/page.ts";
import { startReading } from "../shared/reading/store.ts";
import { followPrefs } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { composerPlace } from "./model/window.ts";
import { inFrame } from "./view/animation-frame.ts";
import { composerSources, createComposers } from "./view/composers.ts";
import { followEditMenu } from "./view/edit-menu.ts";
import { linkStore } from "./view/hooks.ts";
import { webField } from "./view/web-field.ts";
import { ComposerWindowPage } from "./view/window-page.tsx";

const host = hostOf<"composer">();

// The app's appearance. The answer and the events come in the order the main process sends them.
followPrefs(host);
followEditMenu(host);

const root = pageRoot();
// The stores listen before anything is drawn: the host's state events come once, and `link:sync` asks for the ones this page missed.
const reading = startReading(host, { messages: true });
const link = linkStore(host);
void host.sync().catch(() => {});
const composers = createComposers({
  host,
  frame: inFrame,
  field: webField,
  // Return is a new line here, and Command-Return sends.
  sends: false,
  newThread: true,
  ...composerSources(reading, link),
});
void host.windowContent().then((content) => {
  const place = composerPlace(content ?? undefined);
  if (place === undefined) return closeWindow(host);
  root.render(
    <ComposerWindowPage composers={composers} stores={{ reading, link }} place={place} />,
  );
});
