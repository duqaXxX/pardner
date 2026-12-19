/**
 * The head the three panels of the right column share: the selector, the panel's own buttons and the
 * close button, then the panel's muted lines, 16 px each, over one line.
 */
import type { ReactNode } from "react";
import { Button } from "../../shared/components/button.tsx";
import type { Side } from "./side.ts";
import "./column.css";

const TITLES: Readonly<Record<Side, string>> = {
  thread: "Thread",
  files: "Files",
  github: "GitHub",
};

/** The column's selector: `value` is the side the column draws. */
export function PanelSelector({
  options,
  value,
  onChange,
}: {
  options: readonly Side[];
  value: Side;
  onChange(side: Side): void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of buttons, not a form's fields
    <div className="pd-selector" role="group" aria-label="Panel">
      {options.map((side) => (
        <button
          type="button"
          key={side}
          aria-pressed={side === value}
          onClick={() => onChange(side)}
        >
          {TITLES[side]}
        </button>
      ))}
    </div>
  );
}

export function PanelHead({
  selector,
  actions,
  onClose,
  className,
  children,
}: {
  selector: ReactNode;
  /** The panel's own buttons, left of the close button. */
  actions?: ReactNode;
  onClose?: (() => void) | undefined;
  className?: string;
  /** The muted lines under the row. */
  children?: ReactNode;
}) {
  return (
    <div className={className === undefined ? "pd-panel-head" : `pd-panel-head ${className}`}>
      <div className="pd-panel-head-row">
        {selector}
        <div className="pd-panel-head-actions">
          {actions}
          {onClose && (
            <Button
              kind="icon"
              aria-label="Close the panel"
              title="Close the panel"
              onClick={onClose}
            >
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                <path d="M3 3l10 10M13 3 3 13" stroke="currentColor" strokeWidth="1.8" />
              </svg>
            </Button>
          )}
        </div>
      </div>
      <div className="pd-panel-meta">{children}</div>
    </div>
  );
}
