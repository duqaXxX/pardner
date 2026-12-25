/** What the search's words call a channel and a sender: the reading's names, read as they stand. */
import type { Hex } from "../../shared/reading/ids.ts";
import { channelName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";

/** A channel as the words of `search/words.ts` name it: `#name`, or `#` and its short id before the names are read. */
export const channelWords =
  (state: ReadingState) =>
  (channel: Hex): string =>
    channelName(channel, state);
