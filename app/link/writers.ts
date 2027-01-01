/**
 * The app's writers of the protocol (P1 design 2.6): the draft `channels:send` asks for, a text, a prompt
 * or a decision, and a thread's note and state, which the protocol writes (`fieldDraft`, thread fields design 4).
 * The page never writes a content or a header; `message-content.ts` builds a text's, a prompt's and a control's content.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import { type FieldValue, fieldDraft } from "../../src/protocol/fields.ts";
import { head, writeItem } from "../../src/protocol/items.ts";
import type { Draft } from "../../src/protocol/outbox.ts";
import type { Platform } from "../../src/protocol/platform.ts";
import type { ArgOf } from "../host-interface.ts";
import { controlContent, fitsFrame, promptContent, textContent } from "../message-content.ts";
import { bytesOf, referenceOf } from "./host-values.ts";

type Outgoing = ArgOf<"channels:send">["message"];

/** A message ready for `AppLink.send`, or why nothing is sent. */
export type Written =
  | { is: "draft"; channel: Uint8Array; draft: Draft }
  | { is: "refused"; why: "bad-input" | "too-long" };

/**
 * The `images` of a message's content, or `undefined` for an image whose name is in no file or on two. The list's order is the order of the
 * images, for a prompt and for a text to people alike.
 */
function imagesOf(
  platform: Pick<Platform, "sha256">,
  files: Extract<Outgoing, { is: "prompt" | "text" }>["files"],
  entries: readonly { name: string }[] = [],
) {
  const images: { name: string; sha256: string }[] = [];
  for (const { name } of entries) {
    // Two files of one name would give this image the other's digest.
    const [file, second] = files.filter((f) => f.name === name);
    if (!file || second) return undefined;
    images.push({ name, sha256: toHex(platform.sha256(file.bytes)) });
  }
  return images;
}

function draftOf(
  platform: Pick<Platform, "sha256">,
  message: Outgoing,
  beside: boolean,
): Draft | undefined {
  const thread = message.thread && referenceOf(message.thread);
  if (message.is === "reply") {
    const { answer } = message;
    const re = referenceOf(message.request);
    // A question with no answers is a skipped one: the bot reads `null`, never a missing field.
    const given =
      answer.type === "question" ? { ...answer, answers: answer.answers ?? null } : answer;
    const content = writeItem("decision", { answer: given });
    return { ...head("decision"), to: re.device, re, thread, content };
  }
  // A thread's field: `writeNote` and `writeState` write them.
  if (message.is === "note" || message.is === "state") return undefined;
  if (message.is === "control") {
    const { is: _, channel: _channel, bot, thread: _thread, files, ...fields } = message;
    const content = controlContent(fields);
    return { ...head("control"), to: bytesOf(bot), thread, content, files };
  }
  const { files } = message;
  const images = imagesOf(platform, files, message.images);
  if (!images) return undefined;
  if (message.is === "text")
    return { ...head("text"), thread, content: textContent(message.text, images), files };
  return {
    ...head("prompt"),
    to: bytesOf(message.bot),
    thread,
    content: promptContent({ ...message, beside }, images),
    files,
  };
}

/** `message`, which the router checked against the contract's shape, as the draft the link queues; `beside` marks a prompt the bot writes beside a thread at work without asking. */
export function writeDraft(
  platform: Pick<Platform, "sha256">,
  message: Outgoing,
  beside = false,
): Written {
  let draft: Draft | undefined;
  try {
    draft = draftOf(platform, message, beside);
  } catch (error) {
    // The table refuses what its reader would not take.
    if (!(error instanceof RangeError)) throw error;
  }
  if (!draft) return { is: "refused", why: "bad-input" };
  if (!fitsFrame(draft.content)) return { is: "refused", why: "too-long" };
  return { is: "draft", channel: bytesOf(message.channel), draft };
}

/** The field message of `value` on the thread's root; `bad-input` for a value the protocol would not read back. */
function writeField(
  message: Extract<Outgoing, { is: "note" | "state" }>,
  value: FieldValue,
): Written {
  const made = fieldDraft(referenceOf(message.thread), value);
  if (!made.ok) return { is: "refused", why: "bad-input" };
  return { is: "draft", channel: bytesOf(message.channel), draft: made.value };
}

/** A thread's note as the field message on the thread's root. */
export const writeNote = (message: Extract<Outgoing, { is: "note" }>): Written =>
  writeField(message, { slot: "note", note: message.text });

/** A thread's state as the field message on the thread's root. */
export const writeState = (message: Extract<Outgoing, { is: "state" }>): Written =>
  writeField(message, { slot: "state", state: message.state });
