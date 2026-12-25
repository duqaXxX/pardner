/**
 * The sidebar's `Sessions` entry, above the sections: the list icon, the word and the count of every
 * session waiting for the owner. It is an item of the sidebar's keys (`data-nav`), chosen while the board is in the centre.
 */
import { useSyncExternalStore } from "react";
import { Counting } from "../../shared/components/counting.tsx";
import { Badge } from "../../shared/components/pill.tsx";
import { Sessions } from "../../shared/icons.tsx";
import { isComing, type ReadingStore } from "../../shared/reading/store.ts";
import { waitingTotal } from "./board.ts";
import "./board.css";

/** The sidebar's entry that shows the board, with the count of the sessions waiting for the owner. */
export function SessionsEntry({
  store,
  chosen,
  onOpen,
}: {
  store: ReadingStore;
  chosen: boolean;
  /** A second press does not close the board. */
  onOpen(): void;
}) {
  // No number while a thread it would count is on its way.
  const waiting = useSyncExternalStore(store.subscribe, () => {
    const { reading, history } = store.snapshot();
    return isComing(history) ? undefined : waitingTotal(reading);
  });
  return (
    <button
      type="button"
      className="pd-board-entry"
      data-nav="board:"
      tabIndex={-1}
      aria-current={chosen ? "true" : undefined}
      onClick={onOpen}
    >
      <Sessions size={15} />
      <span className="pd-board-entry-name pd-one-line">Sessions</span>
      {waiting === undefined ? <Counting /> : waiting > 0 && <Badge count={waiting} />}
    </button>
  );
}
