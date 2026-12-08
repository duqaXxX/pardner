/**
 * The files a channel and a thread draw (the Swift `FileRow`, `MessageFiles`, `ImageFileRow` and `ThumbnailRow`): a
 * card of a file's name and size, an image under a name line that folds it, and the row of a call's images. An image
 * is fetched when its row first comes into view; a card fetches nothing. A file's name is a bot's or a person's: it is
 * drawn as code, isolated. Nothing is a button for opening until a caller gives `onOpen`.
 */
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { HostApi } from "../../../host-interface.ts";
import { toggle, useOpen } from "../markdown/fold.ts";
import { shown } from "../markdown/marks.ts";
import type { Hex } from "../reading/ids.ts";
import { type FileInfo, IMAGE_TYPES, type Message } from "../reading/message.ts";
import { byteSize, isImageName, showsFiles, titledImages } from "./rules.ts";
import { type FileStore, fileStore, type Made } from "./store.ts";
import "./files.css";

/** The most an image under a name line and a call's thumbnail are high, in pixels (`ImageFileRow.maxHeight`, `ThumbnailRow.height`). */
const IMAGE_HEIGHT = 360;
const THUMBNAIL_HEIGHT = 160;

/**
 * The page's store of images over the host. The engine's `createImageBitmap` is the check of the bytes: it refuses a
 * cut image, which an `img` would draw in part (tried on 2026-12-08, Electron 45.6.1). Make it once and keep it: a new
 * store fetches everything again.
 */
export const createFileStore = (host: Pick<HostApi, "fetchFile">): FileStore =>
  fileStore(host, async (image) => {
    const bitmap = await createImageBitmap(image);
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  });

/** What the files of one message, line or body share. */
interface From {
  store: FileStore;
  channel: Hex;
  /** Opens a file: with none, no file is clickable. */
  onOpen?: ((file: FileInfo) => void) | undefined;
}

const Name = ({ name }: { name: string }) => <span className="pd-file-name">{shown(name)}</span>;

const Size = ({ size }: { size: number }) => <span className="pd-file-size">{byteSize(size)}</span>;

const Document = () => (
  <svg className="pd-file-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3" />
  </svg>
);

/** A file's card: an icon, its name (`title`) and its size, or the name alone for a body that names no file. */
export function FileCard({
  title,
  file,
  onOpen,
}: {
  title: string;
  file?: FileInfo | undefined;
  onOpen?: From["onOpen"];
}) {
  const content = (
    <>
      <Document />
      <Name name={title} />
      {file && <Size size={file.size} />}
    </>
  );
  return file && onOpen ? (
    <button type="button" className="pd-file-card" onClick={() => onOpen(file)}>
      {content}
    </button>
  ) : (
    <div className="pd-file-card">{content}</div>
  );
}

/**
 * What `blob` is, once the element `at` has come into view (at once for one the store holds); undefined while it is
 * not known. The blob is held while this answer is drawn, so that its URL stays good.
 */
function useFile({ store, channel }: From, blob: Hex, at: RefObject<Element | null>) {
  const [made, setMade] = useState<Made>();
  useLayoutEffect(() => {
    const element = at.current;
    if (!element) return;
    let release: (() => void) | undefined;
    const take = () => {
      release = store.hold(channel, blob, setMade);
    };
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      take();
    });
    if (store.known(channel, blob)) take();
    else seen.observe(element);
    return () => {
      seen.disconnect();
      release?.();
      // A view reused for another file never draws the one before: the reset is drawn before the screen is.
      setMade(undefined);
    };
  }, [store, channel, blob, at]);
  return made;
}

/** The fetched image at its own size, within `most` pixels of height and the room it has, with its ratio. */
function Picture({
  made,
  file,
  most,
  onOpen,
}: {
  made: Extract<Made, { is: "image" }>;
  file: FileInfo;
  most: number;
  onOpen?: From["onOpen"];
}) {
  const name = shown(file.name);
  const image = (
    <img
      className="pd-file-picture"
      src={made.url}
      alt={onOpen ? "" : name}
      title={name}
      draggable={false}
      style={{
        width: Math.min(made.width, (most * made.width) / made.height),
        aspectRatio: `${made.width} / ${made.height}`,
      }}
    />
  );
  return onOpen ? (
    <button type="button" className="pd-file-open" aria-label={name} onClick={() => onOpen(file)}>
      {image}
    </button>
  ) : (
    image
  );
}

/**
 * A file drawn as its image: the name line, whose click folds the image away for the page's life, and the image under
 * it. A grey box stands while it loads; a blob that is no image is the file's card.
 */
function ImageRow({ title, file, ...from }: From & { title: string; file: FileInfo }) {
  const at = useRef<HTMLDivElement>(null);
  const made = useFile(from, file.blob, at);
  // For an image, an open block of the page's set is one folded away (`OpenBlocks`).
  const key = `image ${file.blob}`;
  const folded = useOpen(key);
  const line = (
    <>
      <Name name={title} />
      <Size size={file.size} />
    </>
  );
  return (
    <div ref={at} className="pd-image-row">
      {made?.is === "none" ? (
        <FileCard title={title} file={file} onOpen={from.onOpen} />
      ) : made ? (
        <>
          <button
            type="button"
            className="pd-image-name"
            aria-label={folded ? "Show image" : "Hide image"}
            onClick={() => toggle(key)}
          >
            <svg className="pd-image-chevron" viewBox="0 0 10 10" aria-hidden="true">
              <path d={folded ? "M3.5 2l3 3-3 3" : "M2 3.5l3 3 3-3"} />
            </svg>
            {line}
          </button>
          {!folded && <Picture made={made} file={file} most={IMAGE_HEIGHT} onOpen={from.onOpen} />}
        </>
      ) : (
        <>
          <div className="pd-image-name">{line}</div>
          {!folded && <div className="pd-image-box" />}
        </>
      )}
    </div>
  );
}

/** The body of a bot's file: `file` as its image when it is named as one, else its card. */
export function BotFile({
  title,
  file,
  ...from
}: From & { title: string; file?: FileInfo | undefined }) {
  return file && isImageName(file.name) ? (
    <ImageRow {...from} title={title} file={file} />
  ) : (
    <FileCard title={title} file={file} onOpen={from.onOpen} />
  );
}

/** The files under a person's message, in body order: a file of an image type as its image, any other as a card. */
export function MessageFiles({ files, ...from }: From & { files: readonly FileInfo[] }) {
  if (files.length === 0) return null;
  return (
    <div className="pd-files">
      {files.map((file, i) =>
        IMAGE_TYPES.has(file.type) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: a body's files keep their places, and one blob may be named twice
          <ImageRow key={i} {...from} title={file.name} file={file} />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: as above
          <FileCard key={i} title={file.name} file={file} onOpen={from.onOpen} />
        ),
      )}
    </div>
  );
}

/**
 * What a message's row draws of its files (`MessageRow` takes it as `files`): a file's body in place of words, a person's files under
 * them, else nothing.
 */
export function messageFiles(message: Message, isBot: boolean, from: From) {
  const { body, files } = message;
  if (body.is === "file") return <BotFile {...from} title={body.title} file={files[0]} />;
  return showsFiles(body, files, isBot) ? <MessageFiles {...from} files={files} /> : undefined;
}

/** One of a call's images: a grey box while it loads, then the image, or the file's card when it is none. */
function Thumbnail({ file, ...from }: From & { file: FileInfo }) {
  const at = useRef<HTMLDivElement>(null);
  const made = useFile(from, file.blob, at);
  return (
    <div ref={at} className="pd-thumb">
      {made === undefined ? (
        <div className="pd-thumb-box" />
      ) : made.is === "image" ? (
        <Picture made={made} file={file} most={THUMBNAIL_HEIGHT} onOpen={from.onOpen} />
      ) : (
        <FileCard title={file.name} file={file} onOpen={from.onOpen} />
      )}
    </div>
  );
}

/** The images a call returned, in a row under its line; `path` is the call's, which may name its one image. */
export function CallImages({
  files,
  path,
  ...from
}: From & { files: readonly FileInfo[]; path?: string | undefined }) {
  if (files.length === 0) return null;
  return (
    <div className="pd-call-images">
      {titledImages(files, path).map((file, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a call's images keep their places, and one blob may be named twice
        <Thumbnail key={i} {...from} file={file} />
      ))}
    </div>
  );
}
