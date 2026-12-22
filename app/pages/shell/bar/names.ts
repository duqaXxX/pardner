/** What the search's words call a channel and a sender: the reading's names, read as they stand. */
import { useSyncExternalStore } from "react";
import type { Hex } from "../../shared/reading/ids.ts";
import { channelName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";

export const useReadingState = (reading: ReadingStore): ReadingState =>
  useSyncExternalStore(reading.subscribe, () => reading.snapshot().reading);

/** A channel as the words of `search/words.ts` name it: `#name`, or `#` and its short id before the names are read. */
export const channelWords =
  (state: ReadingState) =>
  (channel: Hex): string =>
    channelName(channel, state);
