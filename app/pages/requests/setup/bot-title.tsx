/** A window's title after its bot's mark: the set-up window's and the message window's. */
import { Avatar } from "../../shared/avatar.tsx";
import type { Hex } from "../../shared/reading/ids.ts";
import { botPictures } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";

/** The mark of `bot` (`view` names its initial) and `title` after it. */
export function BotTitle({
  view,
  bot,
  reading,
  title,
}: {
  view: { readonly markName: string };
  bot: Hex;
  reading: ReadingState;
  title: string;
}) {
  return (
    <>
      <Avatar name={view.markName} pictures={botPictures(bot, reading)} bot size={24} />
      <span>{title}</span>
    </>
  );
}
