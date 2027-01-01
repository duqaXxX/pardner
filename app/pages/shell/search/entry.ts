/**
 * What the search keeps of a message (design 3.3, 4.2): its header fields, the text S7 searches in it, and that text folded. The text is the
 * searchable fields of the message's row (the field table, messages design 7), and what the page's own parse of the body, `readMessage`,
 * says is never a row of the screens is left out.
 */
import { head, readItem, searched, searchText } from "../../../../src/protocol/items.ts";
import type { RowName } from "../../../../src/protocol/table.ts";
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
  readonly row: RowName;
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
    ...head(c.row),
    text,
    ...(c.thread && { thread: { device: fromHex(c.thread.device), name: fromHex(c.thread.name) } }),
  };
}

/**
 * The text S7 searches in a message, `content` being its body as it came: the searchable fields of its row, so that a field marked so in the
 * table is found with nothing more here. Absent for a row the search leaves out, and for what is never a row of the screens: a scheduled
 * run's line, a hold's request (the bot's own question, which the thread draws no more once sent anyway, #575) and a title with no thread
 * to open. A thread's title is searched, as the thread's name, though no row draws it. Bodies the conversation hides because of another
 * message are searched like any other (S9).
 */
export function searchable(
  m: Message | undefined,
  content: string | undefined,
): string | undefined {
  if (!m?.row || content === undefined || !searched(m.row)) return undefined;
  const { body } = m;
  // A call's image item holds the files its call's row draws, and no words of its own.
  if (body.is === "run" || body.is === "image" || (body.is === "request" && body.type === "hold"))
    return undefined;
  if (m.row === "title" && m.thread === undefined) return undefined;
  const read = readItem(m.row, content, "app");
  if (read.is !== "read") return undefined;
  const text = searchText(m.row, read.value);
  // A step of the daemon's own says in its output what the bot used to write as text: a message between agents, why one failed.
  const output = body.is === "line" && body.fields.step ? body.fields.output : undefined;
  return [text, output].filter((part) => part !== undefined).join("\n") || undefined;
}

const withText = (
  entry: Omit<Entry, "text" | "folded" | "title">,
  text: string | undefined,
): Entry =>
  text === undefined
    ? entry
    : {
        ...entry,
        text,
        folded: fold(text),
        ...(entry.row === "title" && { title: true as const }),
      };

/** The entry of a message the screens were delivered, `content` being its body as it came; none for one of no row. */
export const entryOf = (m: Message, content: string | undefined): Entry | undefined =>
  m.row === undefined
    ? undefined
    : withText(
        {
          key: m.key,
          sender: m.sender,
          name: m.name,
          channel: m.channel,
          ...(m.thread !== undefined && { thread: m.thread }),
          row: m.row,
          time: m.time,
        },
        searchable(m, content),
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
      row: c.row,
      time: c.time,
    },
    searchable(readMessage(candidateView(c, text), c.row), text),
  );
