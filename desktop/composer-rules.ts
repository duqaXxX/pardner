/**
 * The rules of a composer's message that the main process and the pages share (P7 plan 5.5): the limits of the files and the words
 * of each refusal, as the frozen app's `Attachments.swift` says them, the names of a message's files, the contract's own check of an
 * assembled message, and the two joins of a draft with a message that comes back to it. Pure data and functions: no DOM, no Electron,
 * no Node, only the contract's shapes.
 */
import { type ArgOf, type PlaceRef, REQUESTS } from "./host-interface.ts";

const MIB = 1024 * 1024;

/** The figures of the frozen app (`AttachmentLimits`): the bot judges the same ones again. */
export const LIMITS = {
  pictures: 10,
  picturesBytes: 15 * MIB,
  pictureBytes: 7_500_000,
  pictureSide: 8000,
  file: 100 * MIB,
  message: 256 * MIB,
} as const;

/** The seal's tag added to each file, so that a file is judged sealed (`SEAL_OVERHEAD` of `src/protocol/files.ts`). */
export const SEAL = 16;

/** The relay's frame holds 1,048,576 bytes with its header, its seal and the files' list: a content past this is not sent (`MAX_CONTENT` of the link's writers). */
export const MAX_BODY = 1_000_000;

export const TOO_LONG = "This message is too long to send.";
const TOO_MANY_PICTURES = "A message can hold 10 images at most.";
const PICTURES_TOO_BIG = "The images of a message can add up to 15 MiB at most.";
export const FILES_TOO_BIG = "The files of a message can add up to 256 MiB at most.";
const TOO_MANY_FILES = "A message can hold 256 files at most.";

/** The contract's own bounds of a message's files (`list(file, 256)`, `text(255, 1)` for a name), in the units of its check. */
const MAX_FILES = 256;
const MAX_NAME = 255;

/** The type of a file whose own is empty, as Swift's `Attachment.typed` gives it. */
export const UNTYPED = "application/octet-stream";

/**
 * What names a place: a list, not a joined string, since a thread's key is a page's text, which may hold any separator. The store of
 * drafts and the windows each keep a table by it, so that a window and a draft are of one place.
 */
export const placeKey = ({ channel, thread, panel }: PlaceRef): string =>
  JSON.stringify([channel, thread ?? null, panel === true]);

/** A file of a draft as the rules see it: its bytes stay in the main process. */
export interface Piece {
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

/** The types that go as pictures; any other file goes as it is. */
const PICTURE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/** Whether a file goes as a picture: a picked one is answered to the page by this. */
export const isPicture = (piece: Pick<Piece, "type">) => PICTURE_TYPES.has(piece.type);
const sealed = (piece: Piece) => piece.size + SEAL;
const total = (pieces: readonly Piece[], size: (piece: Piece) => number) =>
  pieces.reduce((sum, piece) => sum + size(piece), 0);

/** The notice for a file over the limit of one file. */
export const tooLarge = (name: string) => `“${name}” is over 100 MiB, the most one file can be.`;

/** Why `adding` may not join `held` (a message's files, a picture counted on its bytes and a file sealed), in the words of the notice; nothing when it may. */
export function refusal(adding: Piece, held: readonly Piece[]): string | undefined {
  if (sealed(adding) > LIMITS.file) return tooLarge(adding.name);
  if (held.length >= MAX_FILES) return TOO_MANY_FILES;
  if (isPicture(adding)) {
    const pictures = held.filter(isPicture);
    if (pictures.length >= LIMITS.pictures) return TOO_MANY_PICTURES;
    if (total(pictures, (p) => p.size) + adding.size > LIMITS.picturesBytes)
      return PICTURES_TOO_BIG;
  }
  if (total(held, sealed) + sealed(adding) > LIMITS.message) return FILES_TOO_BIG;
  return undefined;
}

/** Whether an image is kept as it is: within the bytes and the side a bot reads. Anything else is written again as a JPEG. */
export const fitsAsPicture = (bytes: number, side: number) =>
  bytes <= LIMITS.pictureBytes && side <= LIMITS.pictureSide;

/** `text` cut to at most `units` UTF-16 units, on a whole code point. */
function trimmed(text: string, units: number): string {
  if (text.length <= units) return text;
  let cut = "";
  for (const char of text) {
    if (cut.length + char.length > units) break;
    cut += char;
  }
  return cut;
}

/**
 * `names` with each one that an earlier one already has given another, ` 2`, ` 3` before its extension, skipping any name the others
 * hold or were given: `a.png`, `a.png`, `a 2.png` come out as `a.png`, `a 3.png`, `a 2.png`. A message's files are told apart by name
 * before any byte is fetched. A name that takes a number keeps within the contract's 255 units: the base gives up characters, never the
 * extension, and never half of a surrogate pair.
 */
export function uniqueNames(names: readonly string[]): string[] {
  const given = new Set<string>();
  return names.map((name, index) => {
    let unique = name;
    if (given.has(name)) {
      const later = new Set(names.slice(index + 1));
      // A dot at the start or at the end makes no extension, as the system's path rules read a name.
      const dot = name.lastIndexOf(".");
      const [base, kind] =
        dot > 0 && dot < name.length - 1 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
      for (let n = 2; ; n += 1) {
        const room = MAX_NAME - ` ${n}${kind}`.length;
        unique = `${trimmed(base, room)} ${n}${kind}`;
        if (!given.has(unique) && !later.has(unique)) break;
      }
    }
    given.add(unique);
    return unique;
  });
}

/** The message `channels:send` takes. */
export type Outgoing = ArgOf<"channels:send">["message"];

/** Whether `message` is the contract's own `outgoing`: the check a message made by the main process needs, which the router gives only a page's call. */
export const isSendable = (message: unknown): message is Outgoing =>
  REQUESTS["channels:send"].arg.is({ message });

/** What the store tells a page of a message it sent (P7 plan 5.5): the call in flight, or the one that failed or was refused, with the words it keeps for its row. */
export interface Entry {
  readonly id: string;
  readonly text: string;
  /** The bot a prompt goes to; none for a text. */
  readonly label?: string;
  readonly phase: "calling" | "queued" | "failed" | "refused";
  /** Why a call that queued nothing did not. */
  readonly line?: string;
  /** The outbox item's name, once the call has answered. */
  readonly name?: string;
  /** A word of the daemon's (`/stop`, a session word): its row is drawn only when it failed. */
  readonly control?: boolean;
  readonly files?: readonly { name: string; type: string }[];
}

/** A draft as a failure or a put back changes it: the field's text, the id of the marker at each U+FFFC, the bot label and the files. */
interface Held<F> {
  readonly text: string;
  readonly markers: readonly (string | undefined)[];
  readonly label?: string;
  readonly files: readonly F[];
}

const blank = (text: string) => /^\p{White_Space}*$/u.test(text);

/**
 * A held message given back to the draft (`ComposerModel.putBack`): as it was into an empty draft, else in front of it with a blank
 * line between and the files joined. The held label wins.
 */
export function putBack<F>(
  held: Held<F>,
  draft: Omit<Held<F>, "label">,
): Held<F> & { label?: string } {
  const files = [...held.files, ...draft.files];
  const { label } = held;
  if (blank(draft.text)) return { text: held.text, markers: held.markers, label, files };
  if (blank(held.text)) return { text: draft.text, markers: draft.markers, label, files };
  return {
    text: `${held.text}\n\n${draft.text}`,
    markers: [...held.markers, ...draft.markers],
    label,
    files,
  };
}

/** A draft of the page: the field's text with one U+FFFC for each picture marker. */
interface Drafted {
  readonly text: string;
  readonly markers: readonly (string | undefined)[];
  readonly label?: string;
}

/**
 * A call that failed gives its text back (`ComposerModel.failed`): into an empty field with no label (the panel's own label being the
 * entry's, no later choice), with the label of a channel's composer and the picture markers gone. The files are the store's own: it keeps
 * the chips and the pictures pending (`restore` of `main/composer-drafts.ts`). A text typed since, a label chosen since, a command and a reply are never written over; the draft itself is then returned.
 */
export function restoreAfterFailure<D extends Drafted>(
  draft: D,
  entry: Pick<Entry, "text" | "label" | "control">,
  where: { thread: boolean; panel: boolean },
): D {
  const free =
    draft.label === undefined || (where.panel && !where.thread && draft.label === entry.label);
  if (entry.control || draft.text !== "" || !free) return draft;
  return {
    ...draft,
    text: entry.text,
    markers: [],
    label: where.thread ? undefined : entry.label,
  };
}
