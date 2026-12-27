/**
 * What a card of the repository view says where the bot's answer is not there yet: a commit's card and an item's. A bot's name and its
 * sentence are another device's text.
 */
import { shownInProse } from "../../../../src/notification/marks.ts";
import { Button } from "../../shared/components/button.tsx";
import { waitingWords } from "../exchange/exchange.ts";
import type { CardNote as Standing } from "./card-reader.ts";

/**
 * The line of `note` and its `Read again`, in a `row` of their own where one is given. `update` is the card's own line for an old
 * bot: with none nothing is drawn for one.
 */
export function CardNote({
  note,
  update,
  bot,
  className,
  row,
  onAgain,
}: {
  note: Standing;
  update?: string;
  bot: string;
  /** The class of the line. */
  className: string;
  row?: string;
  onAgain(): void;
}) {
  const line =
    note.is === "sentence"
      ? shownInProse(note.words)
      : note.is === "waiting"
        ? waitingWords(bot)
        : update;
  if (line === undefined) return null;
  const drawn = (
    <>
      <p className={className}>{line}</p>
      {note.is === "sentence" && note.again && <Button onClick={onAgain}>Read again</Button>}
    </>
  );
  return row === undefined ? drawn : <div className={row}>{drawn}</div>;
}
