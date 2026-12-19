/**
 * A chip of a header that opens a menu of choices: one of them checked (the From and Date chips, design 2.3), or each with a tick of its
 * own (the channel's State chip, thread state design 7). Our own popup, since the system's menu has no
 * checked entry: it is out of the region that moves the window, and while it is open the header and the bar are not one (`frame.css`), so that a press outside is heard.
 * The arrow keys, Home and End move, Enter and Space choose, Escape closes and gives the focus back to the chip, and a press outside closes.
 */
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import "../../shared/components/menu.css";
import "./results.css";

export interface ChipChoice {
  /** Told apart from the others by this, never by the label: two entries may say the same. */
  key: string;
  label: string;
  checked: boolean;
  onSelect(): void;
}

const entriesOf = (menu: HTMLElement | null) => [
  ...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []),
];

export function ChipMenu({
  chip,
  text,
  choices,
  ticks = false,
  dot,
}: {
  /** What the chip filters, for the page that looks for it. */
  chip: "from" | "date" | "state";
  text: string;
  choices: readonly ChipChoice[];
  /** Each choice has a tick of its own, in place of one choice checked. */
  ticks?: boolean;
  /** What a dot after the text says; no dot when absent. */
  dot?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const all = entriesOf(root.current);
    (all.find((entry) => entry.ariaChecked === "true") ?? all[0])?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    const all = entriesOf(root.current);
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (to !== undefined) all[to]?.focus();
    else if (event.key === "Tab")
      return close(); // the key goes on from the chip
    else if (event.key !== "Escape") return;
    // Escape is the menu's own: the page's Escape (the panel's close) must not take it as well.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") close();
  }

  return (
    <span className="pd-menu-anchor" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="pd-results-chip"
        data-chip={chip}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        {text}
        {dot !== undefined && <span className="pd-chip-dot" role="img" aria-label={dot} />}
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={text}
          className="pd-menu pd-results-chip-menu"
          onKeyDown={onKeyDown}
        >
          {choices.map((choice) => (
            // biome-ignore lint/a11y/useAriaPropsSupportedByRole: both roles it can have take `aria-checked`
            <button
              key={choice.key}
              type="button"
              role={ticks ? "menuitemcheckbox" : "menuitemradio"}
              aria-checked={choice.checked}
              tabIndex={-1}
              className="pd-menu-item pd-results-chip-choice"
              onMouseEnter={(event) => event.currentTarget.focus()}
              onClick={() => {
                close();
                choice.onSelect();
              }}
            >
              <span className="pd-results-chip-check" aria-hidden="true">
                {choice.checked ? "✓" : ""}
              </span>
              {choice.label}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
