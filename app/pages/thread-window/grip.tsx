/**
 * The grip of a thread's window (#571, point 6, D7): what a window of one thread is dragged by onto another thread window, to join it as a
 * tab. A window of one thread has no strip and so no tab to take hold of; the rest of its head moves the window, as it always did. The drag
 * carries the type of a tab with this page's view id, so that the drop names it, and the type that says where it came from, so that this
 * window is no target for it (`shared/tab-drag.ts`). Its end asks for nothing: the join is the receiver's, and a window of one thread is
 * not torn out of itself.
 */
import type { DragEvent } from "react";
import { fromType, TAB_TYPE } from "../shared/tab-drag.ts";

const LABEL = "Drag onto another thread window to join it as a tab";

export function Grip({ id }: { id: number }) {
  const start = (event: DragEvent<HTMLSpanElement>) => {
    event.dataTransfer.setData(TAB_TYPE, String(id));
    event.dataTransfer.setData(fromType(id), "1");
    event.dataTransfer.effectAllowed = "move";
    // The title is what the owner sees move: the grip alone would be a dot under the pointer.
    const title = event.currentTarget
      .closest(".pd-thread-title-row")
      ?.querySelector(".pd-thread-title");
    if (title instanceof Element) event.dataTransfer.setDragImage(title, 8, 8);
  };
  return (
    <span
      className="pd-thread-grip"
      role="img"
      aria-label={LABEL}
      title={LABEL}
      draggable
      onDragStart={start}
    >
      <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" fill="currentColor">
        <circle cx="4.5" cy="3" r="1.2" />
        <circle cx="9.5" cy="3" r="1.2" />
        <circle cx="4.5" cy="7" r="1.2" />
        <circle cx="9.5" cy="7" r="1.2" />
        <circle cx="4.5" cy="11" r="1.2" />
        <circle cx="9.5" cy="11" r="1.2" />
      </svg>
    </span>
  );
}
