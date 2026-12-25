/**
 * What a card of the GitHub panel says where the bot's answer is not there yet: a commit's card and an item's. A bot's name and its
 * sentence are another device's text.
 */
import { Button } from "../../shared/components/button.tsx";
import { shownInProse } from "../../shared/markdown/marks.ts";
import { waitingWords } from "../exchange/exchange.ts";
import type { CardNote as Standing } from "./card-reader.ts";

/**
 * The line of `note` and its `Read again`, in a `row` of their own where one is given. `words` are the card's own lines: with none
 * for an old bot (`update`) nothing is drawn for one.
 */
export function CardNote({
  note,
  words,
  bot,
  className,
  row,
  onAgain,
}: {
  note: Standing;
  words: { readonly off: string; readonly update?: string };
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
        : words[note.is];
  if (line === undefined) return null;
  const drawn = (
    <>
      <p className={className}>{line}</p>
      {note.is === "sentence" && note.again && <Button onClick={onAgain}>Read again</Button>}
    </>
  );
  return row === undefined ? drawn : <div className={row}>{drawn}</div>;
}
