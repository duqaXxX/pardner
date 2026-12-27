import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Prefs } from "../host-interface.ts";
import "./frame.css";
import { takesEscape } from "./shared/escape.ts";
import { type Bounds, Divider } from "./shared/split.tsx";

/** A constant of `shared/base.css` (the columns' limits are written there once), in px. */
const px = (name: string) =>
  Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));

/** What the person chose; a column not chosen has its default, which the stylesheet holds. */
export type Columns = Prefs["columns"];
/**
 * A column's width as the layout has it now, and the bounds it keeps: the sidebar never takes an open panel's
 * least, and the panel never takes the sidebar's width or the conversation's least. It reads the page, not
 * a render: a drag that starts just after a resize still sees the new widths.
 */
function measure(frame: HTMLElement, column: "sidebar" | "panel"): Bounds {
  const width = (selector: string) =>
    Math.round(frame.querySelector(selector)?.getBoundingClientRect().width ?? 0);
  if (column === "sidebar") {
    const min = px("--sidebar-least");
    const beside = frame.querySelector("#pd-panel") ? px("--panel-least") : -px("--divider");
    return {
      value: width("#pd-sidebar"),
      min,
      max: Math.max(min, Math.min(px("--sidebar-most"), roomOf(frame) - beside)),
    };
  }
  return {
    value: width("#pd-panel"),
    min: px("--panel-least"),
    max: panelMost(frame, width("#pd-sidebar")),
  };
}

/** What the sidebar and the panel share: the frame's width less the dividers and the conversation's least. */
const roomOf = (frame: HTMLElement) =>
  Math.round(frame.getBoundingClientRect().width) -
  2 * px("--divider") -
  px("--conversation-least");

/** The most the panel may have beside a sidebar `sidebar` px wide. */
const panelMost = (frame: HTMLElement, sidebar: number) =>
  Math.max(px("--panel-least"), roomOf(frame) - sidebar);

/**
 * The choice with the sidebar at `sidebar`: an open panel wider than what it now has room for takes that width, as
 * so that a widened sidebar does not leave a width behind that the divider no
 * longer shows. A window that narrows leaves the choices alone: they come back with the room.
 */
const withSidebar = (frame: HTMLElement, now: Columns, sidebar: number): Columns => ({
  ...now,
  sidebar,
  ...(now.panel !== undefined &&
    frame.querySelector("#pd-panel") && {
      panel: Math.min(now.panel, panelMost(frame, sidebar)),
    }),
});

export interface FrameProps {
  /** The bar across the window's top, over the sidebar and the header: the logo and the search. */
  bar?: ReactNode;
  sidebar?: ReactNode;
  /** The channel's header; with none its strip is the conversation's ground, there to move the window by. */
  header?: ReactNode;
  /** The conversation's column. */
  children?: ReactNode;
  /** Under the conversation, in its column (the composer's, P7). */
  composer?: ReactNode;
  /** The column's views' buttons, over it. */
  tabs?: ReactNode;
  /** Another view of the column, over the conversation and its composer, which stay mounted under it, unseen and `inert`. */
  view?: ReactNode;
  /** The right column: with none it is closed, and its divider with it. */
  panel?: ReactNode;
  /** `Esc` with the panel open, when nothing in the page took the key (the thread panel's, P5). */
  onClosePanel?(): void;
  columns: Columns;
  /** A width asked for by a drag or a key, then `onSized` when the person has chosen it. */
  onSize(change: (now: Columns) => Columns): void;
  onSized(): void;
}

/**
 * The main window's frame (design 3.1): the bar across the window, the sidebar, the conversation and the panel with a divider
 * between each two, and the channel's header across the conversation and the panel. The widths are the
 * owner's: a column the person has not sized has its default, and a window too narrow for them takes
 * from the panel first, with the conversation at its least (the grid's
 * `minmax` in `frame.css`).
 */
export function Frame({
  bar,
  sidebar,
  header,
  children,
  composer,
  tabs,
  view,
  panel,
  onClosePanel,
  columns,
  onSize,
  onSized,
}: FrameProps) {
  const [shown, setShown] = useState<{ sidebar: Bounds; panel: Bounds }>({
    sidebar: { value: 0, min: 0, max: 0 },
    panel: { value: 0, min: 0, max: 0 },
  });
  const frame = useRef<HTMLDivElement>(null);
  const open = panel !== undefined;

  // The layout decides the widths (a narrow window squeezes the columns), so the separators say them after it.
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null) return;
    const read = () => {
      const next = { sidebar: measure(element, "sidebar"), panel: measure(element, "panel") };
      const same = (a: Bounds, b: Bounds) =>
        a.value === b.value && a.min === b.min && a.max === b.max;
      setShown((last) =>
        same(last.sidebar, next.sidebar) && same(last.panel, next.panel) ? last : next,
      );
    };
    const observer = new ResizeObserver(read);
    observer.observe(element);
    for (const column of element.querySelectorAll(open ? "#pd-sidebar, #pd-panel" : "#pd-sidebar"))
      observer.observe(column);
    read();
    return () => observer.disconnect();
  }, [open]);

  // A field, a menu, a tooltip and a drag take their own Escape and stop it. An open dialog's and an open `auto` or `hint` popover's are
  // the platform's, which closes them; a `manual` popover (the thread's note) takes none it has not stopped.
  useEffect(() => {
    if (!open || onClosePanel === undefined) return;
    const keyed = (event: KeyboardEvent) => {
      if (takesEscape(event, ':is([popover="auto"], [popover="hint"])')) onClosePanel();
    };
    window.addEventListener("keydown", keyed);
    return () => window.removeEventListener("keydown", keyed);
  }, [open, onClosePanel]);

  const widths: Record<string, string> = {
    ...(columns.sidebar === undefined ? {} : { "--sidebar-width": `${columns.sidebar}px` }),
    ...(columns.panel === undefined ? {} : { "--panel-width": `${columns.panel}px` }),
  };
  const sizeSidebar = (width: number) =>
    onSize((now) => withSidebar(frame.current as HTMLElement, now, width));
  const sizePanel = (width: number) => onSize((now) => ({ ...now, panel: width }));
  // A double click writes the default as a width: the settings keep a column's width, and cannot lose one.
  const reset = (size: (width: number) => void, column: "sidebar" | "panel") => () => {
    size(px(`--${column}-default`));
    onSized();
  };
  return (
    <div
      className="pd-frame"
      data-panel={open || undefined}
      ref={frame}
      style={widths as CSSProperties}
    >
      <div id="pd-bar" className="pd-bar">
        {bar}
      </div>
      <aside id="pd-sidebar" className="pd-column pd-sidebar" aria-label="Sidebar">
        {sidebar}
      </aside>
      <Divider
        controls="pd-sidebar"
        label="Sidebar width"
        measure={() => measure(frame.current as HTMLElement, "sidebar")}
        shown={shown.sidebar}
        grows={1}
        onChange={sizeSidebar}
        onEnd={onSized}
        onReset={reset(sizeSidebar, "sidebar")}
      />
      <header id="pd-header" className="pd-header" data-empty={header === undefined || undefined}>
        {header}
      </header>
      <main id="pd-conversation" className="pd-column pd-conversation">
        {tabs}
        <div className="pd-centre">
          <div
            className="pd-centre-under"
            inert={view !== undefined}
            data-covered={view !== undefined || undefined}
          >
            {children}
            {composer}
          </div>
          {view !== undefined && <div className="pd-centre-view">{view}</div>}
        </div>
      </main>
      {open && (
        <>
          <Divider
            controls="pd-panel"
            label="Panel width"
            measure={() => measure(frame.current as HTMLElement, "panel")}
            shown={shown.panel}
            grows={-1}
            onChange={sizePanel}
            onEnd={onSized}
            onReset={reset(sizePanel, "panel")}
          />
          <aside id="pd-panel" className="pd-column pd-panel" aria-label="Panel">
            {panel}
          </aside>
        </>
      )}
    </div>
  );
}
