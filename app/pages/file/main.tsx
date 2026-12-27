/**
 * A file's own window: the viewer over the bytes and the header the card held, taken once for each open, with zoom, Save and
 * Quick Look, titled by the file's name. It asks the bot nothing. Escape closes it; with nothing to show, as after a reload, it closes.
 */
import { shown } from "../../../src/notification/marks.ts";
import { FileViewer } from "../panels/viewer/viewer.tsx";
import { windowHeader } from "../panels/viewer/window-content.ts";
import { closesOnEscape } from "../shared/escape.ts";
import { closeWindow, hostOf } from "../shared/host.ts";
import { TextHost } from "../shared/markdown/host.ts";
import { pageRoot } from "../shared/page.ts";
import { followPrefs } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";

const host = hostOf<"file">();

const close = () => closeWindow(host);

// The app's appearance. The answer and the events come in the order the main process sends them.
followPrefs(host);

closesOnEscape(close);

const page = pageRoot();
const asked = host.windowContent();

/** Draws the file as the main process holds it for this window; false with nothing held to draw. */
async function draw(): Promise<boolean> {
  const [content, held] = await Promise.all([asked, host.windowHeld()]);
  if (content?.kind !== "file" || !held) return false;
  const { bytes, name } = held;
  // A path's file has no type of its own here: the bot sends every one as this (`inbound.ts`).
  const type = content.source.is === "sent" ? content.source.type : "application/octet-stream";
  document.title = shown(name);
  page.render(
    <TextHost value={host}>
      <div className="pd-file-window">
        <FileViewer
          view={{ header: windowHeader(content.source, held), file: { bytes, name, type } }}
          host={host}
        />
      </div>
    </TextHost>,
  );
  return true;
}

// Opened again, the window takes the new copy. Heard before the first pull, so that none is missed.
host.onContentChanged(() => void draw());
void draw().then((drawn) => drawn || close());
