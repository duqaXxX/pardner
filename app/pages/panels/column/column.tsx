/**
 * The right column's content (P8 plan 4, "The side column"): the open thread's panel, and over it, in the same cell, the Files or the
 * GitHub panel. The thread stays mounted under them, so that its scroll and folds are kept; hidden it is `inert`, so that no key, pointer
 * or Tab reaches a thread nobody sees.
 */
import { type ReactNode, useLayoutEffect, useRef } from "react";
import type { Hex } from "../../shared/reading/ids.ts";
import type { Exchange } from "../exchange/exchange.ts";
import type { ViewerTarget } from "../viewer/model.ts";
import type { Side } from "./side.ts";
import "./column.css";

/** What the shell gives a panel's content, which draws `PanelHead` over a `pd-panel-body` and its foot. */
export interface PanelAt {
  readonly channel: Hex;
  /** The open thread of the channel, whose bot the panel asks (`panelBot`). */
  readonly thread: string | undefined;
  /** The head's `Thread`, `Files`, `GitHub`. */
  readonly selector: ReactNode;
  /** The head's close button: the panel and the thread. */
  onClose(): void;
  /** The pairing's exchange, on which a panel makes its model. */
  readonly exchange: Exchange;
  /** Shows a file in the viewer's card. */
  openFile(target: ViewerTarget): void;
}

/** What the column and the card are filled with: the shell's own, or a test page's stand-ins. A panel with no content has no header button and no selector entry. */
export interface SideSlots {
  files?(at: PanelAt): ReactNode;
  github?(at: PanelAt): ReactNode;
  /** GitHub's card while one is up: it stands beside the window, which is `inert` under it and read by no one. The viewer's wins over it. */
  card?: ReactNode;
}

function Cell({ side, hidden, children }: { side: Side; hidden: boolean; children: ReactNode }) {
  const cell = useRef<HTMLDivElement>(null);
  // A list open over the thread is in the top layer, where it would keep the next Escape.
  useLayoutEffect(() => {
    if (!hidden) return;
    for (const open of cell.current?.querySelectorAll<HTMLElement>(":popover-open") ?? [])
      open.hidePopover();
  }, [hidden]);
  return (
    <div ref={cell} className="pd-side-cell" data-side={side} inert={hidden}>
      {children}
    </div>
  );
}

export function SideColumn({
  shown,
  channel,
  thread,
  panel,
  onUse,
}: {
  shown: Side;
  channel: Hex;
  /** The open thread's panel, none with no thread open. */
  thread: ReactNode;
  /** The content of `shown` when it is not the thread. */
  panel: ReactNode;
  /** A press, a key, a wheel or a drop of something dragged, anywhere in the column. */
  onUse?: () => void;
}) {
  return (
    // Its handlers only hear that the column is used, on the way to what is used.
    <div
      className="pd-side-column"
      onPointerDownCapture={onUse}
      onKeyDownCapture={onUse}
      onWheelCapture={onUse}
      onDropCapture={onUse}
    >
      {thread !== undefined && (
        <Cell side="thread" hidden={shown !== "thread"}>
          {thread}
        </Cell>
      )}
      {shown !== "thread" && (
        // A panel of its own for each channel.
        <Cell key={`${shown}${channel}`} side={shown} hidden={false}>
          {panel}
        </Cell>
      )}
    </div>
  );
}
