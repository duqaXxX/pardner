/**
 * The start of a prompt as plain text, for the lines under its session's title: the Markdown's blocks, one a line, their marks gone. A
 * block of prose is one line whatever lines it was typed with, so that the preview wraps by itself; code and a table keep theirs.
 */
import { shownInProse } from "../../../src/notification/marks.ts";
import { read } from "../shared/markdown/read.ts";
import { bodyText, type Piece } from "../shared/markdown/tree.ts";
import { joinedLines, paragraphs } from "../shared/paragraphs.ts";

/** Well over what two lines of the widest column hold: a channel of titles draws no long prompt whole. */
const MOST = 1_000;

function words({ marker, body }: Piece): string {
  const written = bodyText(body);
  const text =
    body.type === "paragraph" || body.type === "heading" ? joinedLines(written) : written;
  return marker !== null && /\d/.test(marker) ? `${marker} ${text}` : text;
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** What stands under `title` for a prompt that says `text`: nothing when it would only say the title again. */
export function promptPreview(text: string, title: string): string {
  const decision = read(text);
  // A text the reader refuses is drawn as written, so it is marked here, as the reader marks what it reads. It has no blocks to tell
  // apart: the break at a blank line stays and its single breaks are joined.
  const whole =
    decision.type === "read"
      ? decision.pieces.map(words).filter(Boolean).join("\n")
      : Array.from(paragraphs(shownInProse(text.slice(0, 2 * MOST))), joinedLines).join("\n");
  // By code points, so that the cut halves no character.
  const start = Array.from(whole.slice(0, 2 * MOST))
    .slice(0, MOST)
    .join("")
    .trim();
  return flat(start) === flat(title) ? "" : start;
}
