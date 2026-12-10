/**
 * The message a draft makes (`ComposerModel.outgoing`, images in place design 4.1 and 4.2): the text with each picture marker written
 * as `[Image N]`, where each picture sits in it, the files the message carries under names that tell them apart, and the size of
 * the body the link will write from it.
 */

import {
  MAX_BODY,
  type Piece,
  refusal,
  TOO_LONG,
  UNTYPED,
  uniqueNames,
} from "../../../composer-rules.ts";
import type { TickedItem } from "../../../host-interface.ts";

/** A file the draft holds, with the id of the marker in the text that stands for it when it is a picture placed in the text. */
export interface DraftPiece extends Piece {
  readonly id: string;
  readonly marker?: string;
}

/** What the page holds of a draft. */
export interface Draft {
  /** The field's text, one U+FFFC for each picture marker. */
  readonly text: string;
  /** The id of the marker at each U+FFFC, in order; none for one that carries none (an orphan). */
  readonly markers: readonly (string | undefined)[];
  /** The bot a channel's message is a prompt to. */
  readonly label?: string;
  readonly pieces: readonly DraftPiece[];
  /** The items a panel ticked, which the message names after the text. */
  readonly refs?: readonly TickedItem[];
}

export interface Image {
  /** UTF-16 units of the text up to the end of the marker's words. */
  readonly at: number;
  readonly name: string;
}

export type Assembled =
  | {
      readonly is: "made";
      readonly text: string;
      /** Empty for a text to people: only a prompt carries the positions. */
      readonly images: readonly Image[];
      /** The files the message carries, renamed. */
      readonly files: readonly DraftPiece[];
    }
  | { readonly is: "refused"; readonly line: string };

/** The digest the link adds to each image's entry: 64 hex digits, here only to count the bytes it takes. */
const DIGEST = "0".repeat(64);

/** The bytes of the content the link writes for a message (`writers.ts`: JSON, a prompt's `text` and `images`, a text's `markdown`). */
export function bodySize(prompt: boolean, text: string, images: readonly Image[]): number {
  const content = prompt
    ? { text, ...(images.length > 0 && { images: images.map((i) => ({ ...i, sha256: DIGEST })) }) }
    : { markdown: text };
  return new TextEncoder().encode(JSON.stringify(content)).length;
}

/**
 * The message `composed` makes. A U+FFFC whose marker names a held picture becomes `[Image N]` (a code point, so that a combining mark
 * typed after it stays); any other is dropped, and a picture no marker names is not sent. The limits are checked on the files it
 * carries, and the frame on the final content.
 */
export function assemble(
  composed: string,
  markers: readonly (string | undefined)[],
  pieces: readonly DraftPiece[],
  prompt: boolean,
): Assembled {
  let text = "";
  const placed: { at: number; piece: DraftPiece }[] = [];
  const seen = new Set<string>();
  let k = 0;
  for (const char of composed) {
    if (char !== "￼") {
      text += char;
      continue;
    }
    const marker = markers[k];
    k += 1;
    if (marker === undefined || seen.has(marker)) continue;
    seen.add(marker);
    const piece = pieces.find((p) => p.marker === marker);
    if (!piece) continue;
    text += `[Image ${placed.length + 1}]`;
    placed.push({ at: text.length, piece });
  }
  const named = new Set(placed.map(({ piece }) => piece.id));
  const carried = pieces.filter((p) => p.marker === undefined || named.has(p.id));
  const held: DraftPiece[] = [];
  for (const piece of carried) {
    const line = refusal(piece, held);
    if (line) return { is: "refused", line };
    held.push(piece);
  }
  const names = uniqueNames(carried.map((p) => p.name));
  const files = carried.map((p, i) => ({
    ...p,
    name: names[i] as string,
    type: p.type === "" ? UNTYPED : p.type,
  }));
  const given = new Map(files.map((f) => [f.id, f.name]));
  const images = prompt
    ? placed.map(({ at, piece }) => ({ at, name: given.get(piece.id) as string }))
    : [];
  if (bodySize(prompt, text, images) > MAX_BODY) return { is: "refused", line: TOO_LONG };
  return { is: "made", text, images, files };
}
