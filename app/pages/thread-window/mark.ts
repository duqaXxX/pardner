/**
 * What a thread's own window says of its thread on its tab and at its head. `markOf`, what needs the owner (#571): what the board says the
 * thread asks (`attentionOf`: a request waiting for an answer, or a reply not read once the turn is over), the reply only while the thread is
 * not seen (`window:seen`: its tab is the one shown, its window is not minimised and is the focused one). A seen thread reads each reply as it
 * arrives (`ReadsDrawn`, D7 of #115), so an unread reply is only ever one it holds unseen. `workingOf` and `statusOf`, the arc and the
 * status (#745), from the same session as the board's row (`shownSession`).
 */
import type { Attention, OutboxItem, TabStatus, Work } from "../../host-interface.ts";
import { attentionOf, shownSession } from "../requests/board/board.ts";
import type { ReadMarks } from "../requests/board/read-marks.ts";
import { workOf } from "../requests/board/rows.ts";
import type { BotsPresence } from "../shared/presence.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { Thread } from "../shared/reading/thread.ts";
import { saidStatus, stateView } from "../shared/state/state.ts";

/** What `held`, the window's thread of `channel`, asks of the owner: a waiting request always, an unread reply while `unseen`. */
export const markOf = (
  reading: ReadingState,
  channel: Hex,
  held: Thread,
  unseen: boolean,
  marks: Pick<ReadMarks, "isUnread">,
  outbox: readonly OutboxItem[] | undefined,
): Attention | undefined => {
  const attention = attentionOf(reading, channel, held, marks, outbox);
  return attention === "unread" && !unseen ? undefined : attention;
};

/** The arc of `held`: none while it neither runs nor is queued. */
export const workingOf = (
  reading: ReadingState,
  channel: Hex,
  held: Thread,
  outbox: readonly OutboxItem[] | undefined,
  presence: BotsPresence,
): Work | undefined => {
  const found = reading.channels.get(channel);
  const session = found && shownSession(held, found, outbox, presence);
  return session?.group === "running" ? workOf(session.chip) : undefined;
};

/** The status of the session of `held` when it is not `active`, as its head's tag says it, also while it runs or waits. */
export const statusOf = (
  reading: ReadingState,
  channel: Hex,
  held: Thread,
  outbox: readonly OutboxItem[] | undefined,
): TabStatus | undefined => {
  const found = reading.channels.get(channel);
  if (!found || !shownSession(held, found, outbox)) return undefined;
  return saidStatus(stateView(held, outbox).state);
};
