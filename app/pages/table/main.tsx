/**
 * The table window's page: the whole table at its natural widths, titled by its first headers,
 * scrolling past the window, with `Copy` as Markdown. The window takes the page's height, up to the screen's, and
 * keeps the one its owner gives it while the page's stays. A window with no table to show closes.
 */
import { useRef } from "react";
import { Button } from "../shared/components/button.tsx";
import { closesOnEscape } from "../shared/escape.ts";
import { useWindowFit } from "../shared/fit.ts";
import { closeWindow, hostOf } from "../shared/host.ts";
import { copyText } from "../shared/markdown/host.ts";
import { LinkQuestion } from "../shared/markdown/link-question.tsx";
import { Table } from "../shared/markdown/table.tsx";
import { pageRoot } from "../shared/page.ts";
import { followPrefs } from "../shared/theme.ts";
import { markdownOf, tableOf, titleOf } from "./source.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import "../shared/markdown/view.css";
import "./table.css";

const host = hostOf<"table">();

const close = () => closeWindow(host);

/** The room the screen keeps for the window's title bar. */
const TITLE_BAR = 40;

function TableWindow({
  found,
  size,
}: {
  found: NonNullable<ReturnType<typeof tableOf>>;
  size: number;
}) {
  const pad = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useWindowFit(host, [pad, end], { most: () => screen.availHeight - TITLE_BAR });
  return (
    <div className="pd-table-window">
      <main className="pd-table-scroll scroll">
        <div ref={pad} className="pd-table-pad pd-md">
          <LinkQuestion host={host}>
            <Table table={found.table} links={found.links} size={size} whole />
          </LinkQuestion>
        </div>
      </main>
      <footer ref={end} className="pd-table-end">
        <div className="pd-table-foot">
          <Button onClick={() => copyText(host, markdownOf(found.table, found.links))}>Copy</Button>
        </div>
      </footer>
    </div>
  );
}

// The app's appearance. The answer and the events come in the order the main process sends them.
followPrefs(host);

// A tooltip and a link's question take their own Escape and stop it before it is heard here.
closesOnEscape(close);

const root = pageRoot();
void host.windowContent().then((content) => {
  if (content?.kind !== "table") return close();
  const found = tableOf(content.text, content.piece, content.file);
  if (found === undefined) return close();
  document.title = titleOf(found.table);
  root.render(<TableWindow found={found} size={content.size} />);
});
