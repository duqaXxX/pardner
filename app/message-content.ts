/**
 * The content of a message as the link writes it, from the field table (messages design 7), so that a composer and the issue form
 * measure the very text that is sent. Pure data and functions: no DOM, no Electron, no Node.
 */
import { utf8Length } from "../src/protocol/bytes.ts";
import { writeItem } from "../src/protocol/items.ts";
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

type Outgoing = ArgOf<"channels:send">["message"];
type Prompt = Extract<Outgoing, { is: "prompt" }>;

/** What a control's content is written from: the fields of the message, its header apart. */
export type ControlFields = Omit<
  Extract<Outgoing, { is: "control" }>,
  "is" | "channel" | "bot" | "thread" | "files"
>;

const listed = (images: readonly ListedImage[]) => (images.length > 0 ? [...images] : undefined);

/** A prompt's content, `images` the list of the images among its files; `beside` is the person's `askBeside` No (#575), which the link adds. */
export function promptContent(
  message: Pick<Prompt, "text" | "start"> & { beside?: boolean },
  images: readonly ListedImage[],
): string {
  const { start } = message;
  return writeItem("prompt", {
    text: message.text,
    images: listed(images),
    // The contract takes `plan` as true or absent (`planBeside`).
    start: start && { ...start, plan: start.plan ? (true as const) : undefined },
    beside: message.beside ? true : undefined,
  });
}

/** The content of a text to people: its images carried too. */
export const textContent = (text: string, images: readonly ListedImage[]): string =>
  writeItem("text", { markdown: text, images: listed(images) });

/** A control's content (messages design 9); throws for a field its bot would not read. */
export const controlContent = (fields: ControlFields): string => writeItem("control", fields);
