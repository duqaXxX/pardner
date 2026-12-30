/**
 * What the search keeps of a message (design 3.3, 4.2): its header fields, the text S7 searches in it, and that text folded. The text comes from the page's
 * own parse of the body, `readMessage`, so that what the conversation reads as a prompt, a line or a control word is read the same way here.
 */
import {
  KIND_ANSWER,
  KIND_PART,
  KIND_PROMPT,
  KIND_REQUEST,
  KIND_TEXT,
} from "../../../../src/protocol/kinds.ts";
import type { Candidate } from "../../../host-interface.ts";
import { fold } from "../../shared/match.ts";
import { fromHex, type Hex, refKey } from "../../shared/reading/ids.ts";
import { type Message, readMessage } from "../../shared/reading/message.ts";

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
  /** The message is a session's title (the text is the title): the thread's own name, which no row of the thread draws. Only the newest of a thread counts as its title. */
  readonly title?: true;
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

/** The kinds of a message the search reads, and the only ones its cache keeps. */
export const SEARCHED_KINDS: ReadonlySet<number> = new Set<number>([
  KIND_TEXT,
  KIND_PROMPT,
  KIND_PART,
  KIND_ANSWER,
  KIND_REQUEST,
]);

/**
 * The text S7 searches in a message, absent for one that is never a row or has none: the session's turn-end message, scheduled run and guess, a control word, a click on a path, a
 * hold's request (the bot's own question, which the thread draws no more once sent anyway, #575) and the
 * kinds the search does not read. The session's title of a thread is searched, as the thread's name, though no row draws it (an empty one, or one with no thread to open, has no text).
 * Bodies the conversation hides because of another message are searched like any other (S9).
 */
export function searchable(m: Message | undefined): string | undefined {
  if (!m || !SEARCHED_KINDS.has(m.kind)) return undefined;
  if (m.kind === KIND_TEXT && m.sessionText) return titleOf(m);
  if (m.kind === KIND_PROMPT && (m.control || m.open)) return undefined;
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
    // A step of the daemon's own says in its output what the bot used to write as text: a message between agents, why one failed.
    case "line": {
      const { title, output, step } = body.fields;
      return step && output !== undefined ? `${title}\n${output}` : title;
    }
    default:
      return undefined;
  }
}

/** The title a session's title message of a thread carries, none for any other message and for a title that is empty. */
const titleOf = (m: Message): string | undefined =>
  m.thread !== undefined && m.sessionText?.is === "title" ? m.sessionText.title : undefined;

const withText = (
  entry: Omit<Entry, "text" | "folded" | "title">,
  text: string | undefined,
  title = false,
): Entry =>
  text === undefined
    ? entry
    : { ...entry, text, folded: fold(text), ...(title && { title: true as const }) };

/** Whether `text`, the search's text of `m`, is a session's title: the only text a title message has. */
const isTitle = (m: Message | undefined, text: string | undefined): boolean =>
  text !== undefined && m?.sessionText?.is === "title";

/** The entry of a message the screens were delivered. */
export const entryOf = (m: Message): Entry => {
  const text = searchable(m);
  return withText(
    {
      key: m.key,
      sender: m.sender,
      name: m.name,
      channel: m.channel,
      ...(m.thread !== undefined && { thread: m.thread }),
      kind: m.kind,
      time: m.time,
    },
    text,
    isTitle(m, text),
  );
};

/** The entry of a candidate the link opened to `text`, its header read from the candidate (the clear header, checked by the link). */
export const entryFrom = (c: Candidate, text: string): Entry => {
  const m = readMessage(candidateView(c, text));
  const searched = searchable(m);
  return withText(
    {
      key: c.sender + c.name,
      sender: c.sender,
      name: c.name,
      channel: c.channel,
      ...(c.thread && { thread: refKey(c.thread) }),
      kind: c.kind,
      time: c.time,
    },
    searched,
    isTitle(m, searched),
  );
};
