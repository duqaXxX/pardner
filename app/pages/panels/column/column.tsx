/**
 * The right column's content (P8 plan 4, "The side column"): the column's head, and under it the open thread or, in its place, the Files
 * panel. The thread stays mounted under them, so that its scroll and folds are kept; its body is then `inert`
 * (`thread/panel.tsx`), so that no key, pointer or Tab reaches a thread nobody sees. With a thread open its head is the column's, over a
 * panel too; with none, `head` is.
 */
import type { ReactNode } from "react";
import type { Hex } from "../../shared/reading/ids.ts";
import type { Exchange } from "../exchange/exchange.ts";
import type { ViewerTarget } from "../viewer/model.ts";
import type { Side } from "./side.ts";
import "./column.css";

/** What the shell gives a panel's content, which draws `PanelHead`, a `pd-panel-body` and its foot under the column's head. */
export interface PanelAt {
  readonly channel: Hex;
  /** The open thread of the channel, whose bot the panel asks (`panelBot`). */
  readonly thread: string | undefined;
  /** The viewer's card draws the open thread's composer. */
  readonly composerAway?: boolean;
  /** The pairing's exchange, on which a panel makes its model. */
  readonly exchange: Exchange;
  /** Shows a file in the viewer's card. */
  openFile(target: ViewerTarget): void;
}

/** What the column and the card are filled with: the shell's own, or a test page's stand-ins. A panel with no content has no button. */
export interface SideSlots {
  files?(at: PanelAt): ReactNode;
  /** GitHub's card while one is up: it stands beside the window, which is `inert` under it and read by no one. The viewer's wins over it. */
  card?: ReactNode;
}

export function SideColumn({
  shown,
  channel,
  head,
  thread,
  panel,
  onUse,
}: {
  shown: Side;
  channel: Hex;
  /** The head of a view with no thread open. */
  head?: ReactNode;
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
      {thread === undefined && head}
      {thread !== undefined && (
        <div className="pd-side-cell pd-side-thread" data-side="thread">
          {thread}
        </div>
      )}
      {shown !== "thread" && (
        // A panel of its own for each channel.
        <div key={`${shown}${channel}`} className="pd-side-cell" data-side={shown}>
          {panel}
        </div>
      )}
    </div>
  );
}
