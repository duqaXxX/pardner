/**
 * What the composer of notification text (`src/notification/`) is given of the page's reading. A request's name is the composer's
 * `note-id.ts`; each `Work done` and each end of checks is its own. The words of checks that ended are the code host's, composed here.
 */

import { checksNoteId, doneNoteId, requestNoteId } from "../../../../src/notification/note-id.ts";
import {
  checksNote,
  doneNote,
  type Note,
  requestNote,
} from "../../../../src/notification/notes.ts";
import { checksOutcome, hostWords } from "../../panels/git/content.ts";
import { boundFolder } from "../../shared/reading/channel.ts";
import { ownerRequest } from "../../shared/reading/derived.ts";
import type { Message } from "../../shared/reading/message.ts";
import { channelName, shownBot, threadAt, threadTitle } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { type Thread, workDone } from "../../shared/reading/thread.ts";
import { capital } from "../../shared/text.ts";
import type { EndedChecks } from "./checks.ts";
import type { Place } from "./plan.ts";

const named = (reading: ReadingState, place: Place, thread: Thread) => ({
  place,
  title: threadTitle(thread),
  bot: thread.bot && shownBot(thread.bot, reading),
  channel: channelName(place.channel, reading),
});

export function noteOfRequest(
  reading: ReadingState,
  place: Place,
  thread: Thread,
  message: Message,
): Note {
  const request = ownerRequest(message);
  const other = request?.is === "hold" ? request.other : undefined;
  const atWork = other && threadAt(reading, { channel: other.channel, thread: other.key });
  return requestNote({
    ...named(reading, place, thread),
    id: requestNoteId(place, message.key),
    request,
    asked: message.body.is === "request" ? message.body.title : "",
    folder: boundFolder(reading.channels.get(place.channel), thread.bot),
    atWork: atWork && threadTitle(atWork),
  });
}

/** `Done`'s time is the work's length, as the bot's mark of its end says it. */
export function noteOfDone(
  reading: ReadingState,
  place: Place,
  thread: Thread,
  mark: Message,
): Note {
  return doneNote({
    ...named(reading, place, thread),
    id: doneNoteId(place, crypto.randomUUID()),
    durationMs: workDone(mark)?.durationMs,
  });
}

/** Checks that ended: the request's number with their outcome, under the session's title. */
export function noteOfChecks(
  reading: ReadingState,
  place: Place,
  thread: Thread,
  { repository, item }: EndedChecks,
): Note {
  const { change, sign } = hostWords(repository);
  return checksNote({
    ...named(reading, place, thread),
    id: checksNoteId(place, crypto.randomUUID()),
    body: `${capital(change)} ${sign}${item.number}${checksOutcome(item.checks)}`,
  });
}
