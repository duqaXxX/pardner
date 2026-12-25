/** What the Files and GitHub panels read of the bot they ask (`panelBot`). */
import { shownInProse } from "../../shared/markdown/marks.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { senderName } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { useReadingValue } from "../../shared/reading/use-reading.ts";
import { panelBot } from "./side.ts";

/** The bot asked in `channel` and `thread`, its name as marked text and the folder it is bound to there. */
export function usePanelBot(reading: ReadingStore, channel: Hex, thread: string | undefined) {
  const bot = useReadingValue(reading, (state) => panelBot(state, channel, thread));
  const botName = useReadingValue(reading, (state) =>
    bot === undefined ? undefined : shownInProse(senderName(bot, state)),
  );
  const bound = useReadingValue(reading, (state) =>
    bot === undefined ? undefined : state.channels.get(channel)?.bound.get(bot)?.bind.folder,
  );
  return { bot, botName, bound };
}
