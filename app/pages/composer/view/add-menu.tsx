/**
 * The composer's `+` and its menu, drawn by the page: what the card's row has no room for on its one line. The menu is the platform's
 * popover, placed by the card's stylesheet: a press outside and Escape close it and give the focus back. The arrows, Home and End
 * move in it, and an entry that is off stays reachable and says why. It closes when its button goes off.
 */
import { type ReactNode, useEffect, useId, useRef } from "react";
import { MenuItem } from "../../shared/components/menu-item.tsx";
import { menuEntries, moveInMenu } from "../../shared/components/menu-keys.ts";
import { Plus } from "../../shared/icons.tsx";
import { Tool } from "./tool.tsx";
import "../../shared/components/menu.css";

export interface AddEntry {
  readonly label: string;
  readonly icon: ReactNode;
  /** The keys that do the same from the field. */
  readonly keys?: string;
  /** Why it cannot be used. */
  readonly off?: string;
  /** A rule over it. */
  readonly rule?: boolean;
  onSelect?: () => void;
}

export function AddMenu({ off, entries }: { off: "" | undefined; entries: readonly AddEntry[] }) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (off !== undefined) list.current?.hidePopover();
  }, [off]);
  return (
    <span className="pd-add-anchor">
      <Tool label="Add" off={off} popoverTarget={id} menu>
        <Plus />
      </Tool>
      <div
        id={id}
        ref={list}
        popover="auto"
        role="menu"
        aria-label="Add"
        className="pd-add-menu"
        onToggle={(event) => event.newState === "open" && menuEntries(list.current)[0]?.focus()}
        onKeyDown={(event) => {
          if (moveInMenu(list.current, event.key)) event.preventDefault();
          // The key goes on from what had the focus before the menu.
          else if (event.key === "Tab") list.current?.hidePopover();
        }}
      >
        {entries.map((entry) => {
          const name = entry.keys === undefined ? entry.label : `${entry.label} (${entry.keys})`;
          return (
            <MenuItem
              key={entry.label}
              role="menuitem"
              data-rule={entry.rule || undefined}
              aria-label={name}
              aria-disabled={entry.off !== undefined || undefined}
              title={entry.off}
              onClick={() => {
                if (entry.off !== undefined) return;
                // Closed first: closing gives the focus back to what had it, which what the entry does may then move.
                list.current?.hidePopover();
                entry.onSelect?.();
              }}
            >
              {entry.icon}
              <span>{entry.label}</span>
              {entry.keys !== undefined && <span className="pd-add-keys">{entry.keys}</span>}
            </MenuItem>
          );
        })}
      </div>
    </span>
  );
}
