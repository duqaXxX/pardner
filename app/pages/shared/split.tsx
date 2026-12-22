import { type KeyboardEvent, type PointerEvent, useEffect, useRef } from "react";
import "./split.css";

/** How far an arrow key moves a divider, in px. */
const KEY_STEP = 10;

export interface DividerProps {
  /** The `id` of the column the divider sizes (the splitter's primary pane) and its name. */
  controls: string;
  label: string;
  /** The column's width and its least and most, in px, as the layout has them now: read when a drag or a key starts, never from a render. */
  measure(): Bounds;
  /** What the separator says of itself: the last `measure()` the page rendered. */
  shown: Bounds;
  /** Which way the pointer moves when the column grows: right (1) for a column left of the divider, left (-1) for one on its right. */
  grows: 1 | -1;
  onChange(width: number): void;
  /** A drag ended, whatever way, or a key took its step: the width asked for last is the person's choice. */
  onEnd(): void;
  /** A double click: the column goes back to its default width. */
  onReset(): void;
}

/** A column's width and the least and most it may have, in px. */
export interface Bounds {
  value: number;
  min: number;
  max: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * A 1 px vertical divider (an `hr`, whose role is `separator`, made a focusable one) that resizes the column `controls` names: by the pointer (captured, so the
 * drag goes on outside the divider's 2 px of hit slop), by a double click that resets it, and by the
 * keys of the window splitter pattern (WAI-ARIA Authoring Practices Guide, read 2026-12-07): the arrows
 * move the divider, Home and End give the column its least and most width. The page decides what the
 * width is; this reports where the person asked it to be, kept between `min` and `max`.
 */
export function Divider({
  controls,
  label,
  measure,
  shown,
  grows,
  onChange,
  onEnd,
  onReset,
}: DividerProps) {
  // The bounds a drag started with: the window may be resized under it, and the drag keeps its own.
  // `moving` is set by the first move sideways: a press that only wobbles up or down asks for no width.
  const drag = useRef<(Bounds & { x: number; moving?: boolean }) | null>(null);
  // A divider that goes away with the button down (a column closing) hears no release: what the drag asked for is kept.
  const finish = useRef(onEnd);
  finish.current = onEnd;
  useEffect(
    () => () => {
      if (drag.current?.moving) finish.current();
    },
    [],
  );

  function pressed(event: PointerEvent<HTMLHRElement>) {
    // The left button alone: a right or middle press is the system's (a menu, a scroll), never a resize.
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, ...measure() };
  }
  function ended() {
    if (drag.current === null) return;
    drag.current = null;
    onEnd();
  }
  function moved(event: PointerEvent<HTMLHRElement>) {
    const start = drag.current;
    if (start === null) return;
    // The release can go unheard (outside the window, a swallowed event): a move with the button up ends the drag.
    if ((event.buttons & 1) === 0) return ended();
    if (!start.moving && event.clientX === start.x) return;
    start.moving = true;
    const wanted = start.value + grows * (event.clientX - start.x);
    onChange(clamp(wanted, start.min, start.max));
  }
  function keyed(event: KeyboardEvent<HTMLHRElement>) {
    // A key with a modifier is a shortcut (Cmd+Left, Shift+Home): left to the system, not cancelled.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // The arrow names where the divider goes; a column on its right grows as the divider moves left.
    const toward = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (toward === 0 && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const { value, min, max } = measure();
    const wanted =
      toward !== 0 ? value + toward * grows * KEY_STEP : event.key === "Home" ? min : max;
    onChange(clamp(wanted, min, max));
    onEnd();
  }

  return (
    <hr
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={controls}
      aria-valuenow={shown.value}
      aria-valuemin={shown.min}
      aria-valuemax={shown.max}
      tabIndex={0}
      className="pd-divider"
      onPointerDown={pressed}
      onPointerMove={moved}
      // A release or a cancel takes the capture away, so this ends every drag whatever way it ended; a release before the
      // capture was taken says only `pointerup`.
      onPointerUp={ended}
      onLostPointerCapture={ended}
      onKeyDown={keyed}
      onDoubleClick={onReset}
    />
  );
}
