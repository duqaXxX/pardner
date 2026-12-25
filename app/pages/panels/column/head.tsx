/**
 * The head the three panels of the right column share: the selector, the panel's own buttons and the
 * close button, then the panel's muted lines, 16 px each, over one line.
 */
import type { ReactNode } from "react";
import { Button } from "../../shared/components/button.tsx";
import { Cross, Refresh } from "../../shared/icons.tsx";
import { Selector } from "./selector.tsx";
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
    <Selector
      label="Panel"
      options={options.map((side) => ({ value: side, title: TITLES[side] }))}
      value={value}
      onChange={onChange}
    />
  );
}

/** The head's `Refresh`, left of the close button. */
export function RefreshButton({ disabled, onRefresh }: { disabled: boolean; onRefresh(): void }) {
  return (
    <Button
      kind="icon"
      aria-label="Refresh"
      title="Refresh"
      disabled={disabled}
      onClick={onRefresh}
    >
      <Refresh size={13} stroke={1.6} />
    </Button>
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
              <Cross size={13} stroke={1.8} />
            </Button>
          )}
        </div>
      </div>
      <div className="pd-panel-meta">{children}</div>
    </div>
  );
}
