/**
 * What the search keeps of a message (design 3.3, 4.2): its header fields, the text S7 searches in it, and that text folded. The text comes from the page's
 * own parse of the body, `readMessage`, so that what the conversation reads as a prompt, a line or a control word is read the same way here.
 */
import type { Candidate } from "../../../host-interface.ts";
import { fromHex, type Hex, refKey } from "../../shared/reading/ids.ts";
import { type Message, readMessage } from "../../shared/reading/message.ts";
import { fold } from "./match.ts";

export interface Entry {
  /** The sender then the name, as `Message.key` and a deletion's covered references say it. */
  readonly key: string;
  readonly sender: Hex;
  readonly name: Hex;
  readonly channel: Hex;
  /** The key of the thread's opening prompt; none for a message of the timeline. */
  readonly thread?: string;
  readonly kind: number;
  readonly time: number;
  /** The text of S7, absent for a body that is never a row. */
  readonly text?: string;
  /** `text` folded, kept beside it so that a second run matches without folding again. */
  readonly folded?: string;
}

/** A candidate's header and what the link opened, as the view a delivered message is: ids as bytes, which `readMessage` takes. */
export function candidateView(c: Candidate, text: string): unknown {
  return {
    do: "message",
    position: c.position,
    channel: fromHex(c.channel),
    sender: fromHex(c.sender),
    name: fromHex(c.name),
    time: c.time,
    kind: c.kind,
    text,
    ...(c.thread && { thread: { device: fromHex(c.thread.device), name: fromHex(c.thread.name) } }),
  };
}

/**
 * The text S7 searches in a message, absent for one that is never a row or has none: the session's title, footer, scheduled run and guess, a control word, a click on a path, a
 * hold's request (the bot's own question, which the thread draws no more once sent anyway, #575) and the
 * kinds the search does not read. Bodies the conversation hides because of another message are searched like any other (S9).
 */
export function searchable(m: Message | undefined): string | undefined {
  if (!m) return undefined;
  switch (m.kind) {
    case 1:
      if (m.sessionText) return undefined;
      break;
    case 2:
      if (m.control || m.open) return undefined;
      break;
    case 4:
    case 5:
    case 9:
      break;
    default:
      return undefined;
  }
  const { body } = m;
  switch (body.is) {
    case "text":
    case "part":
    case "answer":
      return body.markdown;
    case "file":
      return body.title;
    case "request":
      return body.type === "hold" ? undefined : body.title;
    case "prompt":
      return body.text;
    case "line":
      return body.fields.title;
    default:
      return undefined;
  }
}

const withText = (entry: Omit<Entry, "text" | "folded">, text: string | undefined): Entry =>
  text === undefined ? entry : { ...entry, text, folded: fold(text) };

/** The entry of a message the screens were delivered. */
export const entryOf = (m: Message): Entry =>
  withText(
    {
      key: m.key,
      sender: m.sender,
      name: m.name,
      channel: m.channel,
      ...(m.thread !== undefined && { thread: m.thread }),
      kind: m.kind,
      time: m.time,
    },
    searchable(m),
  );

/** The entry of a candidate the link opened to `text`, its header read from the candidate (the clear header, checked by the link). */
export const entryFrom = (c: Candidate, text: string): Entry =>
  withText(
    {
      key: c.sender + c.name,
      sender: c.sender,
      name: c.name,
      channel: c.channel,
      ...(c.thread && { thread: refKey(c.thread) }),
      kind: c.kind,
      time: c.time,
    },
    searchable(readMessage(candidateView(c, text))),
  );
