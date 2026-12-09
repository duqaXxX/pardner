/**
 * What the context menu of a row holds (`MessageMenu`, `exchangeMenu` and the segment's menu of the Swift app), with no DOM so that Node
 * tests it. A row is named by keys alone and read from the reading as it stands: a native menu answers late, and the same names give what is
 * held then, or nothing.
 */
import type { MenuItem } from "../../../host-interface.ts";
import { type Offer, offerFor, offerForAnswer, offerForReply } from "../deletion/offer.ts";
import { type Hex, refKey } from "../reading/ids.ts";
import type { Message } from "../reading/message.ts";
import { shownText } from "../reading/naming.ts";
import type { ReadingState } from "../reading/reading.ts";
import { textOf } from "../reading/thread.ts";
import { isBot } from "../rows/grouping.ts";

/**
 * What a right click is on: a message, an answer's segment or a call, in a thread's list or under a typed word, and in a thread's list
 * a bot's notice or a request too.
 */
export interface Spot {
  /** The key of the thread it is in: the list's own, or in the conversation the message's whose block it is in. */
  readonly thread: string;
  readonly is: "message" | "answer" | "line" | "notice" | "request";
  readonly key: string;
}

export interface Acts {
  /** The whole text a copy takes, and its entry's words: `Copy as Markdown` where it is drawn as Markdown. */
  readonly copy?: { readonly label: "Copy" | "Copy as Markdown"; readonly text: string };
  readonly offer?: Offer | undefined;
}

// A file, what cannot be read and a bot's body that is no text are not drawn as Markdown (`MessageRow.copyTitle`).
const copyLabel = ({ body }: Message, bot: boolean) =>
  body.is === "unreadable" || body.is === "file" || (bot && body.is !== "text")
    ? "Copy"
    : "Copy as Markdown";

/** What `spot` of `channel` copies and deletes; undefined when it is held no more. */
export function actsOf(
  reading: ReadingState,
  channel: Hex,
  spot: Spot,
  devices: ReadonlySet<Hex>,
): Acts | undefined {
  const held = reading.channels.get(channel);
  if (!held) return undefined;
  if (spot.is === "message" || spot.is === "notice") {
    const message = held.messages.find((one) => one.key === spot.key);
    if (!message) return undefined;
    // A notice's one entry copies it whole, as the Swift app's system event does.
    const label =
      spot.is === "notice" ? "Copy" : copyLabel(message, isBot(message.sender, reading));
    return {
      copy: { label, text: shownText(message) },
      offer: offerFor(held, message, devices),
    };
  }
  const thread = held.threads.get(spot.thread);
  if (!thread) return undefined;
  if (spot.is === "request") {
    const request = held.messages.find((one) => one.key === spot.key);
    return request && { offer: offerForReply(thread, request.re, devices) };
  }
  if (spot.is === "answer") {
    // The newest segment: it is the one that says whether the answer is still being written.
    const answer = thread.items.findLast(
      (item) => item.item === "answer" && refKey(item.ref) === spot.key,
    );
    if (answer?.item !== "answer") return undefined;
    return {
      copy: { label: "Copy as Markdown", text: textOf(thread, answer) },
      offer: offerForAnswer(thread, answer, devices),
    };
  }
  const line = thread.items.find((item) => item.item === "line" && refKey(item.ref) === spot.key);
  if (line?.item !== "line") return undefined;
  return { offer: offerForReply(thread, line.prompt, devices) };
}

const item = (id: "selection" | "message" | "delete", label: string): MenuItem => ({
  is: "item",
  id,
  label,
});

/**
 * The entries as `menu:pop` takes them: `Copy` of the selection (`selected`: the click is on a text that holds one) beside
 * `Copy as Markdown`, then the deletion after a separator. Empty when there is nothing to offer.
 */
export function menuOf({ copy, offer }: Acts, selected: boolean): MenuItem[] {
  const copies = copy
    ? [
        ...(selected && copy.label !== "Copy" ? [item("selection", "Copy")] : []),
        item("message", copy.label),
      ]
    : [];
  if (!offer) return copies;
  const between: MenuItem[] = copies.length > 0 ? [{ is: "separator" }] : [];
  return [...copies, ...between, item("delete", offer.title)];
}
