/**
 * A file's own window (`FileWindowContent`, `FileOpener.openInWindow` and the viewer's header of the Swift app; P8 plan 4, "What a file window is
 * given"): the content that tells one window from another, the bytes and header strings the card held, and the header read back from the two.
 */
import { type Content, type Held, type HostApi, MAX_BOT_AVATAR } from "../../../host-interface.ts";
import { viewerName } from "../../../viewer-name.ts";
import { imageType } from "../../shared/files/rules.ts";
import { refKey } from "../../shared/reading/ids.ts";
import { dateTime, type Region } from "../../shared/reading/naming.ts";
import type { Viewer, ViewerHeader, ViewerTarget, ViewerView } from "./model.ts";

type FileContent = Extract<Content, { kind: "file" }>;

// The contract's bounds (`window:open`), in UTF-16 units but for the picture's, in bytes. What the viewer holds is cut here to fit them.
const SENDER = 256;
const NAME = 4096;
const LINE = 65_536;
const SENT_NAME = 255;
const SENT_TYPE = 255;
const PATH = 4096;
const PICTURE = 65_536;

/** `text` within `most` units, never cut between the two halves of a character. */
const within = (text: string, most: number): string =>
  text.length <= most ? text : text.slice(0, most).replace(/[\uD800-\uDBFF]$/, "");

/** A name within `most` units: a longer one as it is saved, with its extension, which says whether Quick Look may be given the file. */
const nameWithin = (name: string, most: number): string =>
  name.length <= most ? name : viewerName(name);

/** The two a sender's mark is drawn from (`Avatar`). */
const isPicture = (bytes: Uint8Array, isBot: boolean): boolean => {
  const type = bytes.length <= (isBot ? MAX_BOT_AVATAR : PICTURE) ? imageType(bytes) : undefined;
  return type === "image/png" || type === "image/jpeg";
};

/** The window's own value, as Swift's: one for each channel, thread, bot, source and subject. */
function contentOf(target: ViewerTarget, size: number): FileContent {
  if (target.from === "sent") {
    const { channel, thread = "", sender, blob, name, type, at } = target;
    const source = {
      is: "sent" as const,
      blob,
      name: nameWithin(name, SENT_NAME),
      size,
      type: within(type, SENT_TYPE),
      at,
    };
    return { kind: "file", channel, thread, bot: sender, source };
  }
  // The window reads no file by its path: it only tells the window from another.
  const source = { is: "path" as const, path: within(target.path, PATH) };
  if (target.from === "call") {
    const { channel, root, bot } = target;
    return { kind: "file", channel, thread: refKey(root), bot, source };
  }
  const { channel, thread, bot } = target.place;
  const about = { channel, ...(thread !== undefined && { thread }) };
  return { kind: "file", channel, thread: "", bot, source, about };
}

/** What `window:open` takes for the file the viewer shows; none until the file is there. */
export function fileWindowOf(
  target: ViewerTarget,
  { header, file }: ViewerView,
): { content: FileContent; held: Held } | undefined {
  if (!file) return undefined;
  const avatar = header.pictures.find((bytes) => isPicture(bytes, header.isBot));
  const held: Held = {
    bytes: file.bytes,
    name: nameWithin(file.name, NAME),
    sender: within(header.sender, SENDER),
    isBot: header.isBot,
    ...(avatar && { avatar }),
    line: within(header.line, LINE),
    ...(header.read !== undefined && { read: header.read }),
    ...(header.note !== undefined && { note: header.note }),
  };
  return { content: contentOf(target, file.bytes.length), held };
}

/** The header the card drew, from what its window was given. */
export function windowHeader(
  source: FileContent["source"],
  { sender, isBot, avatar, line, read, note }: Held,
  region: Region = {},
): ViewerHeader {
  return {
    sender,
    isBot,
    pictures: avatar ? [avatar] : [],
    line,
    mono: source.is === "path",
    ...(source.is === "sent" && { when: dateTime(source.at, region) }),
    ...(read !== undefined && { read }),
    ...(note !== undefined && { note }),
  };
}

/**
 * `Open in a window`: the window is given what the card holds, and the viewer closes once it is open, if it still shows that file. False when the
 * window could not be opened, which leaves the viewer.
 */
export async function openInWindow(
  viewer: Pick<Viewer, "get" | "close">,
  host: Pick<HostApi, "openWindow">,
  target: ViewerTarget,
  view: ViewerView,
): Promise<boolean> {
  const given = fileWindowOf(target, view);
  if (!given) return true;
  try {
    await host.openWindow(given);
  } catch {
    return false;
  }
  if (viewer.get()?.target === target) viewer.close();
  return true;
}
