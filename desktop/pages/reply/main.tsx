/**
 * The reply window's page (`ReplyWindow.swift`): an agent's reply, or a message line's body, read whole as a bot's text is drawn, with
 * `Copy`. The title and the output are the bot's text: they reach the page as the window's title and through the Markdown view. A window
 * with nothing to draw closes.
 */
import { createRoot } from "react-dom/client";
import type { HostApi } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import { copyText } from "../shared/markdown/host.ts";
import { Markdown } from "../shared/markdown/view.tsx";
import { showAppearance } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/base.css";
import "./reply.css";

declare const window: { host: HostApi };
const { host } = window;

const close = () => void host.closeWindow().catch(() => {});

// The app's appearance. The answer and the events come in the order the main process sends them.
host.onPrefs(showAppearance);
void host.prefs().then(showAppearance);

// A tooltip and a link's question take their own Escape and stop it before it is heard here.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) close();
});

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
void host.windowContent().then((content) => {
  if (content?.kind !== "reply") return close();
  const { title, output } = content;
  document.title = title;
  createRoot(root).render(
    <div className="pd-reply">
      <main className="pd-reply-text scroll">
        <Markdown text={output} />
      </main>
      <footer className="pd-reply-foot">
        <Button onClick={() => copyText(output)}>Copy</Button>
      </footer>
    </div>,
  );
});
