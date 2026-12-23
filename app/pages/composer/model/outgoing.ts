/**
 * The message a draft makes (#585): the text as it is, the images of the message in the order of the row (each named by its file, the
 * bot numbers them), the files the message carries under names that tell them apart, and the size of the body the link will write from it.
 */

import {
  isPicture,
  MAX_BODY,
  type Piece,
  refusal,
  TOO_LONG,
  UNTYPED,
  uniqueNames,
} from "../../../composer-rules.ts";
import type { TickedItem } from "../../../host-interface.ts";
import { utf8Length } from "../../../utf8.ts";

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

/** The bytes of the content the link writes for a message (`writers.ts`: JSON, a prompt's `text` or a text's `markdown`, and the `images` of either). */
export function bodySize(prompt: boolean, text: string, images: readonly Image[]): number {
  const listed = images.length > 0 && { images: images.map((i) => ({ ...i, sha256: DIGEST })) };
  const content = prompt ? { text, ...listed } : { markdown: text, ...listed };
  return utf8Length(JSON.stringify(content));
}

/**
 * The message `composed` makes: its text untouched and every file the draft holds, the images among them listed in the order of the
 * row. The limits are checked on the files it carries, and the frame on the final content.
 */
export function assemble(
  composed: string,
  pieces: readonly DraftPiece[],
  prompt: boolean,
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
  if (bodySize(prompt, composed, images) > MAX_BODY) return { is: "refused", line: TOO_LONG };
  return { is: "made", text: composed, images, files };
}
