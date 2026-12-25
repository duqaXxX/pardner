// The test entry of the Markdown view: one `Markdown` in a column of the width a thread gives it. The test
// calls `show(text, foldKey)` to draw a text; it is built for the tests only, the app's `main` does not import it.
import "./problems.ts";
import type { SyntheticEvent } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import { TextHost, withTables } from "../../../../app/pages/shared/markdown/host.ts";
import { Markdown } from "../../../../app/pages/shared/markdown/view.tsx";

declare global {
  var show: (text: string, foldKey?: string) => void;
  var __heard: string[];
}

// What a holder of the message hears of what happens inside a dialog: the question is drawn apart from the message,
// so its clicks and keys reach no handler of what holds the message (the P4 and P5 rows will have some).
globalThis.__heard = [];
const hear = (event: SyntheticEvent) => {
  if ((event.target as Element).closest("dialog")) globalThis.__heard.push(`${event.type}:react`);
};

const root = createRoot(document.getElementById("root") as HTMLElement);
// As the app's entries give it: the reply window's page may open no table's window.
const texts = location.host === "reply" ? window.host : withTables(window.host);
globalThis.show = (text, foldKey) =>
  flushSync(() =>
    root.render(
      // biome-ignore lint/a11y/noStaticElementInteractions: a listener the test page puts around the message, as a thread row will
      <div onClick={hear} onKeyDown={hear} onKeyUp={hear}>
        <TextHost value={texts}>
          <Markdown text={text} foldKey={foldKey} />
        </TextHost>
      </div>,
    ),
  );
document.documentElement.dataset.ready = "true";
