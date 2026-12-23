/**
 * The table window's page: the whole table at its natural widths, titled by its first headers,
 * scrolling past the window, with `Copy` as Markdown. The window takes the page's height, up to the screen's, and
 * keeps the one its owner gives it while the page's stays. A window with no table to show closes.
 */
import { useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { HostApi } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import { copyText } from "../shared/markdown/host.ts";
import { LinkQuestion } from "../shared/markdown/link-question.tsx";
import { Table } from "../shared/markdown/table.tsx";
import { showAppearance } from "../shared/theme.ts";
import { markdownOf, tableOf, titleOf } from "./source.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import "../shared/markdown/view.css";
import "./table.css";

declare const window: { host: HostApi };
const { host } = window;

const close = () => void host.closeWindow().catch(() => {});

/** The heights `window:fit` takes, and the room the screen keeps for the window's title bar. */
const LEAST = 100;
const MOST = 4000;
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
  useLayoutEffect(() => {
    const parts = [pad.current, end.current];
    // The observer hears a change of width too: the same height sent again would undo the one the owner gave the window.
    let sent: number | undefined;
    const observer = new ResizeObserver(() => {
      const height = Math.ceil(
        parts.reduce((sum, part) => sum + (part?.getBoundingClientRect().height ?? 0), 0),
      );
      const most = Math.min(MOST, screen.availHeight - TITLE_BAR);
      const wanted = Math.max(LEAST, Math.min(most, height));
      if (wanted === sent) return;
      sent = wanted;
      // A window the system no longer has takes no size.
      void host.fitWindow({ height: wanted }).catch(() => {});
    });
    for (const part of parts) if (part !== null) observer.observe(part);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="pd-table-window">
      <main className="pd-table-scroll scroll">
        <div ref={pad} className="pd-table-pad pd-md">
          <LinkQuestion>
            <Table table={found.table} links={found.links} size={size} whole />
          </LinkQuestion>
        </div>
      </main>
      <footer ref={end} className="pd-table-end">
        <div className="pd-table-foot">
          <Button onClick={() => copyText(markdownOf(found.table, found.links))}>Copy</Button>
        </div>
      </footer>
    </div>
  );
}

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
  if (content?.kind !== "table") return close();
  const found = tableOf(content.text, content.piece);
  if (found === undefined) return close();
  document.title = titleOf(found.table);
  createRoot(root).render(<TableWindow found={found} size={content.size} />);
});
