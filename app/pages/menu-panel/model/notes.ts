/**
 * What a notification says and what it is named. A request's name is `note-id.ts`'s; each
 * `Work done` is its own. What an agent wrote comes out marked, as on the sessions board.
 */
import type { ArgOf } from "../../../host-interface.ts";
import { readNoteId, requestNoteId } from "../../../note-id.ts";
import { chipOf, detailWords, requestDetail } from "../../requests/board/rows.ts";
import { ownerRequest } from "../../shared/reading/derived.ts";
import type { Message } from "../../shared/reading/message.ts";
import { busy, channelName, elapsed, shownBot, shownTitle } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { Thread } from "../../shared/reading/thread.ts";
import type { Place } from "./plan.ts";

export type Note = ArgOf<"notify:show">;

export { readNoteId, requestNoteId };

/**
 * The session's title over the line under it, the bot and the channel; for a thread with no title, those two alone over nothing, so that
 * they are not written twice.
 */
function heading(reading: ReadingState, place: Place, thread: Thread) {
  const bot = thread.bot ? shownBot(thread.bot, reading) : "Pardner";
  const names = `${bot} · ${channelName(place.channel, reading)}`;
  const title = shownTitle(thread);
  return title ? { title, under: names } : { title: names };
}

const group = (place: Place): string => `${place.channel}/${place.thread}`;

/** The buttons of a request's notification: a permission, a shell command and a held reply have the card's, any other none. */
export function buttonsOf(owner: ReturnType<typeof ownerRequest>): Note["buttons"] {
  return owner?.is === "permission" || owner?.is === "shell" || owner?.is === "hold"
    ? owner.is
    : undefined;
}

/**
 * A request that waits: the session's title, then the board row's chip with the bot and the channel, then its detail, with the buttons
 * of `buttonsOf`. A held reply's row has no detail: its body names the session at work.
 */
export function requestNote(
  reading: ReadingState,
  place: Place,
  thread: Thread,
  request: Message,
): Note {
  const owner = ownerRequest(request);
  const bound = reading.channels.get(place.channel)?.bound;
  const folder = thread.bot === undefined ? undefined : bound?.get(thread.bot)?.bind.folder;
  const asked = request.body.is === "request" ? request.body.title : "";
  const detail = owner && requestDetail(owner, folder, asked);
  const buttons = buttonsOf(owner);
  const { title, under } = heading(reading, place, thread);
  return {
    id: requestNoteId(place, request.key),
    group: group(place),
    title,
    subtitle: [chipOf(owner), under].filter(Boolean).join(" · "),
    body:
      owner?.is === "hold"
        ? busy(owner.other, reading)
        : (detail ? detailWords(detail) : []).join(detail?.notice ? " · " : " "),
    ...(buttons && { buttons }),
  };
}

/** Work that ended: the session's title over the bot and the channel, and `Done`, then the time from the turn's start to the thread's last reply (a task's report included) when the bot said the start. */
export function doneNote(
  reading: ReadingState,
  place: Place,
  thread: Thread,
  prompt: Message,
): Note {
  const start = thread.started.get(prompt.key);
  const end = thread.lastReply;
  const { title, under = "" } = heading(reading, place, thread);
  return {
    id: `done/${group(place)}/${crypto.randomUUID()}`,
    group: group(place),
    title,
    subtitle: under,
    body: start === undefined || end === undefined ? "Done" : `Done · ${elapsed(end - start)}`,
  };
}
