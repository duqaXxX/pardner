/**
 * The messages between the main process and the link, the utility process that holds the keys and
 * the relay connection (P1 design 2.1), written once and validated by hand as `shape.ts` does:
 * each end holds what it receives as untrusted, so that a link that crashed halfway or a main
 * process with a defect cannot make the other act on a malformed message. Pure: no import of
 * Electron or Node, so that both ends and the tests read it.
 *
 * | Direction | Message | Rule |
 * |---|---|---|
 * | main to link | `init { data, set, ownName?, version?, pushFolder? }` | first and once; the link answers `ready`; `pushFolder` is the iPhone's alone |
 * | main to link | `call { id, channel, window, argument }` | an argument the router passed; one `result` or `fault` per `id` |
 * | main to link | `network-up`, `stop { erasing? }` | `stop` is answered `stopped`; `erasing` says that the person's folders are erased next |
 * | link to main | `result { id, value }`, `fault { id, why }` | `why` is a short word, never the argument |
 * | link to main | `event { event, payload, to? }` | one message per run of effects; `to` is a window id for a replay |
 */

import {
  flag,
  int,
  maybe,
  type Of,
  object,
  type Shape,
  text,
  union,
  word,
} from "../src/protocol/shape.ts";
import { type Channel, type Events, type LinkChannel, REQUESTS } from "./host-interface.ts";

/** The events the link sends: `link:gate` is derived from the phase by the router, the others are the main process's. */
export const LINK_EVENTS = [
  "link:phase",
  "link:light",
  "link:present",
  "link:relay",
  "link:devices",
  "link:channels",
  "link:reading",
] as const satisfies readonly (keyof Events)[];

const id = int(0, 2 ** 32); // a call's number, which main counts up
const window = int(0, 2 ** 31); // a `WebContents` id
// Any value: a result, a payload and an argument are the contract's types, which a shape does not hold.
const anything: Shape<unknown> = { is: (_value): _value is unknown => true };
/** An absolute path with no NUL, under the longest a path may be: the data folder arrives in `init`, no environment carries it. */
const folder: Shape<string> = {
  is: (v): v is string =>
    typeof v === "string" &&
    v.length >= 2 &&
    v.length <= 4096 &&
    v.startsWith("/") &&
    !v.includes("\0"),
};
/** A request that is the link's: a name of the table's own, never one the prototype has. */
const linkChannel: Shape<LinkChannel> = {
  is: (v): v is LinkChannel =>
    typeof v === "string" && Object.hasOwn(REQUESTS, v) && REQUESTS[v as Channel].to === "link",
};
/**
 * The cause of a fault: lower-case words and numbers, one space or hyphen between them, 64 units at
 * most. A form that keeps an argument's text (a name, a path, a sentence) out of what main logs or
 * raises; it is a check of form, and the link says no more than a word of the router's own.
 */
const reason: Shape<string> = {
  is: (v): v is string =>
    typeof v === "string" && v.length <= 64 && /^[a-z0-9]+(?:[ -][a-z0-9]+)*$/.test(v),
};

const toLink = union(
  object({
    is: word("init"),
    data: folder,
    set: word("release", "dev"),
    ownName: maybe(text(256, 1)),
    version: maybe(text(64, 1)),
    pushFolder: maybe(folder),
  }),
  object({ is: word("call"), id, channel: linkChannel, window, argument: anything }),
  object({ is: word("network-up") }),
  object({ is: word("stop"), erasing: maybe(flag) }),
);
const toMain = union(
  object({ is: word("ready") }),
  object({ is: word("stopped") }),
  object({ is: word("result"), id, value: anything }),
  object({ is: word("fault"), id, why: reason }),
  object({ is: word("event"), event: word(...LINK_EVENTS), payload: anything, to: maybe(window) }),
);

export type ToLink = Of<typeof toLink>;
export type ToMain = Of<typeof toMain>;

/**
 * Whether `message` is one the link may receive. A call's argument is checked against the shape of
 * its request again: the router checked it in the main process, and the link does not take that for granted.
 */
export function isToLink(message: unknown): message is ToLink {
  if (!toLink.is(message)) return false;
  if (message.is !== "call") return true;
  const { arg } = REQUESTS[message.channel];
  return arg === null ? message.argument === undefined : arg.is(message.argument);
}

/** Whether `message` is one the main process may receive from the link. */
export const isToMain = (message: unknown): message is ToMain => toMain.is(message);
