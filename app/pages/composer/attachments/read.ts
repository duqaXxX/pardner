/**
 * What the page makes of a pasted or dropped file (plan 5.7): it is read
 * once, judged against the limits, made into what a bot reads, given a name and a thumbnail, and handed over to the store, which
 * keeps the bytes; the page holds none after. No DOM: the reading, the decoding and the encoding are ports, which `web.ts` fills.
 */
import { fitsAsPicture, LIMITS, type Piece, refusal, UNTYPED } from "../../../composer-rules.ts";
import { isPictureType, KEPT_TYPES, renamed, sniff, typeOfFile, typeOfName } from "./kinds.ts";

/** What a page knows of a file before it reads it: a `File` is one. */
export interface Source {
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

/** A file to attach: `nameless` says the clipboard gave it no name of its own (a copied picture, a PDF), so that it is given one. */
export interface Incoming<F extends Source> {
  readonly file: F;
  readonly nameless?: boolean;
}

/** What the row draws and what the store lists for a file. */
export interface Chip extends Piece {
  /** A few kilobytes of an image the row shows; none for any other file. */
  readonly thumbnail?: Uint8Array;
  /** The kind of file the page made of this one (a picture that goes as a file, such as a TIFF or a HEIC, or any other file). Nothing of the row reads it: an image with no thumbnail is a blank tile by its type, and any other file is a chip. */
  readonly icon?: "image" | "file";
}

/** A file ready for `composer:attach`: the bytes cross once, and the page lets them go when the call has answered. */
export interface Attachment extends Chip {
  readonly bytes: Uint8Array;
}

export interface Ports<F extends Source> {
  /** Whether the composer takes files now: a read ends where it is not. */
  ready(): boolean;
  /** The files the message holds, and the one being added once `attach` has begun: the limits are judged on them. */
  held(): readonly Piece[];
  /** The number of the next picture that came with no name: it counts for the composer's life. */
  number(): number;
  readBytes(file: F): Promise<Uint8Array>;
  /** The dimensions of the picture `bytes` are, or none when the page's engine cannot decode them. */
  decode(bytes: Uint8Array, type: string): Promise<{ width: number; height: number } | undefined>;
  /** `bytes` written as a JPEG at `quality`, its longest side at most `maxSide` and its orientation applied; none on a failure. */
  encode(
    bytes: Uint8Array,
    type: string,
    maxSide: number,
    quality: number,
  ): Promise<Uint8Array | undefined>;
  /**
   * Hands the file over; the page's draft holds it (`held`) before this call's first await, so that a read begun meanwhile counts it.
   * The store's refusal (`composer:attach` answers `refused` with a line) is returned as the notice; a call that throws is "could not read".
   */
  attach(file: Attachment, one?: Incoming<F>): Promise<string | undefined>;
  /** `one` is done with: held, refused or left. Not called for a file the read never reached. */
  settled?(one: Incoming<F>): void;
}

/** The longest side of an image's thumbnail: the row shows it 48 points high, which a screen of two pixels a point draws in 96. */
export const THUMBNAIL_SIDE = 128;
const THUMBNAIL_QUALITY = 0.8;
/** A JPEG to send, its side stepping down by three quarters to the least worth sending. */
const JPEG_QUALITY = 0.85;
const LEAST_SIDE = 256;

export const UNREADABLE_IMAGE = "Pardner could not read this image.";
const unreadable = (name: string) => `Pardner could not read “${name}”.`;

type Made = Attachment | { readonly notice: string };

async function thumbnailed(name: string, type: string, bytes: Uint8Array, ports: Ports<Source>) {
  const thumbnail = await ports.encode(bytes, type, THUMBNAIL_SIDE, THUMBNAIL_QUALITY);
  const chip = { name, type, size: bytes.length, bytes };
  return thumbnail ? { ...chip, thumbnail } : { ...chip, icon: "image" as const };
}

/** What `bytes` of a picture file become: kept, written again as a JPEG, or sent as the file they are when the page cannot decode them (decision 3). */
async function pictureOf<F extends Source>(
  file: F,
  nameless: boolean,
  claimed: string,
  ports: Ports<F>,
): Promise<Made> {
  const named = nameless ? `image-${ports.number()}.png` : file.name;
  const notice = nameless ? UNREADABLE_IMAGE : unreadable(file.name);
  let bytes: Uint8Array;
  try {
    bytes = await ports.readBytes(file);
  } catch {
    return { notice };
  }
  const kind = sniff(bytes);
  const size = await ports.decode(bytes, kind ?? claimed);
  if (!size) {
    // Bytes of a type that Chromium reads and does not decode are corrupt; any other (TIFF, HEIC, SVG, a type the page does not know) is not a picture it can use.
    if (kind !== undefined || KEPT_TYPES.has(claimed)) return { notice };
    return { ...chipOfFile(renamed(named, claimed), claimed, bytes), icon: "image" };
  }
  const longest = Math.max(size.width, size.height);
  if (kind !== undefined && fitsAsPicture(bytes.length, longest))
    return thumbnailed(renamed(named, kind), kind, bytes, ports);
  // The longest side steps down by a quarter until the JPEG fits; at 256 px nothing smaller is worth sending.
  let side = Math.min(longest, LIMITS.pictureSide);
  for (;;) {
    const jpeg = await ports.encode(bytes, kind ?? claimed, side, JPEG_QUALITY);
    if (jpeg && jpeg.length <= LIMITS.pictureBytes)
      return thumbnailed(renamed(named, "image/jpeg"), "image/jpeg", jpeg, ports);
    if (side <= LEAST_SIDE) return { notice };
    side = Math.max(LEAST_SIDE, Math.floor((side * 3) / 4));
  }
}

const chipOfFile = (name: string, type: string, bytes: Uint8Array): Attachment => ({
  name,
  type,
  size: bytes.length,
  bytes,
  icon: "file",
});

/** The type a file is taken for before a byte of it is read: its name's, or the clipboard's where it gave the file none. */
export const claimedType = ({ file, nameless = false }: Incoming<Source>) =>
  nameless ? file.type : (typeOfName(file.name) ?? UNTYPED);

/** One file made ready, or the notice for why it cannot be. */
async function make<F extends Source>(one: Incoming<F>, ports: Ports<F>): Promise<Made> {
  const { file, nameless = false } = one;
  const claimed = claimedType(one);
  // Any `image/*` is read as a picture here: `pictureOf` decides whether it is held as an image or, when the page cannot decode it, as a file.
  if (isPictureType(claimed)) return pictureOf(file, nameless, claimed, ports);
  // Only a PDF given as bytes is named here; any other file of the clipboard has its own name.
  const name = nameless && claimed === "application/pdf" ? "Pasted.pdf" : file.name;
  try {
    return chipOfFile(name, typeOfFile(name), await ports.readBytes(file));
  } catch {
    return { notice: unreadable(file.name) };
  }
}

/**
 * Reads `incoming` one file at a time, in order, and hands each to `ports.attach`; returns the notices of the files it could not take,
 * in order (the card shows the last). A file over 100 MiB is refused from its size, before it is read; one that cannot be read or would
 * pass a limit of the message is refused and the others stay; the read ends at the first file that finds the composer not ready, before
 * or after its own read (the file read when it stopped is dropped, with no notice).
 */
export async function attachFiles<F extends Source>(
  incoming: readonly Incoming<F>[],
  ports: Ports<F>,
): Promise<string[]> {
  const notices: string[] = [];
  for (const one of incoming) {
    if (!ports.ready()) break;
    try {
      const { name, size } = one.file;
      const early = refusal({ name, type: UNTYPED, size }, []);
      if (early) {
        notices.push(early);
        continue;
      }
      const made = await make(one, ports);
      // The composer stopped being ready while the file was read (a send, a closed composer: the owner's own act): the file has nowhere to go.
      if (!ports.ready()) break;
      try {
        // The size judged is the bytes read: a file may be other than its claim.
        const why = "notice" in made ? made.notice : refusal(made, ports.held());
        if (why) notices.push(why);
        else {
          const refused = await ports.attach(made as Attachment, one);
          if (refused !== undefined) notices.push(refused);
        }
      } catch {
        // A draft that cannot take the file loses that file alone: the notices and the files still to come stay.
        notices.push(unreadable(name));
      }
    } finally {
      ports.settled?.(one);
    }
  }
  return notices;
}
