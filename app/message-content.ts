/**
 * The content of a message as the link writes it, so that a composer and the issue form measure the
 * very text that is sent. A content is JSON with sorted keys inside the encrypted body, the one place
 * a serializer is allowed (crypto.md 3). Pure data and functions: no DOM, no Electron, no Node.
 */
import { utf8Length } from "../src/protocol/bytes.ts";
import { isRecord } from "../src/values.ts";
import type { ArgOf } from "./host-interface.ts";

/**
 * The most bytes a content takes: the relay's frame is 1,048,576 bytes with
 * the message's header, its seal and the files' list.
 */
export const MAX_CONTENT = 1_000_000;

/** Whether `content` is within `MAX_CONTENT`, counted in the UTF-8 bytes it is sent as. */
export const fitsFrame = (content: string): boolean => utf8Length(content) <= MAX_CONTENT;

/** An image of a content's list: its file's name and digest. The list's order is the images' order. */
export interface ListedImage {
  readonly name: string;
  readonly sha256: string;
}

type Prompt = Extract<ArgOf<"channels:send">["message"], { is: "prompt" }>;

/** `value` as JSON with the keys of every object sorted, the form of a content; an absent value's key is left out. */
export const sortedJson = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    isRecord(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );

const listed = (images: readonly ListedImage[]) => (images.length > 0 ? images : undefined);

/** A prompt's content, `images` the list of the images among its files; `beside` is the person's `askBeside` No (#575), which the link adds. */
export function promptContent(
  message: Omit<Prompt, "is" | "channel" | "bot" | "thread" | "files" | "images"> & {
    beside?: boolean;
  },
  images: readonly ListedImage[],
): string {
  return sortedJson({
    text: message.text,
    images: listed(images),
    control: message.control || undefined,
    open: message.open || undefined,
    panel: message.panel,
    about: message.about,
    start: message.start,
    beside: message.beside || undefined,
    // A panel's own fields, as the bot reads them (`#panel` of the relay chat): an empty text is kept
    sha: message.sha,
    item: message.item,
    number: message.number,
    title: message.title,
    body: message.body,
    by: message.by,
    template: message.template,
    expect: message.expect,
    restart: message.restart,
    answers: message.answers,
    run: message.run,
    have: message.have,
    card: message.card,
    seed: message.seed,
  });
}

/** The content of a text to people: its images carried too. */
export const textContent = (text: string, images: readonly ListedImage[]): string =>
  sortedJson({ markdown: text, images: listed(images) });
