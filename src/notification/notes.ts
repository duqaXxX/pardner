/**
 * The text of a notification and which delivered ones are stale (push design 4). Flat inputs in, so that the Mac's page, the bot and an
 * iPhone extension in JavaScriptCore compose alike: no Node, no browser, and the caller names each notification. What an agent or a bot
 * wrote comes out marked. A notification is made in two steps, since the bot knows no channel's name: what it says (`composeRequest`,
 * `composeDone`), then the names on it (`headed`). `requestNote` and `doneNote` are the two together; `checksNote`, which the Mac
 * alone raises, is given its words.
 */
import { elapsed } from "../text.ts";
import { shownInProse } from "./marks.ts";
import { heldWords, type OwnerRequest } from "./owner-request.ts";
import { type Chip, chipOf, detailWords, requestDetail } from "./request-detail.ts";

export interface Note {
  readonly id: string;
  /** The thread's: what its notifications are grouped under. */
  readonly group: string;
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
}

/** What a notification says before it has names. */
export interface Composed {
  /** The session's title as drawn; empty for one with none. */
  readonly title: string;
  /** The board row's chip; absent for work done. */
  readonly chip?: Chip;
  readonly body: string;
}

/** Who and where a notification is from. */
export interface Names {
  /** The bot's name as drawn; absent when the thread names no bot. */
  readonly bot?: string | undefined;
  /** The channel's name as drawn, its `#` included. */
  readonly channel: string;
}

/** What a waiting request's notification is composed from. */
export interface Asked {
  /** The session's title as written; empty for one with none. */
  readonly title: string;
  /** None for a request that does not read. */
  readonly request: OwnerRequest | undefined;
  /** The bot's title of the request. */
  readonly asked: string;
  /** The bot's bound folder, when known. */
  readonly folder?: string | undefined;
  /** The title of the session at work, as written, for a held reply. */
  readonly atWork?: string | undefined;
}

/** What the notification of work done is composed from. */
export interface Ended {
  /** As `Asked.title`. */
  readonly title: string;
  /** How long the work took, when the caller knows. */
  readonly durationMs?: number | undefined;
}

/** What the notification of ended checks is composed from. */
export interface Checked {
  /** As `Asked.title`. */
  readonly title: string;
  /** What the checks came to, in the code host's words. */
  readonly body: string;
}

/** What a device calls a notification and where its thread is. */
interface Placed {
  readonly id: string;
  readonly place: { readonly channel: string; readonly thread: string };
}

/** What the notifications of one thread are grouped under. */
const group = ({ channel, thread }: Placed["place"]): string => `${channel}/${thread}`;

/** A notification's thread identifier on the iPhone, which iOS groups under: the phone's device id, then the thread's `group`. */
export const phoneGroup = (device: string, place: Placed["place"]): string =>
  `${device}/${group(place)}`;

/**
 * A request that waits: the session's title, the board row's chip and its detail. A held reply's row has no detail: its body names
 * the session at work.
 */
export function composeRequest(of: Asked): Composed {
  const { title, request, asked, folder, atWork } = of;
  const detail = request && requestDetail(request, folder, asked);
  const body =
    request?.is === "hold"
      ? heldWords(atWork === undefined ? undefined : shownInProse(atWork))
      : (detail ? detailWords(detail) : []).join(detail?.notice ? " · " : " ");
  return { title: shownInProse(title), chip: chipOf(request), body };
}

/** Work that ended: the session's title and `Done`, then how long it took when the caller knows. */
export function composeDone({ title, durationMs }: Ended): Composed {
  return {
    title: shownInProse(title),
    body: durationMs === undefined ? "Done" : `Done · ${elapsed(durationMs)}`,
  };
}

/**
 * The names on what was composed: the session's title over the line under it, the chip, the bot and the channel; for a thread with no
 * title, the bot and the channel head it, so that they are not written twice.
 */
export function headed({ title, chip, body }: Composed, { bot, channel }: Names) {
  const names = `${bot ?? "Pardner"} · ${channel}`;
  return {
    title: title || names,
    subtitle: [chip, title && names].filter(Boolean).join(" · "),
    body,
  };
}

/** `composeRequest` with its names on. */
export function requestNote(of: Placed & Names & Asked): Note {
  return { id: of.id, group: group(of.place), ...headed(composeRequest(of), of) };
}

/** `composeDone` with its names on. */
export function doneNote(of: Placed & Names & Ended): Note {
  return { id: of.id, group: group(of.place), ...headed(composeDone(of), of) };
}

/** Checks that ended: the session's title and the caller's words of what they came to, with its names on. */
export function checksNote(of: Placed & Names & Checked): Note {
  const composed = { title: shownInProse(of.title), body: of.body };
  return { id: of.id, group: group(of.place), ...headed(composed, of) };
}

/**
 * The delivered notifications of requests, parted: a request's stays while its request is `open` and is `stale`, to be removed, once it
 * is not. A notification of no request (`Work done`, ended checks) states a past fact and is in neither.
 */
export function judgeDelivered<T extends { readonly request?: string | undefined }>(
  delivered: readonly T[],
  isOpen: (note: T & { readonly request: string }) => boolean,
) {
  const open: (T & { readonly request: string })[] = [];
  const stale: (T & { readonly request: string })[] = [];
  for (const note of delivered) {
    if (note.request === undefined) continue;
    const of = note as T & { readonly request: string };
    (isOpen(of) ? open : stale).push(of);
  }
  return { open, stale };
}
