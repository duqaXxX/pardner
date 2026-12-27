/** An entry above the sidebar's sections, `Sessions` or `Repositories`: an item of the sidebar's keys (`data-nav`). */
import type { ComponentType, ReactNode } from "react";
import "./entry.css";

/** An entry, which shows a page in the centre: a second press does not close it. */
export function SidebarEntry({
  nav,
  name,
  Glyph,
  chosen,
  onOpen,
  children,
}: {
  /** The entry's `data-nav`, by which the sidebar's keys know it. */
  nav: string;
  name: string;
  Glyph: ComponentType<{ size: number }>;
  chosen: boolean;
  onOpen(): void;
  /** What stands after the name. */
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="pd-side-entry"
      data-nav={nav}
      tabIndex={-1}
      aria-current={chosen ? "true" : undefined}
      onClick={onOpen}
    >
      <Glyph size={15} />
      <span className="pd-side-entry-name pd-one-line">{name}</span>
      {children}
    </button>
  );
}
