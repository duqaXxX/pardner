/**
 * The sidebar's `Sessions` entry: the list icon, the word and the count of every session waiting for the owner, chosen while the board
 * is in the centre.
 */
import { useSyncExternalStore } from "react";
import { Counting } from "../../shared/components/counting.tsx";
import { Badge } from "../../shared/components/pill.tsx";
import { Sessions } from "../../shared/icons.tsx";
import { isComing, type ReadingStore } from "../../shared/reading/store.ts";
import { SidebarEntry } from "../../sidebar/entry.tsx";
import { waitingTotal } from "./board.ts";

/** The sidebar's entry that shows the board, with the count of the sessions waiting for the owner. */
export function SessionsEntry({
  store,
  chosen,
  onOpen,
}: {
  store: ReadingStore;
  chosen: boolean;
  onOpen(): void;
}) {
  // No number while a thread it would count is on its way.
  const waiting = useSyncExternalStore(store.subscribe, () => {
    const { reading, history } = store.snapshot();
    return isComing(history) ? undefined : waitingTotal(reading);
  });
  return (
    <SidebarEntry nav="board:" name="Sessions" Glyph={Sessions} chosen={chosen} onOpen={onOpen}>
      {waiting === undefined ? <Counting /> : waiting > 0 && <Badge count={waiting} />}
    </SidebarEntry>
  );
}
