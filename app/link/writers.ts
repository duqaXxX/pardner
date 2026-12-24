/**
 * The app's writers of the protocol (P1 design 2.6): the draft `channels:send` asks for, kinds 1, 2
 * and 10, and a thread's note and state, each a kind 11 the protocol writes (`fieldDraft`, thread fields design 4).
 * The page never writes a content or a header. A content is JSON with sorted keys inside the encrypted
 * body, the one place a serializer is allowed (crypto.md 3).
 */
import { toHex } from "../../src/protocol/bytes.ts";
import { type FieldValue, fieldDraft } from "../../src/protocol/fields.ts";
import type { Draft } from "../../src/protocol/outbox.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import { isRecord } from "../../src/values.ts";
import type { ArgOf } from "../host-interface.ts";
import { utf8Length } from "../utf8.ts";
import { bytesOf, referenceOf } from "./host-values.ts";

/**
 * The most bytes a content takes: the relay's frame is 1,048,576 bytes with
 * the message's header, its seal and the files' list.
 */
export const MAX_CONTENT = 1_000_000;

type Outgoing = ArgOf<"channels:send">["message"];

/** A message ready for `AppLink.send`, or why nothing is sent. */
export type Written =
  | { is: "draft"; channel: Uint8Array; draft: Draft }
  | { is: "refused"; why: "bad-input" | "too-long" };

const json = (value: unknown) =>
  JSON.stringify(value, (_, v) =>
    isRecord(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );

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

/** The prompt's content, or `undefined` for an image whose name is in no file or on two. */
function prompt(platform: Pick<Platform, "sha256">, message: Extract<Outgoing, { is: "prompt" }>) {
  const images = imagesOf(platform, message.files, message.images);
  if (!images) return undefined;
  return {
    text: message.text,
    images: images.length > 0 ? images : undefined,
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
  };
}

function draftOf(platform: Pick<Platform, "sha256">, message: Outgoing): Draft | undefined {
  const thread = message.thread && referenceOf(message.thread);
  if (message.is === "reply") {
    const { answer } = message;
    const re = referenceOf(message.request);
    // A question with no answers is a skipped one: the bot reads `null`, never a missing field.
    const given =
      answer.type === "question" ? { ...answer, answers: answer.answers ?? null } : answer;
    return { kind: 10, to: re.device, re, thread, content: json({ answer: given }) };
  }
  // A field names its sender in its header: `writeNote` and `writeState` write them.
  if (message.is === "note" || message.is === "state") return undefined;
  const { files } = message;
  if (message.is === "text") {
    const images = imagesOf(platform, files, message.images);
    if (!images) return undefined;
    const content = json({
      markdown: message.text,
      images: images.length > 0 ? images : undefined,
    });
    return { kind: 1, thread, content, files };
  }
  const content = prompt(platform, message);
  return content && { kind: 2, to: bytesOf(message.bot), thread, content: json(content), files };
}

/** `message`, which the router checked against the contract's shape, as the draft the link queues. */
export function writeDraft(platform: Pick<Platform, "sha256">, message: Outgoing): Written {
  const draft = draftOf(platform, message);
  if (!draft) return { is: "refused", why: "bad-input" };
  if (utf8Length(draft.content) > MAX_CONTENT) return { is: "refused", why: "too-long" };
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
