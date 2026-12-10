/**
 * A bot's mark where its picture is set or listed (`Naming.botIcon`): the avatar the owner gave it, else its
 * profile's icon, else the initial of its name.
 */
import { Avatar } from "../shared/avatar.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import { botName, botPictures } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";

export function BotMark(props: {
  bot: Hex;
  reading: ReadingState;
  size: number;
  /** The name the initial is taken from; the bot's shown name without it. */
  name?: string;
  /** An avatar chosen or removed and not yet in the reading. */
  chosen?: Uint8Array | "remove" | undefined;
}) {
  const { bot, reading, size, name, chosen } = props;
  const pictures =
    chosen instanceof Uint8Array ? [chosen] : botPictures(bot, reading, chosen !== "remove");
  return <Avatar bot size={size} name={name ?? botName(bot, reading)} pictures={pictures} />;
}
