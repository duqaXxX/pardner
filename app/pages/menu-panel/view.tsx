/**
 * The menu bar panel (P10 design 4.8): the header, the sessions board's rows that wait and run, the usage and a
 * footer; outside the paired screen a status line and the footer alone. The window takes the page's height.
 */
import { type RefObject, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { HostApi } from "../../host-interface.ts";
import { rowLooks } from "../requests/board/board.ts";
import { useHold } from "../requests/board/hold.ts";
import { SessionRow } from "../requests/board/row.tsx";
import type { Row } from "../requests/board/rows.ts";
import { Counting } from "../shared/components/counting.tsx";
import { activeBotsOf } from "../shared/presence.ts";
import { isComing } from "../shared/reading/store.ts";
import { UsageBoxes } from "../shared/usage/boxes.tsx";
import type { Panel } from "./engine.ts";
import { panelBoard, panelStatus } from "./model/panel.ts";
// The frame of the card a row opens (`.pd-request`).
import "../thread/list.css";
import "../requests/board/board.css";
import "./menu-panel.css";

/** The heights `window:fit` takes. */
const LEAST = 100;
const MOST = 4000;

/** Asks for the panel to be hidden: the main process turns its window's close into a hide. */
export const hidePanel = (host: HostApi): void => void host.closeWindow().catch(() => {});

/**
 * A press that opens a window: it is asked for, and the panel is hidden. The page lives on, so the pressed button lets the keyboard go:
 * at the next opening a Return would press it again.
 */
const away = (host: HostApi, asked: Promise<unknown>): void => {
  void asked.catch(() => {});
  (document.activeElement as HTMLElement | null)?.blur();
  hidePanel(host);
};

function useFit(host: HostApi, page: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = page.current as HTMLElement;
    let sent: number | undefined;
    const observer = new ResizeObserver(() => {
      const whole = Math.ceil(element.getBoundingClientRect().height);
      const height = Math.min(MOST, Math.max(LEAST, whole));
      if (height === sent) return;
      sent = height;
      void host.fitWindow({ height }).catch(() => {});
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [host, page]);
}

/** The header, the two groups of rows and the usage boxes of the paired screen. */
function Sessions({ panel }: { panel: Panel }) {
  const { host, answers, stop } = panel;
  const { reading, history } = useSyncExternalStore(
    panel.reading.subscribe,
    panel.reading.snapshot,
  );
  const counting = isComing(history);
  const { devices, light, present } = useSyncExternalStore(panel.link.subscribe, panel.link.get);
  const activeBots = useMemo(() => activeBotsOf(devices), [devices]);
  // The waiting and running groups do not depend on the clock; a row's time counts on its own.
  const board = useMemo(
    () => panelBoard(reading, light && { light, present, activeBots }),
    [reading, light, present, activeBots],
  );
  const look = useMemo(() => rowLooks(reading), [reading]);
  const held = useHold(board.waiting);
  const open = ({ channel, thread }: Row, more?: { inChannel: true }) =>
    away(host, host.showMain({ channel, thread, ...more }));
  const group = (title: string, rows: readonly Row[]) =>
    rows.length > 0 && (
      <section className="pd-board-group">
        <h2 className="pd-board-heading">
          {title}
          {counting ? <Counting /> : <span className="pd-board-count">{rows.length}</span>}
        </h2>
        <div className="pd-board-rows">
          {rows.map((row) => (
            <SessionRow
              key={row.place}
              row={row}
              compact
              inline
              selected={false}
              look={look(row)}
              answers={answers}
              stop={stop}
              held={held}
              onOpen={() => open(row)}
              onChannel={() => open(row, { inChannel: true })}
              // No list holds the keyboard here: a press leaves it nowhere, so that no Return answers a card it was on.
              onKeys={() => (document.activeElement as HTMLElement | null)?.blur()}
            />
          ))}
        </div>
      </section>
    );
  return (
    <>
      <header className="pd-panel-header">
        <h1>Pardner</h1>
        <span>{counting ? <Counting /> : board.summary}</span>
      </header>
      {board.waiting.length + board.running.length > 0 && (
        <div className="pd-panel-list scroll">
          {group("Waiting for you", board.waiting)}
          {group("Running", board.running)}
        </div>
      )}
      <div className="pd-panel-usage">
        <UsageBoxes store={panel.reading} devices={devices} />
      </div>
    </>
  );
}

/** The whole panel. */
export function PanelView({ panel }: { panel: Panel }) {
  const { host } = panel;
  const { gate } = useSyncExternalStore(panel.link.subscribe, panel.link.get);
  const page = useRef<HTMLDivElement>(null);
  useFit(host, page);
  const status = panelStatus(gate);
  return (
    <div ref={page} className="pd-panel" data-ground="side">
      {status === undefined ? (
        <Sessions panel={panel} />
      ) : (
        <div className="pd-panel-status">
          <h1>Pardner</h1>
          <p>{status}</p>
        </div>
      )}
      <footer className="pd-panel-footer">
        <button type="button" onClick={() => away(host, host.showMain({}))}>
          Open Pardner
        </button>
        <button
          type="button"
          disabled={gate !== "paired"}
          onClick={() =>
            away(host, host.openWindow({ content: { kind: "settings", pane: "General" } }))
          }
        >
          Settings…
        </button>
      </footer>
    </div>
  );
}
