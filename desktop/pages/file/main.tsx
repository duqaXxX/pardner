/**
 * A file's own window (`FileWindow.swift`): the viewer over the bytes and the header the card held, taken once, with zoom, Save and Quick Look,
 * titled by the file's name. It asks the bot nothing. Escape closes it; with nothing to show, as after a reload, it closes.
 */
import { createRoot } from "react-dom/client";
import type { HostApi } from "../../host-interface.ts";
import { FileViewer } from "../panels/viewer/viewer.tsx";
import { windowHeader } from "../panels/viewer/window-content.ts";
import { shown } from "../shared/markdown/marks.ts";
import { showAppearance } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/base.css";

declare const window: { host: HostApi };
const { host } = window;

const close = () => void host.closeWindow().catch(() => {});

// The app's appearance. The answer and the events come in the order the main process sends them.
host.onPrefs(showAppearance);
void host.prefs().then(showAppearance);

// A dialog, an open list and a link's question take their own Escape.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
  if (document.querySelector("dialog[open], [popover]:popover-open") === null) close();
});

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
void Promise.all([host.windowContent(), host.windowHeld()]).then(([content, held]) => {
  if (content?.kind !== "file" || !held) return close();
  const { bytes, name } = held;
  // A path's file has no type of its own here: the bot sends every one as this (`inbound.ts`).
  const type = content.source.is === "sent" ? content.source.type : "application/octet-stream";
  document.title = shown(name);
  createRoot(root).render(
    <div className="pd-file-window">
      <FileViewer
        view={{ header: windowHeader(content.source, held), file: { bytes, name, type } }}
        host={host}
      />
    </div>,
  );
});
