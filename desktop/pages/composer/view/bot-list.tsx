/** The person's active bots that match what follows the `@`, over the card while it waits for a pick (`BotList` of the Swift app). */

import { Avatar } from "../../shared/avatar.tsx";
import { botPictures } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { BotChoice } from "../model/bots.ts";
import { markedBot } from "../model/bots.ts";

export function BotList({
  choices,
  index,
  reading,
  onPick,
}: {
  choices: readonly BotChoice[];
  index: number;
  reading: ReadingState;
  onPick(bot: string): void;
}) {
  return (
    <div className="pd-bot-list scroll" role="listbox" aria-label="Bots">
      {choices.map((bot, at) => {
        const words = markedBot(bot);
        return (
          <button
            key={bot.id}
            type="button"
            role="option"
            aria-selected={at === index}
            className="pd-bot"
            data-current={at === index || undefined}
            // The press keeps the caret in the field, where the keys of the list are heard.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(bot.id)}
          >
            <Avatar name={bot.name} bot size={18} pictures={botPictures(bot.id, reading)} />
            <span className="pd-bot-name">{words.name}</span>
            {words.handle !== undefined && <span className="pd-bot-handle">{words.handle}</span>}
          </button>
        );
      })}
    </div>
  );
}
