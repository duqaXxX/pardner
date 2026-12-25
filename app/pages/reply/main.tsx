/**
 * The reply window's page: what a failed hook said, read whole as a bot's text is drawn, with
 * `Copy`. The title and the output are the bot's text: they reach the page as the window's title and through the Markdown view. A window
 * with nothing to draw closes.
 */
import { Button } from "../shared/components/button.tsx";
import { closesOnEscape } from "../shared/escape.ts";
import { closeWindow, hostOf } from "../shared/host.ts";
import { copyText, TextHost } from "../shared/markdown/host.ts";
import { Markdown } from "../shared/markdown/view.tsx";
import { pageRoot } from "../shared/page.ts";
import { followPrefs } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import "./reply.css";

const host = hostOf<"reply">();

const close = () => closeWindow(host);

// The app's appearance. The answer and the events come in the order the main process sends them.
followPrefs(host);

// A tooltip and a link's question take their own Escape and stop it before it is heard here.
closesOnEscape(close);

const root = pageRoot();
void host.windowContent().then((content) => {
  if (content?.kind !== "reply") return close();
  const { title, output } = content;
  document.title = title;
  root.render(
    <TextHost value={host}>
      <div className="pd-reply">
        <main className="pd-reply-text scroll">
          <Markdown text={output} />
        </main>
        <footer className="pd-reply-foot">
          <Button onClick={() => copyText(host, output)}>Copy</Button>
        </footer>
      </div>
    </TextHost>,
  );
});
