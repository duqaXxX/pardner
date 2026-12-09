import type { ReactNode } from "react";

/**
 * One icon button of the composer (`ComposerTool`): on with `onClick`; off for no reason the person can act on with an empty `off` (the
 * composer cannot take it: disabled, the arrow); or off with a reason, a tool that is not there yet, which says why as its title and
 * stays focusable. A press takes no focus from the field, so that the caret and the selection stay where they were.
 */
export function Tool({
  label,
  title,
  off,
  chosen,
  popoverTarget,
  anchored,
  onClick,
  children,
}: {
  label: string;
  /** The pointer's words when they differ from the name a screen reader reads: a toggle's name stays and its title says what a press does. */
  title?: string;
  off?: string | undefined;
  chosen?: boolean | undefined;
  popoverTarget?: string;
  /** Names the button as the anchor of its popover. */
  anchored?: boolean;
  onClick?: (() => void) | undefined;
  children: ReactNode;
}) {
  const reason = off === undefined || off === "" ? undefined : off;
  return (
    <button
      type="button"
      className="pd-tool"
      data-chosen={chosen || undefined}
      data-anchor={anchored || undefined}
      aria-label={label}
      aria-pressed={chosen}
      title={reason ?? title ?? label}
      disabled={off === ""}
      aria-disabled={reason !== undefined || undefined}
      popoverTarget={off === undefined ? popoverTarget : undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={off === undefined ? onClick : undefined}
    >
      {children}
    </button>
  );
}
