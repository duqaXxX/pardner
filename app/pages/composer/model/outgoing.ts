/**
 * The message a draft makes (#585): the text as it is, the images of the message in the order of the row (each named by its file, the
 * bot numbers them), the files the message carries under names that tell them apart, and the size of the content the link will write from it.
 */

import {
  isPicture,
  type Piece,
  refusal,
  TOO_LONG,
  UNTYPED,
  uniqueNames,
} from "../../../composer-rules.ts";
import type { StartChoice, TickedItem } from "../../../host-interface.ts";
import { fitsFrame, promptContent, textContent } from "../../../message-content.ts";
import { notSentWords } from "../../requests/cards/not-sent.ts";

/** A file the draft holds: an image when `isPicture` holds, which the row shows as a thumbnail with its number. */
export interface DraftPiece extends Piece {
  readonly id: string;
}

/** What the page holds of a draft. */
export interface Draft {
  /** The field's text, which holds no image. */
  readonly text: string;
  /** The bot a channel's message is a prompt to. */
  readonly label?: string;
  /** The files in the order they were held. */
  readonly pieces: readonly DraftPiece[];
  /** The items a panel ticked, which the message names after the text. */
  readonly refs?: readonly TickedItem[];
}

/** An image of the message: the name of its file; the list's order is the images' order (`app/host-interface.ts`). */
export interface Image {
  readonly name: string;
}

export type Assembled =
  | {
      readonly is: "made";
      readonly text: string;
      /** The images in the order of the row, for a text to people and for a prompt. */
      readonly images: readonly Image[];
      /** The files the message carries, renamed. */
      readonly files: readonly DraftPiece[];
    }
  | { readonly is: "refused"; readonly line: string };

/** The `images` key of a message that carries images, to spread into it: nothing for none. */
export const imagesKey = (images: readonly Image[]) =>
  images.length > 0 ? { images: images.map((image) => ({ ...image })) } : {};

/** The digest the link adds to each image's entry: 64 hex digits, here only to count the bytes it takes. */
const DIGEST = "0".repeat(64);

/**
 * The content the link will write for a message, as long as it can come out: a prompt may get `beside` (the link, `writeDraft`) and a
 * new thread's `start` after the page.
 */
function measured(prompt: boolean, text: string, images: readonly Image[], start?: StartChoice) {
  const digested = images.map((image) => ({ ...image, sha256: DIGEST }));
  return prompt
    ? promptContent({ text, start, beside: true }, digested)
    : textContent(text, digested);
}

/**
 * The message `composed` makes: its text untouched and every file the draft holds, the images among them listed in the order of the
 * row, with the `start` it will be sent with. The limits are checked on the files it carries, and the frame on the final content.
 */
export function assemble(
  composed: string,
  pieces: readonly DraftPiece[],
  prompt: boolean,
  start?: StartChoice,
): Assembled {
  const held: DraftPiece[] = [];
  for (const piece of pieces) {
    const line = refusal(piece, held);
    if (line) return { is: "refused", line };
    held.push(piece);
  }
  const names = uniqueNames(pieces.map((p) => p.name));
  const files = pieces.map((p, i) => ({
    ...p,
    name: names[i] as string,
    type: p.type === "" ? UNTYPED : p.type,
  }));
  const images = files.filter(isPicture).map(({ name }) => ({ name }));
  let content: string;
  try {
    content = measured(prompt, composed, images, start);
  } catch (error) {
    // The table refuses a content its reader would not take, as the link's writer does (`bad-input`).
    if (!(error instanceof RangeError)) throw error;
    return { is: "refused", line: notSentWords({ is: "refused", why: "bad-input" }) };
  }
  if (!fitsFrame(content)) return { is: "refused", line: TOO_LONG };
  return { is: "made", text: composed, images, files };
}
