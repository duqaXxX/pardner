/**
 * The app's writers of the protocol (P1 design 2.6): the draft `channels:send` asks for, kinds 1, 2
 * and 10, and a thread's note and state, each a kind 11 the protocol writes (`fieldDraft`, thread fields design 4).
 * The page never writes a content or a header; `message-content.ts` builds the content.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import { type FieldValue, fieldDraft } from "../../src/protocol/fields.ts";
import { KIND_PROMPT, KIND_REPLY, KIND_TEXT } from "../../src/protocol/kinds.ts";
import type { Draft } from "../../src/protocol/outbox.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import type { ArgOf } from "../host-interface.ts";
import { fitsFrame, promptContent, sortedJson, textContent } from "../message-content.ts";
import { bytesOf, referenceOf } from "./host-values.ts";

type Outgoing = ArgOf<"channels:send">["message"];

/** A message ready for `AppLink.send`, or why nothing is sent. */
export type Written =
  | { is: "draft"; channel: Uint8Array; draft: Draft }
  | { is: "refused"; why: "bad-input" | "too-long" };

/**
 * The `images` of a message's content, or `undefined` for an image whose name is in no file or on two. The list's order is the order of the
 * images (the second form of the list: no `at`), for a prompt and for a text to people alike.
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
    return { kind: KIND_REPLY, to: re.device, re, thread, content: sortedJson({ answer: given }) };
  }
  // A field names its sender in its header: `writeNote` and `writeState` write them.
  if (message.is === "note" || message.is === "state") return undefined;
  const { files } = message;
  const images = imagesOf(platform, files, message.images);
  if (!images) return undefined;
  if (message.is === "text")
    return { kind: KIND_TEXT, thread, content: textContent(message.text, images), files };
  return {
    kind: KIND_PROMPT,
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
  const draft = draftOf(platform, message, beside);
  if (!draft) return { is: "refused", why: "bad-input" };
  if (!fitsFrame(draft.content)) return { is: "refused", why: "too-long" };
  return { is: "draft", channel: bytesOf(message.channel), draft };
}

/** The field message of `value` on the thread's root, as `sender`, this device, writes it; `bad-input` for a value the protocol would not read back. */
function writeField(
  platform: Platform,
  sender: Bytes,
  message: Extract<Outgoing, { is: "note" | "state" }>,
  value: FieldValue,
): Written {
  const made = fieldDraft(platform, sender, referenceOf(message.thread), value);
  if (!made.ok) return { is: "refused", why: "bad-input" };
  return { is: "draft", channel: bytesOf(message.channel), draft: made.value };
}

/** A thread's note as the field message `sender` writes on the thread's root. */
export const writeNote = (
  platform: Platform,
  sender: Bytes,
  message: Extract<Outgoing, { is: "note" }>,
): Written => writeField(platform, sender, message, { slot: "note", note: message.text });

/** A thread's state as the field message `sender` writes on the thread's root. */
export const writeState = (
  platform: Platform,
  sender: Bytes,
  message: Extract<Outgoing, { is: "state" }>,
): Written => writeField(platform, sender, message, { slot: "state", state: message.state });
