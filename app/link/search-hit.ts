/**
 * What a search finds of a message (design 3.3, 4.2): the text S7 searches in it, which is the searchable fields of its row (the field table,
 * messages design 7), less what the page's own parse of the body, `readMessage`, says is never a row of the screens; and the hit of one that
 * says the words. The link runs it on the texts it reads, in the app's own process (local copy design 8).
 */
import { readItem, searched, searchText } from "../../src/protocol/items.ts";
import type { SearchHit } from "../host-interface.ts";
import { fold, matches, snippetAround } from "../pages/shared/match.ts";
import { type Message, readMessage } from "../pages/shared/reading/message.ts";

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

/** The hit of `query` in a message the link read, `view`; `needle` is the query folded. None for a message that does not say it. */
export function hitOf(view: unknown, query: string, needle = fold(query)): SearchHit | undefined {
  const m = readMessage(view);
  const text = searchable(m, (view as { text?: string }).text);
  if (!m?.row || text === undefined || !matches(fold(text), needle)) return undefined;
  const { position, key, sender, name, channel, thread, row, time } = m;
  return {
    position,
    key,
    sender,
    name,
    channel,
    ...(thread !== undefined && { thread }),
    row,
    time,
    snippet: snippetAround(text, query),
    ...(row === "title" && { title: true as const }),
  };
}
