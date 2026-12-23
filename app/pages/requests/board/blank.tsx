/** The sessions board with no session to draw: whether it stands so, and what stands. */
import type { ReactNode } from "react";
import { useFirstGo } from "../../shared/column/first-go.ts";
import type { History } from "../../shared/reading/history.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { type HistoryState, isComing, isFilling } from "../../shared/reading/store.ts";
import { type Board, visible } from "./board.ts";
import "../../shared/components/spinner.css";
import "./blank.css";

/**
 * `loading` while the board's first go runs or the first pages of an empty one are on their way, `none` when it holds no session
 * and has none to read, undefined while there is a board to draw.
 */
export function useBoardBlank({
  board,
  channels,
  history,
  pages,
  online,
}: {
  board: Board;
  /** The channels the board lists. */
  channels: readonly Hex[];
  history: HistoryState;
  pages: History | undefined;
  /** The link is connected: without it no go ends, and the board draws what it holds. */
  online: boolean;
}): "loading" | "none" | undefined {
  const loading = useFirstGo("board", {
    loaded: history.loaded,
    online,
    ended: !pages || history.stopped || history.boardOpened,
  });
  if (loading) return "loading";
  if (visible(board, board.done.length).length > 0) return undefined;
  if (pages?.readsFirstPages(channels) || isFilling(history, online) || isComing(history))
    return "loading";
  return pages?.boardHasMore(board.horizonChannel, channels) ? undefined : "none";
}

/** The spinner, or `No sessions yet` with `children` under it. */
export function BoardBlank({
  state,
  children,
}: {
  state: "loading" | "none";
  children?: ReactNode;
}) {
  return (
    <div className="pd-board pd-board-blank">
      {state === "loading" ? (
        <span className="pd-spinner" role="img" aria-label="Loading sessions" />
      ) : (
        <div className="pd-board-none">
          <svg viewBox="0 0 16 16" width="30" height="30" aria-hidden="true">
            <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1" />
          </svg>
          <h2>No sessions yet</h2>
          {children}
        </div>
      )}
    </div>
  );
}

/** What the board of every channel says under `No sessions yet`. */
export const NONE_NOTE =
  "Mention a bot in any channel to start one. Sessions from every channel that are running or waiting for you show up here.";
