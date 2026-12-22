import { cloneElement, type ReactElement, useEffect, useId, useRef, useState } from "react";
import "./tooltip.css";

/** How long the pointer or the keyboard rests on a control before its tooltip shows, in milliseconds. */
const DELAY = 400;

/**
 * A tooltip for the one control it wraps: `text` shows after a short delay under the pointer and on the
 * keyboard's focus (never on a click's), and goes when either leaves or on Escape, which then reaches
 * nothing else. The control gets `aria-describedby`. The text is a string, drawn as text.
 */
export function Tooltip({
  text,
  delay = DELAY,
  children,
}: {
  text: string;
  delay?: number;
  children: ReactElement<{ "aria-describedby"?: string }>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    // In the capture phase, so that a dialog around the control does not take the key before the tooltip.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);
  const described = [children.props["aria-describedby"], id].filter(Boolean).join(" ");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the wrapper only watches the pointer and the focus that reach its control
    <span
      className="pd-tooltip-anchor"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={(event) => event.target.matches(":focus-visible") && show()}
      onBlur={hide}
    >
      {cloneElement(children, { "aria-describedby": described })}
      <span id={id} role="tooltip" className="pd-tooltip" hidden={!open}>
        {text}
      </span>
    </span>
  );
}
