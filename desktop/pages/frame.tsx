import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import "./frame.css";
import { type Bounds, Divider } from "./shared/split.tsx";

/** A constant of `shared/base.css` (the columns' limits are written there once), in px. */
const px = (name: string) =>
  Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));

/** What the person chose; a column not chosen has its default, which the stylesheet holds. */
interface Chosen {
  sidebar?: number;
  panel?: number;
}
/**
 * A column's width as the layout has it now, and the bounds it keeps: the sidebar never takes the panel's
 * least, and the panel never takes the sidebar's width or the conversation's least. It reads the page, not
 * a render: a drag that starts just after a resize still sees the new widths.
 */
function measure(frame: HTMLElement, column: "sidebar" | "panel"): Bounds {
  const width = (selector: string) =>
    Math.round(frame.querySelector(selector)?.getBoundingClientRect().width ?? 0);
  const room = roomOf(frame);
  if (column === "sidebar") {
    const min = px("--sidebar-least");
    return {
      value: width("#pd-sidebar"),
      min,
      max: Math.max(min, Math.min(px("--sidebar-most"), room - px("--panel-least"))),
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
 * The choice with the sidebar at `sidebar` (the default when none): a panel wider than what it now has room for
 * takes that width, as `boundPanel` in `PaneSplit.swift` does, so a widened sidebar does not leave a width behind
 * that the divider no longer shows. A window that narrows leaves the choices alone: they come back with the room.
 */
const withSidebar = (frame: HTMLElement, now: Chosen, sidebar?: number): Chosen => ({
  ...now,
  sidebar,
  panel:
    now.panel === undefined
      ? undefined
      : Math.min(now.panel, panelMost(frame, sidebar ?? px("--sidebar-default"))),
});

/**
 * The main window's frame (design 3.1): the sidebar, the conversation and the panel with a divider
 * between each two, and the channel's header across the conversation and the panel. The columns are
 * empty here; the parts fill them. The widths are the page's own state in this unit: a column the
 * person has not sized has its default, and a window too narrow for them takes from the panel first,
 * as `PaneSplit.swift` does, with the conversation at its least (the grid's `minmax` in `frame.css`).
 */
export function Frame() {
  const [chosen, setChosen] = useState<Chosen>({});
  const [shown, setShown] = useState<{ sidebar: Bounds; panel: Bounds }>({
    sidebar: { value: 0, min: 0, max: 0 },
    panel: { value: 0, min: 0, max: 0 },
  });
  const frame = useRef<HTMLDivElement>(null);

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
    for (const column of element.querySelectorAll("#pd-sidebar, #pd-panel"))
      observer.observe(column);
    read();
    return () => observer.disconnect();
  }, []);

  const widths: Record<string, string> = {
    ...(chosen.sidebar === undefined ? {} : { "--sidebar-width": `${chosen.sidebar}px` }),
    ...(chosen.panel === undefined ? {} : { "--panel-width": `${chosen.panel}px` }),
  };
  return (
    <div className="pd-frame" ref={frame} style={widths as CSSProperties}>
      <aside
        id="pd-sidebar"
        className="pd-column pd-sidebar scroll"
        data-ground="side"
        aria-label="Sidebar"
      />
      <Divider
        controls="pd-sidebar"
        label="Sidebar width"
        measure={() => measure(frame.current as HTMLElement, "sidebar")}
        shown={shown.sidebar}
        grows={1}
        onChange={(sidebar) =>
          setChosen((now) => withSidebar(frame.current as HTMLElement, now, sidebar))
        }
        onReset={() => setChosen((now) => withSidebar(frame.current as HTMLElement, now))}
      />
      <header id="pd-header" className="pd-header" />
      <main id="pd-conversation" className="pd-column pd-conversation scroll" />
      <Divider
        controls="pd-panel"
        label="Panel width"
        measure={() => measure(frame.current as HTMLElement, "panel")}
        shown={shown.panel}
        grows={-1}
        onChange={(panel) => setChosen((now) => ({ ...now, panel }))}
        onReset={() => setChosen(({ panel: _, ...rest }) => rest)}
      />
      <aside id="pd-panel" className="pd-column pd-panel scroll" aria-label="Panel" />
    </div>
  );
}
