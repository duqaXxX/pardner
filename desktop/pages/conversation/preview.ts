/** The start of a prompt as plain text, for the lines under its session's title: the Markdown's blocks, one a line, their marks gone. */
import { shownInProse } from "../shared/markdown/marks.ts";
import { read } from "../shared/markdown/read.ts";
import { type Piece, textOf } from "../shared/markdown/tree.ts";

/** Well over what three lines of the widest column hold: a channel of titles draws no long prompt whole. */
const MOST = 1_000;

function words({ marker, body }: Piece): string {
  const text =
    body.type === "paragraph" || body.type === "heading"
      ? textOf(body.inlines)
      : body.type === "code"
        ? body.text
        : body.type === "table"
          ? body.table.rows.map((row) => row.map(textOf).join(" ")).join("\n")
          : "";
  return marker !== null && /\d/.test(marker) ? `${marker} ${text}` : text;
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** What stands under `title` for a prompt that says `text`: nothing when it would only say the title again. */
export function promptPreview(text: string, title: string): string {
  const decision = read(text);
  // A text the reader refuses is drawn as written, so it is marked here, as the reader marks what it reads.
  const whole =
    decision.type === "read"
      ? decision.pieces.map(words).filter(Boolean).join("\n")
      : shownInProse(text.slice(0, 2 * MOST));
  // By code points, so that the cut halves no character.
  const start = Array.from(whole.slice(0, 2 * MOST))
    .slice(0, MOST)
    .join("")
    .trim();
  return flat(start) === flat(title) ? "" : start;
}
