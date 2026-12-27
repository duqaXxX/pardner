/** What the Files panel reads of the bot it asks (`panelBot`), and the repository view of its own (`repositoryBot`). */
import { boundFolder } from "../../shared/reading/channel.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { botNameOf } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { useReadingValue } from "../../shared/reading/use-reading.ts";
import { panelBot, repositoryBot } from "./side.ts";

/** The bot `pick` chooses for `channel`, its name as marked text and the folder it is bound to there. */
function useBot(
  reading: ReadingStore,
  channel: Hex,
  pick: (state: ReadingState) => Hex | undefined,
) {
  const bot = useReadingValue(reading, pick);
  const botName = useReadingValue(reading, (state) =>
    bot === undefined ? undefined : botNameOf(state, bot),
  );
  const bound = useReadingValue(reading, (state) => boundFolder(state.channels.get(channel), bot));
  return { bot, botName, bound };
}

/** The bot asked in `channel` and `thread`. */
export const usePanelBot = (reading: ReadingStore, channel: Hex, thread: string | undefined) =>
  useBot(reading, channel, (state) => panelBot(state, channel, thread));

/** The bot the channel's repository view asks. */
export const useRepositoryBot = (reading: ReadingStore, channel: Hex) =>
  useBot(reading, channel, (state) => repositoryBot(state, channel));
