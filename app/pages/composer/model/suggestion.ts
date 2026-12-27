/**
 * The bot's guess at the next prompt, drawn in the empty field of the owner's session thread (step E1 design 3.2).
 * A guess is a bot's text: this module gives it as a string only, for a text node, never markup.
 */
import { exceedsLimit, holdsHidden, shownInProse } from "../../../../src/notification/marks.ts";
import { availabilityOf, sessionBot, type Where } from "./availability.ts";
import type { Row } from "./rows.ts";

export interface Suggestion {
  /** What Tab or Right puts in the field: the bot's words as they are, which Return then sends as any text. */
  readonly text: string;
  /** What is drawn: the same words, as a text node (a guess with a hidden code point is none, so that what Tab inserts is what is drawn). */
  readonly shown: string;
}

/**
 * The guess, while: the composer is in a thread and ready, the thread's bot is one of the person's own, the field is empty, nothing came after the
 * guess in the thread (the reading clears it), no Character of it carries more than the mark limit, it holds no hidden code point (`holdsHidden`), and this device holds no prompt of the thread
 * that the relay did not echo yet (`rows`, the pending rows of the thread's place).
 */
export function suggestion(
  world: Where,
  typed: string,
  rows: readonly Pick<Row, "to" | "status">[],
): Suggestion | undefined {
  const { place, reading } = world;
  if (place.thread === undefined || typed !== "") return undefined;
  if (availabilityOf(world).is !== "ready" || sessionBot(world) === undefined) return undefined;
  const hint = reading.channels.get(place.channel)?.threads.get(place.thread)?.hint;
  if (typeof hint !== "string" || exceedsLimit(hint) || holdsHidden(hint)) return undefined;
  const onItsWay = rows.some(
    (row) => row.to !== undefined && (row.status.is === "sending" || row.status.is === "sent"),
  );
  return onItsWay ? undefined : { text: hint, shown: shownInProse(hint) };
}
