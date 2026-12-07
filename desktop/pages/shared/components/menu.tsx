import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Button } from "./button.tsx";
import "./menu.css";

export interface MenuItem {
  label: string;
  onSelect(): void;
  destructive?: boolean;
  /** Shown dimmed and kept in the keys' reach (a disabled entry stays focusable, as a menu's entries do), and chooses nothing. */
  disabled?: boolean;
}

/** The entries of a menu, in order. */
const entriesOf = (menu: HTMLElement | null) => [
  ...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
];

/**
 * A `…` button that opens a menu the page draws (EllipsisMenu); the system's menus stay the main
 * process's. The arrow keys, Home and End move, Enter and Space choose, Escape closes and gives the focus
 * back to the button, and a click outside closes. A menu without an entry draws nothing. A menu is not
 * supported inside a dialog's body: the body scrolls, and clips what opens beyond it (accepted, B4a).
 */
export function Menu({
  id,
  label,
  items,
}: {
  id?: string;
  label: string;
  items: readonly MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Where the focus goes when the menu opens: ArrowUp on the button opens on the last entry.
  const startAt = useRef<"first" | "last">("first");
  const entries = () => entriesOf(root.current);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const all = entriesOf(root.current);
    (startAt.current === "last" ? all[all.length - 1] : all[0])?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (to !== undefined) all[to]?.focus();
    else if (event.key === "Tab")
      return close(); // the key goes on from the button
    else if (event.key !== "Escape") return;
    // Escape is the menu's own: a dialog around it must not take it as well.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") close();
  }

  if (items.length === 0) return null;
  return (
    <span className="pd-menu-anchor" ref={root}>
      <Button
        id={id}
        ref={trigger}
        kind="icon"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          startAt.current = "first";
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          startAt.current = event.key === "ArrowUp" ? "last" : "first";
          setOpen(true);
        }}
      >
        …
      </Button>
      {open && (
        <div id={menuId} role="menu" aria-label={label} className="pd-menu" onKeyDown={onKeyDown}>
          {items.map((item, index) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: the entries are given in order and two may share a label
              key={index}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-disabled={item.disabled || undefined}
              className={`pd-menu-item${item.destructive ? " pd-menu-destructive" : ""}`}
              onMouseEnter={(event) => event.currentTarget.focus()}
              onClick={() => {
                if (item.disabled) return;
                close();
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
