/** The filter button of a channel's thread statuses, with its menu `Status`: the desktop's channel header and the phone's. */
import { useSyncExternalStore } from "react";
import type { WorkState } from "../../../src/protocol/fields.ts";
import type { OutboxItem } from "../../host-interface.ts";
import { WORK_STATES } from "../shared/reading/field-content.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { STATE_WORDS } from "../shared/state/state.ts";
import { ChipMenu } from "../shell/results/chip-menu.tsx";
import { filterWords, hiddenByState, isUnchanged } from "./state-filter.ts";

/** The states the conversation shows, and the threads with a reply not read, for the dot of one it hides. */
export interface Filter {
  shown: readonly WorkState[];
  unread: ReadonlySet<string>;
  outbox: readonly OutboxItem[] | undefined;
  onToggle(state: WorkState): void;
}

/** The filter button of `channel`, with a dot while a thread it hides holds a reply not read. */
export function StatusFilter({
  channel,
  reading,
  filter,
}: {
  channel: Hex;
  reading: ReadingStore;
  filter: Filter;
}) {
  const hidesUnread = useSyncExternalStore(reading.subscribe, () => {
    const held = reading.snapshot().reading.channels.get(channel);
    return (
      held !== undefined &&
      [...filter.unread].some((key) =>
        hiddenByState(held.threads.get(key), held, filter.shown, filter.outbox),
      )
    );
  });
  return (
    <ChipMenu
      chip="state"
      text={filterWords(filter.shown)}
      heading="Status"
      marked={!isUnchanged(filter.shown)}
      icon={
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M2 4h12M4.5 8h7M6.5 12h3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      }
      ticks
      dot={hidesUnread ? "Unread reply in a hidden thread" : undefined}
      choices={WORK_STATES.map((state) => ({
        key: state,
        label: STATE_WORDS[state],
        checked: filter.shown.includes(state),
        onSelect: () => filter.onToggle(state),
      }))}
    />
  );
}
